import { hasColumn, getTableSql, type SchemaMigrationStep } from './helpers.js';

/** Upgrade steps, January to June 2026 (v2.0 to v2.7). Never edit a shipped step: its checksum is its version plus this exact source. */
export const STEPS_2026_H1: SchemaMigrationStep[] = [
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
    createsTables: ['page_links'],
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
    createsTables: ['requirement_page_refs'],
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
];
