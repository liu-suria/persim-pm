import assert from 'node:assert/strict';
import { TASK_RULE_SCENES, resolveTaskRuleScene } from '@persim/shared';
import { ensurePersimV1Baseline } from '../src/db/v1-extensions.js';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('all Agent handoffs use the same work order contract, project overrides and task rules', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  async function call(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
    const res = await app.inject({ method, url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  }
  function tool(name: string, args: Record<string, unknown>) {
    const result = executeProductTool(app.db, name, args, { actor: 'owner', source: 'session' }, '');
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const project = (await call('POST', '/api/projects', { name: '规则样例', slug: 'task-rules' })).id;
  const other = (await call('POST', '/api/projects', { name: '独立项目', slug: 'separate' })).id;
  const base = '/api/projects/' + project;
  const req = (await call('POST', base + '/requirements', { title: '交付' })).id;
  const old = await call('POST', '/api/skills/import-markdown', {
    markdown: '---\nname: legacy-method\nstage: prd\n---\n# 旧方法\narchived-method-body',
  });
  const rule = (await call('POST', '/api/knowledge/rules', {
    projectId: project, scene: 'release', content: '请输出客户可用的入口和生效日期',
  })).rule;
  assert.equal(rule.title, rule.content);
  assert.equal(rule.scope, 'project');
  assert.equal(rule.scene, 'release');
  const preview = async (id: string, scene: string) => (await call('GET', '/api/projects/' + id + '/task-rules?scene=' + scene)).rules;
  const ids = (rules: Array<{ id: string }>) => rules.map(r => r.id);
  assert.ok(!ids(await preview(project, 'prd')).includes(rule.id));
  assert.ok(!ids(await preview(other, 'release')).includes(rule.id));
  assert.ok(ids(await preview(project, 'release')).includes(rule.id));
  const builtin = 'task_release_evidence';
  const override = base + '/rule-overrides/' + builtin;
  await call('PUT', override, { enabled: true, content: '使用本项目发布清单确认交付' });
  assert.equal(tool('get_project_specs', { projectId: project, ruleId: builtin }).rule.content, '使用本项目发布清单确认交付');
  assert.notEqual(tool('get_project_specs', { projectId: other, ruleId: builtin }).rule.content, '使用本项目发布清单确认交付');
  const order = (await call('POST', base + '/work-orders', { title: '发布工单', goal: '为门店写发布说明', requirementId: req })).workOrder;
  const briefs = await Promise.all(['auto', 'claude', 'codex', 'gemini', 'another-model'].map(model => call('GET', '/api/work-orders/' + order.id + '/brief?dialect=' + model)));
  assert.equal(new Set(briefs.map(b => b.fullBrief)).size, 1);
  assert.equal(new Set(briefs.map(b => b.relayPrompt)).size, 1);
  assert.ok(briefs[0].fullBrief.includes(rule.content));
  assert.match(briefs[0].fullBrief, /使用本项目发布清单确认交付/);
  assert.doesNotMatch(briefs[0].fullBrief, /archived-method-body|task_prd_state/);
  const relay = tool('get_work_order_relay', { workOrderId: order.id });
  assert.equal(relay.governance.ruleStage, 'release');
  assert.equal(relay.governance.recommendation, undefined);
  assert.match(briefs[0].fullBrief, /仅能对话时/);
  assert.doesNotMatch(briefs[0].fullBrief, /ADMIN_TABLE_AND_FILTER/);
  for (const instruction of relay.governance.instructions) assert.ok(briefs[0].fullBrief.includes(instruction));
  assert.ok(relay.knowledgeRules.some((r: { id: string }) => r.id === rule.id));
  assert.ok(!ids([...relay.knowledgeRules, ...relay.ruleIndex]).includes(old.ruleId));
  assert.equal(tool('get_project_specs', { projectId: project, skillQuery: 'legacy-method' }).skills[0].id, old.ruleId);
  assert.match(tool('get_project_specs', { projectId: project, ruleId: old.ruleId }).rule.content, /archived-method-body/);
  const long = '保留完整的项目验收边界。'.repeat(40) + '尾部可离线核验';
  await call('PUT', override, { enabled: true, content: long });
  for (let i = 0; i < 17; i++) await call('POST', '/api/knowledge/rules', {
    projectId: project, scene: 'release', title: '交付项' + i, content: '离线证据' + i,
  });
  const offline = (await call('GET', '/api/work-orders/' + order.id + '/brief')).fullBrief;
  assert.ok(offline.includes(long));
  for (let i = 0; i < 17; i++) assert.ok(offline.includes('离线证据' + i));
  for (const stage of Object.keys(TASK_RULE_SCENES)) {
    const stageRules = await preview(project, stage);
    assert.ok(stageRules.some((r: { scene: string; builtin: boolean }) => r.scene === stage && r.builtin), stage);
  }
  assert.ok(!ids((await call('GET', '/api/knowledge/rules?methodsOnly=1')).rules).includes(old.ruleId));
  await call('PUT', override, { enabled: false, content: null });
  assert.ok(!ids(await preview(project, 'release')).includes(builtin));
  await call('PUT', override, { enabled: true, content: null });
  assert.ok(ids(await preview(project, 'release')).includes(builtin));
  await call('PATCH', '/api/knowledge/rules/' + builtin, { scene: 'engineering' });
  assert.equal((await call('POST', '/api/knowledge/rules/' + builtin + '/reset')).rule.scene, 'release');
  await call('PATCH', '/api/knowledge/rules/' + rule.id, { scene: 'prototype' });
  assert.ok(!ids(await preview(project, 'release')).includes(rule.id));
  assert.ok(ids(await preview(project, 'prototype')).includes(rule.id));
  assert.equal((await app.inject({ url: '/api/ai-governance/projects/' + project + '/dialect-rulebooks' })).statusCode, 404);
});

test('method matches follow the active task and disregard archived goal boilerplate', () => {
  const scenes = [
    ['了解商户为何弃单', 'discovery'], ['写需求规格', 'prd'], ['制作交互原型', 'prototype'],
    ['核对接口契约', 'engineering'], ['建立验收用例', 'review'], ['准备发布说明', 'release'],
    ['分析首周留存分析结果', 'learn'],
  ] as const;
  for (const [goal, stage] of scenes) {
    assert.equal(resolveTaskRuleScene('new', null, null, goal), stage);
    assert.equal(resolveTaskRuleScene('product', 'discovery', 'clarify', goal), stage);
  }
  assert.equal(resolveTaskRuleScene('product', 'delivery', 'prototype', '写需求规格'), 'prototype');
  assert.equal(resolveTaskRuleScene('product', 'delivery', 'prd', '制作交互原型'), 'prd');
  assert.equal(resolveTaskRuleScene('quick_fix', 'delivery', 'self_check'), 'review');
  assert.equal(resolveTaskRuleScene('iteration', 'discovery', 'clarify', '了解商户为何弃单\n\n【已上传参考资料】\n发布说明'), 'discovery');
});

test('pilot scene migration preserves historical references and leaves the broader stages writable', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  for (const table of ['work_orders', 'knowledge_rules']) {
    app.db.exec(`ALTER TABLE ${table} DROP COLUMN task_stage;
      ALTER TABLE ${table} ADD COLUMN rule_scene TEXT CHECK (rule_scene IN ('prd','prototype','release'))`);
  }
  app.db.prepare("UPDATE knowledge_rules SET rule_scene='release' WHERE id='task_release_evidence'").run();
  ensurePersimV1Baseline(app.db);
  ensurePersimV1Baseline(app.db);
  assert.equal(app.db.prepare("SELECT task_stage FROM knowledge_rules WHERE id='task_release_evidence'").get()?.task_stage, 'release');
  app.db.prepare("UPDATE knowledge_rules SET task_stage='learn' WHERE id='task_release_evidence'").run();
});
