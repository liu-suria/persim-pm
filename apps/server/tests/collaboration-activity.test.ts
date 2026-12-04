import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('a reply in the original Agent conversation unblocks only its step and appears across the workbench', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const p = (await post('/api/projects', { name: '晚班试点', slug: 'shift-control' })).id;
  const id = (
    await post('/api/projects/' + p + '/work-orders', {
      goal: '修改签收',
      workflowType: 'quick_fix',
      delegation: { steps: { apply_fix: '登记员' } }
    })
  ).workOrder.id;
  const tools = (name: string, args: Record<string, unknown>) => {
    const res = executeProductTool(
      app.db,
      name,
      { ...args, workOrderId: id },
      { source: 'session', workbenchRole: 'pm', actor: '会话记录', credentialId: 'author' },
      ''
    );
    assert.ok(!res.isError, res.content[0].text);
    return JSON.parse(res.content[0].text);
  };
  const board = async () => (await app.inject({ url: '/api/workbench/collaboration-activity' })).json().activity;
  const relay = () => tools('get_work_order_relay', {agent:'登记员'});
  const [assigned] = await board();
  assert.equal(assigned.state, 'assigned');
  assert.equal(assigned.agent, '登记员');
  assert.ok(assigned.at);
  const prompt = relay().executionInstruction.command;
  tools(prompt.tool, prompt.args);
  assert.equal((await board())[0].state, 'executing');
  const { questionId } = tools('record_work_order_conversation', {
    taskId: 'apply_fix',
    decisionQuestion: '夜班几点开始？'
  });
  assert.ok(questionId);
  assert.match(relay().executionInstruction.nextAction, /等答复/);
  assert.deepEqual(await board(), []);
  const response = { questionId, ownerReply: '22 点开始。', externalMessageId: 'chat-turn-71' };
  tools('record_work_order_conversation', response);
  tools('record_work_order_conversation', response);
  const rows = await board();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'answered');
  assert.equal(rows[0].agent, '登记员');
  assert.equal(rows[0].taskId, 'apply_fix');
  const next = relay();
  assert.equal(next.ownerDecisions.find((d: { id: string }) => d.id === questionId).answer, '22 点开始。');
  assert.equal(next.ownerDecisions.find((d: { id: string }) => d.id === questionId).answerSource, 'transcribed');
  assert.match(next.executionInstruction.nextAction, /attemptId=/);
  assert.equal((await board())[0].state, 'answered');
  tools('record_work_order_conversation', {taskId:'apply_fix', summary:'夜班样本表已按 22 点过滤'});
  assert.equal((await board())[0].state, 'resumed');
  tools('execute_work_order_step', {
    action: 'deliver',
    taskId: 'apply_fix',
    attemptId: rows[0].attemptId,
    summary: '已校准夜班',
    evidence: '签收样例 42'
  });
  assert.equal((await board())[0].state, 'review');
});

test('the global activity view uses the workbench project grants even with a scoped member cookie', async (t) => {
  const { createApp: authenticated } = await import('./fixtures/authenticated-setup.js');
  const app = await authenticated({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Activity-Test-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, headers: { cookie }, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const reviewHost = 'activity.example.test';
  const p = (await post('/api/projects', { name: '已授权', slug: 'activity-permission', publicDomain: reviewHost })).id;
  const base = '/api/projects/' + p;
  const a = (await post(base + '/requirements', { title: '可见' })).id;
  const b = (await post(base + '/requirements', { title: '受限' })).id;
  for (const [id, agent] of [
    [a, '可见执行人'],
    [b, '受限执行人']
  ]) {
    const { workOrder } = await post(base + '/work-orders', {
      goal: '改签收',
      workflowType: 'quick_fix',
      requirementId: id,
      delegation: { steps: { apply_fix: agent } }
    });
    await post('/api/work-orders/' + workOrder.id + '/executions', { action: 'claim', taskId: 'apply_fix', agent });
  }
  const list = '/api/workbench/collaboration-activity';
  assert.equal((await app.inject({ url: list, headers: { cookie } })).json().activity.length, 2);
  await post(base + '/members', { username: 'scoped', password, role: 'pm', scopeType: 'requirement', scopeIds: [a] });
  const login = await app.inject({
    method: 'POST',
    url: base + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'scoped', password }
  });
  const member = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  const result = await app.inject({ url: list, headers: { cookie: cookie + '; ' + member } });
  assert.deepEqual(
    result.json().activity.map((r: { agent: string }) => r.agent).sort(),
    ['可见执行人', '受限执行人'].sort()
  );
  assert.equal((await app.inject({ url: list, headers: { cookie: member } })).statusCode, 401);
  assert.equal((await app.inject({ url: list })).statusCode, 401);
});

test('effective assignment times survive identical edits, distinguish overrides and leave legacy time unknown', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', {name: '排班', slug: 'schedule'})).id;
  const {workOrder} = await post('/api/projects/' + project + '/work-orders', {
    goal: '修改签收', workflowType: 'quick_fix', delegation: { defaultAgent: '甲', steps: { apply_fix: '乙' } }
  });
  const id = workOrder.id;
  const assign = (agent: string) => post('/api/work-orders/' + id + '/executions', { action: 'assign', agent, taskId: 'apply_fix' });
  const step = async () => (await app.inject({url:'/api/workbench/collaboration-activity'})).json().activity
    .find((row: { taskId: string }) => row.taskId === 'apply_fix');
  app.db.prepare("UPDATE work_order_delegations SET assigned_at=NULL WHERE work_order_id=?").run(id);
  assert.equal((await step()).at, null);
  await assign('乙');
  assert.equal((await step()).at, null);
  await assign('');
  const inherited = await step();
  assert.equal(inherited.agent, '甲');
  assert.ok(inherited.at);
  await assign('');
  assert.equal((await step()).at, inherited.at);
  await assign('甲');
  assert.equal((await step()).at, inherited.at);
});

test('reassigning an answered step shows the new invitation and closing it suppresses a stale question', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method:'POST',url,payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', {name:'转派',slug:'next-invitation'})).id;
  const {workOrder} = await post('/api/projects/' + project + '/work-orders', {goal:'校正文案',workflowType:'quick_fix',delegation:{steps:{apply_fix:'甲'}}});
  const base = '/api/work-orders/' + workOrder.id;
  const ask = () => post(base + '/decisions', {action:'ask',taskId:'apply_fix',question:'使用夜班数据吗？'});
  const {id} = await ask();
  await post(base + '/decisions', {action:'answer',decisionId:id,answer:'是'});
  await post(base + '/executions', {action:'assign',taskId:'apply_fix',agent:'乙'});
  const [row] = (await app.inject({url:'/api/workbench/collaboration-activity'})).json().activity;
  assert.equal(row.state,'assigned');
  assert.equal(row.agent,'乙');
  await ask();
  const close = await app.inject({method:'PATCH',url:base,payload:{status:'closed'}});
  assert.equal(close.statusCode,200,close.body);
  const result = (await app.inject({url:base+'/executions'})).json();
  assert.match(result.nextInstruction.text,/已结束/);
  assert.equal(result.nextInstruction.command,undefined);
});
