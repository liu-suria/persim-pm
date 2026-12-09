import assert from 'node:assert/strict';
import test from 'node:test';
import { delegationChoices } from '../src/modules/work-orders/step-executions.js';
import { buildDefaultPipeline, selectDeliveryKind } from '../src/modules/work-order-model/work-order-pipeline.js';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';
import type { WorkOrderExecutionView } from '@persim/shared';

test('parallel step ownership, handoff, identity, human assessment and project-scoped future delegation', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>, status = 200) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', { name: '执行项目', slug: 'step-attempts' }, 201)).id;
  const req = (await post('/api/projects/' + project + '/requirements', { title: '门店资料' }, 201)).id;
  const create = (steps: Record<string, string>, expected = 201) =>
    post(
      '/api/projects/' + project + '/work-orders',
      { goal: '制作门店页面原型', requirementId: req, delegation: { steps } },
      expected,
    );
  const id = (await create({ prototype: 'A', prd: 'B' })).workOrder.id;
  const path = '/api/work-orders/' + id;
  const stage = (payload: Record<string, unknown>, expected = 200) => post(path + '/stage-action', payload, expected);
  const cmd = (taskId: string, action: string, args: Record<string, unknown> = {}, expected = 200) =>
    post(path + '/executions', { taskId, action, ...args }, expected);
  const mcp = (token: string, name: string, args: Record<string, unknown>) =>
    executeProductTool(
      app.db,
      name,
      { workOrderId: id, ...args },
      {
        actor: 'mcp:product:共享标签',
        tokenId: token,
        source: 'dev_token',
        tokenTrack: 'product',
        tokenProjectId: project,
        projectScope: new Set([project]),
      },
      '',
    );
  const latest = (view: WorkOrderExecutionView, task: string) => view.tasks.find((t) => t.id === task)!.attempts[0]!;
  await stage({ action: 'confirm_scope', scope: { acceptance: ['支持退款'] } });
  const attempts = await Promise.all(
    [1, 2].map(() =>
      app.inject({
        method: 'POST',
        url: path + '/executions',
        payload: { taskId: 'prototype', agent: 'A', action: 'claim' },
      }),
    ),
  );
  assert.deepEqual(attempts.map((x) => x.statusCode).sort(), [200, 409]);
  const a = latest(attempts.find((x) => x.statusCode === 200)!.json(), 'prototype');
  assert.deepEqual(a.criteria.slice(-1), ['支持退款']);
  assert.equal(a.version?.number, 1);
  const claim = {
    taskId: 'prd',
    action: 'claim',
    agent: 'B',
    model: 'reported',
  };
  assert.equal(mcp('token1', 'execute_work_order_step', { ...claim, actor: 'spoof', source: 'manual' }).isError, true);
  const bResult = mcp('token1', 'execute_work_order_step', claim);
  assert.ok(!bResult.isError, bResult.content[0].text);
  const b = latest(JSON.parse(bResult.content[0].text), 'prd');
  assert.equal(b.actor, 'mcp:product:共享标签');
  assert.equal(b.source, 'mcp:dev_token');
  assert.equal(
    mcp('token2', 'execute_work_order_step', {
      taskId: 'prd',
      action: 'deliver',
      attemptId: b.id,
      summary: '冒名',
      evidence: '稿',
    }).isError,
    true,
  );
  assert.equal(
    mcp('token2', 'save_prd_draft', { attemptId: b.id, requirementId: req, content: 'wrong credential' }).isError,
    true,
  );
  const unbound = executeProductTool(
    app.db,
    'save_prd_draft',
    { requirementId: req, content: 'outside attempt' },
    { actor: 'outside', source: 'session', workbenchRole: 'pm' },
    '',
  );
  assert.equal(unbound.isError, true);
  const saved = mcp('token1', 'save_prd_draft', {
    attemptId: b.id,
    requirementId: req,
    content: '## 门店退款\n同步退款依据',
  });
  assert.ok(!saved.isError, saved.content[0].text);
  const writes = latest((await app.inject({ url: path + '/executions' })).json(), 'prd').writes;
  assert.ok(writes?.some((w) => w.artifact === req && w.revision && w.tool === 'save_prd_draft'));
  assert.equal(mcp('token1', 'advance_work_order_task', { taskId: 'prd', action: 'complete_task' }).isError, true);
  await stage({ action: 'toggle_task', taskId: 'prototype' }, 409);
  assert.equal(
    (await app.inject({ method: 'PATCH', url: path, payload: { pipeline: { tasks: [] } } })).statusCode,
    409,
  );
  await stage({ action: 'submit_review' }, 409);
  const transfer = latest(
    await cmd('prototype', 'handoff', { attemptId: a.id, agent: 'C', summary: '待核验退款', evidence: '草稿第一版' }),
    'prototype',
  );
  assert.equal(transfer.handedTo, 'C');
  assert.equal(transfer.state, 'handed_off');
  await cmd('prototype', 'claim', { agent: 'C' }, 409);
  const c = latest(await cmd('prototype', 'claim', { previousAttemptId: a.id, agent: 'C' }), 'prototype');
  assert.equal(c.predecessorId, a.id);
  assert.deepEqual(c.version, a.version);
  await cmd('prototype', 'deliver', { attemptId: a.id, summary: 'stale', evidence: 'stale' }, 409);
  await cmd('prototype', 'deliver', { attemptId: c.id, summary: '退款面板', evidence: '截图 1' });
  assert.equal(
    mcp('token1', 'execute_work_order_step', {
      taskId: 'prototype',
      action: 'evaluate',
      attemptId: c.id,
      outcome: 'pass',
      condition: '支持退款',
      reasoning: '自评',
    }).isError,
    true,
  );
  await cmd(
    'prototype',
    'evaluate',
    { attemptId: c.id, outcome: 'omission', condition: '虚构条件', reasoning: '少按钮' },
    400,
  );
  await cmd('prototype', 'evaluate', {
    attemptId: c.id,
    outcome: 'omission',
    condition: '支持退款',
    reasoning: '缺少申请按钮',
  });
  const d = latest(await cmd('prototype', 'claim', { previousAttemptId: c.id, agent: 'C' }), 'prototype');
  await cmd('prototype', 'deliver', { attemptId: d.id, summary: '已补齐按钮', evidence: '截图 2' });
  await cmd('prototype', 'evaluate', {
    attemptId: d.id,
    outcome: 'pass',
    condition: '支持退款',
    reasoning: '可以提交退款',
  });
  const choices = async () =>
    (
      await app.inject({
        url: '/api/projects/' + project + '/work-order-delegation?workflowType=product&deliveryKind=product',
      })
    ).json();
  const stats = (await choices()).tasks
    .find((t: { id: string }) => t.id === 'prototype')
    .agents.find((x: { agent: string }) => x.agent === 'C');
  assert.deepEqual([stats.firstPassed, stats.firstDecided, stats.counts.pass, stats.counts.omission], [0, 1, 1, 1]);
  assert.equal(stats.samples[0].orderId, id);
  await cmd('prototype', 'prefer', { agent: 'C', preference: 'blocked' });
  await create({ prototype: 'C' }, 409);
  await create({ prd: 'C' });
  await cmd('prototype', 'prefer', { agent: 'C', preference: 'preferred' });
  await create({ prototype: 'C' });
  assert.ok((await choices()).recent.includes('C'));
  const unknown = (await create({})).workOrder.id;
  assert.deepEqual(
    (await app.inject({ url: '/api/work-orders/' + unknown + '/executions' }))
      .json()
      .tasks.flatMap((t: { attempts: unknown[] }) => t.attempts),
    [],
  );
});

test('scoped readers cannot recover a former reference through a historical step, case or MCP handoff', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const p = (await post('/api/projects', { name: 'history-boundary', slug: 'history-boundary' })).id;
  const a = (await post('/api/projects/' + p + '/requirements', { title: 'A' })).id;
  const b = (await post('/api/projects/' + p + '/requirements', { title: 'B' })).id;
  const id = (
    await post('/api/projects/' + p + '/work-orders', {
      goal: '调查门店为什么漏单',
      requirementId: a,
      linkedRequirementIds: [b],
    })
  ).workOrder.id;
  const path = '/api/work-orders/' + id;
  await post(path + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['B 档案的受限判定'] } });
  const old = (await app.inject({ url: path + '/brief' })).json().version;
  assert.equal(
    (await app.inject({ method: 'PATCH', url: path, payload: { linkedRequirementIds: [] } })).statusCode,
    200,
  );
  await post(path + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['A 档案的判定'] } });
  const run = await post(path + '/executions', {
    taskId: 'report',
    action: 'claim',
    agent: '小陈',
    briefVersionId: old.id,
  });
  const attempt = run.tasks.find((x: { id: string }) => x.id === 'report').attempts[0];
  await post(path + '/executions', {
    taskId: 'report',
    action: 'deliver',
    attemptId: attempt.id,
    summary: 'B 的历史调查',
    evidence: 'B 样本编号',
  });
  const restricted = executeProductTool(
    app.db,
    'get_work_order_relay',
    { workOrderId: id },
    {
      source: 'dev_token',
      actor: 'reader',
      tokenProjectId: p,
      projectScope: new Set([p]),
      allowedRequirementIds: new Set([a]),
      canViewPrd: true,
    },
    '',
  );
  assert.ok(!restricted.isError, restricted.content[0].text);
  const relay = JSON.parse(restricted.content[0].text);
  assert.deepEqual(relay.stepExecutions.tasks.find((x: { id: string }) => x.id === 'report').attempts, []);
  assert.ok(!JSON.stringify(relay.stepExecutions).includes('B 样本编号'));
  await post(path + '/executions', {
    taskId: 'report',
    action: 'evaluate',
    attemptId: attempt.id,
    outcome: 'omission',
    condition: 'B 档案的受限判定',
    reasoning: '旧凭据没有核对',
  });
  const restrictedActor = {
    source: 'dev_token' as const,
    actor: 'reader',
    tokenProjectId: p,
    projectScope: new Set([p]),
    allowedRequirementIds: new Set([a]),
    canViewPrd: true,
  };
  const next = executeProductTool(
    app.db,
    'execute_work_order_step',
    { workOrderId: id, taskId: 'report', action: 'claim', agent: '小陈' },
    restrictedActor,
    '',
  );
  assert.ok(!next.isError, next.content[0].text);
  const nextId = JSON.parse(next.content[0].text).tasks.find((x: { id: string }) => x.id === 'report').attempts[0].id;
  await post(path + '/executions', {
    taskId: 'report',
    action: 'deliver',
    attemptId: nextId,
    summary: 'A 结论',
    evidence: 'A 记录',
  });
  await post(path + '/executions', {
    taskId: 'report',
    action: 'evaluate',
    attemptId: nextId,
    outcome: 'pass',
    condition: 'A 档案的判定',
    reasoning: '核过 A 记录',
  });
  const pipeline = buildDefaultPipeline('open', 'product');
  selectDeliveryKind(pipeline, 'research');
  const choices = delegationChoices(app.db, p, pipeline, restrictedActor);
  const stats = choices.tasks.find((t) => t.id === 'report')!.agents[0]!;
  assert.deepEqual([stats.firstPassed, stats.firstDecided, stats.counts.pass, stats.counts.omission], [0, 0, 1, 0]);
  assert.ok(!JSON.stringify(choices).includes('旧凭据'));
});
