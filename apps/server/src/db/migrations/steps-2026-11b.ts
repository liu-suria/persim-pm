import { installManualCleanup } from '../manual-cleanup.js';
import { runTransaction } from '../connection.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { hasColumn, getTableSql, verifiedReviewIssuers, type SchemaMigrationStep } from './helpers.js';

/** Upgrade steps, November 2026, second half. Never edit a shipped step: its checksum is its version plus this exact source. */
export const STEPS_2026_11B: SchemaMigrationStep[] = [
  {
    version: '202611_v2_23_verify_review_issuers',
    apply(db) {
      if (!getTableSql(db, 'dev_tokens')) return;
      runTransaction(db, () => {
        const verified = new Map(verifiedReviewIssuers(db).map(row => [row.id, row.owner]));
        const tokens = db.prepare(`SELECT id, project_id, review_owner FROM dev_tokens
          WHERE review_owner IS NOT NULL AND revoked_at IS NULL`).all();
        for (const token of tokens) {
          if (verified.get(token.id) === token.review_owner) continue;
          db.prepare('UPDATE dev_tokens SET review_owner=NULL, revoked_at=? WHERE id=?').run(nowIso(), token.id);
          logAudit(db, { actor: 'migration', projectId: String(token.project_id), action: 'review_token.reissue_required',
            entityType: 'dev_token', entityId: String(token.id), payload: { reason: '签发账号不存在或旧令牌签发身份无法核实，请重新签发' } });
        }
      });
    }
  },
  {
    version: '202611_v2_24_legacy_scope_deny_marker',
    apply(db) {
      runTransaction(db, () => {
        const columns = db.prepare('PRAGMA table_info(workbench_user_projects)').all();
        if (columns.some(c => c.name === 'project_id' && c.notnull === 1)) {
          db.exec(`ALTER TABLE workbench_user_projects RENAME TO workbench_user_projects_old;
            CREATE TABLE workbench_user_projects (
              user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
              created_at TEXT NOT NULL,
              PRIMARY KEY(user_id, project_id)
            );
            INSERT INTO workbench_user_projects SELECT * FROM workbench_user_projects_old;
            DROP TABLE workbench_user_projects_old;
            CREATE INDEX idx_wup_project ON workbench_user_projects(project_id);
            CREATE UNIQUE INDEX idx_wup_deny ON workbench_user_projects(user_id) WHERE project_id IS NULL;`);
        }
        db.prepare(`INSERT OR IGNORE INTO workbench_user_projects(user_id, project_id, created_at)
          SELECT id, NULL, ? FROM users WHERE project_scope_mode='selected'`).run(nowIso());
      });
    }
  },
  {
    version: '202611_v2_24_snapshot_summaries',
    apply(db) {
      if (!getTableSql(db, 'review_snapshots')) return;
      runTransaction(db, () => {
        for (const [column, type] of [['manifest_rev', 'INTEGER NOT NULL DEFAULT 0'], ['requirement_count', 'INTEGER'], ['page_count', 'INTEGER'], ['list_diff_json', 'TEXT']]) {
          if (!hasColumn(db, 'review_snapshots', column)) db.exec(`ALTER TABLE review_snapshots ADD COLUMN ${column} ${type}`);
        }
        db.exec('CREATE INDEX IF NOT EXISTS idx_snapshot_summary_pending ON review_snapshots(id) WHERE list_diff_json IS NULL');
      });
    }
  },
  {
    version: '202611_v2_25_snapshot_release_audience',
    apply(db) {
      if (!getTableSql(db, 'review_snapshots') || !getTableSql(db, 'project_release_logs')) return;
      // R6 notes already published (including deleted snapshots) have the same whole-project audience.
      db.exec(`UPDATE project_release_logs AS l SET value_json=json_set(value_json,'$.projectWide',json('true'))
        WHERE json_valid(value_json) AND json_type(value_json,'$.projectWide') IS NOT 'true'
        AND (EXISTS (SELECT 1 FROM review_snapshots s WHERE s.id=l.log_key AND s.project_id=l.project_id)
          OR EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_id=l.log_key AND a.project_id=l.project_id
            AND a.entity_type='review_snapshot' AND a.action='review_snapshot.created'))`);
    }
  },
  {
    version: '202611_v2_26_cleanup_and_legacy_claims',
    apply(db) {
      runTransaction(db, () => {
        for (const table of ['pending_asset_purges', 'deleted_attachment_files']) {
          for (const [column, definition] of [['attempts', 'INTEGER NOT NULL DEFAULT 0'],
            ['next_attempt_at', 'INTEGER NOT NULL DEFAULT 0'], ['last_error', "TEXT NOT NULL DEFAULT ''"]]) {
            if (!hasColumn(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
          }
          db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_due ON ${table}(next_attempt_at)`);
        }
        if (!hasColumn(db, 'work_order_attachments', 'legacy_claim_until')) {
          db.exec('ALTER TABLE work_order_attachments ADD COLUMN legacy_claim_until INTEGER');
        }
        db.exec('CREATE INDEX IF NOT EXISTS idx_attachment_path ON work_order_attachments(storage_path)');
      });
    }
  },
  {
    version: '202611_v2_27_legacy_verdict_history',
    apply(db) {
      if (!getTableSql(db, 'review_verdicts')) return;
      runTransaction(db, () => {
        // Do not pass through the former name-based UPDATE, even on a direct upgrade from an older release.
        db.exec(`DROP TRIGGER IF EXISTS supersede_legacy_verdict;
          DROP VIEW IF EXISTS current_review_verdicts; DROP VIEW IF EXISTS ranked_review_verdicts;
          CREATE VIEW current_review_verdicts AS SELECT * FROM (
            SELECT v.*, row_number() OVER (PARTITION BY project_id,snapshot_id,target_type,
              CASE WHEN target_type='project' THEN project_id ELSE target_id END,
              reviewer_id,CASE WHEN reviewer_id IS NULL THEN id END ORDER BY created_at DESC,rowid DESC) AS rn
            FROM review_verdicts v
            WHERE snapshot_id IS (SELECT s.id FROM review_snapshots s WHERE s.project_id=v.project_id AND s.status='active'
              ORDER BY s.activated_at DESC,s.created_at DESC LIMIT 1)
          ) WHERE rn=1`);
      });
    }
  },
  {
    version: '202611_v2_28_candidate_release_drafts',
    createsTables: ['review_release_drafts'],
    apply(db) {
      if (!getTableSql(db, 'review_snapshots')) return;
      runTransaction(db, () => {
        db.exec(`CREATE TABLE IF NOT EXISTS review_release_drafts (
          snapshot_id TEXT PRIMARY KEY REFERENCES review_snapshots(id) ON DELETE CASCADE,
          log_json TEXT NOT NULL, notify_members INTEGER NOT NULL);
          INSERT OR IGNORE INTO review_release_drafts
            SELECT s.id,l.value_json,EXISTS(SELECT 1 FROM notifications n WHERE n.project_id=s.project_id
              AND n.entity_id=s.id AND n.type='release_published')
            FROM review_snapshots s JOIN project_release_logs l ON l.project_id=s.project_id AND l.log_key=s.id
            WHERE s.status='candidate';
          DELETE FROM notifications WHERE type='release_published' AND entity_id IN (SELECT snapshot_id FROM review_release_drafts);
          DELETE FROM project_release_logs WHERE log_key IN (SELECT snapshot_id FROM review_release_drafts
            JOIN review_snapshots ON id=snapshot_id WHERE project_id=project_release_logs.project_id)`);
      });
    }
  },
  {
    version: '202611_v2_29_stable_work_order_assignee',
    apply(db) {
      runTransaction(db, () => {
        const member = `COALESCE(
          (SELECT id FROM project_members m WHERE m.project_id=work_orders.project_id AND m.id=work_orders.assignee),
          (SELECT id FROM project_members m WHERE m.project_id=work_orders.project_id AND m.username=work_orders.assignee),
          (SELECT min(id) FROM project_members m WHERE m.project_id=work_orders.project_id AND m.display_name=work_orders.assignee HAVING count(*)=1))`;
        if (!hasColumn(db, 'work_orders', 'assignee_member_id')) {
          db.exec('ALTER TABLE work_orders ADD COLUMN assignee_member_id TEXT');
          // Older orders have no dedicated assignment timestamp. updated_at can reflect a
          // later comment or status change and cannot prove when the assignee was selected.
          const orders = db.prepare(`SELECT w.id,w.project_id,w.assignee,count(m.id) AS candidates,
              min(m.id) AS member_id,julianday(min(m.created_at))<=julianday(w.created_at) AS already_joined
            FROM work_orders w LEFT JOIN project_members m ON m.project_id=w.project_id
              AND (m.id=w.assignee OR m.username=w.assignee OR m.display_name=w.assignee)
            WHERE w.assignee<>'' GROUP BY w.id`).all();
          const bind = db.prepare('UPDATE work_orders SET assignee_member_id=? WHERE id=?');
          for (const order of orders) {
            if (order.candidates === 1 && order.already_joined === 1) {
              bind.run(order.member_id, order.id);
              continue;
            }
            const reason = order.candidates === 0 ? 'no_matching_member' :
              order.candidates !== 1 ? 'ambiguous_assignee' : 'membership_at_assignment_unverified';
            logAudit(db, { actor: 'migration', projectId: String(order.project_id), action: 'work_order.assignee_backfill_skipped',
              entityType: 'work_order', entityId: String(order.id), payload: { assignee: order.assignee, reason } });
          }
        }
        db.exec(`CREATE TRIGGER IF NOT EXISTS bind_new_work_order_assignee AFTER INSERT ON work_orders
          BEGIN UPDATE work_orders SET assignee_member_id=${member} WHERE id=NEW.id; END;
          CREATE TRIGGER IF NOT EXISTS rebind_work_order_assignee AFTER UPDATE OF assignee,project_id ON work_orders
          WHEN NEW.assignee IS NOT OLD.assignee OR NEW.project_id IS NOT OLD.project_id
          BEGIN UPDATE work_orders SET assignee_member_id=${member} WHERE id=NEW.id; END`);
      });
    }
  },
  {
    version: '202611_v2_30_manual_cleanup',
    createsTables: ['manual_cleanup_items'],
    apply(db) { runTransaction(db, () => installManualCleanup(db)); }
  },
  {
    version: '202611_v2_31_restore_legacy_verdict_status',
    apply(db) {
      if (!getTableSql(db, 'review_verdicts')) return;
      db.exec(`UPDATE review_verdicts AS v SET handling_status=CASE
        WHEN work_order_id IS NOT NULL OR EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_id=v.id AND a.project_id=v.project_id
          AND a.entity_type='review_verdict' AND a.action='review_verdict.converted') THEN 'converted'
        WHEN EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_id=v.id AND a.project_id=v.project_id
          AND a.entity_type='review_verdict' AND a.action='review_verdict.handled') THEN 'handled'
        ELSE 'unhandled' END WHERE reviewer_id IS NULL AND handling_status='superseded'`);
    }
  },
  {
    version: '202611_v2_32_ui_library_page_columns',
    apply(db) {
      if (!getTableSql(db, 'pages')) return;
      if (!hasColumn(db, 'pages', 'ui_library_version')) {
        db.exec('ALTER TABLE pages ADD COLUMN ui_library_version INTEGER NOT NULL DEFAULT 0');
      }
      if (!hasColumn(db, 'pages', 'ui_components_json')) {
        db.exec("ALTER TABLE pages ADD COLUMN ui_components_json TEXT NOT NULL DEFAULT '[]'");
      }
      // content hash → library version it was built with (last few contents), so re-saving or
      // restoring an older draft keeps the version that content was actually made with.
      if (getTableSql(db, 'ui_libraries')) {
        if (!hasColumn(db, 'ui_libraries', 'base_js')) db.exec("ALTER TABLE ui_libraries ADD COLUMN base_js TEXT NOT NULL DEFAULT ''");
        if (!hasColumn(db, 'ui_libraries', 'meta_json')) db.exec("ALTER TABLE ui_libraries ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'");
      }
      if (!hasColumn(db, 'pages', 'ui_library_usage_json')) {
        db.exec("ALTER TABLE pages ADD COLUMN ui_library_usage_json TEXT NOT NULL DEFAULT '{}'");
      }
    }
  },
  {
    version: '202611_v218_dev_token_issuer',
    apply(db) {
      if (!getTableSql(db, 'dev_tokens')) return;
      for (const column of ['issued_by_user_id', 'issued_by_role']) {
        if (!hasColumn(db, 'dev_tokens', column)) db.exec(`ALTER TABLE dev_tokens ADD COLUMN ${column} TEXT`);
      }
    }
  },
  {
    version: '202611_device_pairing_reviews',
    createsTables: ['device_pairing_reviews'],
    apply(db) {
      if (!getTableSql(db, 'device_pairing_requests')) return;
      if (!hasColumn(db, 'device_pairing_requests', 'ip_summary')) {
        db.exec('ALTER TABLE device_pairing_requests ADD COLUMN ip_summary TEXT');
      }
      if (!hasColumn(db, 'device_pairing_requests', 'next_poll_at')) {
        db.exec('ALTER TABLE device_pairing_requests ADD COLUMN next_poll_at INTEGER NOT NULL DEFAULT 0');
      }
      db.exec(`CREATE TABLE IF NOT EXISTS device_pairing_reviews (
        token_hash TEXT PRIMARY KEY,
        pair_id TEXT NOT NULL REFERENCES device_pairing_requests(pair_id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        scope_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_device_reviews_pair ON device_pairing_reviews(pair_id);`);
    }
  },
  {
    // v2.18.1: remember what was created while the workbench ran with auth turned off, so turning
    // auth on can retire those credentials and flag those accounts for review.
    version: '202611_v2181_auth_off_marks',
    apply(db) {
      for (const [table, column] of [['dev_tokens', 'issued_auth_off'], ['device_credentials', 'issued_auth_off'], ['users', 'created_auth_off']] as const) {
        if (getTableSql(db, table) && !hasColumn(db, table, column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
        }
      }
    }
  },
  {
    version: '202611_r1_trash_batches',
    apply(db) {
      runTransaction(db, () => {
        for (const table of ['requirements', 'pages']) {
          if (!hasColumn(db, table, 'deletion_batch')) db.exec(`ALTER TABLE ${table} ADD COLUMN deletion_batch TEXT`);
        }
        // Older databases recorded only timestamps. Preserve their existing restore groups.
        db.exec(`UPDATE requirements SET deletion_batch='legacy-req:' || id WHERE deleted_at IS NOT NULL AND deletion_batch IS NULL;
          UPDATE pages SET deletion_batch=COALESCE((SELECT r.deletion_batch FROM requirements r
            WHERE r.id=pages.requirement_id AND r.deleted_at=pages.deleted_at),'legacy-page:' || id)
            WHERE deleted_at IS NOT NULL AND deletion_batch IS NULL;`);
      });
    }
  },
  {
    // v2.19: endpoint business profile fields (positioning, target users, supported features, navigation notes)
    version: '202611_v219_endpoint_profile_fields',
    apply(db) {
      if (!getTableSql(db, 'endpoints')) return;
      const cols: Array<[string, string]> = [
        ['description', "TEXT NOT NULL DEFAULT ''"],
        ['target_users_json', "TEXT NOT NULL DEFAULT '[]'"],
        ['supported_features', "TEXT NOT NULL DEFAULT ''"],
        ['navigation_notes', "TEXT NOT NULL DEFAULT ''"],
      ];
      for (const [column, def] of cols) {
        if (!hasColumn(db, 'endpoints', column)) {
          db.exec(`ALTER TABLE endpoints ADD COLUMN ${column} ${def}`);
        }
      }
    }
  },
  {
    version: '202611_rule_first_public_version',
    apply(db) {
      if (!getTableSql(db, 'knowledge_rules') || hasColumn(db, 'knowledge_rules', 'first_public_version')) return;
      db.exec('ALTER TABLE knowledge_rules ADD COLUMN first_public_version INTEGER DEFAULT 1');
    }
  },
  {
    version: '202611_outcome_follow_up_orders',
    createsTables: ['requirement_outcome_followups'],
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS requirement_outcome_followups (
        requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
        outcome_revision INTEGER NOT NULL,
        work_order_id TEXT NOT NULL UNIQUE REFERENCES work_orders(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        PRIMARY KEY(requirement_id,outcome_revision)
      )`);
    }
  },
  {
    version: '202611_requirement_outcomes',
    createsTables: ['requirement_outcomes'],
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS requirement_outcomes (
        requirement_id TEXT PRIMARY KEY REFERENCES requirements(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        expectation TEXT NOT NULL,
        observe_on TEXT NOT NULL,
        actual TEXT,
        evidence_url TEXT,
        decision TEXT CHECK(decision IN ('continue','adjust','stop')),
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL
      )`);
    }
  },
  {
    version: '202611_confirmed_version_rollouts',
    createsTables: ['version_rollouts', 'version_rollout_requests'],
    apply(db) {
      if (!hasColumn(db, 'project_versions', 'unverified_launch_date')) db.exec('ALTER TABLE project_versions ADD COLUMN unverified_launch_date TEXT');
      db.exec(`CREATE TABLE IF NOT EXISTS version_rollouts (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
        fingerprint TEXT NOT NULL, released_at TEXT NOT NULL, local_date TEXT NOT NULL,
        coverage TEXT NOT NULL, evidence TEXT NOT NULL, requirements_json TEXT NOT NULL,
        recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL,
        UNIQUE(version_id,fingerprint)
      ); CREATE TABLE IF NOT EXISTS version_rollout_requests (
        version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE, request_id TEXT NOT NULL,
        rollout_id TEXT NOT NULL REFERENCES version_rollouts(id) ON DELETE CASCADE, PRIMARY KEY(version_id,request_id)
      )`);
    }
  },
  {
    version: '202611_research_requirement_decisions',
    createsTables: ['research_requirement_decisions'],
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS research_requirement_decisions (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        work_order_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
        requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
        order_title TEXT NOT NULL, scope_json TEXT NOT NULL, report_json TEXT NOT NULL,
        decided_at TEXT NOT NULL, decided_by TEXT NOT NULL, PRIMARY KEY(work_order_id, receipt_id)
      );
      CREATE INDEX IF NOT EXISTS idx_research_decisions_requirement ON research_requirement_decisions(requirement_id)`);
    }
  },
  {
    version: '202611_research_decision_intent',
    apply(db) {
      if (!hasColumn(db, 'research_requirement_decisions', 'intent')) db.exec('ALTER TABLE research_requirement_decisions ADD COLUMN intent TEXT');
    }
  },
  {
    version: '202611_project_observation_time_zones',
    apply(db) {
      if (getTableSql(db, 'projects') && !hasColumn(db, 'projects', 'time_zone')) {
        db.exec("ALTER TABLE projects ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'UTC'");
      }
      if (getTableSql(db, 'requirement_outcomes') && !hasColumn(db, 'requirement_outcomes', 'time_zone')) {
        db.exec("ALTER TABLE requirement_outcomes ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'UTC'");
      }
    }
  },
  {
    version: '202611_observation_round_history',
    createsTables: ['outcome_result_history', 'imported_outcome_sources'],
    apply(db) {
      if (!hasColumn(db, 'requirement_outcomes', 'round')) {
        db.exec('ALTER TABLE requirement_outcomes ADD COLUMN round INTEGER NOT NULL DEFAULT 1');
      }
      db.exec(`CREATE TABLE IF NOT EXISTS outcome_result_history (
        requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL, round INTEGER NOT NULL, expectation TEXT NOT NULL, observe_on TEXT NOT NULL,
        time_zone TEXT NOT NULL, actual TEXT NOT NULL, evidence_url TEXT NOT NULL, decision TEXT NOT NULL,
        recorded_at TEXT NOT NULL, recorded_by TEXT NOT NULL, PRIMARY KEY(requirement_id,revision)
      );
      CREATE TABLE IF NOT EXISTS imported_outcome_sources (
        requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE, revision INTEGER NOT NULL,
        source_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(requirement_id,revision,source_id)
      );`);
    }
  },
];
