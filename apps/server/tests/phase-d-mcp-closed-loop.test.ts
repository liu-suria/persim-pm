import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { hashPassword } from '../src/utils/crypto.js';
import { sha256 } from '../src/utils/ids.js';
import { assembleWorkOrderBrief } from '../src/modules/work-orders/brief/work-order-brief.js';
import { createCustomerInsight } from '../src/modules/lifecycle/insights-routes.js';
import { upsertDomainEntity } from '../src/modules/architecture/registry.js';
import { PRODUCT_TOOLS, ACCEPT_WORK_ORDER_TOOL } from '../src/modules/mcp/tools.js';
import { DEV_MCP_TOOLS } from '../src/modules/dev-collab/dev-mcp-protocol.js';
import { PRODUCT_TOOL_PERMISSIONS, DEV_TOOL_PERMISSIONS } from '../src/modules/mcp/tool-scope.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';

describe('Phase D Wave 2A: Dual-MCP Closed Loop, Brief Dev Issues & Contract Compliance', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let reviewerCookie: string;
  let projectId: string;
  let endpointId: string;
  let kpiId: string;
  let requirementId: string;
  let workOrderId: string;
  let devToken: string;
  let productToken: string;

  const ts = '2026-12-11T00:00:00.000Z';
  const pwHash = hashPassword('Fixture-Pass-2026!');

  async function callProductMcp(
    name: string,
    args: Record<string, unknown>,
    headers: Record<string, string> = { cookie: adminCookie }
  ) {
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers,
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    const rpc = res.json() as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    const parsed = JSON.parse(rpc.result.content[0].text) as Record<string, unknown>;
    return { isError: Boolean(rpc.result.isError), data: parsed };
  }

  async function callDevMcp(
    name: string,
    args: Record<string, unknown>,
    token = devToken
  ) {
    const res = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      },
    });
    assert.equal(res.statusCode, 200, res.body);
    const rpc = res.json() as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    const parsed = JSON.parse(rpc.result.content[0].text) as Record<string, unknown>;
    return { isError: Boolean(rpc.result.isError), data: parsed };
  }

  before(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
    await app.ready();

    app.db
      .prepare(
        'INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)'
      )
      .run('u-admin', 'admin', 'Admin', 'admin', pwHash, ts);
    adminCookie = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'u-admin');

    app.db
      .prepare(
        'INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)'
      )
      .run('u-rev', 'reviewer', 'Reviewer', 'reviewer', pwHash, ts);
    reviewerCookie = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'u-rev');

    const pRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: adminCookie },
      payload: { name: 'Phase D MCP Project', slug: 'phase-d-mcp' },
    });
    assert.equal(pRes.statusCode, 201, pRes.body);
    projectId = (pRes.json() as { id: string }).id;

    const epRow = app.db
      .prepare('SELECT id FROM endpoints WHERE project_id = ? LIMIT 1')
      .get(projectId) as { id: string } | undefined;
    if (epRow) {
      endpointId = epRow.id;
    } else {
      const epRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints`,
        headers: { cookie: adminCookie },
        payload: { name: 'Web Admin', kind: 'desktop' },
      });
      assert.equal(epRes.statusCode, 201, epRes.body);
      endpointId = (epRes.json() as { id: string }).id;
    }

    const kpiRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/kpis`,
      headers: { cookie: adminCookie },
      payload: { name: 'Activation Rate', targetValue: '45%' },
    });
    assert.equal(kpiRes.statusCode, 201, kpiRes.body);
    kpiId = (kpiRes.json() as { id: string }).id;

    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      headers: { cookie: adminCookie },
      payload: {
        title: 'Onboarding Flow',
        summary: 'Guided onboarding for new workspaces',
        priority: 'p0',
      },
    });
    assert.equal(reqRes.statusCode, 201, reqRes.body);
    requirementId = (reqRes.json() as { id: string }).id;

    // Confirm a PRD milestone so Dev MCP get_requirement_spec / get_dev_handoff can see it
    const prdRes = await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${requirementId}`,
      headers: { cookie: adminCookie },
      payload: {
        content: '# Onboarding Flow\n\n## 背景与目标\n提升新用户激活率。\n\n## 业务规则\n引导完成三步配置。\n\n## 验收标准\n完成配置后进入首页。',
        expectedRevision: null,
      },
    });
    assert.equal(prdRes.statusCode, 200, prdRes.body);
    confirmReleaseFixture(app, projectId);

    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/work-orders`,
      headers: { cookie: adminCookie },
      payload: { goal: 'Refine onboarding flow', requirementId },
    });
    assert.equal(woRes.statusCode, 201, woRes.body);
    workOrderId = (woRes.json() as { workOrder: { id: string } }).workOrder.id;

    const devTokRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-tokens`,
      headers: { cookie: adminCookie },
      payload: { label: 'backend-bot', track: 'backend' },
    });
    assert.equal(devTokRes.statusCode, 201, devTokRes.body);
    devToken = (devTokRes.json() as { token: string }).token;

    const prodTokRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-tokens`,
      headers: { cookie: adminCookie },
      payload: { label: 'product-bot', track: 'product' },
    });
    assert.equal(prodTokRes.statusCode, 201, prodTokRes.body);
    productToken = (prodTokRes.json() as { token: string }).token;
  });

  after(async () => {
    await app.close();
  });

  it('A37 matrix parity holds for all Phase D tools on /mcp and /dev-mcp', () => {
    const productNames = [...PRODUCT_TOOLS, ACCEPT_WORK_ORDER_TOOL].map(t => t.name).sort();
    assert.deepEqual(Object.keys(PRODUCT_TOOL_PERMISSIONS).sort(), productNames);
    assert.deepEqual(
      Object.keys(DEV_TOOL_PERMISSIONS).sort(),
      DEV_MCP_TOOLS.map(t => t.name).sort()
    );
    assert.equal(PRODUCT_TOOL_PERMISSIONS.list_dev_issues, 'read');
    assert.equal(PRODUCT_TOOL_PERMISSIONS.reply_dev_issue, 'product');
    assert.equal(PRODUCT_TOOL_PERMISSIONS.upsert_acceptance_criteria, 'product');
    assert.equal(PRODUCT_TOOL_PERMISSIONS.list_tracking_events, 'read');
    assert.equal(PRODUCT_TOOL_PERMISSIONS.upsert_tracking_event, 'product');
    assert.equal(DEV_TOOL_PERMISSIONS.update_tracking_event_status, 'status');
  });

  it('list_dev_issues + reply_dev_issue on /mcp and open dev_issues surfacing in work-order brief', async () => {
    // Initially 0 open dev issues -> brief MUST NOT emit 研发待澄清问题 block
    const briefBefore = assembleWorkOrderBrief(app.db, workOrderId);
    assert.ok(briefBefore);
    assert.ok(!briefBefore.fullBrief.includes('研发待澄清问题'));

    // Dev reports an open issue linked to the requirement
    const reported = await callDevMcp('report_dev_issue', {
      title: '空态引导是否支持跳过',
      description: '移动端首屏点击跳过后是否永久不再弹出',
      requirementId,
      toTrack: 'product',
      category: 'clarification',
    });
    assert.equal(reported.isError, false, JSON.stringify(reported.data));
    const issueId = (reported.data.issue as { id: string }).id;
    assert.ok(issueId);

    // Brief now surfaces the open dev issue wrapped in untrustedMaterial
    const briefWithIssue = assembleWorkOrderBrief(app.db, workOrderId);
    assert.ok(briefWithIssue);
    assert.ok(briefWithIssue.fullBrief.includes('## 研发待澄清问题 (1)'));
    assert.ok(briefWithIssue.fullBrief.includes(issueId));
    assert.ok(briefWithIssue.fullBrief.includes('空态引导是否支持跳过'));

    // Product MCP lists open dev issues
    const listed = await callProductMcp('list_dev_issues', {
      projectId,
      requirementId,
      status: 'open',
    });
    assert.equal(listed.isError, false, JSON.stringify(listed.data));
    const issues = listed.data.issues as Array<{ id: string; title: string }>;
    assert.equal(issues.length, 1);
    assert.equal(issues[0].id, issueId);

    // Product MCP replies and resolves the dev issue
    const replied = await callProductMcp('reply_dev_issue', {
      projectId,
      issueId,
      reply: '支持跳过，跳过后记录 user_prefs.onboarding_skipped=true，可在设置中重开。',
      status: 'resolved',
    });
    assert.equal(replied.isError, false, JSON.stringify(replied.data));
    const updatedIssue = replied.data.issue as { status: string; reply: string };
    assert.equal(updatedIssue.status, 'resolved');
    assert.match(updatedIssue.reply, /onboarding_skipped/);

    // Once resolved, brief no longer surfaces 研发待澄清问题
    const briefAfter = assembleWorkOrderBrief(app.db, workOrderId);
    assert.ok(briefAfter);
    assert.ok(!briefAfter.fullBrief.includes('研发待澄清问题'));
  });

  it('upsert_acceptance_criteria + tracking events closed loop across /mcp and /dev-mcp', async () => {
    // 1. Product MCP creates structured Given/When/Then acceptance criteria
    const acRes = await callProductMcp('upsert_acceptance_criteria', {
      projectId,
      requirementId,
      items: [
        {
          title: '首次进入展示三步引导',
          givenText: '新注册工作台管理员首次登录',
          whenText: '进入工作台首页',
          thenText: '展示 3 步引导卡片并高亮第 1 步',
        },
        {
          title: '跳过后不再重复弹窗',
          givenText: '用户已点击跳过引导',
          whenText: '刷新页面或重新登录',
          thenText: '直接进入主工作台，不再弹出引导',
        },
      ],
    });
    assert.equal(acRes.isError, false, JSON.stringify(acRes.data));
    const acItems = acRes.data.items as Array<{ id: string; title: string; status: string }>;
    assert.equal(acItems.length, 2);

    // Update one existing AC item by id
    const acUpdate = await callProductMcp('upsert_acceptance_criteria', {
      projectId,
      requirementId,
      items: [
        {
          id: acItems[0].id,
          title: '首次进入展示三步引导（已核对）',
          givenText: '新注册工作台管理员首次登录',
          whenText: '进入工作台首页',
          thenText: '展示 3 步引导卡片并高亮第 1 步',
          status: 'passed',
        },
      ],
    });
    assert.equal(acUpdate.isError, false, JSON.stringify(acUpdate.data));
    const updatedAcItems = acUpdate.data.items as Array<{ id: string; title: string; status: string }>;
    assert.equal(updatedAcItems.length, 2);
    assert.equal(updatedAcItems.find(i => i.id === acItems[0].id)?.status, 'passed');

    // 2. Product MCP creates & lists tracking event
    const trkRes = await callProductMcp('upsert_tracking_event', {
      projectId,
      eventKey: 'onboarding_step_completed',
      eventName: '新手引导步骤完成',
      triggerAction: '用户点击完成某一步引导',
      requirementId,
      endpointId,
      kpiId,
      properties: [
        { name: 'step_index', type: 'number', required: true, description: '步骤序号 1-3' },
      ],
    });
    assert.equal(trkRes.isError, false, JSON.stringify(trkRes.data));
    assert.equal(trkRes.data.created, true);
    const eventId = (trkRes.data.event as { id: string; status: string }).id;
    assert.equal((trkRes.data.event as { status: string }).status, 'planned');

    const listedTrk = await callProductMcp('list_tracking_events', {
      projectId,
      requirementId,
    });
    assert.equal(listedTrk.isError, false);
    assert.equal((listedTrk.data.events as unknown[]).length, 1);

    // 3. Dev MCP get_requirement_spec sees both acceptanceCriteria and trackingEvents
    const specRes = await callDevMcp('get_requirement_spec', { requirementId });
    assert.equal(specRes.isError, false, JSON.stringify(specRes.data));
    const specReq = specRes.data.requirement as {
      acceptanceCriteria: Array<{ id: string; title: string }>;
      trackingEvents: Array<{ id: string; eventKey: string; status: string }>;
    };
    assert.equal(specReq.acceptanceCriteria.length, 2);
    assert.equal(specReq.trackingEvents.length, 1);
    assert.equal(specReq.trackingEvents[0].eventKey, 'onboarding_step_completed');
    assert.equal(specReq.trackingEvents[0].status, 'planned');

    // 4. Dev MCP updates tracking event status to implemented -> verified
    const statusRes = await callDevMcp('update_tracking_event_status', {
      eventId,
      status: 'implemented',
    });
    assert.equal(statusRes.isError, false, JSON.stringify(statusRes.data));
    assert.equal((statusRes.data.event as { status: string }).status, 'implemented');

    // Verify Product MCP sees the updated status
    const afterList = await callProductMcp('list_tracking_events', {
      projectId,
      status: 'implemented',
    });
    assert.equal(afterList.isError, false);
    assert.equal((afterList.data.events as Array<{ id: string }>)[0].id, eventId);
  });

  it('create_or_update_requirement supports appetiteDays & primaryKpiId, and context pack returns recentInsights', async () => {
    const updated = await callProductMcp('create_or_update_requirement', {
      projectId,
      requirementId,
      appetiteDays: 7,
      primaryKpiId: kpiId,
    });
    assert.equal(updated.isError, false, JSON.stringify(updated.data));
    const req = updated.data.requirement as { appetiteDays: number | null; primaryKpiId: string | null };
    assert.equal(req.appetiteDays, 7);
    assert.equal(req.primaryKpiId, kpiId);

    // Invalid negative appetiteDays is rejected
    const badAppetite = await callProductMcp('create_or_update_requirement', {
      projectId,
      requirementId,
      appetiteDays: 0,
    });
    assert.equal(badAppetite.isError, true);

    // Foreign / nonexistent primaryKpiId is rejected
    const badKpi = await callProductMcp('create_or_update_requirement', {
      projectId,
      requirementId,
      primaryKpiId: 'kpi_nonexistent',
    });
    assert.equal(badKpi.isError, true);

    // Customer insights appear in get_project_context_pack.recentInsights (max 5)
    for (let i = 1; i <= 6; i++) {
      createCustomerInsight(
        app.db,
        projectId,
        {
          sourceChannel: 'interview',
          actorRole: 'Admin',
          verbatimQuote: `Customer quote #${i}`,
          painSummary: `Pain #${i}`,
          linkedRequirementId: requirementId,
        },
        'pm'
      );
    }
    const packRes = await callProductMcp('get_project_context_pack', { projectId });
    assert.equal(packRes.isError, false, JSON.stringify(packRes.data));
    const recentInsights = packRes.data.recentInsights as Array<{ verbatimQuote: string }>;
    assert.equal(recentInsights.length, 5);
  });

  it('publish_contract returns non-blocking architectureFindings on deprecated entity prefix', async () => {
    upsertDomainEntity(
      app.db,
      projectId,
      'Order',
      {
        name: '订单',
        idPrefix: 'ORD-',
        idPattern: '^ORD-[0-9]{8}-[0-9]{4}$',
        idExample: 'ORD-20260101-0001',
        deprecatedPrefixes: ['SO-'],
        ownerModule: 'order',
        expectedRevision: 0,
      },
      'admin'
    );

    const openApi = JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Order API', version: '1.0.0' },
      paths: {
        '/api/orders': {
          get: {
            summary: 'List orders',
            responses: {
              '200': {
                description: 'OK',
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        id: { type: 'string', example: 'SO-20260101-0001' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const pub = await callDevMcp('publish_contract', {
      title: 'Order Contract',
      specText: openApi,
      format: 'json',
      version: '1.0.0',
      requirementId,
    });
    assert.equal(pub.isError, false, JSON.stringify(pub.data));
    assert.ok(pub.data.contract);
    const findings = pub.data.architectureFindings as Array<{ code: string; severity: string }>;
    assert.ok(Array.isArray(findings) && findings.length > 0);
    assert.ok(findings.some(f => f.code === 'deprecated_id_prefix' && f.severity === 'error'));
    assert.ok(Number(pub.data.architectureErrorCount) >= 1);
  });

  it('enforces permission boundaries (reviewer, member, scoped token, archived project)', async () => {
    // Reviewer cannot call write tools like reply_dev_issue or upsert_acceptance_criteria
    const revReply = await callProductMcp(
      'reply_dev_issue',
      { projectId, issueId: 'iss_any', reply: 'nope', status: 'resolved' },
      { cookie: reviewerCookie }
    );
    assert.equal(revReply.isError, true);

    const revAc = await callProductMcp(
      'upsert_acceptance_criteria',
      {
        projectId,
        requirementId,
        items: [{ title: 't', givenText: 'g', whenText: 'w', thenText: 'th' }],
      },
      { cookie: reviewerCookie }
    );
    assert.equal(revAc.isError, true);

    // Scoped PM member token (scoped to requirementId) cannot list_dev_issues or reply_dev_issue
    app.db
      .prepare(
        `INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at)
         VALUES('pm-scoped',?,'scopedpm','Scoped PM','pm',?,'requirement',?,?,?)`
      )
      .run(projectId, pwHash, JSON.stringify([requirementId]), ts, ts);
    app.db
      .prepare(
        `INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind)
         VALUES('dt-scoped',?,'scoped-pm','product',?,'sc_',?,'member:pm-scoped','personal')`
      )
      .run(projectId, sha256('scoped-pm-token'), ts);

    const scopedListRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: 'Bearer scoped-pm-token' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_dev_issues', arguments: { projectId } },
      },
    });
    assert.ok(
      scopedListRes.statusCode === 401 ||
        Boolean((scopedListRes.json() as { result?: { isError?: boolean } }).result?.isError)
    );

    const scopedReplyRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: 'Bearer scoped-pm-token' },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'reply_dev_issue',
          arguments: { projectId, issueId: 'iss_any', reply: 'nope' },
        },
      },
    });
    assert.ok(
      scopedReplyRes.statusCode === 401 ||
        Boolean((scopedReplyRes.json() as { result?: { isError?: boolean } }).result?.isError)
    );

    // Valid full-project product token can call list_tracking_events without passing projectId
    const tokenList = await callProductMcp(
      'list_tracking_events',
      {},
      { authorization: `Bearer ${productToken}` }
    );
    assert.equal(tokenList.isError, false, JSON.stringify(tokenList.data));

    // Archived project refuses reply_dev_issue and upsert_tracking_event
    app.db
      .prepare("UPDATE projects SET status = 'archived' WHERE id = ?")
      .run(projectId);
    try {
      const archivedTrk = await callProductMcp('upsert_tracking_event', {
        projectId,
        eventKey: 'archived_ev',
        eventName: 'Archived',
      });
      assert.equal(archivedTrk.isError, true);
      assert.match(String(archivedTrk.data.error), /归档/);

      const archivedReply = await callProductMcp('reply_dev_issue', {
        projectId,
        issueId: 'iss_any',
        reply: 'archived reply',
      });
      assert.equal(archivedReply.isError, true);
      assert.match(String(archivedReply.data.error), /归档/);
    } finally {
      app.db.prepare("UPDATE projects SET status = 'active' WHERE id = ?").run(projectId);
    }
  });
});
