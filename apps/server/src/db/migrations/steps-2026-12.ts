import type { DatabaseSync } from 'node:sqlite';
import { ensurePageSpecRevisionsAndFts } from '../page-storage-index.js';
import { ensureFlowVersionNumbers } from '../flow-version-numbers.js';
import { ATOMIC_PROTOTYPE_TABLES_DDL, ATOMIC_PROTOTYPE_TRIGGERS_DDL } from '../schema/atomic-prototype.js';
import { hasColumn, getTableSql, type SchemaMigrationStep } from './helpers.js';

const SECURE_DELETE = ['OFF', 'ON', 'FAST'] as const;

/**
 * Creates each trigger only when its table exists, so a partial legacy database (one without a
 * milestones table, say) still upgrades. initSchema creates every base table before migrations run,
 * so a complete database always gets every trigger.
 */
function execTriggersOnExistingTables(db: DatabaseSync, ddl: string): void {
  for (const statement of ddl.split(/(?=CREATE TRIGGER)/)) {
    const target = /\b(?:BEFORE|AFTER|INSTEAD OF)\s+(?:INSERT|DELETE|UPDATE(?:\s+OF\s+[\w\s,]+?)?)\s+ON\s+(\w+)/i.exec(statement)?.[1];
    if (!target) continue;
    if (getTableSql(db, target)) db.exec(statement);
  }
}

/** Whether an older backup database still holds a full guest link token in the retired share_token column. */
export function holdsPlainGuestTokens(db: DatabaseSync): boolean {
  if (!hasColumn(db, 'guest_links', 'share_token')) return false;
  return Boolean(db.prepare('SELECT 1 FROM guest_links WHERE share_token IS NOT NULL LIMIT 1').get());
}

/** Upgrade steps, December 2026. Never edit a shipped step: its checksum is its version plus this exact source. */
export const STEPS_2026_12: SchemaMigrationStep[] = [
  {
    version: '202612_outcome_release_evidence',
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS outcome_measurements (
        requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL, evidence_json TEXT NOT NULL, PRIMARY KEY(requirement_id,revision)
      )`);
    }
  },
  {
    version: '202612_project_intake',
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS project_intake (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        owner TEXT NOT NULL, source TEXT NOT NULL, quote TEXT NOT NULL, created_at TEXT NOT NULL,
        kind TEXT, target TEXT, audience TEXT, action TEXT, UNIQUE(project_id,owner,source,quote)
      );
      CREATE INDEX IF NOT EXISTS project_intake_target ON project_intake(project_id,kind,target);`);
    }
  },
  {
    version: '202612_project_intake_history',
    apply(db) {
      if (!hasColumn(db, 'project_intake', 'create_intent')) {
        db.exec('ALTER TABLE project_intake ADD COLUMN create_intent TEXT');
      }
      db.exec(`CREATE TABLE IF NOT EXISTS project_intake_recoveries (
          entry_id TEXT NOT NULL REFERENCES project_intake(id) ON DELETE CASCADE, kind TEXT NOT NULL, target TEXT NOT NULL,
          audience TEXT NOT NULL, previous_action TEXT NOT NULL, restored_by TEXT NOT NULL, restored_at TEXT NOT NULL)`);
    }
  },
  {
    version: '202612_step_delegation_time',
    apply(db) {
      if (getTableSql(db, 'work_order_delegations') && !hasColumn(db, 'work_order_delegations', 'assigned_at')) {
        db.exec('ALTER TABLE work_order_delegations ADD COLUMN assigned_at TEXT');
      }
    }
  },
  {
    version: '202612_decision_first_progress',
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS decision_first_progress(
        decision_id TEXT PRIMARY KEY REFERENCES work_order_decisions(id) ON DELETE CASCADE,
        event TEXT NOT NULL, visibility TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS decision_progress_tracking(started_at TEXT NOT NULL);
      INSERT INTO decision_progress_tracking SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE NOT EXISTS(SELECT 1 FROM decision_progress_tracking);`);
    }
  },
  {
    version: '202612_rollout_observation_links',
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS rollout_observation_links(
        rollout_id TEXT NOT NULL REFERENCES version_rollouts(id) ON DELETE CASCADE,
        requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
        round INTEGER CHECK(round > 0), recorded_at TEXT NOT NULL, recorded_by TEXT NOT NULL,
        PRIMARY KEY(rollout_id,requirement_id)
      )`);
    }
  },
  {
    version: '202612_v1_2_2_requirement_flows',
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS requirement_flows (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
          endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_req_flows_req ON requirement_flows(project_id, requirement_id, endpoint_id, sort_order);

        CREATE TABLE IF NOT EXISTS requirement_flow_nodes (
          id TEXT PRIMARY KEY,
          flow_id TEXT NOT NULL REFERENCES requirement_flows(id) ON DELETE CASCADE,
          page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE RESTRICT,
          parent_node_id TEXT REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
          node_role TEXT NOT NULL DEFAULT 'reused' CHECK(node_role IN ('new', 'modified', 'reused')),
          trigger_label TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_req_flow_nodes_flow ON requirement_flow_nodes(flow_id, sort_order);
        CREATE INDEX IF NOT EXISTS idx_req_flow_nodes_page ON requirement_flow_nodes(page_id);
      `);
    }
  },
  {
    version: '202612_v1_2_3_project_flows',
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS project_flows (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
          code TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_flows_proj ON project_flows(project_id, endpoint_id, sort_order);
      `);
      if (!hasColumn(db, 'requirement_flows', 'project_flow_id')) {
        db.exec(
          'ALTER TABLE requirement_flows ADD COLUMN project_flow_id TEXT REFERENCES project_flows(id) ON DELETE SET NULL'
        );
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_req_flows_pf ON requirement_flows(project_flow_id)');
    }
  },
  {
    version: '202612_v1_2_4_flow_upgrade_requests',
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS flow_node_upgrade_requests (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL, input_hash TEXT NOT NULL, source_requirement_id TEXT NOT NULL,
        page_id TEXT NOT NULL, code TEXT NOT NULL, version_num INTEGER NOT NULL,
        PRIMARY KEY(project_id,request_id)
      )`);
    }
  },
  {
    version: '202612_v1_2_5_flow_review_status',
    apply(db) {
      if (!hasColumn(db, 'requirement_flows', 'review_status')) {
        db.exec("ALTER TABLE requirement_flows ADD COLUMN review_status TEXT NOT NULL DEFAULT 'ready'");
      }
    }
  },
  {
    version: '202612_v1_2_7_endpoint_menu_paths',
    apply(db) {
      if (!hasColumn(db, 'endpoints', 'menu_paths_json')) {
        db.exec("ALTER TABLE endpoints ADD COLUMN menu_paths_json TEXT NOT NULL DEFAULT '[]'");
      }
    }
  },
  {
    version: '202612_v1_2_10_flow_node_target_flow',
    apply(db) {
      if (!hasColumn(db, 'requirement_flow_nodes', 'target_flow_id')) {
        db.exec('ALTER TABLE requirement_flow_nodes ADD COLUMN target_flow_id TEXT');
      }
    }
  },
  {
    version: '202612_v1_2_11_page_spec_revisions_and_fts',
    apply(db) {
      ensurePageSpecRevisionsAndFts(db);
    }
  },
  {
    // New installs created project_flows with review_status; upgraded ones never received it.
    version: '202612_v1_2_12_project_flow_review_status',
    apply(db) {
      if (!hasColumn(db, 'project_flows', 'review_status')) {
        db.exec("ALTER TABLE project_flows ADD COLUMN review_status TEXT NOT NULL DEFAULT 'ready'");
      }
    }
  },
  {
    version: '202612_v1_2_13_flow_version_numbers',
    apply(db) {
      ensureFlowVersionNumbers(db);
    }
  },
  {
    // Re-runs the numbering for databases that ran the first definition: fills any row it missed
    // and installs the bounded trigger. A later change to flow-version-numbers.ts needs a new step.
    version: '202612_v1_2_13_flow_version_numbers_bounded',
    apply(db) {
      ensureFlowVersionNumbers(db);
    }
  },
  {
    version: '202612_v1_2_14_flow_canvas_2',
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS requirement_flow_edges (
          id TEXT PRIMARY KEY,
          flow_id TEXT NOT NULL REFERENCES requirement_flows(id) ON DELETE CASCADE,
          source_node_id TEXT NOT NULL REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
          target_node_id TEXT NOT NULL REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
          edge_type TEXT NOT NULL DEFAULT 'main' CHECK (edge_type IN ('main', 'branch', 'merge', 'loop_back')),
          condition_label TEXT NOT NULL DEFAULT '',
          trigger_label TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_req_flow_edges_flow ON requirement_flow_edges(flow_id);
      `);
      if (!hasColumn(db, 'requirement_flow_nodes', 'lane_id')) {
        db.exec('ALTER TABLE requirement_flow_nodes ADD COLUMN lane_id TEXT');
      }
      if (!hasColumn(db, 'requirement_flow_nodes', 'lane_label')) {
        db.exec('ALTER TABLE requirement_flow_nodes ADD COLUMN lane_label TEXT');
      }
      if (!hasColumn(db, 'requirement_flow_nodes', 'pos_x')) {
        db.exec('ALTER TABLE requirement_flow_nodes ADD COLUMN pos_x REAL');
      }
      if (!hasColumn(db, 'requirement_flow_nodes', 'pos_y')) {
        db.exec('ALTER TABLE requirement_flow_nodes ADD COLUMN pos_y REAL');
      }
      if (!hasColumn(db, 'requirement_flow_nodes', 'is_terminal')) {
        db.exec('ALTER TABLE requirement_flow_nodes ADD COLUMN is_terminal INTEGER NOT NULL DEFAULT 0');
      }
      if (!hasColumn(db, 'requirement_flows', 'layout_direction')) {
        db.exec("ALTER TABLE requirement_flows ADD COLUMN layout_direction TEXT NOT NULL DEFAULT 'horizontal'");
      }
    }
  },
  {
    version: '202612_v1_2_15_flow_entry_decision_nodes',
    apply(db) {
      const cols = db.prepare('PRAGMA table_info(requirement_flow_nodes)').all() as Array<{
        name: string;
        notnull: number;
      }>;
      if (cols.length === 0) return;
      const pageIdCol = cols.find(c => c.name === 'page_id');
      const hasNodeKind = hasColumn(db, 'requirement_flow_nodes', 'node_kind');
      const hasNodeLabel = hasColumn(db, 'requirement_flow_nodes', 'node_label');

      if (pageIdCol && Number(pageIdCol.notnull) === 1) {
        const fkRow = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
        const fkWasOn = Boolean(fkRow?.foreign_keys);
        if (fkWasOn) db.exec('PRAGMA foreign_keys = OFF');
        try {
          db.exec('BEGIN IMMEDIATE');
          try {
            db.exec(`
              CREATE TABLE requirement_flow_nodes_v1215 (
                id TEXT PRIMARY KEY,
                flow_id TEXT NOT NULL REFERENCES requirement_flows(id) ON DELETE CASCADE,
                page_id TEXT REFERENCES pages(id) ON DELETE RESTRICT,
                parent_node_id TEXT REFERENCES requirement_flow_nodes(id) ON DELETE CASCADE,
                node_kind TEXT NOT NULL DEFAULT 'page' CHECK (node_kind IN ('page', 'entry', 'decision')),
                node_label TEXT NOT NULL DEFAULT '',
                node_role TEXT NOT NULL DEFAULT 'reused' CHECK(node_role IN ('new', 'modified', 'reused')),
                trigger_label TEXT NOT NULL DEFAULT '',
                target_flow_id TEXT,
                lane_id TEXT,
                lane_label TEXT,
                pos_x REAL,
                pos_y REAL,
                is_terminal INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
              );
              INSERT INTO requirement_flow_nodes_v1215 (
                id, flow_id, page_id, parent_node_id, node_kind, node_label,
                node_role, trigger_label, target_flow_id, lane_id, lane_label,
                pos_x, pos_y, is_terminal, sort_order, created_at, updated_at
              )
              SELECT
                id, flow_id, page_id, parent_node_id,
                ${hasNodeKind ? "COALESCE(node_kind, 'page')" : "'page'"},
                ${hasNodeLabel ? "COALESCE(node_label, '')" : "''"},
                node_role, trigger_label, target_flow_id, lane_id, lane_label,
                pos_x, pos_y, COALESCE(is_terminal, 0), sort_order, created_at, updated_at
              FROM requirement_flow_nodes;
              DROP TABLE requirement_flow_nodes;
              ALTER TABLE requirement_flow_nodes_v1215 RENAME TO requirement_flow_nodes;
              CREATE INDEX IF NOT EXISTS idx_req_flow_nodes_flow ON requirement_flow_nodes(flow_id, sort_order);
              CREATE INDEX IF NOT EXISTS idx_req_flow_nodes_page ON requirement_flow_nodes(page_id);
            `);
            db.exec('COMMIT');
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
        } finally {
          if (fkWasOn) db.exec('PRAGMA foreign_keys = ON');
        }
      } else {
        if (!hasNodeKind) {
          db.exec("ALTER TABLE requirement_flow_nodes ADD COLUMN node_kind TEXT NOT NULL DEFAULT 'page' CHECK (node_kind IN ('page', 'entry', 'decision'))");
        }
        if (!hasNodeLabel) {
          db.exec("ALTER TABLE requirement_flow_nodes ADD COLUMN node_label TEXT NOT NULL DEFAULT ''");
        }
      }
    }
  },
  {
    // A v2.7.1 upgrade interrupted between adding change_note and copying reason left notes only in
    // reason. Fill them in so change_note is the one source; safe to run again (only fills gaps).
    version: '202612_v1_2_26_rule_version_change_note_backfill',
    apply(db) {
      if (!hasColumn(db, 'rule_versions', 'change_note') || !hasColumn(db, 'rule_versions', 'reason')) return;
      db.exec("UPDATE rule_versions SET change_note = reason WHERE change_note = '' AND reason != ''");
    }
  },
  {
    version: '202612_v1_2_31_ui_library_archives',
    apply(db) {
      db.exec(`
        -- 37. ui_library_archives (a deleted endpoint's whole UI library, kept 90 days; ADR-025)
        -- No reference to the endpoint: the archive outlives it. It goes with the project.
        CREATE TABLE IF NOT EXISTS ui_library_archives (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          endpoint_id TEXT NOT NULL,
          endpoint_code TEXT NOT NULL,
          endpoint_name TEXT NOT NULL,
          published_version INTEGER NOT NULL DEFAULT 0,
          item_count INTEGER NOT NULL DEFAULT 0,
          gap_count INTEGER NOT NULL DEFAULT 0,
          payload_gz BLOB NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          deleted_by TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ui_library_archives_project ON ui_library_archives(project_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_ui_library_archives_expiry ON ui_library_archives(expires_at);
      `);
    }
  },
  {
    version: '202612_v1_2_33_drop_guest_link_share_token',
    apply(db) {
      const previous = Number((db.prepare('PRAGMA secure_delete').get() as { secure_delete: number }).secure_delete);
      db.exec('PRAGMA secure_delete = ON');
      try {
        if (getTableSql(db, 'guest_links') && hasColumn(db, 'guest_links', 'share_token')) {
          db.exec('ALTER TABLE guest_links DROP COLUMN share_token');
        }
        // Always rebuild every page before recording completion so even a retry after a crash
        // between DROP COLUMN and VACUUM leaves zero physical plaintext remnants.
        db.exec('VACUUM');
      } finally {
        db.exec(`PRAGMA secure_delete = ${SECURE_DELETE[previous] ?? 'OFF'}`);
      }
      if (getTableSql(db, 'persim_meta')) {
        db.prepare("DELETE FROM persim_meta WHERE key = 'guest_token_checkpoint_pending'").run();
      }
      const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy?: number } | undefined;
      if (Number(row?.busy ?? 0) !== 0) {
        throw new Error('guest_links.share_token 已删除，但 WAL 检查点被只读事务占用，将在释放后重试');
      }
    }
  },
  {
    version: '202612_v1_2_33_annotation_review_source',
    apply(db) {
      if (getTableSql(db, 'annotations') && !hasColumn(db, 'annotations', 'review_source')) {
        db.exec("ALTER TABLE annotations ADD COLUMN review_source TEXT NOT NULL DEFAULT ''");
      }
      if (getTableSql(db, 'annotations') && !hasColumn(db, 'annotations', 'snapshot_id')) {
        db.exec('ALTER TABLE annotations ADD COLUMN snapshot_id TEXT');
      }
    }
  },
  {
    // Separate version so any DB that ran an earlier pre-VACUUM build of
    // 202612_v1_2_33_drop_guest_link_share_token still compacts freelist pages and checkpoints cleanly.
    version: '202612_v1_2_33_compact_dropped_guest_tokens',
    apply(db) {
      const previous = Number((db.prepare('PRAGMA secure_delete').get() as { secure_delete: number }).secure_delete);
      db.exec('PRAGMA secure_delete = ON');
      try {
        db.exec('VACUUM');
      } finally {
        db.exec(`PRAGMA secure_delete = ${SECURE_DELETE[previous] ?? 'OFF'}`);
      }
      const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy?: number } | undefined;
      if (Number(row?.busy ?? 0) !== 0) {
        throw new Error('WAL 检查点被只读事务占用，将在释放后重试压缩清理');
      }
    }
  },
  {
    version: '202612_v1_2_37_project_flow_status',
    apply(db) {
      if (getTableSql(db, 'project_flows') && !hasColumn(db, 'project_flows', 'status')) {
        db.exec("ALTER TABLE project_flows ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
      }
    }
  },
  {
    version: '202612_v1_3_0_atomic_prototype_v2',
    apply(db) {
      const addColumnIfMissing = (table: string, column: string, definition: string) => {
        if (getTableSql(db, table) && !hasColumn(db, table, column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      };
      addColumnIfMissing('projects', 'prototype_mode', "TEXT NOT NULL DEFAULT 'legacy' CHECK (prototype_mode IN ('legacy','shadow','atomic'))");
      addColumnIfMissing('projects', 'prototype_epoch', 'INTEGER NOT NULL DEFAULT 1');
      addColumnIfMissing('endpoints', 'shell_profile_json', "TEXT NOT NULL DEFAULT '{}'");
      addColumnIfMissing('milestones', 'package_id', 'TEXT REFERENCES page_packages(id)');
      addColumnIfMissing('requirement_flow_nodes', 'view_key', "TEXT NOT NULL DEFAULT ''");
      addColumnIfMissing('page_flow_rules', 'target_view_key', "TEXT NOT NULL DEFAULT ''");
      addColumnIfMissing('annotations', 'view_key', "TEXT NOT NULL DEFAULT ''");
      addColumnIfMissing('annotations', 'anchor_v2', "TEXT NOT NULL DEFAULT ''");
      addColumnIfMissing('annotations', 'remap_status', "TEXT NOT NULL DEFAULT '' CHECK (remap_status IN ('','mapped','page_level','unmapped'))");
      db.exec(ATOMIC_PROTOTYPE_TABLES_DDL);
      execTriggersOnExistingTables(db, ATOMIC_PROTOTYPE_TRIGGERS_DDL);
    }
  },
  {
    // Audit 2026-12-08: project-scoped tables read by project_id, and the page / flow relationship
    // columns that lookups and ON DELETE cascades walk, had no index starting with that column.
    version: '202612_v1_3_4_audit_indexes',
    apply(db) {
      for (const [table, column] of AUDIT_INDEXED_COLUMNS) {
        if (getTableSql(db, table) && hasColumn(db, table, column)) {
          db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_${column} ON ${table}(${column})`);
        }
      }
    }
  },
  {
    // Activating a candidate used to json_set the frozen diff columns. What activation adds now has
    // its own column, and a trigger refuses any change to a snapshot's frozen diff.
    version: '202612_v1_3_5_snapshot_activation_exclusions',
    apply(db) {
      if (!getTableSql(db, 'review_snapshots')) return;
      if (!hasColumn(db, 'review_snapshots', 'activation_excluded_json')) {
        db.exec('ALTER TABLE review_snapshots ADD COLUMN activation_excluded_json TEXT');
      }
      db.exec(`CREATE TRIGGER IF NOT EXISTS review_snapshot_frozen_diff
        BEFORE UPDATE OF diff_summary_json, list_diff_json ON review_snapshots
        WHEN NEW.diff_summary_json IS NOT OLD.diff_summary_json
          OR (OLD.list_diff_json IS NOT NULL AND NEW.list_diff_json IS NOT NULL AND NEW.list_diff_json IS NOT OLD.list_diff_json)
        BEGIN SELECT RAISE(ABORT, 'review snapshot diff is frozen'); END`);
    }
  },
  {
    // v1_3_5 let a frozen list diff be set to NULL and then refilled with anything. Only a list diff
    // that was never computed (NULL) may be filled, once; after that it is frozen like the summary.
    version: '202612_v1_3_6_snapshot_list_diff_frozen',
    apply(db) {
      if (!getTableSql(db, 'review_snapshots')) return;
      db.exec('DROP TRIGGER IF EXISTS review_snapshot_frozen_diff');
      db.exec(`CREATE TRIGGER review_snapshot_frozen_diff
        BEFORE UPDATE OF diff_summary_json, list_diff_json ON review_snapshots
        WHEN NEW.diff_summary_json IS NOT OLD.diff_summary_json
          OR (OLD.list_diff_json IS NOT NULL AND NEW.list_diff_json IS NOT OLD.list_diff_json)
        BEGIN SELECT RAISE(ABORT, 'review snapshot diff is frozen'); END`);
    }
  },
];

/** [table, column] pairs given a single-column index by 202612_v1_3_4_audit_indexes. */
export const AUDIT_INDEXED_COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ['knowledge_rules', 'project_id'],
  ['oauth_codes', 'project_id'],
  ['page_spec_revisions', 'project_id'],
  ['project_trash_views', 'project_id'],
  ['release_log_publications', 'project_id'],
  ['research_requirement_decisions', 'project_id'],
  ['rule_case_evidence', 'project_id'],
  ['ui_library_gaps', 'project_id'],
  ['version_rollouts', 'project_id'],
  ['page_links', 'source_page_id'],
  ['page_links', 'target_page_id'],
  ['page_flow_rules', 'source_page_id'],
  ['page_flow_rules', 'target_page_id'],
  ['requirement_page_refs', 'page_id'],
  ['requirement_flows', 'requirement_id'],
  ['requirement_flow_nodes', 'parent_node_id'],
  ['requirement_flow_edges', 'source_node_id'],
  ['requirement_flow_edges', 'target_node_id'],
  ['work_orders', 'page_id'],
  ['dev_issues', 'page_id'],
  ['dev_issues', 'work_order_id'],
  ['milestones', 'package_id'],
  ['page_heads', 'draft_package_id'],
  ['page_heads', 'previous_package_id'],
];
