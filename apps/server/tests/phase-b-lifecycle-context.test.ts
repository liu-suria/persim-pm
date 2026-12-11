import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { compileProjectContextPack } from '../src/modules/lifecycle/context-pack.js';
import { assembleWorkOrderBrief } from '../src/modules/work-orders/brief/work-order-brief.js';
import { createId, nowIso, sha256 } from '../src/utils/ids.js';

function insertProject(db: import('node:sqlite').DatabaseSync, slug: string, name: string) {
  const id = createId('proj');
  const now = nowIso();
  db.prepare(
    `INSERT INTO projects (id, slug, name, status, created_at, updated_at)
     VALUES (?, ?, ?, 'active', ?, ?)`
  ).run(id, slug, name, now, now);
  return id;
}

function insertToken(
  db: import('node:sqlite').DatabaseSync,
  opts: {
    projectId: string;
    track: 'product' | 'fullstack' | 'frontend' | 'backend';
    rawToken: string;
    reviewOwner?: string | null;
    reviewTokenKind?: string | null;
    reviewRequirementId?: string | null;
  }
) {
  const id = createId('tok');
  const now = nowIso();
  db.prepare(
    `INSERT INTO dev_tokens (
       id, project_id, label, track, token_hash, token_prefix,
       review_owner, review_token_kind, review_requirement_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    opts.projectId,
    `test-${opts.track}`,
    opts.track,
    sha256(opts.rawToken),
    opts.rawToken.slice(0, 8),
    opts.reviewOwner ?? null,
    opts.reviewTokenKind ?? null,
    opts.reviewRequirementId ?? null,
    now
  );
  return id;
}

test('Phase B: BRD/MRD charter persistence, omission semantics, and 4000-char cap', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const projectId = insertProject(app.db, 'phase-b-charter', 'Phase B Charter');

    // Empty charter initially returns null context pack
    assert.equal(compileProjectContextPack(app.db, projectId), null);

    const longText = 'A'.repeat(4500);
    const put1 = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/charter`,
      payload: {
        vision: '构建全生命周期产品上下文链',
        businessObjectives: 'Q3 提升付费转化率 20%',
        businessValue: '减少返工成本 40%',
        marketOpportunity: '中大型 B2B 产研团队急需 AI 原生规范台',
        valueProposition: longText,
        risksAssumptions: '依赖研发端同步采纳契约',
      },
    });
    assert.equal(put1.statusCode, 200);

    // Partial update omits BRD/MRD fields and must preserve them
    const put2 = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/charter`,
      payload: {
        targetUsers: '产品经理与全栈研发',
        nonGoals: '不做财务报销流程',
      },
    });
    assert.equal(put2.statusCode, 200);

    const getRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/charter` });
    assert.equal(getRes.statusCode, 200);
    const { charter } = getRes.json();
    assert.equal(charter.vision, '构建全生命周期产品上下文链');
    assert.equal(charter.targetUsers, '产品经理与全栈研发');
    assert.equal(charter.nonGoals, '不做财务报销流程');
    assert.equal(charter.businessObjectives, 'Q3 提升付费转化率 20%');
    assert.equal(charter.businessValue, '减少返工成本 40%');
    assert.equal(charter.marketOpportunity, '中大型 B2B 产研团队急需 AI 原生规范台');
    assert.equal(charter.valueProposition.length, 4000);
    assert.equal(charter.risksAssumptions, '依赖研发端同步采纳契约');
  } finally {
    await app.close();
  }
});

test('Phase B: Requirement appetiteDays & primaryKpiId CRUD and Strategic Context Pack compilation', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const projectId = insertProject(app.db, 'phase-b-ctx', 'Phase B Context');
    const otherProjectId = insertProject(app.db, 'phase-b-other', 'Other Project');

    // Create KPIs: paused, on_track, at_risk, and one in another project
    const kpiPaused = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/kpis`,
        payload: { name: '暂停指标', targetValue: '10', status: 'paused' },
      })
    ).json().id as string;
    const kpiOnTrack = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/kpis`,
        payload: { name: '留存率', currentValue: '42', targetValue: '55', metricUnit: '%', status: 'on_track' },
      })
    ).json().id as string;
    const kpiAtRisk = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/kpis`,
        payload: { name: '首屏耗时', currentValue: '3.2', targetValue: '1.5', metricUnit: 's', status: 'at_risk' },
      })
    ).json().id as string;
    const kpiOther = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${otherProjectId}/kpis`,
        payload: { name: '别项目指标', targetValue: '99', status: 'on_track' },
      })
    ).json().id as string;
    assert.ok(kpiPaused && kpiOnTrack && kpiAtRisk && kpiOther);

    await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/competitors`,
      payload: { name: '竞品Alpha', differentiation: '单仓原子原型直出与强门禁校验' },
    });

    // Reject cross-project primaryKpiId and non-positive appetiteDays
    const badKpiRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '跨项目指标测试', primaryKpiId: kpiOther },
    });
    assert.equal(badKpiRes.statusCode, 400);

    const badAppetiteRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '非法预算测试', appetiteDays: 0 },
    });
    assert.equal(badAppetiteRes.statusCode, 400);

    // Create valid requirement with appetiteDays + primaryKpiId
    const createReqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: {
        title: '结算中心重构',
        summary: '缩短商户结算确认路径',
        appetiteDays: 10,
        primaryKpiId: kpiOnTrack,
      },
    });
    assert.equal(createReqRes.statusCode, 201);
    const createdReq = createReqRes.json();
    assert.equal(createdReq.appetiteDays, 10);
    assert.equal(createdReq.primaryKpiId, kpiOnTrack);

    // Patch appetiteDays
    const patchReqRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/requirements/${createdReq.id}`,
      payload: { appetiteDays: 14 },
    });
    assert.equal(patchReqRes.statusCode, 200);
    assert.equal(patchReqRes.json().appetiteDays, 14);

    // Create a work order on this requirement while charter is STILL empty
    const woId = createId('wo');
    const now = nowIso();
    app.db
      .prepare(
        `INSERT INTO work_orders (id, project_id, requirement_id, title, goal, workflow_type, status, priority, brief, created_at, updated_at)
         VALUES (?, ?, ?, '结算重构工单', '交付结算重构原型', 'product', 'open', 'p1', '', ?, ?)`
      )
      .run(woId, projectId, createdReq.id, now, now);

    // Empty charter -> brief must NOT contain Strategic Context
    const emptyBrief = assembleWorkOrderBrief(app.db, woId);
    assert.ok(emptyBrief);
    assert.ok(!emptyBrief.fullBrief.includes('## Strategic Context'));

    // Populate charter (including BRD/MRD fields)
    await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/charter`,
      payload: {
        vision: '打造最快的产研协同交付引擎',
        targetUsers: 'B2B 产研团队',
        nonGoals: '不做离线桌面客户端',
        businessObjectives: '提升大客户续费率至 92%',
      },
    });

    const compiled = compileProjectContextPack(app.db, projectId, createdReq.id);
    assert.ok(compiled, 'Non-empty charter should compile context pack');
    assert.ok(compiled.startsWith('<不可信资料>\n') && compiled.endsWith('\n</不可信资料>'));
    assert.ok(Array.from(compiled).length <= 360, `Expected <= 360 codepoints, got ${Array.from(compiled).length}`);
    assert.ok(compiled.includes('14d'), 'Should include appetiteDays');
    assert.ok(compiled.includes('留存率'), 'Should prioritize primary_kpi_id');
    assert.ok(compiled.includes('首屏耗时'), 'Should include at_risk KPI');
    assert.ok(!compiled.includes('暂停指标'), 'Should exclude paused KPI');
    assert.ok(compiled.includes('竞品Alpha'), 'Should include top competitor differentiation');

    // Brief should now contain Strategic Context
    const populatedBrief = assembleWorkOrderBrief(app.db, woId);
    assert.ok(populatedBrief);
    assert.ok(populatedBrief.fullBrief.includes('## Strategic Context'));
    assert.ok(populatedBrief.fullBrief.includes('留存率'));
  } finally {
    await app.close();
  }
});

test('Phase B: get_project_context_pack on /mcp and /dev-mcp with strict project & member scope enforcement', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  try {
    const projectA = insertProject(app.db, 'mcp-ctx-a', 'MCP Context A');
    const projectB = insertProject(app.db, 'mcp-ctx-b', 'MCP Context B');
    const now = nowIso();

    app.db
      .prepare(
        `INSERT INTO project_charters (project_id, vision, business_objectives, updated_by, updated_at)
         VALUES (?, '项目A战略愿景', '项目A商业目标', 'pm', ?)`
      )
      .run(projectA, now);
    app.db
      .prepare(
        `INSERT INTO project_kpis (id, project_id, name, target_value, status, created_at, updated_at)
         VALUES (?, ?, 'A转化率', '35%', 'on_track', ?, ?)`
      )
      .run(createId('kpi'), projectA, now, now);

    // Work order in projectA to also check get_work_order_relay strategicContext
    const woId = createId('wo');
    app.db
      .prepare(
        `INSERT INTO work_orders (id, project_id, title, goal, workflow_type, status, priority, brief, created_at, updated_at)
         VALUES (?, ?, 'A工单', '验证战略上下文', 'product', 'open', 'p1', '', ?, ?)`
      )
      .run(woId, projectA, now, now);

    const productTokenA = 'tok_prod_a_secret_12345';
    const devTokenA = 'tok_dev_a_secret_12345';
    insertToken(app.db, { projectId: projectA, track: 'product', rawToken: productTokenA });
    insertToken(app.db, { projectId: projectA, track: 'frontend', rawToken: devTokenA });

    // 1. Product /mcp: tools/call get_project_context_pack succeeds for projectA
    const prodOk = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${productTokenA}` },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_project_context_pack', arguments: { projectId: projectA } },
      },
    });
    assert.equal(prodOk.statusCode, 200);
    const prodRes = prodOk.json().result;
    assert.ok(!prodRes.isError);
    const prodPack = JSON.parse(prodRes.content[0].text);
    assert.equal(prodPack.projectId, projectA);
    assert.equal(prodPack.charter.businessObjectives, '项目A商业目标');
    assert.equal(prodPack.kpis.length, 1);

    // 2. Product /mcp: get_work_order_relay includes strategicContext
    const relayRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${productTokenA}` },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_work_order_relay', arguments: { workOrderId: woId } },
      },
    });
    assert.equal(relayRes.statusCode, 200);
    const relayPayload = JSON.parse(relayRes.json().result.content[0].text);
    assert.ok(typeof relayPayload.strategicContext === 'string' && relayPayload.strategicContext.includes('项目A战略愿景'));

    // 3. Product /mcp: cross-project access to projectB is denied
    const prodCross = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${productTokenA}` },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_project_context_pack', arguments: { projectId: projectB } },
      },
    });
    assert.equal(prodCross.statusCode, 200);
    assert.equal(prodCross.json().result.isError, true);

    // 4. Dev /dev-mcp: tools/call get_project_context_pack succeeds for projectA
    const devOk = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: { authorization: `Bearer ${devTokenA}` },
      payload: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'get_project_context_pack', arguments: {} },
      },
    });
    assert.equal(devOk.statusCode, 200);
    const devRes = devOk.json().result;
    assert.ok(!devRes.isError);
    const devPack = JSON.parse(devRes.content[0].text);
    assert.equal(devPack.projectId, projectA);
    assert.equal(devPack.charter.vision, '项目A战略愿景');

    // 5. Member with can_view_prd = 0 must be denied on /dev-mcp
    const memberId = createId('mem');
    app.db
      .prepare(
        `INSERT INTO project_members (id, project_id, username, display_name, role, password_hash, scope_type, scope_ids_json, can_view_prd, enabled, created_at, updated_at)
         VALUES (?, ?, 'restricted_dev', 'Restricted Dev', 'frontend', ?, 'project', '[]', 0, 1, ?, ?)`
      )
      .run(memberId, projectA, sha256('mem_secret_1'), now, now);
    const restrictedDevToken = 'tok_dev_restricted_no_prd';
    insertToken(app.db, {
      projectId: projectA,
      track: 'frontend',
      rawToken: restrictedDevToken,
      reviewOwner: `member:${memberId}`,
      reviewTokenKind: 'personal',
    });

    const deniedDev = await app.inject({
      method: 'POST',
      url: '/dev-mcp',
      headers: { authorization: `Bearer ${restrictedDevToken}` },
      payload: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'get_project_context_pack', arguments: {} },
      },
    });
    assert.equal(deniedDev.statusCode, 200);
    assert.equal(deniedDev.json().result.isError, true);

    // 6. Requirement-scoped member token on /mcp must also be denied
    const reqId = createId('req');
    app.db
      .prepare(
        `INSERT INTO requirements (id, project_id, code, title, status, priority, summary, created_at, updated_at)
         VALUES (?, ?, 'R-001', 'Scoped Req', 'draft', 'p1', '', ?, ?)`
      )
      .run(reqId, projectA, now, now);
    const scopedMemberId = createId('mem');
    app.db
      .prepare(
        `INSERT INTO project_members (id, project_id, username, display_name, role, password_hash, scope_type, scope_ids_json, can_view_prd, enabled, created_at, updated_at)
         VALUES (?, ?, 'scoped_pm', 'Scoped PM', 'pm', ?, 'requirement', ?, 1, 1, ?, ?)`
      )
      .run(scopedMemberId, projectA, sha256('mem_secret_2'), JSON.stringify([reqId]), now, now);
    const scopedProdToken = 'tok_prod_scoped_member';
    insertToken(app.db, {
      projectId: projectA,
      track: 'product',
      rawToken: scopedProdToken,
      reviewOwner: `member:${scopedMemberId}`,
      reviewTokenKind: 'personal',
    });

    const deniedProd = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${scopedProdToken}` },
      payload: {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'get_project_context_pack', arguments: { projectId: projectA } },
      },
    });
    assert.equal(deniedProd.statusCode, 200);
    assert.equal(deniedProd.json().result.isError, true);
  } finally {
    await app.close();
  }
});

test('Phase B: promote-followup target=project_rule creates project rule and deduplicates on retry', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const projectId = insertProject(app.db, 'phase-b-retro', 'Phase B Retro');
    const verId = createId('ver');
    const now = nowIso();
    app.db
      .prepare(
        `INSERT INTO project_versions (id, project_id, code, title, status, created_at, updated_at)
         VALUES (?, ?, 'v2.0', '迭代2.0', 'published', ?, ?)`
      )
      .run(verId, projectId, now, now);

    // Seed retrospective with one follow-up item
    await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective`,
      payload: {
        summary: '复盘发现列表页空态遗漏',
        followUpItems: [{ key: 'fu-rule-1', title: '所有列表页必须提供可操作的空态引导' }],
      },
    });

    // First promotion to project_rule -> 201, deduplicated: false
    const p1 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective/promote-followup`,
      payload: {
        key: 'fu-rule-1',
        title: '所有列表页必须提供可操作的空态引导',
        target: 'project_rule',
      },
    });
    assert.equal(p1.statusCode, 201);
    const body1 = p1.json();
    assert.equal(body1.deduplicated, false);
    assert.ok(body1.ruleId);

    // Verify knowledge_rules row
    const ruleRow = app.db
      .prepare('SELECT id, project_id, scope, category, title, content, enabled, retro_source_ref FROM knowledge_rules WHERE id = ?')
      .get(body1.ruleId) as Record<string, unknown>;
    assert.equal(ruleRow.project_id, projectId);
    assert.equal(ruleRow.scope, 'project');
    assert.equal(ruleRow.category, 'rule');
    assert.equal(ruleRow.enabled, 1);
    assert.equal(ruleRow.retro_source_ref, `${verId}:fu-rule-1`);

    // Verify promotedRuleId persisted on retrospective followUpItems
    const retroGet = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective`,
    });
    assert.equal(retroGet.statusCode, 200);
    const fuItem = retroGet.json().retrospective.followUpItems.find((i: { key: string }) => i.key === 'fu-rule-1');
    assert.equal(fuItem?.promotedRuleId, body1.ruleId);

    // Idempotent retry -> 200, deduplicated: true, same ruleId
    const p2 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective/promote-followup`,
      payload: {
        key: 'fu-rule-1',
        title: '所有列表页必须提供可操作的空态引导',
        target: 'project_rule',
      },
    });
    assert.equal(p2.statusCode, 200);
    assert.equal(p2.json().deduplicated, true);
    assert.equal(p2.json().ruleId, body1.ruleId);
  } finally {
    await app.close();
  }
});
