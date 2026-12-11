import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { upsertDomainEntity } from '../src/modules/architecture/registry.js';
import { acceptProjectAdr, upsertActorCapability, upsertProjectAdr } from '../src/modules/architecture/registry-mutations.js';
import { executeProductTool } from '../src/modules/mcp/server.js';
import { executeSnapshotWorkerOp } from '../src/modules/review/snapshot-worker-task.js';
import { CommandError } from '../src/utils/command.js';
import { hashPassword } from '../src/utils/crypto.js';
import { createId, nowIso, sha256 } from '../src/utils/ids.js';

const PASSWORD = 'Fixture-Only-2026!';
const PASSWORD_HASH = hashPassword(PASSWORD);

async function setupAcceptanceFixture() {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  const ts = nowIso();

  // Workbench admin user
  app.db
    .prepare('INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)')
    .run('admin-u', 'admin-u', 'Admin', 'admin', PASSWORD_HASH, ts);
  const adminCookie = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'admin-u');

  // Project A (with full architecture fixture) & Project B (empty architecture)
  const projA = createId('proj');
  const projB = createId('proj');
  const reviewHost = 'arch-a.example.test';
  app.db
    .prepare(
      `INSERT INTO projects(id, slug, name, company, summary, brand_color, requirement_code_prefix, public_domain, status, created_at, updated_at)
       VALUES (?, 'arch-a', 'Arch A', 'Persim', 'Test A', '#3b82f6', 'REQ', ?, 'active', ?, ?)`
    )
    .run(projA, reviewHost, ts, ts);
  app.db
    .prepare(
      `INSERT INTO projects(id, slug, name, company, summary, brand_color, requirement_code_prefix, status, created_at, updated_at)
       VALUES (?, 'arch-b', 'Arch B', 'Persim', 'Test B', '#3b82f6', 'REQ', 'active', ?, ?)`
    )
    .run(projB, ts, ts);

  // Endpoint
  const epWeb = createId('ep');
  app.db
    .prepare(
      `INSERT INTO endpoints(id, project_id, code, name, kind, tech_stack, status, created_at)
       VALUES (?, ?, 'WEB', 'Web App', 'web', 'react', 'active', ?)`
    )
    .run(epWeb, projA, ts);

  // 1 KPI
  const kpiId = createId('kpi');
  app.db
    .prepare(
      `INSERT INTO project_kpis(id, project_id, name, metric_unit, baseline_value, target_value, current_value, status, created_at, updated_at)
       VALUES (?, ?, '订单履约率', '%', '80', '95', '85', 'on_track', ?, ?)`
    )
    .run(kpiId, projA, ts, ts);

  // 2 Requirements (5 days each => 10 days total)
  const req1 = createId('req');
  const req2 = createId('req');
  app.db
    .prepare(
      `INSERT INTO requirements(id, project_id, code, title, status, priority, summary, endpoint_id, endpoint_ids_json, primary_kpi_id, appetite_days, confirmed_version, created_at, updated_at)
       VALUES (?, ?, 'REQ-001', '订单创建与支付', 'confirmed', 'p0', 'Order RORD-000101 created', ?, ?, ?, 5, 1, ?, ?)`
    )
    .run(req1, projA, epWeb, JSON.stringify([epWeb]), kpiId, ts, ts);
  app.db
    .prepare(
      `INSERT INTO requirements(id, project_id, code, title, status, priority, summary, endpoint_id, endpoint_ids_json, primary_kpi_id, appetite_days, confirmed_version, created_at, updated_at)
       VALUES (?, ?, 'REQ-002', '订单完成闭环', 'draft', 'p1', 'Order RORD-000102 done', ?, ?, ?, 5, 0, ?, ?)`
    )
    .run(req2, projA, epWeb, JSON.stringify([epWeb]), kpiId, ts, ts);

  // Confirmed milestone for req1 so Dev confirmedOnly sees req1, not req2
  app.db
    .prepare(
      `INSERT INTO milestones(id, project_id, entity_type, entity_id, version, label, note, content, content_hash, summary_json, confirmed_by, confirmed_at)
       VALUES (?, ?, 'requirement_prd', ?, 1, 'v1', '', 'Order.state: created -> paid\nRORD-000101', 'h1', '{}', 'pm', ?)`
    )
    .run(createId('ms'), projA, req1, ts);
  app.db
    .prepare(
      `INSERT INTO working_drafts(id, project_id, entity_type, entity_id, slot, content, content_hash, updated_at)
       VALUES (?, ?, 'requirement_prd', ?, 'current', 'Order.state: created -> paid\nRORD-000101', 'h1', ?)`
    )
    .run(createId('wd'), projA, req1, ts);
  app.db
    .prepare(
      `INSERT INTO working_drafts(id, project_id, entity_type, entity_id, slot, content, content_hash, updated_at)
       VALUES (?, ?, 'requirement_prd', ?, 'current', 'Draft Order RORD-000102', 'h2', ?)`
    )
    .run(createId('wd'), projA, req2, ts);

  // Published contract referencing RORD-000101
  const contractId = createId('ctr');
  app.db
    .prepare(
      `INSERT INTO api_contracts(id, project_id, requirement_id, title, version, format, spec_text, status, created_at, updated_at)
       VALUES (?, ?, ?, 'Orders API', '1.0.0', 'yaml', 'openapi: 3.0.0\n# RORD-000101', 'published', ?, ?)`
    )
    .run(contractId, projA, req1, ts, ts);

  // Effective project rule mentioning Order
  const ruleId = createId('rule');
  app.db
    .prepare(
      `INSERT INTO knowledge_rules(id, project_id, scope, category, title, content, enabled, updated_at)
       VALUES (?, ?, 'project', 'rule', '订单编号规范', '所有订单统一使用 RORD- 前缀', 1, ?)`
    )
    .run(ruleId, projA, ts);

  // Architecture registry: Order entity (RORD- canonical, ORD- deprecated, created -> paid -> done)
  upsertDomainEntity(
    app.db,
    projA,
    'Order',
    {
      expectedRevision: 0,
      name: '订单',
      idPrefix: 'RORD-',
      idPattern: '^RORD-[0-9]{6}$',
      idExample: 'RORD-000101',
      deprecatedPrefixes: ['ORD-'],
      canonicalFields: [{ key: 'orderId', type: 'string', required: true }],
      stateMachine: {
        states: ['created', 'paid', 'done'],
        transitions: [
          { from: 'created', to: 'paid' },
          { from: 'paid', to: 'done' },
        ],
      },
      endpointIds: [epWeb],
    },
    'admin-u'
  );

  // Accepted ADR
  upsertProjectAdr(
    app.db,
    projA,
    'ADR-001',
    {
      expectedRevision: 0,
      title: '订单号统一采用 RORD- 前缀',
      context: '历史 ORD- 与外部系统冲突',
      decision: '所有新订单使用 RORD- 六位数字格式',
      rejectedAlternatives: [{ option: '继续使用 ORD-', reason: '与旧系统冲突' }],
      affectedScope: {
        entityKeys: ['Order'],
        endpointIds: [epWeb],
        requirementIds: [req1],
      },
    },
    'admin-u'
  );
  acceptProjectAdr(app.db, projA, 'ADR-001', { expectedRevision: 1 }, 'admin-u');

  // Read-only actor on WEB endpoint
  upsertActorCapability(
    app.db,
    projA,
    epWeb,
    'viewer',
    {
      expectedRevision: 0,
      actorName: '只读访客',
      allowedActions: ['read'],
      dataScope: 'own',
      restrictions: [{ kind: 'forbid_action', value: 'delete' }],
    },
    'admin-u'
  );

  // Tokens
  const fullProductToken = 'tok_prod_full_arch';
  const fullDevToken = 'tok_dev_full_arch';
  app.db
    .prepare(
      `INSERT INTO dev_tokens(id, project_id, label, track, token_hash, token_prefix, created_at)
       VALUES (?, ?, 'prod-full', 'product', ?, 'tok_p', ?)`
    )
    .run(createId('dt'), projA, sha256(fullProductToken), ts);
  app.db
    .prepare(
      `INSERT INTO dev_tokens(id, project_id, label, track, token_hash, token_prefix, created_at)
       VALUES (?, ?, 'dev-full', 'fullstack', ?, 'tok_d', ?)`
    )
    .run(createId('dt'), projA, sha256(fullDevToken), ts);

  // Scoped review member (scoped to req1) + member token
  const scopedMemberId = createId('mem');
  const scopedToken = 'tok_scoped_member_arch';
  app.db
    .prepare(
      `INSERT INTO project_members(id, project_id, username, display_name, role, password_hash, scope_type, scope_ids_json, created_at, updated_at)
       VALUES (?, ?, 'scoped_pm', 'Scoped PM', 'pm', ?, 'requirement', ?, ?, ?)`
    )
    .run(scopedMemberId, projA, PASSWORD_HASH, JSON.stringify([req1]), ts, ts);
  app.db
    .prepare(
      `INSERT INTO dev_tokens(id, project_id, label, track, token_hash, token_prefix, created_at, review_owner, review_token_kind)
       VALUES (?, ?, 'scoped', 'fullstack', ?, 'tok_s', ?, ?, 'personal')`
    )
    .run(createId('dt'), projA, sha256(scopedToken), ts, `member:${scopedMemberId}`);

  // External customer member (full project scope, but external review role) + member token
  const extMemberId = createId('mem');
  const extToken = 'tok_ext_customer_arch';
  app.db
    .prepare(
      `INSERT INTO project_members(id, project_id, username, display_name, role, password_hash, scope_type, scope_ids_json, created_at, updated_at)
       VALUES (?, ?, 'ext_cust', 'Customer', 'customer', ?, 'project', '[]', ?, ?)`
    )
    .run(extMemberId, projA, PASSWORD_HASH, ts, ts);
  app.db
    .prepare(
      `INSERT INTO dev_tokens(id, project_id, label, track, token_hash, token_prefix, created_at, review_owner, review_token_kind)
       VALUES (?, ?, 'ext', 'fullstack', ?, 'tok_e', ?, ?, 'personal')`
    )
    .run(createId('dt'), projA, sha256(extToken), ts, `member:${extMemberId}`);

  return {
    app,
    ts,
    adminCookie,
    projA,
    projB,
    reviewHost,
    epWeb,
    kpiId,
    req1,
    req2,
    contractId,
    ruleId,
    fullProductToken,
    fullDevToken,
    scopedToken,
    extToken,
  };
}

describe('Phase C Wave 2A: Closed-Loop MCP, Brief/Relay, Compliance Gates & Served Skill', () => {
  it('exposes get_project_architecture and check_architecture_impact on /mcp and /dev-mcp with strict permission & host boundaries', async () => {
    const fx = await setupAcceptanceFixture();
    try {
      const rpc = (
        url: '/mcp' | '/dev-mcp',
        token: string,
        method: string,
        params?: Record<string, unknown>,
        host = 'localhost'
      ) =>
        fx.app.inject({
          method: 'POST',
          url,
          headers: { authorization: `Bearer ${token}`, host },
          payload: { jsonrpc: '2.0', id: 1, method, params },
        });

      // 1. Product /mcp tools/list includes both tools with readOnlyHint: true
      const prodList = (await rpc('/mcp', fx.fullProductToken, 'tools/list')).json();
      const prodArch = prodList.result.tools.find((t: { name: string }) => t.name === 'get_project_architecture');
      const prodImpact = prodList.result.tools.find((t: { name: string }) => t.name === 'check_architecture_impact');
      assert.ok(prodArch, 'Product /mcp should expose get_project_architecture');
      assert.ok(prodImpact, 'Product /mcp should expose check_architecture_impact');
      assert.equal(prodArch.annotations?.readOnlyHint, true);
      assert.equal(prodImpact.annotations?.readOnlyHint, true);

      // 2. Product /mcp get_project_architecture (omitting projectId uses pinned token project)
      const prodDeliveryRes = (
        await rpc('/mcp', fx.fullProductToken, 'tools/call', {
          name: 'get_project_architecture',
          arguments: { section: 'delivery' },
        })
      ).json();
      assert.ok(!prodDeliveryRes.result.isError, prodDeliveryRes.result.content[0].text);
      const delivery = JSON.parse(prodDeliveryRes.result.content[0].text);
      assert.equal(delivery.totals.totalAppetiteDays, 10, 'Two 5-day requirements must sum to 10 days');
      assert.equal(delivery.groups[0].kpiId, fx.kpiId);
      assert.equal(delivery.groups[0].totalAppetiteDays, 10);

      // 3. Product /mcp check_architecture_impact finds requirement, contract, and rule
      const prodImpactRes = (
        await rpc('/mcp', fx.fullProductToken, 'tools/call', {
          name: 'check_architecture_impact',
          arguments: { kind: 'entity', key: 'Order' },
        })
      ).json();
      assert.ok(!prodImpactRes.result.isError, prodImpactRes.result.content[0].text);
      const impact = JSON.parse(prodImpactRes.result.content[0].text);
      const hitKinds = new Set(impact.groups.map((g: { kind: string }) => g.kind));
      assert.ok(hitKinds.has('requirement'), 'impact should include requirement');
      assert.ok(hitKinds.has('contract'), 'impact should include contract');
      assert.ok(hitKinds.has('rule'), 'impact should include effective rule');

      // 4. Dev /dev-mcp tools/list omits projectId from schema!
      const devList = (await rpc('/dev-mcp', fx.fullDevToken, 'tools/list')).json();
      const devArch = devList.result.tools.find((t: { name: string }) => t.name === 'get_project_architecture');
      const devImpact = devList.result.tools.find((t: { name: string }) => t.name === 'check_architecture_impact');
      assert.ok(devArch, 'Dev /dev-mcp should expose get_project_architecture on workbench host');
      assert.ok(devImpact, 'Dev /dev-mcp should expose check_architecture_impact on workbench host');
      assert.equal(Object.hasOwn(devArch.inputSchema.properties, 'projectId'), false, 'Dev schema must omit projectId');
      assert.equal(Object.hasOwn(devImpact.inputSchema.properties, 'projectId'), false, 'Dev schema must omit projectId');

      // Dev /dev-mcp rejects passing projectId as unknown argument
      const devUnknownProj = (
        await rpc('/dev-mcp', fx.fullDevToken, 'tools/call', {
          name: 'get_project_architecture',
          arguments: { projectId: fx.projA },
        })
      ).json();
      assert.equal(devUnknownProj.result.isError, true);

      // Dev /dev-mcp confirmedOnly: req2 is draft-only so Dev impact must NOT leak req2!
      const devImpactRes = (
        await rpc('/dev-mcp', fx.fullDevToken, 'tools/call', {
          name: 'check_architecture_impact',
          arguments: { kind: 'entity', key: 'Order' },
        })
      ).json();
      assert.ok(!devImpactRes.result.isError, devImpactRes.result.content[0].text);
      const devImpactData = JSON.parse(devImpactRes.result.content[0].text);
      const allDevHitIds = devImpactData.groups.flatMap((g: { hits: Array<{ id: string }> }) => g.hits.map(h => h.id));
      assert.ok(allDevHitIds.includes(fx.req1), 'Dev impact should include confirmed req1');
      assert.ok(!allDevHitIds.includes(fx.req2), 'Dev impact must NOT leak draft-only req2');

      // 5. Formal review host MUST hide and deny both tools on /dev-mcp even with a project-wide token
      const reviewHostList = (await rpc('/dev-mcp', fx.fullDevToken, 'tools/list', undefined, fx.reviewHost)).json();
      assert.ok(
        !reviewHostList.result.tools.some((t: { name: string }) => t.name === 'get_project_architecture'),
        'Review host must hide get_project_architecture'
      );
      assert.ok(
        !reviewHostList.result.tools.some((t: { name: string }) => t.name === 'check_architecture_impact'),
        'Review host must hide check_architecture_impact'
      );
      const reviewHostCall = (
        await rpc(
          '/dev-mcp',
          fx.fullDevToken,
          'tools/call',
          { name: 'get_project_architecture', arguments: { section: 'summary' } },
          fx.reviewHost
        )
      ).json();
      assert.equal(reviewHostCall.result.isError, true, 'Review host must deny direct tools/call');

      // 6. Scoped review member & external review role denied on both /mcp and /dev-mcp
      for (const tok of [fx.scopedToken, fx.extToken]) {
        const mListRes = await rpc('/mcp', tok, 'tools/list');
        assert.ok(
          mListRes.statusCode === 401 ||
            !mListRes.json().result.tools.some((t: { name: string }) => t.name === 'get_project_architecture')
        );
        const mCallRes = await rpc('/mcp', tok, 'tools/call', {
          name: 'get_project_architecture',
          arguments: { section: 'summary' },
        });
        assert.ok(mCallRes.statusCode === 401 || mCallRes.json().result?.isError === true);

        const dListRes = await rpc('/dev-mcp', tok, 'tools/list');
        assert.ok(
          dListRes.statusCode === 401 ||
            !dListRes.json().result.tools.some((t: { name: string }) => t.name === 'check_architecture_impact')
        );
        const dCallRes = await rpc('/dev-mcp', tok, 'tools/call', {
          name: 'check_architecture_impact',
          arguments: { kind: 'entity', key: 'Order' },
        });
        assert.ok(dCallRes.statusCode === 401 || dCallRes.json().result?.isError === true);
      }

      // 7. Empty allowedRequirementIds set also denied
      const emptySetDenied = executeProductTool(
        fx.app.db,
        'get_project_architecture',
        { projectId: fx.projA },
        {
          actor: 'scoped-empty',
          source: 'session',
          workbenchRole: 'pm',
          allowedRequirementIds: new Set<string>(),
        }
      );
      assert.equal(emptySetDenied.isError, true);
    } finally {
      await fx.app.close();
    }
  });

  it('injects compact architectureContext (<=210 codepoints) into work-order brief & relay, omitting when empty or unauthorized', async () => {
    const fx = await setupAcceptanceFixture();
    try {
      // Create work order in Project A (has architecture)
      const woARes = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/work-orders`,
        headers: { cookie: fx.adminCookie },
        payload: { goal: '实现订单详情页', requirementId: fx.req1 },
      });
      assert.equal(woARes.statusCode, 201, woARes.body);
      const woAId = woARes.json().workOrder.id as string;

      // Confirm scope so brief version is frozen
      const confirmRes = await fx.app.inject({
        method: 'POST',
        url: `/api/work-orders/${woAId}/stage-action`,
        headers: { cookie: fx.adminCookie },
        payload: { action: 'confirm_scope', scope: { acceptance: ['支持 RORD- 订单号展示'] } },
      });
      assert.equal(confirmRes.statusCode, 200, confirmRes.body);

      const briefA = (
        await fx.app.inject({ url: `/api/work-orders/${woAId}/brief`, headers: { cookie: fx.adminCookie } })
      ).json();
      assert.ok(briefA.fullBrief.includes('架构约束：'), 'Brief should include architecture context');
      assert.ok(briefA.fullBrief.includes('get_project_architecture'), 'Brief should include pointer');

      // Relay for authorized caller
      const relayAuth = executeProductTool(
        fx.app.db,
        'get_work_order_relay',
        { workOrderId: woAId },
        { actor: 'admin-u', source: 'session', workbenchRole: 'admin' }
      );
      assert.ok(!relayAuth.isError, relayAuth.content[0].text);
      const relayData = JSON.parse(relayAuth.content[0].text);
      assert.equal(typeof relayData.architectureContext, 'string');
      assert.ok(Array.from(relayData.architectureContext).length <= 210, 'architectureContext must be <= 210 codepoints');
      assert.equal(relayData.confirmedBrief, briefA.fullBrief, 'confirmedBrief must remain byte-equal to signed fullBrief');

      // Relay for unauthorized (canViewPrd: false) omits architectureContext completely
      const relayNoPrd = executeProductTool(
        fx.app.db,
        'get_work_order_relay',
        { workOrderId: woAId },
        { actor: 'restricted', source: 'dev_token', tokenProjectId: fx.projA, canViewPrd: false, projectScope: new Set([fx.projA]) }
      );
      assert.ok(!relayNoPrd.isError, relayNoPrd.content[0].text);
      const relayNoPrdData = JSON.parse(relayNoPrd.content[0].text);
      assert.equal(relayNoPrdData.architectureContext, undefined);

      // Project B (no architecture records) omits architectureContext completely
      const woBRes = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projB}/work-orders`,
        headers: { cookie: fx.adminCookie },
        payload: { goal: '空白项目调研' },
      });
      assert.equal(woBRes.statusCode, 201, woBRes.body);
      const woBId = woBRes.json().workOrder.id as string;
      const briefB = (
        await fx.app.inject({ url: `/api/work-orders/${woBId}/brief`, headers: { cookie: fx.adminCookie } })
      ).json();
      assert.ok(!briefB.fullBrief.includes('架构约束：'), 'Empty architecture project must omit architecture section');

      const relayB = executeProductTool(
        fx.app.db,
        'get_work_order_relay',
        { workOrderId: woBId },
        { actor: 'admin-u', source: 'session', workbenchRole: 'admin' }
      );
      assert.equal(JSON.parse(relayB.content[0].text).architectureContext, undefined);
    } finally {
      await fx.app.close();
    }
  });

  it('enforces 409 architecture_noncompliant on submitOrder and confirmMilestoneInTx, and returns architectureFindings in previews & preflight', async () => {
    const fx = await setupAcceptanceFixture();
    try {
      // Create a page under req2 with an illegal state transition in spec_md
      const pageRes = await fx.app.inject({
        method: 'POST',
        url: `/api/requirements/${fx.req2}/pages`,
        headers: { cookie: fx.adminCookie },
        payload: {
          title: '订单结算页',
          endpointId: fx.epWeb,
          specMd: '## 业务与交互规则\nOrder.state: created -> done',
        },
      });
      assert.equal(pageRes.statusCode, 201, pageRes.body);
      const pageId = pageRes.json().id as string;

      // Save valid v2 page draft via MCP
      const savePage = executeProductTool(
        fx.app.db,
        'save_page_draft',
        { pageId, content: '<!doctype html><html><body><main>Order Checkout</main></body></html>' },
        { actor: 'admin-u', source: 'session', workbenchRole: 'admin' }
      );
      assert.ok(!savePage.isError, savePage.content[0].text);

      // 1. Requirement confirm-all preview returns checklist + architectureFindings
      const previewRes = await fx.app.inject({
        url: `/api/requirements/${fx.req2}/confirm-all/preview`,
        headers: { cookie: fx.adminCookie },
      });
      assert.equal(previewRes.statusCode, 200, previewRes.body);
      const preview = previewRes.json();
      assert.ok(Array.isArray(preview.checklist));
      assert.ok(Array.isArray(preview.architectureFindings));
      assert.ok(
        preview.architectureFindings.some(
          (f: { code: string; severity: string }) => f.code === 'illegal_state_transition' && f.severity === 'error'
        ),
        'Preview should surface illegal_state_transition error'
      );

      // 2. Confirming page / batch-confirming requirement MUST block with 409 architecture_noncompliant
      const blockedConfirm = await fx.app.inject({
        method: 'POST',
        url: `/api/requirements/${fx.req2}/confirm-all`,
        headers: { cookie: fx.adminCookie },
        payload: { checklist: preview.checklist },
      });
      assert.equal(blockedConfirm.statusCode, 409, blockedConfirm.body);
      const blockedConfirmJson = blockedConfirm.json();
      assert.equal(blockedConfirmJson.code, 'architecture_noncompliant');
      assert.ok(Array.isArray(blockedConfirmJson.findings) && blockedConfirmJson.findings.length > 0);

      // 3. Work-order submission with forbidden actor action (viewer:delete) MUST block with 409 architecture_noncompliant
      const woRes = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/work-orders`,
        headers: { cookie: fx.adminCookie },
        payload: { goal: '允许 viewer:delete 删除订单', requirementId: fx.req2, pageId },
      });
      assert.equal(woRes.statusCode, 201, woRes.body);
      const woId = woRes.json().workOrder.id as string;
      await fx.app.inject({
        method: 'POST',
        url: `/api/work-orders/${woId}/stage-action`,
        headers: { cookie: fx.adminCookie },
        payload: { action: 'confirm_scope' },
      });

      const blockedSubmit = await fx.app.inject({
        method: 'POST',
        url: `/api/work-orders/${woId}/stage-action`,
        headers: { cookie: fx.adminCookie },
        payload: { action: 'submit_review', summary: '已实现 viewer:delete' },
      });
      assert.equal(blockedSubmit.statusCode, 409, blockedSubmit.body);
      assert.equal(blockedSubmit.json().code, 'architecture_noncompliant');

      // 4. Fix page spec_md (legal transition created -> paid) and work order goal/title/brief (allowed viewer:read)
      fx.app.db.prepare('UPDATE pages SET spec_md = ? WHERE id = ?').run('## 业务与交互规则\nOrder.state: created -> paid', pageId);
      fx.app.db
        .prepare("UPDATE work_orders SET title = ?, goal = ?, description = '', brief = '' WHERE id = ?")
        .run('允许 viewer:read 查看订单', '允许 viewer:read 查看订单', woId);

      // Now submitOrder succeeds!
      const okSubmit = await fx.app.inject({
        method: 'POST',
        url: `/api/work-orders/${woId}/stage-action`,
        headers: { cookie: fx.adminCookie },
        payload: { action: 'submit_review', summary: '已按规范实现 viewer:read' },
      });
      assert.equal(okSubmit.statusCode, 200, okSubmit.body);

      // Now confirm-all succeeds (even if there were advisory warnings, errors are 0)!
      const freshPreview = (
        await fx.app.inject({
          url: `/api/requirements/${fx.req2}/confirm-all/preview`,
          headers: { cookie: fx.adminCookie },
        })
      ).json();
      const okConfirm = await fx.app.inject({
        method: 'POST',
        url: `/api/requirements/${fx.req2}/confirm-all`,
        headers: { cookie: fx.adminCookie },
        payload: { checklist: freshPreview.checklist },
      });
      assert.equal(okConfirm.statusCode, 200, okConfirm.body);

      // 5. Snapshot preflight returns unconfirmed + architectureFindings
      const preflightRes = await fx.app.inject({
        url: `/api/projects/${fx.projA}/snapshots/preflight`,
        headers: { cookie: fx.adminCookie },
      });
      assert.equal(preflightRes.statusCode, 200, preflightRes.body);
      const preflight = preflightRes.json();
      assert.ok(Array.isArray(preflight.unconfirmed));
      assert.ok(Array.isArray(preflight.architectureFindings));

      // 6. Served workbench skill documents the closed-loop tools
      const skillRes = await fx.app.inject({
        url: '/api/skills/shishi-workbench/SKILL.md',
        headers: { cookie: fx.adminCookie },
      });
      assert.equal(skillRes.statusCode, 200, skillRes.body);
      assert.ok(skillRes.body.includes('get_project_context_pack'));
      assert.ok(skillRes.body.includes('get_project_architecture'));
      assert.ok(skillRes.body.includes('check_architecture_impact'));
      assert.ok(skillRes.body.includes('propose_architecture_adr'));
    } finally {
      await fx.app.close();
    }
  });

  it('enforces architecture compliance in snapshot worker (preflight, prepare_publish, activate_check) and allows warnings', async () => {
    const fx = await setupAcceptanceFixture();
    try {
      // Create an initial candidate snapshot while confirmed req1 is compliant (with an advisory P0 strategy_gap warning)
      fx.app.db.prepare('UPDATE requirements SET appetite_days = NULL WHERE id = ?').run(fx.req1);
      const warnPreflight = executeSnapshotWorkerOp(fx.app.db, {
        op: 'preflight',
        dbPath: ':memory:',
        projectId: fx.projA,
      }) as { unconfirmed: unknown[]; architectureFindings: Array<{ code: string; severity: string }> };
      assert.ok(
        warnPreflight.architectureFindings.some(f => f.code === 'strategy_gap' && f.severity === 'warning'),
        'preflight should surface advisory warning findings'
      );

      // Advisory warning MUST NOT block publish (acknowledgeUnconfirmed: true because req2 is draft-only)
      const createCandidate = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/snapshots`,
        headers: { cookie: fx.adminCookie },
        payload: { versionLabel: 'R1', activate: false, acknowledgeUnconfirmed: true },
      });
      assert.equal(createCandidate.statusCode, 201, createCandidate.body);
      const snapId = createCandidate.json().snapshot.id as string;

      // Introduce an error-level violation into confirmed milestone of req1
      fx.app.db
        .prepare("UPDATE milestones SET content = ? WHERE project_id = ? AND entity_type = 'requirement_prd' AND entity_id = ?")
        .run('Order.state: created -> done\nRORD-000101', fx.projA, fx.req1);

      // 1. preflight returns architectureFindings with error
      const errPreflight = executeSnapshotWorkerOp(fx.app.db, {
        op: 'preflight',
        dbPath: ':memory:',
        projectId: fx.projA,
      }) as { unconfirmed: unknown[]; architectureFindings: Array<{ code: string; severity: string }> };
      assert.ok(
        errPreflight.architectureFindings.some(f => f.code === 'illegal_state_transition' && f.severity === 'error'),
        'worker preflight must report confirmed error-level violation'
      );

      // 2. prepare_publish blocks with 409 architecture_noncompliant even when acknowledgeUnconfirmed: true
      assert.throws(
        () =>
          executeSnapshotWorkerOp(fx.app.db, {
            op: 'prepare_publish',
            dbPath: ':memory:',
            projectId: fx.projA,
            activate: true,
            acknowledgeUnconfirmed: true,
          }),
        (err: unknown) => {
          assert.ok(err instanceof CommandError);
          assert.equal(err.statusCode, 409);
          assert.equal(err.code, 'architecture_noncompliant');
          assert.ok(Array.isArray(err.details?.findings) && err.details.findings.length > 0);
          return true;
        }
      );

      const blockedPublish = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/snapshots`,
        headers: { cookie: fx.adminCookie },
        payload: { versionLabel: 'R2', activate: true, acknowledgeUnconfirmed: true },
      });
      assert.equal(blockedPublish.statusCode, 409, blockedPublish.body);
      assert.equal(blockedPublish.json().code, 'architecture_noncompliant');
      assert.ok(Array.isArray(blockedPublish.json().findings) && blockedPublish.json().findings.length > 0);

      // 3. activate_check blocks with 409 architecture_noncompliant even when acknowledgeUnconfirmed: true
      assert.throws(
        () =>
          executeSnapshotWorkerOp(fx.app.db, {
            op: 'activate_check',
            dbPath: ':memory:',
            projectId: fx.projA,
            snapId,
            acknowledgeUnconfirmed: true,
          }),
        (err: unknown) => {
          assert.ok(err instanceof CommandError);
          assert.equal(err.statusCode, 409);
          assert.equal(err.code, 'architecture_noncompliant');
          assert.ok(Array.isArray(err.details?.findings) && err.details.findings.length > 0);
          return true;
        }
      );

      const blockedActivate = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/snapshots/${snapId}/activate`,
        headers: { cookie: fx.adminCookie },
        payload: { acknowledgeUnconfirmed: true },
      });
      assert.equal(blockedActivate.statusCode, 409, blockedActivate.body);
      assert.equal(blockedActivate.json().code, 'architecture_noncompliant');
      assert.ok(Array.isArray(blockedActivate.json().findings) && blockedActivate.json().findings.length > 0);

      // 4. Fix confirmed milestone violation -> activate_check & prepare_publish succeed
      fx.app.db
        .prepare("UPDATE milestones SET content = ? WHERE project_id = ? AND entity_type = 'requirement_prd' AND entity_id = ?")
        .run('Order.state: created -> paid\nRORD-000101', fx.projA, fx.req1);

      const okActivate = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/snapshots/${snapId}/activate`,
        headers: { cookie: fx.adminCookie },
        payload: { acknowledgeUnconfirmed: true },
      });
      assert.equal(okActivate.statusCode, 200, okActivate.body);

      const okPublish = await fx.app.inject({
        method: 'POST',
        url: `/api/projects/${fx.projA}/snapshots`,
        headers: { cookie: fx.adminCookie },
        payload: { versionLabel: 'R2', activate: true, acknowledgeUnconfirmed: true },
      });
      assert.equal(okPublish.statusCode, 201, okPublish.body);
    } finally {
      await fx.app.close();
    }
  });

  it('exposes propose_architecture_adr on /mcp as draft-only proposed ADR, denies scoped/member/reviewer tokens, and hides from /dev-mcp', async () => {
    const fx = await setupAcceptanceFixture();
    try {
      const rpc = (
        url: '/mcp' | '/dev-mcp',
        authHeader: Record<string, string>,
        method: string,
        params?: Record<string, unknown>
      ) =>
        fx.app.inject({
          method: 'POST',
          url,
          headers: authHeader,
          payload: { jsonrpc: '2.0', id: 1, method, params },
        });

      // 1. /mcp tools/list exposes propose_architecture_adr with readOnlyHint: false
      const prodList = (await rpc('/mcp', { authorization: `Bearer ${fx.fullProductToken}` }, 'tools/list')).json();
      const proposeTool = prodList.result.tools.find((t: { name: string }) => t.name === 'propose_architecture_adr');
      assert.ok(proposeTool, '/mcp should expose propose_architecture_adr to full product token');
      assert.equal(proposeTool.annotations?.readOnlyHint, false);

      // 2. Calling propose_architecture_adr creates a strictly 'proposed' ADR (never 'accepted')
      const createdRes = (
        await rpc('/mcp', { authorization: `Bearer ${fx.fullProductToken}` }, 'tools/call', {
          name: 'propose_architecture_adr',
          arguments: {
            adrId: 'ADR-002',
            title: '统一异步支付回调幂等键',
            context: '支付回调存在重试导致重复入账风险',
            decision: '所有回调请求按 gatewayEventId 幂等去重',
            rejectedAlternatives: [{ option: '仅靠数据库唯一订单号', reason: '无法区分部分退款事件' }],
            affectedScope: { entityKeys: ['Order'], endpointIds: [fx.epWeb], requirementIds: [fx.req1] },
          },
        })
      ).json();
      assert.ok(!createdRes.result.isError, createdRes.result.content[0].text);
      const created = JSON.parse(createdRes.result.content[0].text);
      assert.equal(created.adr.id, 'ADR-002');
      assert.equal(created.adr.status, 'proposed');
      assert.equal(created.adr.revision, 1);

      // Updating draft with expectedRevision: 1 keeps status = 'proposed'
      const updatedRes = (
        await rpc('/mcp', { authorization: `Bearer ${fx.fullProductToken}` }, 'tools/call', {
          name: 'propose_architecture_adr',
          arguments: {
            adrId: 'ADR-002',
            title: '统一异步支付回调幂等键（修订）',
            context: '支付回调存在重试导致重复入账风险',
            decision: '所有回调请求按 gatewayEventId + channel 幂等去重',
            expectedRevision: 1,
          },
        })
      ).json();
      assert.ok(!updatedRes.result.isError, updatedRes.result.content[0].text);
      const updated = JSON.parse(updatedRes.result.content[0].text);
      assert.equal(updated.adr.status, 'proposed');
      assert.equal(updated.adr.revision, 2);

      // Cannot overwrite already accepted ADR-001
      const immutableRes = (
        await rpc('/mcp', { authorization: `Bearer ${fx.fullProductToken}` }, 'tools/call', {
          name: 'propose_architecture_adr',
          arguments: {
            adrId: 'ADR-001',
            title: '篡改已生效 ADR',
            context: 'ctx',
            decision: 'dec',
            expectedRevision: 2,
          },
        })
      ).json();
      assert.equal(immutableRes.result.isError, true);

      // 3. Denied for scoped member token, external customer token, and workbench reviewer
      for (const tok of [fx.scopedToken, fx.extToken]) {
        const listRes = await rpc('/mcp', { authorization: `Bearer ${tok}` }, 'tools/list');
        assert.ok(
          listRes.statusCode === 401 ||
            !listRes.json().result.tools.some((t: { name: string }) => t.name === 'propose_architecture_adr')
        );
        const callRes = await rpc('/mcp', { authorization: `Bearer ${tok}` }, 'tools/call', {
          name: 'propose_architecture_adr',
          arguments: { adrId: 'ADR-003', title: 't', context: 'c', decision: 'd' },
        });
        assert.ok(callRes.statusCode === 401 || callRes.json().result?.isError === true);
      }

      fx.app.db
        .prepare('INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)')
        .run('rev-u', 'rev-u', 'Reviewer', 'reviewer', PASSWORD_HASH, fx.ts);
      const reviewerCookie = 'suria_v2_session=' + createSessionCookieForUser(fx.app.db, 'rev-u');
      const revList = (await rpc('/mcp', { cookie: reviewerCookie }, 'tools/list')).json();
      assert.ok(!revList.result.tools.some((t: { name: string }) => t.name === 'propose_architecture_adr'));
      const revCall = (
        await rpc('/mcp', { cookie: reviewerCookie }, 'tools/call', {
          name: 'propose_architecture_adr',
          arguments: { projectId: fx.projA, adrId: 'ADR-003', title: 't', context: 'c', decision: 'd' },
        })
      ).json();
      assert.equal(revCall.result.isError, true);

      // 4. Hidden from /dev-mcp tools/list and denied on /dev-mcp tools/call
      const devList = (await rpc('/dev-mcp', { authorization: `Bearer ${fx.fullDevToken}` }, 'tools/list')).json();
      assert.ok(
        !devList.result.tools.some((t: { name: string }) => t.name === 'propose_architecture_adr'),
        'propose_architecture_adr must NOT be exposed on /dev-mcp'
      );
      const devCall = (
        await rpc('/dev-mcp', { authorization: `Bearer ${fx.fullDevToken}` }, 'tools/call', {
          name: 'propose_architecture_adr',
          arguments: { adrId: 'ADR-003', title: 't', context: 'c', decision: 'd' },
        })
      ).json();
      assert.equal(devCall.result.isError, true);
    } finally {
      await fx.app.close();
    }
  });
});
