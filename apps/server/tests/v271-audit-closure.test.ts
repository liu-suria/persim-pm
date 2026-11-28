import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

describe('Suria PM v2.7.1 Full System Audit Closure (Snapshot Fidelity, Fast ETag, MCP Closed-Loop & DB Ops)', () => {
  it('1. preserves specMd, docMode, menuPath, changeRole & isReusable across published Review Snapshots and fast ETag 304', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'v271快照测试', slug: 'v271-snap', publicDomain: 'v271.example.test' }
      });
      assert.equal(projRes.statusCode, 201);
      const projectId = projRes.json().id;

      const reqRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '快捷改版需求', docMode: 'quick_spec', priority: 'p0' }
      });
      assert.equal(reqRes.statusCode, 201);
      const reqId = reqRes.json().id;

      const pageRes = await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: {
          title: '退款审核列表',
          menuPath: '财务管理/退款审核',
          changeRole: 'modified',
          changeNote: '新增驳回原因校验',
          isReusable: true,
          specMd: '## 校验与弹窗文案\n- **驳回必填**：「请输入驳回原因（最多200字）」'
        }
      });
      assert.equal(pageRes.statusCode, 201);
      const pageId = pageRes.json().id;

      const saved = await app.inject({
        method: 'PUT',
        url: `/api/drafts/page_html/${pageId}`,
        payload: { expectedRevision: null, content: '<!doctype html><html><body><h1>退款审核</h1></body></html>' }
      });
      assert.equal(saved.statusCode, 200, saved.body);
      const confirmed = await app.inject({
        method: 'POST',
        url: `/api/drafts/page_html/${pageId}/confirm`,
        payload: { label: 'v1' }
      });
      assert.equal(confirmed.statusCode, 201, confirmed.body);

      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: { scopeType: 'project', username: 'pm_v271', displayName: 'PM', role: 'pm', password: 'Password123!' }
      });
      const loginRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: 'v271.example.test' },
        payload: { username: 'pm_v271', password: 'Password123!' }
      });
      const pmCookie = String(
        Array.isArray(loginRes.headers['set-cookie'])
          ? loginRes.headers['set-cookie'][0]
          : loginRes.headers['set-cookie']
      ).split(';')[0];

      // Publish & activate a formal Review Snapshot!
      confirmReleaseFixture(app, projectId);
      const snapRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/snapshots`,
        payload: { versionLabel: 'S1.0', note: '首次快照', activate: true }
      });
      assert.ok(snapRes.statusCode === 200 || snapRes.statusCode === 201);

      // Query review-data under active snapshot and verify zero data loss
      const rev1 = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data?lite=1`,
        headers: { host: 'v271.example.test', cookie: pmCookie }
      });
      assert.equal(rev1.statusCode, 200);
      const etag1 = rev1.headers['etag'];
      assert.ok(etag1, 'Expected ETag header on review-data');

      const body1 = rev1.json();
      assert.equal(body1.requirements[0].docMode, 'quick_spec');
      assert.equal(body1.pages[0].menuPath, '财务管理/退款审核');
      assert.equal(body1.pages[0].changeRole, 'modified');
      assert.equal(body1.pages[0].changeNote, '新增驳回原因校验');
      assert.equal(body1.pages[0].isReusable, true);
      assert.ok(body1.pages[0].specMd.includes('请输入驳回原因'));

      // Fast ETag short-circuit must return 304 Not Modified
      const rev304 = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data?lite=1`,
        headers: {
          host: 'v271.example.test',
          cookie: pmCookie,
          'if-none-match': String(etag1)
        }
      });
      assert.equal(rev304.statusCode, 304);
    } finally {
      await app.close();
    }
  });

  it('2. closes Product MCP docMode, specMd/changeRole, link_requirement_context_pages, db-health & rule_versions loops', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'v271-MCP闭环', slug: 'v271-mcp' }
      });
      const projectId = projRes.json().id;

      // Mint product dev_token
      const tokRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/dev-tokens`,
        payload: { label: 'Product Agent', track: 'product' }
      });
      assert.equal(tokRes.statusCode, 201);
      const rawToken = tokRes.json().rawToken || tokRes.json().token;

      const mcpCall = async (name: string, args: Record<string, unknown>) => {
        const res = await app.inject({
          method: 'POST',
          url: '/mcp',
          headers: { authorization: `Bearer ${rawToken}` },
          payload: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args }
          }
        });
        assert.equal(res.statusCode, 200);
        const parsed = res.json();
        assert.ok(!parsed.result?.isError, `MCP tool ${name} failed: ${JSON.stringify(parsed)}`);
        return JSON.parse(parsed.result.content[0].text);
      };

      // Create shared base requirement + login page
      const baseReq = await mcpCall('create_or_update_requirement', {
        projectId,
        title: '公共登录需求',
        docMode: 'prd'
      });
      const baseReqId = baseReq.requirement?.id || baseReq.requirementId;
      const loginPage = await mcpCall('create_or_update_page', {
        requirementId: baseReqId,
        title: '手机号快捷登录',
        isReusable: true,
        specMd: '## 校验与文案\n- **未勾选协议**：「请先阅读并勾选用户协议」',
        htmlContent: '<!doctype html><html><body><div>登录</div></body></html>'
      });
      assert.ok(loginPage.specMd.includes('请先阅读并勾选用户协议'));
      const loginPageId = loginPage.page?.id || loginPage.pageId;

      // Create quick_spec optimization requirement + modified page + link context page
      const optReq = await mcpCall('create_or_update_requirement', {
        projectId,
        title: '下单页体验微调',
        docMode: 'quick_spec'
      });
      assert.equal(optReq.docMode, 'quick_spec');
      const optReqId = optReq.requirement?.id || optReq.requirementId;

      const optPage = await mcpCall('create_or_update_page', {
        requirementId: optReqId,
        title: '预约下单确认',
        changeRole: 'modified',
        changeNote: '优化地址为空提示',
        specMd: '## 校验与文案\n- **未选服务地址**：「请先选择上门服务地址」',
        htmlContent: '<!doctype html><html><body><div>预约下单</div></body></html>'
      });
      assert.equal(optPage.changeRole, 'modified');
      assert.equal(optPage.changeNote, '优化地址为空提示');

      const linkRes = await mcpCall('link_requirement_context_pages', {
        requirementId: optReqId,
        pages: [{ pageId: loginPageId, note: '未登录拦截复用公共登录页' }]
      });
      assert.equal(linkRes.ok, true);
      assert.equal(linkRes.linkedCount, 1);

      // Check DB health endpoint & rule_versions tracking
      const healthRes = await app.inject({ method: 'GET', url: '/api/system/db-health' });
      assert.equal(healthRes.statusCode, 200);
      assert.equal(healthRes.json().ok, true);

      const ruleCreate = await app.inject({
        method: 'POST',
        url: '/api/knowledge/rules',
        payload: {
          scope: 'project',
          projectId,
          category: 'rule',
          title: '测试规则留痕',
          content: '测试内容 v1',
          enabled: false
        }
      });
      assert.equal(ruleCreate.statusCode, 201);
      const ruleJson = ruleCreate.json();
      const ruleId = ruleJson.rule?.id || ruleJson.id;
      const verCount = app.db
        .prepare('SELECT COUNT(*) c FROM rule_versions WHERE rule_id = ?')
        .get(ruleId) as { c: number };
      assert.ok(verCount.c >= 1, 'Expected rule_versions snapshot on rule creation');

      const purgeRes = await app.inject({ method: 'POST', url: '/api/knowledge/purge-disabled' });
      assert.equal(purgeRes.statusCode, 200);
      assert.ok(app.db.prepare('SELECT id FROM knowledge_rules WHERE id=?').get(ruleId), 'bulk cleanup preserves pending review drafts');
    } finally {
      await app.close();
    }
  });
});
