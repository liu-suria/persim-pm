import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';
import { readBrief } from '../src/modules/work-orders/brief/brief-versions.js';
import { decisionsForOrder } from '../src/modules/work-orders/owner-decisions.js';

test('owner can answer from the original conversation, share selected decisions and explicitly sign a changed acceptance basis', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const get = async (url: string) => (await app.inject({ url })).json();
  const post = async (url: string, payload: Record<string, unknown>, status = 200) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  const p = (await post('/api/projects', { name: '决策', slug: 'decisions' }, 201)).id;
  const projects = async (project: string, title: string) =>
    (await post('/api/projects/' + project + '/requirements', { title }, 201)).id;
  const req = await projects(p, '来源资料'),
    otherReq = await projects(p, '协作资料');
  const create = async (r: string, title: string, project = p) =>
    (await post('/api/projects/' + project + '/work-orders', { goal: title, requirementId: r }, 201)).workOrder.id;
  const from = await create(req, '制作退款页面原型'),
    dest = await create(otherReq, '准备发布说明'),
    extra = await create(otherReq, '汇编验收报告'),
    unrelated = await create(otherReq, '更多页面');
  const order = (id: string) => '/api/work-orders/' + id;
  const decisions = (id: string) => order(id) + '/decisions';
  for (const id of [from, dest, extra, unrelated])
    await post(order(id) + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['保留原始记录'] } });
  const mcp = (id: string, args: Record<string, unknown>, fail = false) => {
    const result = executeProductTool(
      app.db,
      'record_work_order_conversation',
      { workOrderId: id, ...args },
      {
        actor: '产品研究令牌',
        tokenId: 'credential-1',
        source: 'dev_token',
        tokenProjectId: p,
        projectScope: new Set([p])
      },
      ''
    );
    assert.equal(!!result.isError, fail, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const todos = async () =>
    (await get('/api/todos?projectId=' + p)).items.filter((x: { kind: string }) => x.kind === 'owner_decision');
  const start = (task: string, code = 200) =>
    post(order(from) + '/stage-action', { action: 'start_task', taskId: task }, code);
  const firstBrief = await get(order(from) + '/brief');
  const q1 = mcp(from, {
    decisionQuestion: '退款保留几位？',
    taskId: 'prototype',
    options: ['两位', '一位'],
    recommendation: '两位'
  }).questionId;
  mcp(from, { decisionQuestion: '退款保留几位？', taskId: 'prototype', scopeQuestion: true }, true);
  const q2 = mcp(from, { decisionQuestion: '另一个口径？', taskId: 'verify', blocking: false }).questionId;
  await start('prototype', 409);
  await start('prd');
  assert.ok((await todos()).some((x: { id: string }) => x.id === q1));
  const msg = { questionId: q1, ownerReply: '  保留两位。\n由财务复核。  ', externalMessageId: 'thread:reply-55' };
  mcp(dest, msg, true);
  mcp(from, msg);
  mcp(from, msg);
  mcp(from, { ...msg, questionId: q2 }, true);
  mcp(from, { ...msg, ownerReply: '改写文字' }, true);
  const d = (await get(decisions(from))).decisions.find((x: { id: string }) => x.id === q1);
  assert.equal(d.answer, msg.ownerReply);
  assert.equal(d.answerSource, 'transcribed');
  assert.ok(d.credentialTag);
  assert.ok(!(await todos()).some((x: { id: string }) => x.id === q1));
  await start('prototype');
  assert.match((await get(order(from) + '/brief')).fullBrief, /保留两位/);
  assert.ok(
    !(await get(order(from) + '/brief?briefVersionId=' + firstBrief.version.id)).fullBrief.includes('由财务复核')
  );
  const foreignProj = (await post('/api/projects', { name: '其他项目', slug: 'separate-decisions' }, 201)).id;
  const foreign = await create(await projects(foreignProj, '异项目需求'), '异项目工单', foreignProj);
  await post(
    decisions(from),
    { action: 'answer', decisionId: q2, answer: '只限来源', confirmShare: true, targetIds: [dest, foreign] },
    403
  );
  assert.equal((await get(decisions(from))).decisions.find((x: { id: string }) => x.id === q2).answeredAt, '');
  await post(decisions(from), {
    action: 'answer',
    decisionId: q2,
    answer: '订单以北京时间计',
    confirmShare: true,
    targetIds: [dest, extra]
  });
  assert.ok((await get(order(dest) + '/brief')).fullBrief.includes('订单以北京时间计'));
  assert.ok(!(await get(order(unrelated) + '/brief')).fullBrief.includes('订单以北京时间计'));
  await post(decisions(unrelated), { action: 'reference', decisionId: q2, confirmShare: true });
  const targetVersion = (await get(order(unrelated) + '/brief')).version.id;
  const limited = { allowedRequirementIds: new Set<string>([otherReq]), canViewPrd: true };
  assert.equal(decisionsForOrder(app.db, unrelated, limited).length, 0);
  assert.ok(!readBrief(app.db, unrelated, { access: limited }, targetVersion)!.fullBrief.includes('订单以北京时间计'));
  assert.ok(
    readBrief(
      app.db,
      unrelated,
      { access: { allowedRequirementIds: new Set<string>([otherReq, req]), canViewPrd: true } },
      targetVersion
    )!.fullBrief.includes('订单以北京时间计')
  );
  const q3 = mcp(from, { decisionQuestion: '哪份记录供复核？', blocking: false, taskId: 'prototype' }).questionId;
  const before = await get(order(from) + '/brief');
  const suggestion = {
    questionId: q3,
    ownerReply: '改为两份联签并保留原始记录。',
    scopeQuestion: true,
    externalMessageId: 'thread:reply-66'
  };
  assert.equal(mcp(from, suggestion).awaitingOwnerConfirmation, true);
  mcp(from, suggestion);
  const panel = await get(decisions(from));
  const pending = panel.decisions.find((q: { id: string }) => q.id === q3);
  assert.equal(pending.proposals.length, 1);
  assert.equal(pending.answeredAt, '');
  await start('prototype', 409);
  assert.deepEqual((await get(order(from) + '/brief')).version, before.version);
  await post(order(from) + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['绕过签发'] } }, 409);
  assert.equal(
    (
      await app.inject({
        method: 'PATCH',
        url: order(from),
        payload: { pipeline: { scope: { acceptance: ['直接写入'] } } }
      })
    ).statusCode,
    409
  );
  const attempted = executeProductTool(
    app.db,
    'confirm_work_order_scope',
    { workOrderId: from, ownerConfirmation: '转录', acceptance: ['另定条件'] },
    { actor: '研究令牌', tokenId: 'credential-1', source: 'dev_token', tokenProjectId: p, projectScope: new Set([p]) },
    ''
  );
  assert.ok(attempted.isError);
  await post(
    decisions(from),
    {
      action: 'answer',
      decisionId: q3,
      answer: suggestion.ownerReply,
      confirmAcceptance: true,
      revision: 'expired',
      acceptance: ['过期']
    },
    409
  );
  assert.deepEqual((await get(decisions(from))).acceptance, ['保留原始记录']);
  await post(
    decisions(from),
    { action: 'answer', decisionId: q3, answer: suggestion.ownerReply, acceptance: ['两份联签'] },
    409
  );
  await post(decisions(from), {
    action: 'answer',
    decisionId: q3,
    answer: suggestion.ownerReply,
    confirmAcceptance: true,
    revision: panel.revision,
    acceptance: ['两份联签']
  });
  await start('prototype');
  const after = await get(order(from) + '/brief');
  assert.equal(after.version.number, before.version.number + 1);
  assert.match(after.fullBrief, /两份联签/);
  assert.deepEqual((await get(decisions(from))).acceptance, ['两份联签']);
});

test('offline receipts bind one message to one order and task and preserve original words through signing', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>, status = 200) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  const p = (await post('/api/projects', { name: '离线', slug: 'offline-receipts' }, 201)).id;
  const create = async () =>
    (await post('/api/projects/' + p + '/work-orders', { goal: '调查门店为什么漏单' }, 201)).workOrder.id;
  const id = await create(),
    other = await create(),
    url = '/api/work-orders/' + id;
  await post(url + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['原条件'] } });
  const receipt = {
    action: 'offline_receipt',
    workOrderId: id,
    taskId: 'report',
    messageId: 'chat-local-165/5',
    question: '查早班还是晚班？',
    ownerReply: '  早班。\n含周一。 ',
    scopeQuestion: false,
    actor: '冒名'
  };
  const submit = (patch: Record<string, unknown> = {}, status = 200) =>
    post(url + '/decisions', { ...receipt, ...patch }, status);
  const get = async (path: string) => (await app.inject({ url: url + path })).json();
  const first = await submit();
  const version = (await get('/brief')).version.id;
  assert.deepEqual(await submit(), first);
  assert.equal((await get('/brief')).version.id, version);
  const [row] = (await get('/decisions')).decisions;
  assert.equal(row.answerSource, 'offline');
  assert.equal(row.answer, receipt.ownerReply);
  assert.equal(row.answeredBy, 'pm');
  await submit({ taskId: 'nonexistent', messageId: 'unused' }, 400);
  await submit({ taskId: 'discovery' }, 409);
  await submit({ ownerReply: '删改' }, 409);
  await submit({ scopeQuestion: true }, 409);
  await post('/api/work-orders/' + other + '/decisions', receipt, 400);
  await post('/api/work-orders/' + other + '/decisions', { ...receipt, workOrderId: other }, 409);
  const proposal = await submit({ scopeQuestion: true, messageId: 'chat-local-165/6' });
  assert.ok(proposal.needsSignature);
  const pending = await get('/decisions');
  assert.deepEqual(pending.acceptance, ['原条件']);
  assert.equal(pending.decisions.length, 2);
  assert.equal(
    pending.decisions.find((r: { id: string }) => r.id === proposal.id).proposals[0].text,
    receipt.ownerReply
  );
  await post(url + '/decisions', {
    action: 'answer',
    decisionId: proposal.id,
    answer: '签发',
    confirmAcceptance: true,
    revision: pending.revision,
    acceptance: ['早班查周一']
  });
  assert.equal((await submit({ scopeQuestion: true, messageId: 'chat-local-165/6' })).needsSignature, false);
});
