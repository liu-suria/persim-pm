import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { createApp } from '../src/app.js';

describe('v2.12 schema redesign migrations & single-source flow sync', () => {
  it('migrates legacy project_specs into 3 clean tables with 100% parity and drops legacy & empty obsolete tables', () => {
    const db = new DatabaseSync(':memory:');
    try {
      // Simulate pre-v2.12 database with legacy project_specs & empty proposal_syntheses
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
          requirement_code_prefix TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active',
          deleted_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO projects (id, slug, name, created_at, updated_at)
        VALUES ('prj_1', 'demo', 'Demo', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');

        CREATE TABLE project_specs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          key TEXT NOT NULL,
          label TEXT NOT NULL,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id, kind, key)
        );
        INSERT INTO project_specs VALUES
          ('s1', 'prj_1', 'release_log', 'rel-1', 'Release 1', '{"title":"Release 1","content":"ok"}', '2026-01-01T00:00:00Z'),
          ('s2', 'prj_1', 'release_log', 'rel-2', 'Release 2', '{"title":"Release 2","content":"ok2"}', '2026-01-02T00:00:00Z'),
          ('s3', 'prj_1', 'api_doc', 'apifox', 'Apifox', '{"type":"Apifox","url":"https://apifox.com/demo"}', '2026-01-01T00:00:00Z'),
          ('s4', 'prj_1', 'glossary', 'sku', 'SKU', '{"definition":"Stock Keeping Unit"}', '2026-01-01T00:00:00Z'),
          ('s5', 'prj_1', 'special_spec', 'masking', '脱敏', '{"markdown":"手机号脱敏"}', '2026-01-01T00:00:00Z'),
          ('s6', 'prj_1', 'endpoint_tech_stack', 'mobile', '移动端', '{"stack":"uni-app"}', '2026-01-01T00:00:00Z');

        CREATE TABLE proposal_syntheses (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          requirement_id TEXT,
          work_order_id TEXT,
          created_at TEXT NOT NULL
        );
      `);

      initSchema(db);
      runSchemaMigrations(db);

      const hasLegacySpecs = db
        .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='project_specs'")
        .get();
      assert.equal(hasLegacySpecs, undefined, 'project_specs should be dropped after migration');

      const hasObsolete = db
        .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='proposal_syntheses'")
        .get();
      assert.equal(hasObsolete, undefined, 'empty proposal_syntheses should be dropped');

      const relCount = Number((db.prepare('SELECT COUNT(*) AS n FROM project_release_logs').get() as { n: number }).n);
      const apiCount = Number((db.prepare('SELECT COUNT(*) AS n FROM project_api_docs').get() as { n: number }).n);
      const stdCount = Number((db.prepare('SELECT COUNT(*) AS n FROM project_standard_overrides').get() as { n: number }).n);
      assert.equal(relCount, 2);
      assert.equal(apiCount, 1);
      assert.equal(stdCount, 3);

      const stdDims = (db
        .prepare('SELECT kind, dimension FROM project_standard_overrides ORDER BY kind ASC')
        .all() as Array<{ kind: string; dimension: string }>).map(r => ({ kind: r.kind, dimension: r.dimension }));
      assert.deepEqual(stdDims, [
        { kind: 'endpoint_tech_stack', dimension: 'visual_components' },
        { kind: 'glossary', dimension: 'language_fields' },
        { kind: 'special_spec', dimension: 'interaction_rules' },
      ]);
    } finally {
      db.close();
    }
  });

  it('syncs page_links from page_flow_rules and supports nested parentRuleId & page_notifications CRUD', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false, logger: false });
    try {
      const proj = (await app.inject({ method: 'POST', url: '/api/projects', payload: { slug: 'flow-sync', name: 'FlowSync' } })).json();
      const ep = (await app.inject({ method: 'POST', url: `/api/projects/${proj.id}/endpoints`, payload: { code: 'C', name: 'C端', kind: 'mobile' } })).json();
      const epId = ep.endpoint?.id ?? ep.id;
      const req = (await app.inject({ method: 'POST', url: `/api/projects/${proj.id}/requirements`, payload: { code: 'R1', title: '下单', endpointId: epId } })).json();
      const p1 = (await app.inject({ method: 'POST', url: `/api/requirements/${req.id}/pages`, payload: { code: 'C-001', title: '确认订单', endpointId: epId } })).json();
      const p2 = (await app.inject({ method: 'POST', url: `/api/requirements/${req.id}/pages`, payload: { code: 'C-002', title: '支付结果', endpointId: epId } })).json();

      // 1. Create parent forward rule -> should auto-sync page_links
      const r1 = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/flow-rules`,
        payload: {
          pageId: p1.id,
          triggerLabel: '点击【去支付】',
          actionType: 'forward',
          targetPageId: p2.id,
        },
      });
      assert.equal(r1.statusCode, 201);
      const parentRule = r1.json().rule;

      const linksAfterCreate = app.db
        .prepare('SELECT * FROM page_links WHERE project_id = ? AND source_page_id = ?')
        .all(proj.id, p1.id) as Array<{ target_page_id: string }>;
      assert.equal(linksAfterCreate.length, 1);
      assert.equal(linksAfterCreate[0].target_page_id, p2.id);

      // 2. Create child rule with parentRuleId
      const r2 = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/flow-rules`,
        payload: {
          pageId: p1.id,
          parentRuleId: parentRule.id,
          triggerLabel: '二次确认弹窗【取消】',
          actionType: 'stay_end',
          feedbackText: '关闭弹窗',
        },
      });
      assert.equal(r2.statusCode, 201);
      assert.equal(r2.json().rule.parentRuleId, parentRule.id);

      // 3. Delete parent rule -> should prune page_links
      const seenVersions = Object.fromEntries(
        (app.db.prepare('SELECT id, updated_at FROM page_flow_rules WHERE id IN (?, ?)').all(parentRule.id, r2.json().rule.id) as Array<{ id: string; updated_at: string }>)
          .map(r => [r.id, r.updated_at])
      );
      const del = await app.inject({
        method: 'DELETE',
        url: `/api/projects/${proj.id}/flow-rules/${parentRule.id}`,
        payload: { expectedVersions: seenVersions },
      });
      assert.equal(del.statusCode, 200);
      const linksAfterDelete = app.db
        .prepare('SELECT * FROM page_links WHERE project_id = ? AND source_page_id = ?')
        .all(proj.id, p1.id);
      assert.equal(linksAfterDelete.length, 0);

      // 4. Structured page_notifications CRUD
      const nCreate = await app.inject({
        method: 'POST',
        url: `/api/projects/${proj.id}/pages/${p1.id}/notifications`,
        payload: {
          channel: 'wechat_subscribe',
          triggerEvent: '支付成功',
          title: '下单成功通知',
          bodyTemplate: '您的订单 {orderNo} 已创建',
          targetPageId: p2.id,
        },
      });
      assert.equal(nCreate.statusCode, 201);
      const notifId = nCreate.json().notification.id;

      const nList = await app.inject({
        method: 'GET',
        url: `/api/projects/${proj.id}/pages/${p1.id}/notifications`,
      });
      assert.equal(nList.statusCode, 200);
      assert.equal(nList.json().notifications.length, 1);
      assert.equal(nList.json().notifications[0].targetPageCode, 'C-002');

      const nDel = await app.inject({
        method: 'DELETE',
        url: `/api/projects/${proj.id}/pages/${p1.id}/notifications/${notifId}`,
      });
      assert.equal(nDel.statusCode, 200);
    } finally {
      await app.close();
    }
  });
});
