import { syncPageLinksForPage } from '../../modules/page-graph/flow-links.js';
import { runTransaction } from '../connection.js';
import { specKindToDimension } from '../project-specs.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { hasColumn, getTableSql, verifiedReviewIssuers, type SchemaMigrationStep } from './helpers.js';

/** Upgrade steps, November 2026, first half. Never edit a shipped step: its checksum is its version plus this exact source. */
export const STEPS_2026_11A: SchemaMigrationStep[] = [
  {
    version: '20261124_07_flexible_statuses',
    apply(db) {
      if (getTableSql(db, 'endpoints')) {
        if (!hasColumn(db, 'endpoints', 'viewport_width')) {
          db.exec('ALTER TABLE endpoints ADD COLUMN viewport_width INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'endpoints', 'viewport_height')) {
          db.exec('ALTER TABLE endpoints ADD COLUMN viewport_height INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'endpoints', 'device_frame')) {
          db.exec("ALTER TABLE endpoints ADD COLUMN device_frame TEXT NOT NULL DEFAULT 'auto'");
        }
      }

      const runTableRebuild = (sqlBlock: string) => {
        db.exec('PRAGMA foreign_keys = OFF');
        try {
          db.exec(`BEGIN;\n${sqlBlock}\nCOMMIT;`);
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        } finally {
          db.exec('PRAGMA foreign_keys = ON');
        }
      };

      const reqSql = getTableSql(db, 'requirements');
      if (reqSql && /CHECK\s*\(\s*(?:status|priority)\s+IN/i.test(reqSql)) {
        runTableRebuild(`
          CREATE TABLE requirements_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
            code TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'draft',
            priority TEXT NOT NULL DEFAULT 'p1',
            doc_mode TEXT NOT NULL DEFAULT 'prd',
            jtbd_json TEXT,
            summary TEXT NOT NULL DEFAULT '',
            confirmed_version INTEGER NOT NULL DEFAULT 0,
            confirmed_at TEXT,
            prd_score INTEGER,
            review_status TEXT NOT NULL DEFAULT 'ready',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, code)
          );
          INSERT INTO requirements_new (
            id, project_id, endpoint_id, code, title, status, priority, doc_mode,
            jtbd_json, summary, confirmed_version, confirmed_at, prd_score,
            review_status, created_at, updated_at
          )
          SELECT
            id, project_id, endpoint_id, code, title, status, priority,
            COALESCE(doc_mode, 'prd'), jtbd_json, summary, confirmed_version,
            confirmed_at, prd_score, COALESCE(review_status, 'ready'),
            created_at, updated_at
          FROM requirements;
          DROP TABLE requirements;
          ALTER TABLE requirements_new RENAME TO requirements;
          CREATE INDEX IF NOT EXISTS idx_requirements_project_id ON requirements(project_id);
          CREATE INDEX IF NOT EXISTS idx_requirements_endpoint_id ON requirements(endpoint_id);
          CREATE INDEX IF NOT EXISTS idx_requirements_status ON requirements(project_id, status);
          CREATE INDEX IF NOT EXISTS idx_requirements_updated_at ON requirements(updated_at DESC);
        `);
      }

      const verSql = getTableSql(db, 'project_versions');
      if (verSql && /CHECK\s*\(\s*status\s+IN/i.test(verSql)) {
        runTableRebuild(`
          CREATE TABLE project_versions_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            code TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'planning',
            notes TEXT NOT NULL DEFAULT '',
            planned_date TEXT,
            launched_date TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, code)
          );
          INSERT INTO project_versions_new (
            id, project_id, code, title, status, notes, planned_date,
            launched_date, sort_order, created_at, updated_at
          )
          SELECT
            id, project_id, code, title, status, COALESCE(notes, ''),
            planned_date, launched_date, COALESCE(sort_order, 0),
            created_at, updated_at
          FROM project_versions;
          DROP TABLE project_versions;
          ALTER TABLE project_versions_new RENAME TO project_versions;
          CREATE INDEX IF NOT EXISTS idx_project_versions_project ON project_versions(project_id, sort_order DESC, created_at DESC);
        `);
      }

      const woSql = getTableSql(db, 'work_orders');
      if (woSql && /CHECK\s*\(\s*priority\s+IN/i.test(woSql)) {
        runTableRebuild(`
          CREATE TABLE work_orders_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
            page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
            title TEXT NOT NULL,
            goal TEXT NOT NULL DEFAULT '',
            workflow_type TEXT NOT NULL DEFAULT 'product',
            brief TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'submitted', 'awaiting_review', 'rework', 'accepted', 'resolved', 'closed')),
            priority TEXT NOT NULL DEFAULT 'p1',
            assignee TEXT NOT NULL DEFAULT 'ai',
            created_by TEXT NOT NULL DEFAULT 'pm',
            pipeline_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO work_orders_new (
            id, project_id, requirement_id, page_id, title, goal, workflow_type,
            brief, description, status, priority, assignee, created_by,
            pipeline_json, created_at, updated_at
          )
          SELECT
            id, project_id, requirement_id, page_id, title, COALESCE(goal, ''),
            COALESCE(workflow_type, 'product'), COALESCE(brief, ''),
            COALESCE(description, ''), status, priority,
            COALESCE(assignee, 'ai'), COALESCE(created_by, 'pm'),
            COALESCE(pipeline_json, '{}'), created_at, updated_at
          FROM work_orders;
          DROP TABLE work_orders;
          ALTER TABLE work_orders_new RENAME TO work_orders;
          CREATE INDEX IF NOT EXISTS idx_work_orders_project_status ON work_orders(project_id, status);
          CREATE INDEX IF NOT EXISTS idx_work_orders_req ON work_orders(requirement_id);
          CREATE INDEX IF NOT EXISTS idx_work_orders_status_updated ON work_orders(status, updated_at DESC);
        `);
      }

      const epSql = getTableSql(db, 'endpoints');
      if (epSql && /CHECK\s*\(\s*kind\s+IN/i.test(epSql)) {
        runTableRebuild(`
          CREATE TABLE endpoints_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            code TEXT NOT NULL,
            name TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'mobile',
            logo_url TEXT,
            brand_color TEXT NOT NULL DEFAULT '#4F46E5',
            tech_stack TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
            template_id TEXT,
            code_prefix TEXT NOT NULL DEFAULT '',
            viewport_width INTEGER NOT NULL DEFAULT 0,
            viewport_height INTEGER NOT NULL DEFAULT 0,
            device_frame TEXT NOT NULL DEFAULT 'auto',
            created_at TEXT NOT NULL,
            UNIQUE(project_id, code)
          );
          INSERT INTO endpoints_new (
            id, project_id, code, name, kind, logo_url, brand_color, tech_stack,
            status, template_id, code_prefix, viewport_width, viewport_height,
            device_frame, created_at
          )
          SELECT
            id, project_id, code, name, kind, logo_url, brand_color,
            COALESCE(tech_stack, ''), status, template_id,
            COALESCE(code_prefix, ''), COALESCE(viewport_width, 0),
            COALESCE(viewport_height, 0), COALESCE(device_frame, 'auto'),
            created_at
          FROM endpoints;
          DROP TABLE endpoints;
          ALTER TABLE endpoints_new RENAME TO endpoints;
          CREATE INDEX IF NOT EXISTS idx_endpoints_project_id ON endpoints(project_id);
        `);
      }

      const protoTplSql = getTableSql(db, 'prototype_templates');
      if (protoTplSql && /CHECK\s*\(\s*endpoint_kind\s+IN/i.test(protoTplSql)) {
        runTableRebuild(`
          CREATE TABLE prototype_templates_new (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            industry TEXT NOT NULL DEFAULT 'general',
            endpoint_kind TEXT NOT NULL DEFAULT 'desktop',
            description TEXT NOT NULL DEFAULT '',
            design_tokens_json TEXT NOT NULL DEFAULT '{}',
            sop_rules TEXT NOT NULL DEFAULT '',
            skeleton_html TEXT NOT NULL DEFAULT '',
            is_builtin INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
          );
          INSERT INTO prototype_templates_new (
            id, slug, name, industry, endpoint_kind, description,
            design_tokens_json, sop_rules, skeleton_html, is_builtin, updated_at
          )
          SELECT
            id, slug, name, COALESCE(industry, 'general'), endpoint_kind,
            COALESCE(description, ''), COALESCE(design_tokens_json, '{}'),
            COALESCE(sop_rules, ''), COALESCE(skeleton_html, ''),
            COALESCE(is_builtin, 0), updated_at
          FROM prototype_templates;
          DROP TABLE prototype_templates;
          ALTER TABLE prototype_templates_new RENAME TO prototype_templates;
          CREATE INDEX IF NOT EXISTS idx_prototype_templates_kind ON prototype_templates(endpoint_kind, industry);
        `);
      }

      const pmSql = getTableSql(db, 'project_members');
      if (pmSql && /CHECK\s*\(\s*role\s+IN/i.test(pmSql)) {
        runTableRebuild(`
          CREATE TABLE project_members_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            username TEXT NOT NULL,
            display_name TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'customer',
            password_hash TEXT NOT NULL,
            can_view_prd INTEGER NOT NULL DEFAULT 1,
            can_download_prd INTEGER NOT NULL DEFAULT 0,
            scope_type TEXT NOT NULL DEFAULT 'project' CHECK(scope_type IN ('project','version','requirement')),
            scope_ids_json TEXT NOT NULL DEFAULT '[]',
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, username)
          );
          INSERT INTO project_members_new (
            id, project_id, username, display_name, role, password_hash,
            can_view_prd, can_download_prd, scope_type, scope_ids_json,
            enabled, created_at, updated_at
          )
          SELECT
            id, project_id, username, display_name, role, password_hash,
            can_view_prd, can_download_prd, COALESCE(scope_type, 'project'),
            COALESCE(scope_ids_json, '[]'), enabled, created_at, updated_at
          FROM project_members;
          DROP TABLE project_members;
          ALTER TABLE project_members_new RENAME TO project_members;
          CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);
        `);
      }

      const plSql = getTableSql(db, 'page_links');
      if (plSql && /CHECK\s*\(\s*link_type\s+IN/i.test(plSql)) {
        runTableRebuild(`
          CREATE TABLE page_links_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            source_page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
            target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
            target_canonical_key TEXT NOT NULL DEFAULT '',
            target_code TEXT NOT NULL DEFAULT '',
            trigger_label TEXT NOT NULL DEFAULT '',
            link_type TEXT NOT NULL DEFAULT 'same_end',
            origin TEXT NOT NULL DEFAULT 'auto_scan' CHECK(origin IN ('auto_scan','manual','ai_declared')),
            params_note TEXT NOT NULL DEFAULT '',
            requirement_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO page_links_new (
            id, project_id, source_page_id, target_page_id, target_canonical_key,
            target_code, trigger_label, link_type, origin, params_note,
            requirement_id, created_at, updated_at
          )
          SELECT
            id, project_id, source_page_id, target_page_id,
            COALESCE(target_canonical_key, ''), COALESCE(target_code, ''),
            COALESCE(trigger_label, ''), link_type, origin,
            COALESCE(params_note, ''), requirement_id, created_at, updated_at
          FROM page_links;
          DROP TABLE page_links;
          ALTER TABLE page_links_new RENAME TO page_links;
          CREATE INDEX IF NOT EXISTS idx_page_links_source ON page_links(project_id, source_page_id);
          CREATE INDEX IF NOT EXISTS idx_page_links_target ON page_links(project_id, target_page_id);
          CREATE INDEX IF NOT EXISTS idx_page_links_canonical ON page_links(project_id, target_canonical_key);
          CREATE INDEX IF NOT EXISTS idx_page_links_req ON page_links(project_id, requirement_id);
        `);
      }

      const issSql = getTableSql(db, 'dev_issues');
      if (issSql && /CHECK\s*\(\s*status\s+IN/i.test(issSql)) {
        runTableRebuild(`
          CREATE TABLE dev_issues_new (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
            contract_id TEXT REFERENCES api_contracts(id) ON DELETE SET NULL,
            page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
            work_order_id TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
            from_track TEXT NOT NULL DEFAULT 'frontend',
            to_track TEXT NOT NULL DEFAULT 'product',
            category TEXT NOT NULL DEFAULT 'clarification',
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            reply TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO dev_issues_new (
            id, project_id, requirement_id, contract_id, page_id, work_order_id,
            from_track, to_track, category, title, description, reply,
            status, created_at, updated_at
          )
          SELECT
            id, project_id, requirement_id, contract_id, page_id, work_order_id,
            COALESCE(from_track, 'frontend'), COALESCE(to_track, 'product'),
            COALESCE(category, 'clarification'), title,
            COALESCE(description, ''), COALESCE(reply, ''), status,
            created_at, updated_at
          FROM dev_issues;
          DROP TABLE dev_issues;
          ALTER TABLE dev_issues_new RENAME TO dev_issues;
          CREATE INDEX IF NOT EXISTS idx_dev_issues_project_status ON dev_issues(project_id, status);
          CREATE INDEX IF NOT EXISTS idx_dev_issues_req ON dev_issues(requirement_id);
          CREATE INDEX IF NOT EXISTS idx_dev_issues_status_created ON dev_issues(status, created_at DESC);
        `);
      }
    }
  },
  {
    version: '20261124_08_workbench_user_disable',
    apply(db) {
      if (!hasColumn(db, 'users', 'disabled_at')) {
        db.exec('ALTER TABLE users ADD COLUMN disabled_at TEXT');
      }
    }
  },
  {
    version: '20261124_09_workbench_totp_and_project_access',
    createsTables: ['workbench_user_projects'],
    apply(db) {
      if (!hasColumn(db, 'users', 'totp_secret')) db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT');
      if (!hasColumn(db, 'users', 'totp_enabled_at')) db.exec('ALTER TABLE users ADD COLUMN totp_enabled_at TEXT');
      db.exec(`
        CREATE TABLE IF NOT EXISTS workbench_user_projects (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, project_id)
        );
        CREATE INDEX IF NOT EXISTS idx_wup_project ON workbench_user_projects(project_id);
      `);
    }
  },
  {
    version: '20261124_10_ai_collab_governance',
    createsTables: ['custom_lint_guards', 'proposal_syntheses'],
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS custom_lint_guards (
          id TEXT PRIMARY KEY,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          scope TEXT NOT NULL DEFAULT 'global',
          code TEXT NOT NULL,
          title TEXT NOT NULL,
          target_type TEXT NOT NULL DEFAULT 'page_html',
          endpoint_kind TEXT NOT NULL DEFAULT 'all',
          match_mode TEXT NOT NULL DEFAULT 'forbidden_regex',
          pattern TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'error',
          fix_hint TEXT NOT NULL DEFAULT '',
          baseline_exempt_json TEXT NOT NULL DEFAULT '[]',
          linked_rule_id TEXT,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_custom_lint_guards_proj ON custom_lint_guards(project_id, enabled);

        CREATE TABLE IF NOT EXISTS proposal_syntheses (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          requirement_id TEXT REFERENCES requirements(id) ON DELETE CASCADE,
          work_order_id TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
          raw_prompt TEXT NOT NULL DEFAULT '',
          consensus_json TEXT NOT NULL DEFAULT '[]',
          adopted_advisor_json TEXT NOT NULL DEFAULT '[]',
          rejected_advisor_json TEXT NOT NULL DEFAULT '[]',
          disputes_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'pending_decision',
          decided_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_proposal_syntheses_req ON proposal_syntheses(requirement_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_proposal_syntheses_wo ON proposal_syntheses(work_order_id, created_at DESC);
      `);

      if (getTableSql(db, 'knowledge_rules') && !hasColumn(db, 'knowledge_rules', 'enforced_by_guard_id')) {
        db.exec('ALTER TABLE knowledge_rules ADD COLUMN enforced_by_guard_id TEXT');
      }

      if (getTableSql(db, 'requirements') && !hasColumn(db, 'requirements', 'risk_flags_json')) {
        db.exec("ALTER TABLE requirements ADD COLUMN risk_flags_json TEXT NOT NULL DEFAULT '[]'");
      }

      if (getTableSql(db, 'work_orders')) {
        if (!hasColumn(db, 'work_orders', 'model_persona')) {
          db.exec("ALTER TABLE work_orders ADD COLUMN model_persona TEXT NOT NULL DEFAULT 'auto'");
        }
        if (!hasColumn(db, 'work_orders', 'risk_flags_json')) {
          db.exec("ALTER TABLE work_orders ADD COLUMN risk_flags_json TEXT NOT NULL DEFAULT '[]'");
        }
        if (!hasColumn(db, 'work_orders', 'rework_count')) {
          db.exec('ALTER TABLE work_orders ADD COLUMN rework_count INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'work_orders', 'circuit_breaker_resolution')) {
          db.exec("ALTER TABLE work_orders ADD COLUMN circuit_breaker_resolution TEXT NOT NULL DEFAULT ''");
        }
        if (!hasColumn(db, 'work_orders', 'style_probe_mode')) {
          db.exec('ALTER TABLE work_orders ADD COLUMN style_probe_mode INTEGER NOT NULL DEFAULT 0');
        }
        if (!hasColumn(db, 'work_orders', 'selected_style_entry')) {
          db.exec("ALTER TABLE work_orders ADD COLUMN selected_style_entry TEXT NOT NULL DEFAULT ''");
        }
        if (!hasColumn(db, 'work_orders', 'human_delivery_json')) {
          db.exec("ALTER TABLE work_orders ADD COLUMN human_delivery_json TEXT NOT NULL DEFAULT ''");
        }
        if (!hasColumn(db, 'work_orders', 'sibling_checks_json')) {
          db.exec("ALTER TABLE work_orders ADD COLUMN sibling_checks_json TEXT NOT NULL DEFAULT '[]'");
        }
      }
    }
  },
  {
    // v2.7.14 (P1-7): requirements / pages go to a per-project trash instead of being hard-deleted.
    // Pages trashed together with their requirement share its deleted_at so restore brings them back.
    version: '202611_v2_7_14_requirement_page_trash',
    apply(db) {
      if (getTableSql(db, 'requirements') && !hasColumn(db, 'requirements', 'deleted_at')) {
        db.exec('ALTER TABLE requirements ADD COLUMN deleted_at TEXT');
      }
      if (getTableSql(db, 'pages') && !hasColumn(db, 'pages', 'deleted_at')) {
        db.exec('ALTER TABLE pages ADD COLUMN deleted_at TEXT');
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_requirements_project_deleted ON requirements(project_id, deleted_at);
        CREATE INDEX IF NOT EXISTS idx_pages_project_deleted ON pages(project_id, deleted_at);
      `);
    }
  },
  {
    version: '202611_v2_7_15_collab_multi_refs_and_prefix',
    apply(db) {
      if (getTableSql(db, 'projects') && !hasColumn(db, 'projects', 'requirement_code_prefix')) {
        db.exec("ALTER TABLE projects ADD COLUMN requirement_code_prefix TEXT NOT NULL DEFAULT ''");
      }
      if (getTableSql(db, 'requirements') && !hasColumn(db, 'requirements', 'endpoint_ids_json')) {
        db.exec("ALTER TABLE requirements ADD COLUMN endpoint_ids_json TEXT NOT NULL DEFAULT '[]'");
        const rows = db
          .prepare("SELECT id, endpoint_id FROM requirements WHERE endpoint_id IS NOT NULL AND endpoint_id != ''")
          .all() as Array<{ id: string; endpoint_id: string }>;
        const stmt = db.prepare('UPDATE requirements SET endpoint_ids_json = ? WHERE id = ?');
        for (const r of rows) {
          stmt.run(JSON.stringify([r.endpoint_id]), r.id);
        }
      }
      if (getTableSql(db, 'work_orders') && !hasColumn(db, 'work_orders', 'linked_requirement_ids_json')) {
        db.exec("ALTER TABLE work_orders ADD COLUMN linked_requirement_ids_json TEXT NOT NULL DEFAULT '[]'");
      }
      if (getTableSql(db, 'work_orders') && !hasColumn(db, 'work_orders', 'linked_page_ids_json')) {
        db.exec("ALTER TABLE work_orders ADD COLUMN linked_page_ids_json TEXT NOT NULL DEFAULT '[]'");
      }
    }
  },
  {
    version: '202611_v2_7_22_guest_link_share_token',
    apply(db) {
      if (getTableSql(db, 'guest_links') && !hasColumn(db, 'guest_links', 'share_token')) {
        db.exec('ALTER TABLE guest_links ADD COLUMN share_token TEXT');
      }
    }
  },
  {
    version: '202611_v2_7_26_requirement_pinned',
    apply(db) {
      if (getTableSql(db, 'requirements') && !hasColumn(db, 'requirements', 'pinned')) {
        db.exec('ALTER TABLE requirements ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
      }
    }
  },
  {
    version: '202611_v2_8_0_page_flow_rules',
    createsTables: ['page_flow_rules'],
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS page_flow_rules (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          requirement_id TEXT REFERENCES requirements(id) ON DELETE SET NULL,
          page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          entry_code TEXT NOT NULL DEFAULT '',
          scenario_name TEXT NOT NULL DEFAULT '主流程',
          source_type TEXT NOT NULL DEFAULT 'page' CHECK(source_type IN ('page', 'external')),
          source_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
          external_entry_type TEXT NOT NULL DEFAULT '',
          external_entry_label TEXT NOT NULL DEFAULT '',
          trigger_label TEXT NOT NULL DEFAULT '',
          condition_expr TEXT NOT NULL DEFAULT '',
          action_type TEXT NOT NULL DEFAULT 'forward' CHECK(action_type IN ('forward', 'return_to_source', 'toast_stay', 'stay_end')),
          target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
          target_entry_code TEXT NOT NULL DEFAULT '',
          feedback_text TEXT NOT NULL DEFAULT '',
          params_note TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_page_flow_rules_project ON page_flow_rules(project_id);
        CREATE INDEX IF NOT EXISTS idx_page_flow_rules_page ON page_flow_rules(page_id);
        CREATE INDEX IF NOT EXISTS idx_page_flow_rules_req ON page_flow_rules(requirement_id);
      `);
    }
  },
  {
    version: '202611_v2_9_0_work_order_attachments',
    createsTables: ['work_order_attachments'],
    apply(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS work_order_attachments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          work_order_id TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
          size_bytes INTEGER NOT NULL DEFAULT 0,
          storage_path TEXT NOT NULL,
          extracted_text TEXT NOT NULL DEFAULT '',
          is_image INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_wo_attachments_proj ON work_order_attachments(project_id);
        CREATE INDEX IF NOT EXISTS idx_wo_attachments_wo ON work_order_attachments(work_order_id);
      `);
    }
  },
  {
    version: '202611_v2_13_flow_and_mobile_structured',
    createsTables: ['page_notifications'],
    apply(db) {
      if (!hasColumn(db, 'page_flow_rules', 'parent_rule_id')) {
        db.exec('ALTER TABLE page_flow_rules ADD COLUMN parent_rule_id TEXT REFERENCES page_flow_rules(id) ON DELETE CASCADE');
      }
      if (!hasColumn(db, 'page_flow_rules', 'modal_entry_file')) {
        db.exec("ALTER TABLE page_flow_rules ADD COLUMN modal_entry_file TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'change_items_json')) {
        db.exec("ALTER TABLE pages ADD COLUMN change_items_json TEXT NOT NULL DEFAULT '[]'");
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS page_notifications (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          trigger_event TEXT NOT NULL DEFAULT '',
          channel TEXT NOT NULL DEFAULT 'in_app',
          title TEXT NOT NULL DEFAULT '',
          body_template TEXT NOT NULL DEFAULT '',
          target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_page_notifications_page ON page_notifications(page_id);
        CREATE INDEX IF NOT EXISTS idx_page_notifications_proj ON page_notifications(project_id);
      `);
    }
  },
  {
    version: '202611_v2_14_replace_project_specs',
    createsTables: ['project_standard_overrides', 'project_release_logs', 'project_api_docs'],
    apply(db) {
      runTransaction(db, () => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS project_standard_overrides (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            dimension TEXT NOT NULL DEFAULT 'language_fields',
            kind TEXT NOT NULL,
            key TEXT NOT NULL,
            label TEXT NOT NULL,
            value_json TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, kind, key)
          );
          CREATE INDEX IF NOT EXISTS idx_proj_std_overrides_proj_kind ON project_standard_overrides(project_id, kind);
          CREATE INDEX IF NOT EXISTS idx_proj_std_overrides_proj_dim ON project_standard_overrides(project_id, dimension);

          CREATE TABLE IF NOT EXISTS project_release_logs (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            log_key TEXT NOT NULL,
            label TEXT NOT NULL,
            value_json TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, log_key)
          );
          CREATE INDEX IF NOT EXISTS idx_proj_release_logs_proj ON project_release_logs(project_id, updated_at DESC);

          CREATE TABLE IF NOT EXISTS project_api_docs (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            doc_key TEXT NOT NULL,
            label TEXT NOT NULL,
            value_json TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(project_id, doc_key)
          );
          CREATE INDEX IF NOT EXISTS idx_proj_api_docs_proj ON project_api_docs(project_id, updated_at DESC);
        `);

        if (!getTableSql(db, 'project_specs')) return;
        const rows = db.prepare('SELECT * FROM project_specs').all();
        for (const row of rows) {
          const kind = String(row.kind);
          const release = kind === 'release_log';
          const doc = kind === 'api_doc';
          const table = release ? 'project_release_logs' : doc ? 'project_api_docs' : 'project_standard_overrides';
          const key = release ? 'log_key' : doc ? 'doc_key' : 'key';
          const fields = ['id', 'project_id', key, 'label', 'value_json', 'updated_at'];
          const values = [row.id, row.project_id, row.key, row.label, row.value_json, row.updated_at];
          if (!release && !doc) {
            fields.push('kind', 'dimension');
            values.push(kind, specKindToDimension(kind));
          }
          for (const other of ['project_release_logs', 'project_api_docs', 'project_standard_overrides']) {
            if (other !== table && db.prepare(`SELECT 1 FROM ${other} WHERE id = ?`).get(row.id)) {
              throw new Error(`project_specs migration conflict: ${row.id} already belongs to ${other}`);
            }
          }
          db.prepare(`INSERT INTO ${table} (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})
            ON CONFLICT DO NOTHING`).run(...values);
          const saved = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.id);
          if (!saved || fields.some((field, i) => saved[field] !== values[i])) {
            throw new Error(`project_specs migration conflict: ${table} / ${row.id} / ${row.key}`);
          }
        }
        db.exec(`
          DROP TRIGGER IF EXISTS trg_rev_specs_ins;
          DROP TRIGGER IF EXISTS trg_rev_specs_del;
          DROP TRIGGER IF EXISTS trg_rev_specs_upd;
          DROP TABLE project_specs;
        `);
      });
    }
  },
  {
    version: '202611_v2_15_drop_obsolete_empty_tables',
    apply(db) {
      runTransaction(db, () => {
        if (getTableSql(db, 'proposal_syntheses') && !db.prepare('SELECT 1 FROM proposal_syntheses LIMIT 1').get()) {
          db.exec('DROP TABLE proposal_syntheses');
        }
      });
    }
  },
  {
    version: '202611_v2_16_flow_link_ownership',
    apply(db) {
      runTransaction(db, () => {
        if (hasColumn(db, 'page_links', 'rule_id')) return;
        db.exec(`
          ALTER TABLE page_links ADD COLUMN rule_id TEXT REFERENCES page_flow_rules(id) ON DELETE CASCADE;
          ALTER TABLE page_links ADD COLUMN source TEXT GENERATED ALWAYS AS
            (CASE WHEN rule_id IS NULL THEN origin ELSE 'flow_rule' END) VIRTUAL;
          CREATE UNIQUE INDEX idx_page_links_rule ON page_links(rule_id);
        `);
        // The old rule synchronizer allocated pl_<12 hex> IDs. Independent writers use plk_<12 hex>.
        const oldLinks = db.prepare("SELECT * FROM page_links WHERE origin='manual' AND id GLOB 'pl_*' ORDER BY id").all();
        for (const link of oldLinks) {
          if (!/^pl_[0-9a-f]{12}$/.test(String(link.id))) continue;
          const rule = db.prepare(`SELECT id FROM page_flow_rules r WHERE project_id=? AND page_id=?
            AND target_page_id=? AND action_type='forward'
            AND NOT EXISTS (SELECT 1 FROM page_links WHERE rule_id=r.id)
            ORDER BY sort_order, created_at, id LIMIT 1`).get(link.project_id, link.source_page_id, link.target_page_id);
          if (rule) db.prepare('UPDATE page_links SET rule_id=? WHERE id=?').run(rule.id, link.id);
        }
        for (const row of db.prepare("SELECT DISTINCT project_id, page_id FROM page_flow_rules").all()) {
          syncPageLinksForPage(db, String(row.project_id), String(row.page_id));
        }
      });
    }
  },
  {
    version: '202611_v2_17_member_prd_permissions',
    apply(db) {
      db.exec('UPDATE project_members SET can_download_prd = 0 WHERE can_view_prd = 0 AND can_download_prd = 1');
    }
  },
  {
    version: '202611_v2_18_workbench_project_scope',
    apply(db) {
      runTransaction(db, () => {
        if (hasColumn(db, 'users', 'project_scope_mode')) return;
        db.exec(`
          ALTER TABLE users ADD COLUMN project_scope_mode TEXT NOT NULL DEFAULT 'all'
            CHECK (project_scope_mode IN ('all', 'selected'));
          UPDATE users SET project_scope_mode = 'selected'
          WHERE id IN (SELECT user_id FROM workbench_user_projects);
        `);
      });
    }
  },
  {
    version: '202611_v2_19_review_target_ownership',
    apply(db) {
      runTransaction(db, () => {
        if (getTableSql(db, 'annotations') && !hasColumn(db, 'annotations', 'requirement_id')) {
          db.exec('ALTER TABLE annotations ADD COLUMN requirement_id TEXT');
        }
        if (!getTableSql(db, 'dev_tokens')) return;
        if (hasColumn(db, 'dev_tokens', 'review_owner')) {
          db.exec('CREATE INDEX IF NOT EXISTS idx_dev_token_review_owner ON dev_tokens(project_id, review_owner, review_token_kind)');
          return;
        }
        db.exec(`
          ALTER TABLE dev_tokens ADD COLUMN review_owner TEXT;
          ALTER TABLE dev_tokens ADD COLUMN review_token_kind TEXT;
          CREATE INDEX idx_dev_token_review_owner ON dev_tokens(project_id, review_owner, review_token_kind);
        `);
        const update = db.prepare('UPDATE dev_tokens SET review_owner = ?, review_token_kind = ? WHERE id = ?');
        for (const issuer of verifiedReviewIssuers(db)) {
          update.run(issuer.owner, issuer.action === 'review_dev_prompt.issued' ? 'requirement' : 'personal', issuer.id);
        }
      });
    }
  },
  {
    version: '202611_v2_20_draft_project_ownership',
    apply(db) {
      runTransaction(db, () => {
        for (const table of ['working_drafts', 'milestones']) {
          if (!getTableSql(db, table)) continue;
          for (const [kind, entities] of [['requirement_prd', 'requirements'], ['page_html', 'pages']]) {
            db.prepare(`UPDATE ${table} AS d SET project_id = e.project_id FROM ${entities} AS e
              WHERE d.entity_type = ? AND d.entity_id = e.id AND d.project_id <> e.project_id`).run(kind);
          }
        }
      });
    }
  },
  {
    version: '202611_v2_21_review_token_access',
    apply(db) {
      if (!getTableSql(db, 'dev_tokens')) return;
      runTransaction(db, () => {
        if (!hasColumn(db, 'dev_tokens', 'review_requirement_id')) {
          db.exec('ALTER TABLE dev_tokens ADD COLUMN review_requirement_id TEXT');
          db.exec(`UPDATE dev_tokens AS t SET review_requirement_id = (
            SELECT json_extract(a.payload_json, '$.requirementId') FROM audit_logs a
            WHERE a.entity_id=t.id AND a.project_id=t.project_id AND a.action='review_dev_prompt.issued'
              AND json_valid(a.payload_json) LIMIT 1
          ) WHERE review_token_kind='requirement'`);
        }
        const ambiguous = db.prepare(`SELECT id, project_id FROM dev_tokens t WHERE revoked_at IS NULL AND (
          (review_owner IS NULL AND ((label GLOB 'review:*' AND NOT EXISTS
            (SELECT 1 FROM audit_logs a WHERE a.entity_id=t.id AND a.project_id=t.project_id
             AND a.entity_type='dev_token' AND a.action='dev_token.create')) OR review_token_kind IS NOT NULL OR EXISTS
            (SELECT 1 FROM audit_logs a WHERE a.entity_id=t.id AND a.project_id=t.project_id AND
             a.action IN ('review_dev_prompt.issued','review_agent_token.rotated'))))
          OR (review_token_kind='requirement' AND review_requirement_id IS NULL))`).all();
        for (const token of ambiguous) {
          db.prepare('UPDATE dev_tokens SET revoked_at=? WHERE id=?').run(nowIso(), token.id);
          logAudit(db, { actor: 'migration', projectId: String(token.project_id),
            action: 'review_token.reissue_required', entityType: 'dev_token', entityId: String(token.id),
            payload: { reason: '旧评审令牌无法确认归属或绑定需求，已撤销，请重新签发' } });
        }
      });
    }
  },
  {
    version: '202611_v2_21_verdict_history',
    apply(db) {
      if (!getTableSql(db, 'review_verdicts')) return;
      runTransaction(db, () => {
        if (!hasColumn(db, 'review_verdicts', 'reviewer_id')) {
          db.exec('ALTER TABLE review_verdicts ADD COLUMN reviewer_id TEXT');
        }
        if (!hasColumn(db, 'review_verdicts', 'handling_status')) {
          db.exec(`ALTER TABLE review_verdicts ADD COLUMN handling_status TEXT NOT NULL DEFAULT 'unhandled'
            CHECK (handling_status IN ('unhandled','handled','converted'))`);
        }
        if (!hasColumn(db, 'review_verdicts', 'work_order_id')) {
          db.exec('ALTER TABLE review_verdicts ADD COLUMN work_order_id TEXT');
        }
        db.exec(`CREATE INDEX IF NOT EXISTS idx_verdict_identity ON review_verdicts
          (project_id, snapshot_id, target_type, target_id, reviewer_id, created_at DESC);
          CREATE VIEW IF NOT EXISTS current_review_verdicts AS
          SELECT * FROM (
            SELECT v.*, row_number() OVER (PARTITION BY project_id, snapshot_id, target_type,
              CASE WHEN target_type='project' THEN project_id ELSE target_id END,
              reviewer_id, CASE WHEN reviewer_id IS NULL THEN id END ORDER BY created_at DESC, rowid DESC) AS rn
            FROM review_verdicts v
            WHERE snapshot_id IS (SELECT s.id FROM review_snapshots s WHERE s.project_id=v.project_id
              AND s.status='active' ORDER BY s.activated_at DESC, s.created_at DESC LIMIT 1)
          ) WHERE rn=1`);
      });
    }
  },
  {
    version: '202611_v2_21_work_order_commands_and_attachments',
    createsTables: ['deleted_attachment_files'],
    apply(db) {
      runTransaction(db, () => {
        if (!hasColumn(db, 'work_orders', 'submission_json')) {
          db.exec('ALTER TABLE work_orders ADD COLUMN submission_json TEXT');
        }
        if (!hasColumn(db, 'work_order_attachments', 'uploaded_by')) {
          db.exec('ALTER TABLE work_order_attachments ADD COLUMN uploaded_by TEXT');
        }
        db.exec(`
          CREATE INDEX IF NOT EXISTS idx_unbound_attachment_age
            ON work_order_attachments(created_at) WHERE work_order_id IS NULL;
          CREATE TABLE IF NOT EXISTS deleted_attachment_files (storage_path TEXT PRIMARY KEY);
          CREATE TRIGGER IF NOT EXISTS queue_deleted_attachment_file AFTER DELETE ON work_order_attachments
          BEGIN
            INSERT OR IGNORE INTO deleted_attachment_files(storage_path) VALUES (OLD.storage_path);
          END;
        `);
      });
    }
  },
  {
    version: '202611_v2_22_notification_annotation_target',
    apply(db) {
      if (!hasColumn(db, 'notifications', 'source_annotation_id')) {
        db.exec('ALTER TABLE notifications ADD COLUMN source_annotation_id TEXT');
      }
    }
  },
  {
    version: '202611_v2_22_pending_asset_purges',
    createsTables: ['pending_asset_purges'],
    apply(db) {
      db.exec(`CREATE TABLE IF NOT EXISTS pending_asset_purges (
        slug TEXT NOT NULL, page_id TEXT NOT NULL, PRIMARY KEY(slug, page_id))`);
    }
  },
  {
    version: '202611_v2_23_review_revisions',
    apply(db) {
      runTransaction(db, () => {
        for (const column of ['review_rev', 'review_drafts_rev', 'review_links_rev', 'review_flows_rev', 'review_notices_rev']) {
          if (!hasColumn(db, 'projects', column)) db.exec(`ALTER TABLE projects ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
        }
      });
    }
  },
];
