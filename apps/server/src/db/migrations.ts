import { installManualCleanup } from './manual-cleanup.js';
import { syncPageLinksForPage } from '../modules/page-graph/flow-links.js';
import { runTransaction } from './connection.js';
import { specKindToDimension } from './project-specs.js';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ensurePageSpecRevisionsAndFts } from './page-storage-index.js';
import { ensureFlowVersionNumbers } from './flow-version-numbers.js';
import { logAudit } from '../utils/crypto.js';
import { nowIso } from '../utils/ids.js';
import { envSwitch } from '../config/env.js';

export interface SchemaMigrationStep {
  version: string;
  apply: (db: DatabaseSync) => void;
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some(col => col.name === column);
}

/**
 * Whether this step already ran on this database (any checksum). Data backfills check it so that a rerun,
 * forced or caused by an edited step, only re-applies idempotent schema changes and never rewrites data.
 */
function appliedBefore(db: DatabaseSync, version: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(version));
}

function getTableSql(db: DatabaseSync, table: string): string {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { sql?: string } | undefined;
  return row?.sql ?? '';
}

// Legacy audit.actor is a display/login name in both identity namespaces.
function verifiedReviewIssuers(db: DatabaseSync) {
  return db.prepare(`WITH events AS (
    SELECT project_id, entity_id, action, CASE WHEN json_valid(payload_json) THEN payload_json END AS payload
    FROM audit_logs WHERE entity_type='dev_token'
      AND action IN ('review_dev_prompt.issued','review_agent_token.rotated')
  ), identities AS (
    SELECT *, json_extract(payload,'$.reviewOwner') AS review_owner,
      'member:' || json_extract(payload,'$.memberId') AS member_owner,
      'user:' || json_extract(payload,'$.userId') AS user_owner,
      json_extract(payload,'$.issuerType') AS issuer_type FROM events
  ), issuance AS (
    SELECT project_id, entity_id, action, coalesce(review_owner,member_owner,user_owner) AS owner
    FROM identities GROUP BY project_id,entity_id HAVING count(*)=1
      AND coalesce(member_owner,owner)=owner AND coalesce(user_owner,owner)=owner
      AND (issuer_type IS NULL OR (issuer_type='member' AND owner GLOB 'member:*')
        OR (issuer_type IN ('workbench','user') AND owner GLOB 'user:*'))
  )
  SELECT t.id, i.owner, i.action FROM issuance i JOIN dev_tokens t
    ON t.id=i.entity_id AND t.project_id=i.project_id
  WHERE EXISTS (SELECT 1 FROM project_members m WHERE m.project_id=t.project_id
    AND m.id=substr(i.owner,8) AND i.owner='member:'||m.id AND julianday(m.created_at)<=julianday(t.created_at))
    OR EXISTS (SELECT 1 FROM users u WHERE u.id=substr(i.owner,6)
      AND i.owner='user:'||u.id AND julianday(u.created_at)<=julianday(t.created_at))`).all();
}

const SCHEMA_MIGRATION_STEPS: SchemaMigrationStep[] = [
  {
    version: '202601_v2_0_core_incremental',
    apply(db) {
      if (!hasColumn(db, 'requirements', 'review_status')) {
        db.exec("ALTER TABLE requirements ADD COLUMN review_status TEXT NOT NULL DEFAULT 'ready'");
      }
      if (!hasColumn(db, 'pages', 'sort_order')) {
        db.exec('ALTER TABLE pages ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
      }
      if (!hasColumn(db, 'pages', 'review_status')) {
        db.exec("ALTER TABLE pages ADD COLUMN review_status TEXT NOT NULL DEFAULT 'ready'");
      }

      const pagesTableSql = getTableSql(db, 'pages');
      if (pagesTableSql.includes('UNIQUE(project_id, code)')) {
        db.exec('PRAGMA foreign_keys = OFF');
        try {
          db.exec(`
            BEGIN;
            CREATE TABLE pages_new (
              id TEXT PRIMARY KEY,
              project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
              requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
              endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
              code TEXT NOT NULL,
              title TEXT NOT NULL,
              entry_file TEXT NOT NULL DEFAULT 'index.html',
              sort_order INTEGER NOT NULL DEFAULT 0,
              confirmed_version INTEGER NOT NULL DEFAULT 0,
              confirmed_at TEXT,
              review_status TEXT NOT NULL DEFAULT 'ready',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              UNIQUE(project_id, requirement_id, code)
            );
            INSERT INTO pages_new (
              id, project_id, requirement_id, endpoint_id, code, title, entry_file,
              sort_order, confirmed_version, confirmed_at, review_status, created_at, updated_at
            )
            SELECT
              id, project_id, requirement_id, endpoint_id, code, title, entry_file,
              COALESCE(sort_order, 0), confirmed_version, confirmed_at,
              COALESCE(review_status, 'ready'), created_at, updated_at
            FROM pages;
            DROP TABLE pages;
            ALTER TABLE pages_new RENAME TO pages;
            CREATE INDEX IF NOT EXISTS idx_pages_project_id ON pages(project_id);
            CREATE INDEX IF NOT EXISTS idx_pages_requirement_id ON pages(requirement_id);
            CREATE INDEX IF NOT EXISTS idx_pages_endpoint_id ON pages(endpoint_id);
            COMMIT;
          `);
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
      }

      if (!hasColumn(db, 'users', 'updated_at')) {
        db.exec('ALTER TABLE users ADD COLUMN updated_at TEXT');
      }
      if (!hasColumn(db, 'work_orders', 'pipeline_json')) {
        db.exec("ALTER TABLE work_orders ADD COLUMN pipeline_json TEXT NOT NULL DEFAULT '{}'");
      }
      if (!hasColumn(db, 'endpoints', 'template_id')) {
        db.exec('ALTER TABLE endpoints ADD COLUMN template_id TEXT');
      }

      const ptTableSql = getTableSql(db, 'prompt_templates');
      if (ptTableSql && !ptTableSql.includes("'qa'")) {
        db.exec('PRAGMA foreign_keys = OFF');
        try {
          db.exec(`
            BEGIN;
            CREATE TABLE prompt_templates_new (
              id TEXT PRIMARY KEY,
              slug TEXT NOT NULL UNIQUE,
              role TEXT NOT NULL CHECK(role IN ('product','prd','prototype','rework','frontend','backend','qa','research')),
              title TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              content TEXT NOT NULL,
              version INTEGER NOT NULL DEFAULT 1,
              enabled INTEGER NOT NULL DEFAULT 1,
              updated_at TEXT NOT NULL
            );
            INSERT INTO prompt_templates_new SELECT * FROM prompt_templates;
            DROP TABLE prompt_templates;
            ALTER TABLE prompt_templates_new RENAME TO prompt_templates;
            CREATE INDEX IF NOT EXISTS idx_prompt_templates_role ON prompt_templates(role, enabled);
            COMMIT;
          `);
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
      }

      const pmTableSql = getTableSql(db, 'project_members');
      const hasScopeType = hasColumn(db, 'project_members', 'scope_type');
      const hasScopeIds = hasColumn(db, 'project_members', 'scope_ids_json');
      const hasLegacyRoleCheckWithoutQa =
        /CHECK\s*\(\s*role\s+IN/i.test(pmTableSql) && !pmTableSql.includes("'qa'");
      if (pmTableSql && (!hasScopeType || hasLegacyRoleCheckWithoutQa)) {
        db.exec('PRAGMA foreign_keys = OFF');
        try {
          db.exec(`
            BEGIN;
            CREATE TABLE project_members_new (
              id TEXT PRIMARY KEY,
              project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
              username TEXT NOT NULL,
              display_name TEXT NOT NULL,
              role TEXT NOT NULL DEFAULT 'customer' CHECK(role IN ('admin','pm','designer','fullstack','frontend','backend','qa','dev','customer')),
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
              id, project_id, username, display_name,
              CASE WHEN role = 'dev' THEN 'fullstack' ELSE role END,
              password_hash,
              can_view_prd, can_download_prd,
              ${hasScopeType ? "COALESCE(scope_type, 'project')" : "'project'"},
              ${hasScopeIds ? "COALESCE(scope_ids_json, '[]')" : "'[]'"},
              enabled, created_at, updated_at
            FROM project_members;
            DROP TABLE project_members;
            ALTER TABLE project_members_new RENAME TO project_members;
            CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id);
            COMMIT;
          `);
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
      }

      if (!hasColumn(db, 'notifications', 'entity_type')) {
        db.exec("ALTER TABLE notifications ADD COLUMN entity_type TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'notifications', 'entity_id')) {
        db.exec('ALTER TABLE notifications ADD COLUMN entity_id TEXT');
      }
      if (!hasColumn(db, 'notifications', 'target_member_ids_json')) {
        db.exec("ALTER TABLE notifications ADD COLUMN target_member_ids_json TEXT NOT NULL DEFAULT '[]'");
      }
    }
  },
  {
    version: '202602_v2_1_trash_and_reusable_pages',
    apply(db) {
      if (!hasColumn(db, 'projects', 'deleted_at')) {
        db.exec('ALTER TABLE projects ADD COLUMN deleted_at TEXT');
      }
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_projects_deleted_updated ON projects(deleted_at, updated_at DESC)'
      );
      db.exec(`CREATE TRIGGER IF NOT EXISTS pages_keep_requirement
        BEFORE UPDATE OF requirement_id,project_id ON pages
        WHEN NEW.requirement_id != OLD.requirement_id OR NEW.project_id != OLD.project_id
        BEGIN SELECT RAISE(ABORT,'Page ownership is immutable; create a page in the target requirement'); END`);

      if (!hasColumn(db, 'pages', 'is_reusable')) {
        db.exec('ALTER TABLE pages ADD COLUMN is_reusable INTEGER NOT NULL DEFAULT 0');
      }
    }
  },
  {
    version: '202603_v2_3_page_graph_and_h5',
    apply(db) {
      if (!hasColumn(db, 'pages', 'menu_path')) {
        db.exec("ALTER TABLE pages ADD COLUMN menu_path TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'canonical_key')) {
        db.exec("ALTER TABLE pages ADD COLUMN canonical_key TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'source_page_id')) {
        db.exec('ALTER TABLE pages ADD COLUMN source_page_id TEXT');
      }

      const epTableSql = getTableSql(db, 'endpoints');
      const hasLegacyKindCheckWithoutH5 =
        /CHECK\s*\(\s*kind\s+IN/i.test(epTableSql) && !epTableSql.includes("'h5'");
      if (epTableSql && hasLegacyKindCheckWithoutH5) {
        const hasCodePrefix = hasColumn(db, 'endpoints', 'code_prefix');
        db.exec('PRAGMA foreign_keys = OFF');
        try {
          db.exec(`
            BEGIN;
            CREATE TABLE endpoints_new (
              id TEXT PRIMARY KEY,
              project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
              code TEXT NOT NULL,
              name TEXT NOT NULL,
              kind TEXT NOT NULL DEFAULT 'mobile' CHECK (kind IN ('mobile', 'desktop', 'miniprogram', 'h5', 'tablet')),
              logo_url TEXT,
              brand_color TEXT NOT NULL DEFAULT '#4F46E5',
              tech_stack TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
              created_at TEXT NOT NULL,
              template_id TEXT,
              code_prefix TEXT NOT NULL DEFAULT '',
              UNIQUE(project_id, code)
            );
            INSERT INTO endpoints_new (
              id, project_id, code, name, kind, logo_url, brand_color, tech_stack, status, created_at, template_id, code_prefix
            )
            SELECT
              id, project_id, code, name, kind, logo_url, brand_color, tech_stack, status, created_at, template_id,
              ${hasCodePrefix ? "COALESCE(code_prefix, '')" : "''"}
            FROM endpoints;
            DROP TABLE endpoints;
            ALTER TABLE endpoints_new RENAME TO endpoints;
            CREATE INDEX IF NOT EXISTS idx_endpoints_project_id ON endpoints(project_id);
            COMMIT;
          `);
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
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS page_links (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          source_page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          target_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
          target_canonical_key TEXT NOT NULL DEFAULT '',
          target_code TEXT NOT NULL DEFAULT '',
          trigger_label TEXT NOT NULL DEFAULT '',
          link_type TEXT NOT NULL DEFAULT 'same_end' CHECK(link_type IN ('same_end','cross_end','modal_sub')),
          origin TEXT NOT NULL DEFAULT 'auto_scan' CHECK(origin IN ('auto_scan','manual','ai_declared')),
          params_note TEXT NOT NULL DEFAULT '',
          requirement_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_page_links_source ON page_links(project_id, source_page_id);
        CREATE INDEX IF NOT EXISTS idx_page_links_target ON page_links(project_id, target_page_id);
        CREATE INDEX IF NOT EXISTS idx_page_links_canonical ON page_links(project_id, target_canonical_key);
        CREATE INDEX IF NOT EXISTS idx_pages_canonical ON pages(project_id, canonical_key);
      `);
    }
  },
  {
    version: '202604_v2_4_page_codes_specs_and_refs',
    apply(db) {
      if (!hasColumn(db, 'endpoints', 'code_prefix')) {
        db.exec("ALTER TABLE endpoints ADD COLUMN code_prefix TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'base_code')) {
        db.exec("ALTER TABLE pages ADD COLUMN base_code TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'version_num')) {
        db.exec('ALTER TABLE pages ADD COLUMN version_num INTEGER NOT NULL DEFAULT 1');
      }
      if (!hasColumn(db, 'pages', 'legacy_code')) {
        db.exec("ALTER TABLE pages ADD COLUMN legacy_code TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'change_role')) {
        db.exec("ALTER TABLE pages ADD COLUMN change_role TEXT NOT NULL DEFAULT 'new'");
      }
      if (!hasColumn(db, 'pages', 'change_note')) {
        db.exec("ALTER TABLE pages ADD COLUMN change_note TEXT NOT NULL DEFAULT ''");
      }
      if (!hasColumn(db, 'pages', 'spec_md')) {
        db.exec("ALTER TABLE pages ADD COLUMN spec_md TEXT NOT NULL DEFAULT ''");
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS requirement_page_refs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
          page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
          role TEXT NOT NULL DEFAULT 'context' CHECK(role IN ('context', 'reference')),
          note TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          UNIQUE(requirement_id, page_id)
        );
        CREATE INDEX IF NOT EXISTS idx_req_page_refs_req ON requirement_page_refs(requirement_id);
        CREATE INDEX IF NOT EXISTS idx_req_page_refs_proj ON requirement_page_refs(project_id);
        CREATE INDEX IF NOT EXISTS idx_pages_base_code ON pages(endpoint_id, base_code);
      `);
    }
  },
  {
    version: '202605_v2_6_doc_mode_and_scoped_links',
    apply(db) {
      if (!hasColumn(db, 'page_links', 'requirement_id')) {
        db.exec('ALTER TABLE page_links ADD COLUMN requirement_id TEXT');
      }
      if (!hasColumn(db, 'requirements', 'doc_mode')) {
        db.exec("ALTER TABLE requirements ADD COLUMN doc_mode TEXT NOT NULL DEFAULT 'prd'");
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_page_links_req ON page_links(project_id, requirement_id);');
    }
  },
  {
    version: '202606_v2_7_1_rule_versions_change_note',
    apply(db) {
      if (!hasColumn(db, 'rule_versions', 'change_note')) {
        db.exec("ALTER TABLE rule_versions ADD COLUMN change_note TEXT NOT NULL DEFAULT ''");
        db.exec("UPDATE rule_versions SET change_note = reason WHERE change_note = '' AND reason != ''");
      }
    }
  },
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
      if (appliedBefore(db, '202611_v2_25_snapshot_release_audience')) return;
      // R6 notes already published (including deleted snapshots) have the same whole-project audience.
      // Only notes without an audience: an explicit false is an editor's choice.
      db.exec(`UPDATE project_release_logs AS l SET value_json=json_set(value_json,'$.projectWide',json('true'))
        WHERE json_valid(value_json) AND json_type(value_json,'$.projectWide') IS NULL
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
    apply(db) {
      if (!getTableSql(db, 'review_snapshots')) return;
      runTransaction(db, () => {
        db.exec(`CREATE TABLE IF NOT EXISTS review_release_drafts (
          snapshot_id TEXT PRIMARY KEY REFERENCES review_snapshots(id) ON DELETE CASCADE,
          log_json TEXT NOT NULL, notify_members INTEGER NOT NULL)`);
        if (appliedBefore(db, '202611_v2_28_candidate_release_drafts')) return;
        db.exec(`
          -- Only candidates not moved yet: on a rerun, a log later published under a moved candidate's
          -- key is someone's real note and stays.
          CREATE TEMP TABLE IF NOT EXISTS moving_release_drafts (snapshot_id TEXT PRIMARY KEY, project_id TEXT NOT NULL);
          DELETE FROM moving_release_drafts;
          INSERT INTO moving_release_drafts
            SELECT s.id,s.project_id FROM review_snapshots s
            JOIN project_release_logs l ON l.project_id=s.project_id AND l.log_key=s.id
            WHERE s.status='candidate' AND NOT EXISTS (SELECT 1 FROM review_release_drafts d WHERE d.snapshot_id=s.id);
          INSERT OR IGNORE INTO review_release_drafts
            SELECT s.id,l.value_json,EXISTS(SELECT 1 FROM notifications n WHERE n.project_id=s.project_id
              AND n.entity_id=s.id AND n.type='release_published')
            FROM review_snapshots s JOIN project_release_logs l ON l.project_id=s.project_id AND l.log_key=s.id
            WHERE s.id IN (SELECT snapshot_id FROM moving_release_drafts);
          DELETE FROM notifications WHERE type='release_published' AND entity_id IN (SELECT snapshot_id FROM moving_release_drafts);
          DELETE FROM project_release_logs WHERE EXISTS (SELECT 1 FROM moving_release_drafts m
            WHERE m.snapshot_id=project_release_logs.log_key AND m.project_id=project_release_logs.project_id);
          DROP TABLE moving_release_drafts`);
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
  }
];

function stepChecksum(step: { version: string; apply: (db: DatabaseSync) => void }): string {
  return createHash('sha1').update(step.version).update(step.apply.toString()).digest('hex').slice(0, 16);
}

/**
 * Runs each idempotent migration step once per checksum. A step that was already applied
 * with the same body is skipped (fast startup on large DBs); an edited step, a legacy row
 * without checksum, or SURIA_V2_FORCE_MIGRATIONS=1 re-runs its detection logic.
 */
export function runSchemaMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  if (!hasColumn(db, 'schema_migrations', 'checksum')) {
    db.exec('ALTER TABLE schema_migrations ADD COLUMN checksum TEXT');
  }

  const appliedRows = db
    .prepare('SELECT version, checksum FROM schema_migrations')
    .all() as Array<{ version: string; checksum: string | null }>;
  const applied = new Map(appliedRows.map(r => [r.version, r.checksum]));
  const force = envSwitch('forceMigrations');

  const recordStmt = db.prepare(
    `INSERT INTO schema_migrations (version, applied_at, checksum) VALUES (?, ?, ?)
     ON CONFLICT(version) DO UPDATE SET checksum = excluded.checksum`
  );

  for (const step of SCHEMA_MIGRATION_STEPS) {
    const checksum = stepChecksum(step);
    if (!force && applied.get(step.version) === checksum) continue;
    step.apply(db);
    recordStmt.run(step.version, nowIso(), checksum);
    applied.set(step.version, checksum);
  }
}
