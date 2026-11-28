import assert from 'node:assert/strict';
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
  const order = (await call('POST', base + '/work-orders', { title: '发布工单', requirementId: req, ruleScene: 'release' })).workOrder;
  const briefs = await Promise.all(['claude', 'codex', 'gemini'].map(model => call('GET', '/api/work-orders/' + order.id + '/brief?dialect=' + model)));
  assert.equal(new Set(briefs.map(b => b.fullBrief)).size, 1);
  assert.equal(new Set(briefs.map(b => b.relayPrompt)).size, 1);
  assert.ok(briefs[0].fullBrief.includes(rule.content));
  assert.match(briefs[0].fullBrief, /使用本项目发布清单确认交付/);
  assert.doesNotMatch(briefs[0].fullBrief, /archived-method-body|task_prd_state/);
  const relay = tool('get_work_order_relay', { workOrderId: order.id });
  for (const instruction of relay.governance.instructions) assert.ok(briefs[0].fullBrief.includes(instruction));
  assert.ok(relay.knowledgeRules.some((r: { id: string }) => r.id === rule.id));
  assert.ok(!ids([...relay.knowledgeRules, ...relay.ruleIndex]).includes(old.ruleId));
  assert.equal(tool('get_project_specs', { projectId: project, skillQuery: 'legacy-method' }).skills[0].id, old.ruleId);
  assert.match(tool('get_project_specs', { projectId: project, ruleId: old.ruleId }).rule.content, /archived-method-body/);
  await call('PUT', override, { enabled: false, content: null });
  assert.ok(!ids(await preview(project, 'release')).includes(builtin));
  await call('PUT', override, { enabled: true, content: null });
  assert.ok(ids(await preview(project, 'release')).includes(builtin));
  await call('PATCH', '/api/knowledge/rules/' + rule.id, { scene: 'prototype' });
  assert.ok(!ids(await preview(project, 'release')).includes(rule.id));
  assert.ok(ids(await preview(project, 'prototype')).includes(rule.id));
  assert.equal((await app.inject({ url: '/api/ai-governance/projects/' + project + '/dialect-rulebooks' })).statusCode, 404);
});
