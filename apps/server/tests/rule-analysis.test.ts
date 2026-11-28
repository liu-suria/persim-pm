import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { BUILTIN_KNOWLEDGE_RULES } from '../src/modules/knowledge/product-methods.js';
import { analyzeRuleProposal, ruleProposalContext, type RuleProposal } from '../src/modules/knowledge/rule-analysis.js';
import { outbound } from '../src/utils/outbound.js';

test('rule analysis compares complete in-scope evidence and validates the model decision', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const project = async (slug: string) => (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: slug, slug } })).json().id;
  const store = await project('review-store'), other = await project('review-other');
  const proposal: RuleProposal = { id: 'draft', scope: 'project', projectId: store, scene: 'prd', title: '退款复核', content: '退款满 500 元需要店长复核。' };
  await assert.rejects(analyzeRuleProposal(app, proposal), /尚未配置内置 AI/);
  app.db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES('llm','llm','review',?,'now')")
    .run(JSON.stringify({ baseUrl: 'https://model.invalid', model: 'review-test', apiKey: 'fixture' }));
  const add = app.db.prepare("INSERT INTO knowledge_rules(id,project_id,scope,category,title,content,enabled,updated_at) VALUES(?,?,'project','rule','规则',?,?,'now')");
  const hash = ruleProposalContext(app, proposal);
  add.run('sibling', other, '其他项目内容', 1);
  add.run('inactive', store, '未生效项目内容', 0);
  assert.equal(ruleProposalContext(app, proposal), hash);
  add.run('own', store, '本项目现行内容', 1);
  assert.notEqual(ruleProposalContext(app, proposal), hash);

  const base = BUILTIN_KNOWLEDGE_RULES.find(r => r.id === 'task_prd_access')!;
  const accepted = { verdict: 'supplement', reason: '在权限规则上增加了特定金额和复核角色。', relatedRuleIds: [base.id], suggestedContent: '', acceptance: '分别验证 499.99 元和 500 元的退款。' };
  let result: Record<string, unknown> = accepted;
  let prompt = '';
  let finish: string = 'stop';
  t.mock.method(outbound, 'fetch', async (_url: string, init: RequestInit) => {
    prompt = String(init.body);
    return Response.json({ choices: [{ finish_reason: finish, message: { content: JSON.stringify(result) } }] });
  });
  const answer = await analyzeRuleProposal(app, proposal);
  assert.equal(answer.canConfirm, true);
  assert.ok(prompt.includes(base.content) && prompt.includes('本项目现行内容'));
  assert.ok(!prompt.includes('其他项目内容') && !prompt.includes('未生效项目内容'));
  assert.equal((await analyzeRuleProposal(app, { ...proposal, content: '  ' + base.content })).verdict, 'duplicate');
  assert.equal((await analyzeRuleProposal(app, { ...proposal, content: '长'.repeat(801) })).canConfirm, false);
  result = { ...accepted, verdict: 'conflict', canConfirm: true };
  assert.equal((await analyzeRuleProposal(app, proposal)).canConfirm, false);
  result = { ...accepted, relatedRuleIds: ['invented'] };
  await assert.rejects(analyzeRuleProposal(app, proposal), /未知规则/);
  result = { ...accepted, verdict: 'duplicate', relatedRuleIds: [] };
  await assert.rejects(analyzeRuleProposal(app, proposal), /不完整/);
  result = accepted;
  finish = 'length';
  await assert.rejects(analyzeRuleProposal(app, proposal), /截断/);
  await assert.rejects(analyzeRuleProposal(app, { ...proposal, content: '超'.repeat(64_000) }), /完整对照资料/);
});
