import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';
import { firstDecisionProgress } from '../src/modules/work-orders/decision-progress.js';

test('assignment, claim, answer and first observed progress retain their own provenance', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>, expected = 200) => {
    const result = await app.inject({ url, method: 'POST', payload });
    assert.equal(result.statusCode, expected, result.body);
    return result.json();
  };
  const project = (await post('/api/projects', { slug: 'time-review', name: '协作复盘' }, 201)).id,
    base = '/api/projects/' + project;
  const req = (await post(base + '/requirements', { title: '签收' }, 201)).id;
  const wo = (
    await post(
      base + '/work-orders',
      { goal: '制作签收原型页面', requirementId: req, delegation: { steps: { prd: 'A' } } },
      201,
    )
  ).workOrder.id;
  const w = '/api/work-orders/' + wo;
  const tool = (name: string, args: Record<string, unknown>, credential = 'actor') => {
    const r = executeProductTool(
      app.db,
      name,
      { workOrderId: wo, ...args },
      { actor: credential, credentialId: credential, source: 'session', workbenchRole: 'pm' },
      '',
    );
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  const view = async () => (await app.inject({ url: w + '/executions?view=timing' })).json();
  const ask = async (taskId: string, question: string) =>
    (await post(w + '/decisions', { action: 'ask', taskId, question })).id;
  const answer = (id: string) =>
    post(w + '/decisions', { action: 'answer', decisionId: id, answer: '负责人同意' });
  const events = () => firstDecisionProgress(app.db, wo, {});
  await post(w + '/stage-action', { action: 'confirm_scope' });
  const deferred = (await view()).assignments.find((a: { agent: string }) => a.agent === 'A');
  assert.ok(deferred.assignedAt);
  assert.equal(deferred.claimedAt, null);
  const question = await ask('prd', '原件要保留多久？');
  assert.equal((await view()).decisions[0].answeredAt, '');
  await answer(question);
  tool('record_work_order_conversation', { taskId: 'prototype', summary: '完成页面样式' });
  tool('record_work_order_conversation', { summary: '阅读过决定' });
  tool('get_work_order_relay', {});
  assert.equal(events().size, 0);
  const start = tool('execute_work_order_step', { taskId: 'prd', action: 'claim', agent: 'A' }).tasks.find(
    (s: { id: string }) => s.id === 'prd',
  ).attempts[0];
  assert.equal(start.assignedAt, deferred.assignedAt);
  assert.equal(events().size, 0);
  const before=app.db.prepare('SELECT pipeline_json,updated_at FROM work_orders WHERE id=?').get(wo);
  const rejected=executeProductTool(app.db,'record_work_order_conversation',{workOrderId:wo,taskId:'prd',summary:'其他人记录'},
    {actor:'other',credentialId:'other',source:'session',workbenchRole:'pm'},'');
  assert.equal(rejected.isError,true);assert.equal(JSON.parse(rejected.content[0].text).status,409);
  assert.deepEqual(app.db.prepare('SELECT pipeline_json,updated_at FROM work_orders WHERE id=?').get(wo),before);
  tool('record_work_order_conversation',{summary:'同一凭据仍可发普通讨论'},'other');
  assert.equal(events().size, 0);
  tool('record_work_order_conversation', { taskId: 'prd', summary: '在签收规则第 2 段补了年限' });
  const first = events().get(question)!;
  assert.equal(first.attemptId, start.id);
  assert.equal(first.kind, 'conversation');
  assert.equal(first.source, 'mcp:session');
  const written = await ask('prd', '证据链接放在哪里？');
  await answer(written);
  tool('save_prd_draft', { attemptId: start.id, requirementId: req, content: '签收原件证据，附录二。' });
  assert.equal(events().get(written)?.kind, 'write');
  assert.deepEqual(events().get(question), first);
  const handed = await ask('prd', '本次交付最终位置？');
  await answer(handed);
  tool('execute_work_order_step', {
    taskId: 'prd',
    attemptId: start.id,
    action: 'deliver',
    summary: '交付附录',
    evidence: '评审稿 3',
  });
  assert.equal(events().get(handed)?.kind, 'delivery');
  const manual = await ask('prototype', '门店如何签收？');
  await answer(manual);
  await post(w + '/decisions', {
    action: 'record_progress',
    decisionId: manual,
    evidence: '负责人收到门店签收稿 v2',
  });
  assert.equal(events().get(manual)?.source, 'manual');
  await post(w + '/decisions', { action: 'record_progress', decisionId: manual, evidence: '重复登记' }, 409);
  assert.equal(events().get(manual)?.evidence, '负责人收到门店签收稿 v2');
  assert.equal(firstDecisionProgress(app.db, wo, { allowedRequirementIds: new Set(['foreign']) }).size, 0);
  const saved = (await view()).assignments.find((a: { attemptId: string }) => a.attemptId === start.id);
  assert.equal(saved.claimedAt, start.startedAt);
  const offline = await post(w + '/decisions', {
    action: 'offline_receipt',
    workOrderId: wo,
    taskId: 'prototype',
    messageId: 'offline-202612',
    question: '离线问题',
    ownerReply: '离线作答',
    scopeQuestion: false,
  });
  assert.ok((await view()).decisions.find((d: { id: string }) => d.id === offline.id));
});

test('a real standalone delivery consumes report answers and leaves discovery answers separate', async t=>{
  const app=await createApp({dbPath:':memory:',seedDemo:false,requireAuth:false});t.after(()=>app.close());
  const post=async(url:string,payload:Record<string,unknown>,expected=200)=>{
    const result=await app.inject({url,method:'POST',payload});assert.equal(result.statusCode,expected,result.body);return result.json();
  };
  const p=(await post('/api/projects',{slug:'report-clock',name:'报告时序'},201)).id;
  const id=(await post('/api/projects/'+p+'/work-orders',{goal:'调查门店为什么漏单'},201)).workOrder.id;
  const base='/api/work-orders/'+id;
  const answers:Record<string,string>={};
  for(const taskId of ['clarify','report']){
    const q=await post(base+'/decisions',{action:'ask',taskId,question:'负责人意见 '+taskId});
    await post(base+'/decisions',{action:'answer',decisionId:q.id,answer:'同意核对'});answers[taskId]=q.id;
  }
  await post(base+'/stage-action',{action:'confirm_scope'});
  const receipt=await post(base+'/stage-action',{action:'submit_review',deliveryReport:{content:'夜班交接缺失',evidence:'夜班访谈 2',counterEvidence:'白班完整',decision:'continue'}});
  const progress=firstDecisionProgress(app.db,id,{});
  assert.equal(progress.get(answers.report)?.referenceId,receipt.receipt.id);
  assert.equal(progress.get(answers.report)?.evidence,'夜班访谈 2');assert.ok(!progress.has(answers.clarify));
});
