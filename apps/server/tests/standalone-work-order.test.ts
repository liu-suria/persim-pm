import assert from 'node:assert/strict';
import test from 'node:test';
import { proposeWorkOrderDelivery } from '@persim/shared';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('proposes the requested deliverable when a feature and a report share a name', () => {
  assert.equal(proposeWorkOrderDelivery('为客服设计发布说明页面的交互原型'), 'product');
  assert.equal(proposeWorkOrderDelivery('基于访谈记录设计门店收银原型'), 'product');
  assert.equal(proposeWorkOrderDelivery('为新设计的支付页面编写发布说明'), 'release_notes');
  assert.equal(proposeWorkOrderDelivery('核对改版页面，出具验收报告'), 'acceptance_report');
});

test('the owner can review a report without freezing a reference page or PRD', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  async function post(url: string, payload: Record<string, unknown>, status?: number) {
    const result = await app.inject({ method: 'POST', url, payload });
    assert.ok(status ? result.statusCode === status : result.statusCode < 300, result.body);
    return result.json();
  }
  const project = (await post('/api/projects', { name: '门店', slug: 'report-flow' })).id;
  const req = (await post('/api/projects/' + project + '/requirements', { title: '门店订单' })).id;
  const page = (await post('/api/requirements/' + req + '/pages', { title: '订单列表' })).id;
  const create = async (goal: string, workflowType = 'product') => (await post('/api/projects/' + project + '/work-orders', {
    goal, workflowType, requirementId: req, pageId: page,
  })).workOrder;
  for (const goal of ['查清门店为什么漏单', '调查门店为什么漏单']) assert.equal(proposeWorkOrderDelivery(goal), 'research');
  assert.equal(proposeWorkOrderDelivery('改进收银页面\n【已上传参考资料（共 2 份）】\n研究结论和发布说明'), 'product');

  const wo = await create('查清门店为什么漏单');
  const flags = () => app.db.prepare('SELECT risk_flags_json FROM requirements WHERE id=?').get(req)?.risk_flags_json;
  const previousFlags = flags();
  const flagsResponse = await app.inject({ method: 'PATCH', url: '/api/ai-governance/work-orders/' + wo.id + '/state',
    payload: { riskFlags: ['financial'] } });
  assert.equal(flagsResponse.statusCode, 200);
  assert.equal(flags(), previousFlags, 'a report may read the referenced requirement without modifying its risk flags');
  const url = '/api/work-orders/' + wo.id;
  const stage = (data: Record<string, unknown>, status?: number) => post(url + '/stage-action', data, status);
  const tool = (name: string, args: Record<string, unknown>) => {
    const result = executeProductTool(app.db, name, { workOrderId: wo.id, ...args }, { actor: 'pm-demo', source: 'session', workbenchRole: 'pm' }, '');
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  assert.equal(wo.pipeline.deliveryKind, 'research');
  const confirmed = tool('confirm_work_order_scope', { deliveryKind: 'research', acceptance: ['核验两份交接班样本'], ownerConfirmation: '同意看看两份样本' });
  assert.deepEqual(confirmed.workOrder.pipeline.scope.acceptance, ['核验两份交接班样本']);
  const relay = tool('get_work_order_relay', {});
  assert.match(relay.executionInstruction.workflowRule, /counterEvidence/);
  assert.equal(relay.workOrder.pipeline.tasks.some((task: {id:string}) => task.id === 'prd'), false);
  const full = (await app.inject({ url: url + '/brief' })).json().fullBrief;
  assert.match(full, /核验两份交接班样本/);
  assert.doesNotMatch(full, /同步唯一 PRD/);
  const report = { content: '跨班次资源没有转交', evidence: '两份交班记录\n  001，002', counterEvidence: '白班对照未漏单', decision: 'pause', reopenCondition: '再取得一周夜班记录' };
  await stage({ action: 'submit_review', deliveryReport: { ...report, decision: '' } }, 400);
  await stage({ action: 'submit_review', deliveryReport: { ...report, decision: 'stop' } }, 400);
  const submitted = tool('submit_work_order', { deliveryReport: report });
  assert.deepEqual(submitted.workOrder.pipeline.deliveryReport, report);
  assert.equal(tool('submit_work_order', { deliveryReport: report }).receipt.id, submitted.receipt.id);
  const scope = tool('accept_work_order', { preview: true });
  assert.deepEqual(scope.targets, []);
  assert.deepEqual(scope.deliveryReport, report);
  assert.deepEqual(scope.scope.acceptance, ['核验两份交接班样本']);
  await post(url + '/rescope', { goal: '另查支付失败', reason: '改变方向' }, 409);
  assert.equal((await app.inject({ method: 'PATCH', url, payload: { goal: '换一个目标' } })).statusCode, 409);
  assert.equal((await app.inject({ method: 'PATCH', url, payload: { status: 'in_progress' } })).statusCode, 409);
  await post(url + '/accept', { revision: 'another-order' }, 409);
  const accepted = tool('accept_work_order', { revision: scope.revision, ownerConfirmation: '同意暂缓' });
  assert.equal(accepted.workOrder.status, 'accepted');
  assert.equal(accepted.confirmedMilestonesCount, 0);
  assert.equal(app.db.prepare('SELECT confirmed_version FROM pages WHERE id=?').get(page)?.confirmed_version, 0);
  assert.equal(app.db.prepare('SELECT confirmed_version FROM requirements WHERE id=?').get(req)?.confirmed_version, 0);
  await post(url + '/reopen', { reason: '补采一组' });
  await stage({ action: 'submit_review' }, 400);
  await stage({ action: 'submit_review', deliveryReport: { ...report, decision: 'continue', reopenCondition: undefined } });
  await post(url + '/accept', { revision: scope.revision }, 409);
  const comments = (await app.inject({ url: url + '/comments' })).json().comments;
  assert.ok(comments.some((c: {content:string}) => c.content.includes('再取得一周夜班记录') && c.content.includes('暂缓')));

  for (const [goal, kind] of [['编写发布说明', 'release_notes'], ['出具验收报告', 'acceptance_report']]) {
    const reportOrder = await create(goal);
    assert.equal(reportOrder.pipeline.deliveryKind, kind);
    const path = '/api/work-orders/' + reportOrder.id;
    await post(path + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['引用本次记录'] } });
    const handoff = await post(path + '/stage-action', { action: 'submit_review', deliveryReport: { content: '说明正文', evidence: '记录 01' } });
    assert.equal(handoff.workOrder.status, 'awaiting_review');
    const preview = (await app.inject({ url: path + '/acceptance-scope' })).json();
    assert.deepEqual(preview.targets, []);
    assert.equal((await post(path + '/accept', { revision: preview.revision })).workOrder.status, 'accepted');
  }
  const adjusted = await create('设计列表');
  const selected = await post('/api/work-orders/' + adjusted.id + '/stage-action', { action: 'confirm_scope', scope: { deliveryKind: 'research' } });
  assert.equal(selected.workOrder.pipeline.deliveryKind, 'research');
  for (const lane of ['quick_fix', 'project_tidy']) assert.equal((await create('编写发布说明', lane)).pipeline.deliveryKind, 'product');
});
