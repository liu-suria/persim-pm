import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/app.js';
import { STEPS_2026_H1 } from '../src/db/migrations/steps-2026-h1.js';
import { STEPS_2026_11A } from '../src/db/migrations/steps-2026-11a.js';

describe('Suria PM v2.7.3 Customizable Status & Visual Style Engine + Flexible Schema Unlock', () => {
  it('supports per-project custom version/requirement/page statuses across Workbench, Formal Review Site, and Dev Gateway', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: {
          name: 'v273状态引擎测试',
          slug: 'v273-status-test',
          publicDomain: 'v273.example.test'
        }
      });
      assert.equal(projRes.statusCode, 201);
      const projectId = projRes.json().id as string;

      // 1. Default status-configs match built-in defaults (6 version, 13 requirement, 13 page)
      const initCfgRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/status-configs`
      });
      assert.equal(initCfgRes.statusCode, 200);
      const initCfg = initCfgRes.json();
      assert.equal(initCfg.statusConfigs.version.length, 6);
      assert.equal(initCfg.statusConfigs.requirement.length, 13);
      assert.equal(initCfg.statusConfigs.page.length, 13);

      // Validation rejects duplicate keys or zero enabled items
      const badCfgRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/status-configs`,
        payload: {
          page: [
            {
              key: 'dup_key',
              label: '状态A',
              bgColor: '#eee',
              textColor: '#333',
              borderColor: '#ccc',
              barColor: '#666'
            },
            {
              key: 'DUP_KEY',
              label: '状态B',
              bgColor: '#eee',
              textColor: '#333',
              borderColor: '#ccc',
              barColor: '#666'
            }
          ]
        }
      });
      assert.equal(badCfgRes.statusCode, 400);

      // Capture baseline review-data ETag before customizing status-configs
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: {
          scopeType: 'project',
          username: 'pm_lead',
          displayName: '产品负责人',
          role: 'pm',
          password: 'Password123!'
        }
      });

      const loginRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: 'v273.example.test' },
        payload: { username: 'pm_lead', password: 'Password123!' }
      });
      assert.equal(loginRes.statusCode, 200);
      const rawCookie = loginRes.headers['set-cookie'];
      const pmCookie = String(Array.isArray(rawCookie) ? rawCookie[0] : rawCookie).split(';')[0];

      const revBefore = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data`,
        headers: { host: 'v273.example.test', cookie: pmCookie }
      });
      assert.equal(revBefore.statusCode, 200);
      const etagBefore = revBefore.headers.etag;
      assert.ok(etagBefore);

      // 2. Save custom status configurations for version, requirement, and page (trimmed to 5)
      const saveCfgRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/status-configs`,
        payload: {
          version: [
            ...initCfg.statusConfigs.version.slice(0, 3),
            {
              key: 'gray_release',
              label: '灰度验证中',
              shortLabel: '灰度中',
              mark: '◈',
              bgColor: '#fae8ff',
              textColor: '#86198f',
              borderColor: '#e879f9',
              barColor: '#c026d3',
              darkTextColor: '#f0abfc',
              isFilled: false,
              enabled: true,
              isDefault: false
            },
            ...initCfg.statusConfigs.version.slice(3)
          ],
          requirement: [
            ...initCfg.statusConfigs.requirement.slice(0, 4),
            {
              key: 'biz_signoff',
              label: '业务会签中',
              shortLabel: '会签中',
              mark: '★',
              bgColor: '#fff3bf',
              textColor: '#6b5200',
              borderColor: '#e0c24a',
              barColor: '#eab308',
              darkTextColor: '#f3dc7a',
              isFilled: false,
              enabled: true,
              isDefault: false
            },
            ...initCfg.statusConfigs.requirement.slice(4)
          ],
          page: [
            {
              key: 'ready',
              label: '可开发',
              mark: '◇',
              bgColor: '#d9f2f8',
              textColor: '#006579',
              borderColor: '#8bcbd9',
              barColor: '#0891b2',
              darkTextColor: '#90dfec',
              enabled: true,
              isDefault: true
            },
            {
              key: 'in_progress',
              label: '研发实现中',
              mark: '↻',
              bgColor: '#245bd6',
              textColor: '#ffffff',
              borderColor: '#245bd6',
              barColor: '#245bd6',
              darkTextColor: '#a4c4ff',
              isFilled: true,
              enabled: true
            },
            {
              key: 'ui_walkthrough',
              label: 'UI走查中',
              shortLabel: 'UI走查',
              mark: '◈',
              bgColor: '#fae8ff',
              textColor: '#86198f',
              borderColor: '#e879f9',
              barColor: '#c026d3',
              darkTextColor: '#f0abfc',
              enabled: true
            },
            {
              key: 'done',
              label: '已上线',
              mark: '✓',
              bgColor: '#d7f2df',
              textColor: '#146335',
              borderColor: '#83c49b',
              barColor: '#16a34a',
              darkTextColor: '#a3e0b5',
              enabled: true
            },
            {
              key: 'deprecated',
              label: '已废弃',
              mark: '⊘',
              bgColor: '#f1f2f4',
              textColor: '#5f6670',
              borderColor: '#8a919b',
              barColor: '#94a3b8',
              darkTextColor: '#aab2bc',
              isStrikethrough: true,
              separatorBefore: true,
              enabled: true
            }
          ]
        }
      });
      assert.equal(saveCfgRes.statusCode, 200);
      assert.equal(saveCfgRes.json().statusConfigs.page.length, 5);

      // Verify ETag invalidated & site-context enriches member permissions with custom statuses
      const siteCtxRes = await app.inject({
        method: 'GET',
        url: '/api/site-context',
        headers: { host: 'v273.example.test', cookie: pmCookie }
      });
      assert.equal(siteCtxRes.statusCode, 200);
      const siteCtx = siteCtxRes.json();
      assert.ok(siteCtx.member.allowedVersionStatuses.includes('gray_release'));
      assert.ok(siteCtx.member.allowedReviewStatuses.includes('biz_signoff'));
      assert.ok(siteCtx.member.allowedReviewStatuses.includes('ui_walkthrough'));

      // 3. Create Requirement, Page, and Version via Workbench API using custom statuses
      const reqRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: {
          title: '会员中心改版',
          status: 'biz_signoff',
          reviewStatus: 'biz_signoff'
        }
      });
      assert.equal(reqRes.statusCode, 201);
      const reqId = reqRes.json().id as string;
      assert.equal(reqRes.json().status, 'biz_signoff');

      const pageRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: '会员权益首页' }
      });
      assert.equal(pageRes.statusCode, 201);
      const pageId = pageRes.json().id as string;

      // Update page to custom status via Workbench PATCH /api/pages/:id
      const patchPageWb = await app.inject({
        method: 'PATCH',
        url: `/api/pages/${pageId}`,
        payload: { reviewStatus: 'in_progress' }
      });
      assert.equal(patchPageWb.statusCode, 200);

      // Create version with custom status via Workbench POST /api/projects/:id/versions
      const verRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/versions`,
        payload: {
          code: 'V2.7.3',
          title: '自定义状态引擎首发版',
          status: 'planning',
          requirementIds: [reqId]
        }
      });
      assert.equal(verRes.statusCode, 201);
      const verId = verRes.json().version.id as string;

      // Update version to custom status via Workbench PATCH
      const patchVerWb = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/versions/${verId}`,
        payload: { status: 'gray_release' }
      });
      assert.equal(patchVerWb.statusCode, 200);
      assert.equal(patchVerWb.json().version.status, 'gray_release');

      // 4. Formal Review Site PATCH /api/projects/:id/review-status for version, requirement, and page
      const revPatchPage = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v273.example.test', cookie: pmCookie },
        payload: { kind: 'page', id: pageId, status: 'ui_walkthrough' }
      });
      assert.equal(revPatchPage.statusCode, 200);
      assert.equal(revPatchPage.json().reviewStatus, 'ui_walkthrough');

      const revPatchVer = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v273.example.test', cookie: pmCookie },
        payload: { kind: 'version', id: verId, status: 'published' }
      });
      assert.equal(revPatchVer.statusCode, 200);

      const revPatchVerCustom = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v273.example.test', cookie: pmCookie },
        payload: { kind: 'version', id: verId, status: 'gray_release' }
      });
      assert.equal(revPatchVerCustom.statusCode, 200);
      assert.equal(revPatchVerCustom.json().reviewStatus, 'gray_release');

      // Unconfigured bogus status still rejected with 400
      const bogusRes = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v273.example.test', cookie: pmCookie },
        payload: { kind: 'page', id: pageId, status: 'totally_unknown_status' }
      });
      assert.equal(bogusRes.statusCode, 400);

      // 5. Dev Gateway POST /api/dev/status also accepts custom statuses
      const devTokenRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/dev-tokens`,
        payload: { label: 'FE-Bot', track: 'frontend' }
      });
      assert.equal(devTokenRes.statusCode, 201);
      const rawDevToken = devTokenRes.json().token as string;

      const devStatusRes = await app.inject({
        method: 'POST',
        url: '/api/dev/status',
        headers: { authorization: `Bearer ${rawDevToken}` },
        payload: { kind: 'page', id: pageId, status: 'ui_walkthrough' }
      });
      assert.equal(devStatusRes.statusCode, 200);
      assert.equal(devStatusRes.json().reviewStatus, 'ui_walkthrough');

      // 6. Verify GET /api/projects/:id/review-data returns statusConfigs and custom entity statuses
      const revAfter = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data`,
        headers: {
          host: 'v273.example.test',
          cookie: pmCookie,
          'if-none-match': String(etagBefore)
        }
      });
      assert.equal(revAfter.statusCode, 200);
      assert.notEqual(revAfter.headers.etag, etagBefore);

      const revData = revAfter.json();
      assert.ok(revData.statusConfigs);
      assert.equal(revData.statusConfigs.page.length, 5);
      assert.ok(
        revData.statusConfigs.version.some(
          (s: { key: string; label: string }) => s.key === 'gray_release' && s.label === '灰度验证中'
        )
      );
      assert.ok(
        revData.statusConfigs.requirement.some(
          (s: { key: string; label: string }) => s.key === 'biz_signoff' && s.label === '业务会签中'
        )
      );
      assert.ok(
        revData.statusConfigs.page.some(
          (s: { key: string; label: string }) => s.key === 'ui_walkthrough' && s.label === 'UI走查中'
        )
      );

      assert.equal(revData.versions[0].status, 'gray_release');
      assert.equal(revData.requirements[0].reviewStatus, 'biz_signoff');
      assert.equal(revData.pages[0].reviewStatus, 'ui_walkthrough');
    } finally {
      await app.close();
    }
  });

  it('migrates legacy CHECK-constrained SQLite tables safely while preserving all rows and unlocking custom values', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`
        CREATE TABLE projects (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          company TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '',
          brand_color TEXT NOT NULL DEFAULT '#4F46E5',
          logo_url TEXT,
          public_domain TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          deleted_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'pm',
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT
        );
        CREATE TABLE endpoints (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'mobile' CHECK (kind IN ('mobile', 'desktop', 'miniprogram', 'h5', 'tablet')),
          logo_url TEXT,
          brand_color TEXT NOT NULL DEFAULT '#4F46E5',
          tech_stack TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
          template_id TEXT,
          code_prefix TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          UNIQUE(project_id, code)
        );
        CREATE TABLE requirements (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          endpoint_id TEXT REFERENCES endpoints(id) ON DELETE SET NULL,
          code TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('idea', 'draft', 'in_review', 'confirmed', 'in_dev', 'shipped', 'archived')),
          priority TEXT NOT NULL DEFAULT 'p1' CHECK (priority IN ('p0', 'p1', 'p2')),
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
        CREATE TABLE pages (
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
        CREATE TABLE project_versions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','in_progress','ready','published','done','deprecated')),
          notes TEXT NOT NULL DEFAULT '',
          planned_date TEXT,
          launched_date TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id, code)
        );
        CREATE TABLE project_version_requirements (
          version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
          requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
          PRIMARY KEY (version_id, requirement_id)
        );
        CREATE TABLE work_orders (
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
          priority TEXT NOT NULL DEFAULT 'p1' CHECK (priority IN ('p0', 'p1', 'p2')),
          assignee TEXT NOT NULL DEFAULT 'ai',
          created_by TEXT NOT NULL DEFAULT 'pm',
          pipeline_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE prototype_templates (
          id TEXT PRIMARY KEY,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          industry TEXT NOT NULL DEFAULT 'general',
          endpoint_kind TEXT NOT NULL DEFAULT 'desktop' CHECK(endpoint_kind IN ('desktop','mobile','miniprogram','tablet')),
          description TEXT NOT NULL DEFAULT '',
          design_tokens_json TEXT NOT NULL DEFAULT '{}',
          sop_rules TEXT NOT NULL DEFAULT '',
          skeleton_html TEXT NOT NULL DEFAULT '',
          is_builtin INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE project_members (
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
        CREATE TABLE api_contracts (id TEXT PRIMARY KEY);
        CREATE TABLE dev_issues (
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
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'triaged', 'in_progress', 'resolved', 'closed')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE notifications (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          target_tab TEXT NOT NULL DEFAULT 'overview',
          target_id TEXT,
          is_read INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE TABLE rule_versions (
          id TEXT PRIMARY KEY,
          rule_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'general',
          reason TEXT NOT NULL DEFAULT '',
          changed_by TEXT NOT NULL DEFAULT 'pm',
          created_at TEXT NOT NULL
        );

        INSERT INTO projects (id, slug, name, created_at, updated_at)
        VALUES ('p1', 'legacy-proj', 'Legacy Project', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO endpoints (id, project_id, code, name, kind, created_at)
        VALUES ('ep1', 'p1', 'WEB', '管理后台', 'desktop', '2026-11-24T00:00:00Z');
        INSERT INTO requirements (id, project_id, endpoint_id, code, title, status, priority, created_at, updated_at)
        VALUES ('r1', 'p1', 'ep1', 'REQ-001', '存量需求', 'confirmed', 'p0', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at)
        VALUES ('pg1', 'p1', 'r1', 'ep1', 'PG-01', '存量页面', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO project_versions (id, project_id, code, title, status, created_at, updated_at)
        VALUES ('v1', 'p1', 'V1.0', '首发版', 'planning', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO project_version_requirements (version_id, requirement_id)
        VALUES ('v1', 'r1');
      `);

      STEPS_2026_H1.find(s => s.version === '202603_v2_3_page_graph_and_h5')!.apply(db);
      // Run the published status migration twice on its original constrained tables.
      const step = STEPS_2026_11A.find(s => s.version === '20261124_07_flexible_statuses')!;
      step.apply(db);
      step.apply(db);

      // Verify existing rows & child bindings survived table rebuilds intact
      const pageCount = (db.prepare('SELECT COUNT(*) AS c FROM pages').get() as { c: number }).c;
      const pvrCount = (
        db.prepare('SELECT COUNT(*) AS c FROM project_version_requirements').get() as { c: number }
      ).c;
      assert.equal(pageCount, 1);
      assert.equal(pvrCount, 1);

      // Verify custom values can be written across all unlocked columns + new endpoint columns exist
      db.exec(`
        UPDATE requirements SET status = 'biz_signoff', priority = 'p3' WHERE id = 'r1';
        UPDATE project_versions SET status = 'gray_release' WHERE id = 'v1';
        UPDATE endpoints SET kind = 'pos_terminal', viewport_width = 1366, viewport_height = 768, device_frame = 'kiosk' WHERE id = 'ep1';
        INSERT INTO work_orders (id, project_id, title, priority, created_at, updated_at)
        VALUES ('wo1', 'p1', '测试工单', 'p3', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO prototype_templates (id, slug, name, endpoint_kind, updated_at)
        VALUES ('tpl1', 'pos-kiosk', '收银大屏模板', 'pos_terminal', '2026-11-24T00:00:00Z');
        INSERT INTO project_members (id, project_id, username, display_name, role, password_hash, created_at, updated_at)
        VALUES ('m1', 'p1', 'ops_lead', '运营负责人', 'ops_reviewer', 'hash', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO page_links (id, project_id, source_page_id, link_type, created_at, updated_at)
        VALUES ('pl1', 'p1', 'pg1', 'drawer_push', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
        INSERT INTO dev_issues (id, project_id, title, status, created_at, updated_at)
        VALUES ('iss1', 'p1', '联调阻塞', 'blocked_external', '2026-11-24T00:00:00Z', '2026-11-24T00:00:00Z');
      `);

      const epRow = db
        .prepare('SELECT kind, viewport_width, viewport_height, device_frame FROM endpoints WHERE id = ?')
        .get('ep1') as {
        kind: string;
        viewport_width: number;
        viewport_height: number;
        device_frame: string;
      };
      assert.equal(epRow.kind, 'pos_terminal');
      assert.equal(epRow.viewport_width, 1366);
      assert.equal(epRow.viewport_height, 768);
      assert.equal(epRow.device_frame, 'kiosk');
    } finally {
      db.close();
    }
  });

  it('supports P1 + P2 customizable dictionaries, custom endpoint viewports, and custom member role permissions end-to-end', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: {
          name: 'v273字典引擎测试',
          slug: 'v273-dict-test',
          publicDomain: 'dict273.example.test'
        }
      });
      assert.equal(projRes.statusCode, 201);
      const projectId = projRes.json().id as string;

      // 1. Read default dictionaries & save customized P1 + P2 dictionaries
      const initDictRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/dictionaries`
      });
      assert.equal(initDictRes.statusCode, 200);
      const initDicts = initDictRes.json().dictionaries;
      assert.ok(Array.isArray(initDicts.priorities));
      assert.ok(Array.isArray(initDicts.memberRoles));

      const putDictRes = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/dictionaries`,
        payload: {
          priorities: [
            {
              key: 's',
              label: 'S级 · 战略必保',
              bgColor: '#fae8ff',
              textColor: '#86198f',
              borderColor: '#e879f9',
              isDefault: true,
              enabled: true
            },
            ...initDicts.priorities
          ],
          memberRoles: [
            ...initDicts.memberRoles,
            {
              key: 'biz_owner',
              label: '业务域Owner',
              canViewPrd: true,
              canDownloadPrd: true,
              canChangeStatus: true,
              canEditSpec: true,
              canUseDevPrompt: false,
              canViewContracts: false,
              canViewStatusLogs: true,
              defaultTrack: 'product',
              promptMode: null,
              enabled: true
            }
          ],
          pageChangeRoles: [
            ...initDicts.pageChangeRoles,
            {
              key: 'reskin',
              label: 'V2视觉换肤',
              bgColor: '#f3e8ff',
              textColor: '#6b21a8',
              borderColor: '#d8b4fe',
              isDashed: false,
              includeInCurrentDev: true,
              enabled: true
            }
          ],
          pageLinkTypes: [
            ...initDicts.pageLinkTypes,
            {
              key: 'drawer_push',
              label: '侧滑抽屉',
              bgColor: '#ecfeff',
              textColor: '#155e75',
              borderColor: '#a5f3fc',
              enabled: true
            }
          ],
          devIssueStatuses: [
            ...initDicts.devIssueStatuses,
            {
              key: 'blocked_third_party',
              label: '三方接口阻塞',
              bgColor: '#fff1f2',
              textColor: '#be123c',
              borderColor: '#fecdd3',
              enabled: true
            }
          ]
        }
      });
      assert.equal(putDictRes.statusCode, 200);

      // 2. Create custom Endpoint with car_hmi kind + 1280x720 viewport + tablet bezel
      const epRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints`,
        payload: {
          code: 'HMI',
          name: '车机中控端',
          kind: 'car_hmi',
          viewportWidth: 1280,
          viewportHeight: 720,
          deviceFrame: 'tablet'
        }
      });
      assert.equal(epRes.statusCode, 201);
      const ep = epRes.json();
      assert.equal(ep.kind, 'car_hmi');
      assert.equal(ep.viewportWidth, 1280);
      assert.equal(ep.viewportHeight, 720);
      assert.equal(ep.deviceFrame, 'tablet');

      // 3. Create requirement with custom priority 's' and page with custom changeRole 'reskin'
      const reqRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: {
          title: '车机导航首页换肤',
          priority: 's',
          endpointId: ep.id
        }
      });
      assert.equal(reqRes.statusCode, 201);
      assert.equal(reqRes.json().priority, 's');
      const reqId = reqRes.json().id as string;

      const pageRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: {
          title: '车机主界面',
          endpointId: ep.id,
          changeRole: 'reskin',
          changeNote: '深色高对比主题'
        }
      });
      assert.equal(pageRes.statusCode, 201);
      const pageId = pageRes.json().id as string;

      // 4. Create member with custom role 'biz_owner' and verify canEditSpec works on Review Site!
      const memRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: {
          scopeType: 'project',
          username: 'car_biz',
          displayName: '座舱业务负责人',
          role: 'biz_owner',
          password: 'Password123!'
        }
      });
      assert.equal(memRes.statusCode, 201);

      const loginRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: 'dict273.example.test' },
        payload: { username: 'car_biz', password: 'Password123!' }
      });
      assert.equal(loginRes.statusCode, 200);
      const rawCookie = loginRes.headers['set-cookie'];
      const bizCookie = String(Array.isArray(rawCookie) ? rawCookie[0] : rawCookie).split(';')[0];

      // Check site-context exposes canEditSpec: true for biz_owner
      const ctxRes = await app.inject({
        method: 'GET',
        url: '/api/site-context',
        headers: { host: 'dict273.example.test', cookie: bizCookie }
      });
      assert.equal(ctxRes.statusCode, 200);
      assert.equal(ctxRes.json().member.role, 'biz_owner');
      assert.equal(ctxRes.json().member.canEditSpec, true);

      // Verify biz_owner can PATCH page specMd on Formal Review Site
      const specRes = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-pages/${pageId}/spec`,
        headers: { host: 'dict273.example.test', cookie: bizCookie },
        payload: { specMd: '## 校验与文案\n- **车速超限**：行驶中禁止复杂操作' }
      });
      assert.equal(specRes.statusCode, 200);

      // Verify review-data returns dictionaries, custom endpoint viewport, and custom changeRole
      const revDataRes = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data`,
        headers: { host: 'dict273.example.test', cookie: bizCookie }
      });
      assert.equal(revDataRes.statusCode, 200);
      const revData = revDataRes.json();
      assert.ok(revData.dictionaries.priorities.some((p: { key: string }) => p.key === 's'));
      const revEp = revData.endpoints.find((e: { id: string }) => e.id === ep.id);
      assert.equal(revEp.viewportWidth, 1280);
      assert.equal(revEp.viewportHeight, 720);
      assert.equal(revEp.deviceFrame, 'tablet');
      const revPage = revData.pages.find((p: { id: string }) => p.id === pageId);
      assert.equal(revPage.changeRole, 'reskin');
    } finally {
      await app.close();
    }
  });
});
