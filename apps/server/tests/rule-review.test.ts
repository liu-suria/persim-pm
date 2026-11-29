import assert from 'node:assert/strict';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { caseReply,realCaseFixture } from './fixtures/rule-review.js';
import { outbound } from '../src/utils/outbound.js';

test('only the reviewed revision can enter work orders after explicit confirmation', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const call = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => app.inject({ method, url, payload });
  const project = (await call('POST', '/api/projects', { name: '审核', slug: 'rule-review' })).json().id;
  const rules = '/api/knowledge/rules';
  const preview = async () => (await call('GET', '/api/projects/' + project + '/task-rules?scene=prd')).json().rules as {id:string;content:string}[];
  const create = await call('POST', rules, { content: '对账差异需要财务签收。', projectId: project, scene: 'prd', enabled: true });
  assert.equal(create.statusCode, 201, create.body);
  const { rule, review } = create.json();
  assert.equal(rule.enabled, false);
  assert.equal(review.analysis, null);
  const url = rules + '/' + rule.id;
  assert.equal((await call('POST', url + '/confirm', { analysisId: 'unreviewed' })).statusCode, 409);
  assert.equal((await call('POST', url + '/analyze')).statusCode, 503);
  assert.ok(!(await preview()).some(r => r.id === rule.id));

  const config = JSON.stringify({ baseUrl: 'https://review.invalid', apiKey: 'test', model: 'test-review' });
  app.db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES ('review-model','llm','test',?,'2026-11-28')").run(config);
  let verdict = 'supplement';
  const related = 'task_prd_state';
  const model = t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{ finish_reason: 'stop', message: {
    content: JSON.stringify({ ...caseReply, verdict, relatedRuleIds: [related], reason: '项目有独立签收记录', suggestedContent: '', acceptance: '核对签收记录' }),
  } }] }));
  async function analyze(target: string) {
    const response = await call('POST', target + '/analyze', await realCaseFixture(app,target));
    assert.equal(response.statusCode, 200, response.body);
    return response.json().review.analysisId as string;
  }
  const confirm = (target: string, analysisId: string) => call('POST', target + '/confirm', { analysisId });
  for (verdict of ['duplicate', 'conflict', 'revise']) assert.equal((await confirm(url, await analyze(url))).statusCode, 409);
  verdict = 'supplement';
  const first = await analyze(url);
  await call('PATCH', url, { content: '退款差异由当班财务签收。' });
  assert.equal((await confirm(url, first)).statusCode, 409);
  const stale = await analyze(url);
  const global = await call('POST', rules, { content: '周结清单需附独立审计凭证。', scene: 'prd' });
  const globalUrl = rules + '/' + global.json().rule.id;
  const globalReview = await analyze(globalUrl);
  // Another approved rule changes the effective comparison set.
  const other = await call('POST', rules, { content: '凭票登记临时退款。', projectId: project, scene: 'prd' });
  const otherUrl = rules + '/' + other.json().rule.id;
  assert.equal((await confirm(otherUrl, await analyze(otherUrl))).statusCode, 200);
  assert.equal((await confirm(url, stale)).statusCode, 409);
  assert.equal((await confirm(globalUrl, globalReview)).statusCode, 409);
  const approved = await analyze(url);
  assert.ok(!(await preview()).some(r => r.id === rule.id));
  assert.equal((await confirm(url, approved)).statusCode, 200);
  assert.equal((await preview()).find(r => r.id === rule.id)?.content, '退款差异由当班财务签收。');

  const edit = await call('PATCH', '/api/knowledge-rules/' + rule.id, { content: '经办人与签收人必须不同。', scene: 'review' });
  assert.ok(edit.json().review);
  assert.equal((await preview()).find(r => r.id === rule.id)?.content, '退款差异由当班财务签收。');
  const rollback = await call('POST', url + '/rollback', { version: 1 });
  assert.ok(rollback.json().review);
  assert.equal((await preview()).find(r => r.id === rule.id)?.content, '退款差异由当班财务签收。');
  assert.equal((await call('PATCH', url, { enabled: false })).json().rule.enabled, false);
  assert.ok((await call('PATCH', url, { enabled: true })).json().review);
  assert.ok(!(await preview()).some(r => r.id === rule.id));
  const prior = await analyze(url);
  app.db.prepare("UPDATE integrations SET enabled=0 WHERE id='review-model'").run();
  assert.equal((await call('POST', url + '/analyze')).statusCode, 503);
  assert.equal((await confirm(url, prior)).statusCode, 409);
  const template = (await call('POST', rules, { content: '资料模板', category: 'template' })).json().rule;
  assert.equal(template.enabled, true);
  assert.equal((await call('PATCH', rules + '/' + template.id, { category: 'rule' })).statusCode, 400);
  assert.ok(!(await preview()).some(r => r.id === template.id));

  const overrides = '/api/projects/' + project + '/rule-overrides';
  const override = overrides + '/task_prd_data';
  const custom = '涉及本币结算时使用交易日记账汇率。';
  assert.ok((await call('PUT', override, { enabled: true, content: custom })).json().review);
  assert.equal((await call('GET', overrides)).json().reviews.length, 1);
  assert.ok(!(await preview()).some(r => r.content === custom));
  app.db.prepare("UPDATE integrations SET enabled=1 WHERE id='review-model'").run();
  assert.equal((await confirm(override, await analyze(override))).statusCode, 200);
  assert.ok((await preview()).some(r => r.content === custom));
  await call('PUT', override, { enabled: false, content: custom });
  assert.ok(!(await preview()).some(r => r.content === custom));
  assert.ok((await call('PUT', override, { enabled: true, content: custom })).json().review);
  await call('PUT', override, { enabled: true, content: null });
  assert.equal((await call('GET', overrides)).json().reviews.length, 0);
  assert.ok((await preview()).some(r => r.id === 'task_prd_data' && r.content !== custom));
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  model.mock.mockImplementationOnce(async () => {
    started.resolve();
    await resume.promise;
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      verdict, relatedRuleIds: [], reason: '项目核对', suggestedContent: '', acceptance: '检查签收凭证',
    }) } }] });
  });
  const inFlight = call('POST', url + '/analyze').then(response => response);
  await started.promise;
  try {
    const updated = await call('PATCH', url, { content: '变更签收人的工单附交接记录。' });
    assert.equal(updated.statusCode, 200);
  } finally {
    resume.resolve();
  }
  assert.equal((await inFlight).statusCode, 409);
  const draftList = (await call('GET', rules + '?projectId=' + project)).json().rules;
  const latest = draftList.find((r: {id:string}) => r.id === rule.id).review;
  assert.equal(latest.analysisId, null);
  assert.equal(latest.content, '变更签收人的工单附交接记录。');

});

test('confirmation detaches an obsolete guard and purge keeps pending rules and reference material', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const call = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => app.inject({ method, url, payload });
  app.db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES ('test','llm','test',?,'now')")
    .run(JSON.stringify({ baseUrl: 'https://review.invalid', apiKey: 'test', model: 'review' }));
  t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content:
    JSON.stringify({ ...caseReply, verdict: 'supplement', reason: '核对凭证', acceptance: '检查凭证', suggestedContent: '', relatedRuleIds: [] }),
  } }] }));
  const rules = '/api/knowledge/rules';
  const id = 'task_prd_data';
  const url = rules + '/' + id;
  const attachGuard = async () => {
    const response = await call('POST', '/api/ai-governance/lint-guards', { scope: 'global', title: '检查占位', pattern: 'unfilled', fixHint: '填写凭证', linkedRuleId: id });
    assert.equal(response.statusCode, 201, response.body);
    return response.json().guard.id as string;
  };
  async function activate(target: string) {
    const check = await call('POST', target + '/analyze', await realCaseFixture(app,target));
    assert.equal(check.statusCode, 200, check.body);
    const result = await call('POST', target + '/confirm', { analysisId: check.json().review.analysisId });
    assert.equal(result.statusCode, 200, result.body);
    return result.json();
  }
  let guard = await attachGuard();
  const forward = () => app.db.prepare('SELECT enforced_by_guard_id FROM knowledge_rules WHERE id=?').get(id)?.enforced_by_guard_id;
  const reverse = () => app.db.prepare('SELECT linked_rule_id FROM custom_lint_guards WHERE id=?').get(guard)?.linked_rule_id;
  await call('PATCH', url, { title: '结算凭据' });
  await activate(url);
  assert.equal(forward(), guard);
  assert.equal(reverse(), id);
  for (const patch of [{ content: '每份凭据须核对交易号。' }, { scene: 'engineering' }]) {
    await call('PATCH', url, patch);
    assert.equal(forward(), guard);
    await activate(url);
    assert.equal(forward(), null);
    assert.equal(reverse(), null);
    if (patch.content) guard = await attachGuard();
  }

  const project = (await call('POST', '/api/projects', { name: '清理', slug: 'purge-review' })).json().id;
  for (const projectId of [project, null]) {
    const make = async (category: string) => (await call('POST', rules, { projectId, category, content: category + ' 数据项', enabled: false })).json().rule.id;
    const template = await make('template'), skill = await make('skill'), pending = await make('rule');
    const retired = await make('rule');
    await activate(rules + '/' + retired);
    await call('PATCH', rules + '/' + retired, { enabled: false });
    const purge = await call('POST', rules + '/purge-disabled', { projectId });
    assert.equal(purge.json().deletedCount, 1, purge.body);
    const exists = (key: string) => Boolean(app.db.prepare('SELECT 1 FROM knowledge_rules WHERE id=?').get(key));
    assert.ok(!exists(retired) && exists(pending) && exists(template) && exists(skill));
  }
  await call('PATCH', url, { enabled: false });
  const override = '/api/projects/' + project + '/rule-overrides/' + id;
  await call('PUT', override, { enabled: true, content: '凭据附受理编号。' });
  assert.equal((await activate(override)).effective, false);
  const preview = await call('GET', '/api/projects/' + project + '/task-rules?scene=engineering');
  assert.ok(!preview.json().rules.some((r: {id:string}) => r.id === id));
});
