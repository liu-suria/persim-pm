import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { assembleWorkOrderBrief } from '../src/modules/work-orders/brief/work-order-brief.js';
import { buildRoleAgentGuide } from '../src/modules/review/prompt-builder.js';
import { recommendModelPersona, saveAskFirstPolicy, loadAskFirstPolicy } from '../src/modules/ai-governance/model-dialects.js';
import { buildConfirmedDevHandoff } from '../src/modules/dev-collab/confirmed-handoff.js';

describe('R1 agent guidance', () => {
  let app: FastifyInstance, project: string, req: string, page: string, order: string;
  before(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
    const post = async (url: string, payload: Record<string, unknown>) => {
      const result = await app.inject({ method: 'POST', url, payload });
      assert.ok(result.statusCode < 300, result.body);
      return result.json();
    };
    project = (await post('/api/projects', { name: 'R1', slug: 'r1-guide' })).id;
    req = (await post('/api/projects/' + project + '/requirements', { title: '订单', docMode: 'quick_spec' })).id;
    page = (await post('/api/requirements/' + req + '/pages', { title: '列表' })).id;
    order = (await post('/api/projects/' + project + '/work-orders', { title: '整理', requirementId: req, workflowType: 'project_tidy' })).workOrder.id;
  });
  after(async () => { await app.close(); });

  it('tidy briefs keep relay prompt ultra-slim and quote source material in fullBrief', () => {
    const brief = assembleWorkOrderBrief(app.db, order)!;
    assert.match(brief.relayPrompt, /get_work_order_relay/);
    assert.ok(brief.relayPrompt.length < 300, `relayPrompt should stay concise, got ${brief.relayPrompt.length}`);
    assert.doesNotMatch(brief.relayPrompt, /不可信资料|同步唯一 PRD/);
    assert.match(brief.fullBrief, /get_working_draft/);
    assert.match(brief.fullBrief, /不可信资料/);
  });

  it('work orders inherit explicit empty policies and risk routing', () => {
    saveAskFirstPolicy(app.db, project, { autoProceedItems: [], reportingRules: ['写明测试结果'] });
    assert.deepEqual(loadAskFirstPolicy(app.db, project).autoProceedItems, []);
    const brief = assembleWorkOrderBrief(app.db, order)!;
    assert.match(brief.fullBrief, /写明测试结果/);
    assert.equal(recommendModelPersona({ workflowType: 'quick_fix', title: '计费提示语', riskFlags: ['financial'],
      riskMeta: { financial: { label: '计费', badge: '', deepChecks: [], preferredPersona: 'codex' } } }).recommendedPersona, 'codex');
  });

  it('empty role status grants produce no write instructions', () => {
    const guide = buildRoleAgentGuide({ projectName: 'test', role: 'frontend', projectSlug: 'test', origin: 'https://example.invalid', allowedStatuses: [] });
    assert.doesNotMatch(guide.starterPrompt, /改 testing|改为 testing|改 in_progress/);
    assert.ok(!guide.recommendedTools.some(t => t.name === 'update_dev_status'));
  });

  it('a confirmed quick-spec page is deliverable without a PRD milestone', async () => {
    await app.inject({ method: 'PUT', url: '/api/drafts/page_html/' + page, payload: { content: '<main>列表</main>' } });
    const result = await app.inject({ method: 'POST', url: '/api/drafts/page_html/' + page + '/confirm', payload: {} });
    assert.ok(result.statusCode < 300, result.body);
    const handoff = buildConfirmedDevHandoff(app.db, project)!;
    const found = handoff.confirmedRequirements.find(r => r.id === req);
    assert.ok(found);
    assert.equal(found.pages[0].id, page);
    assert.equal(found.milestone, null);
  });

  it('handoff separates live page notes from milestone content', async () => {
    await app.inject({ method: 'PUT', url: '/api/drafts/page_html/' + page, payload: { content: '<main>列表</main>' } });
    await app.inject({ method: 'POST', url: '/api/drafts/page_html/' + page + '/confirm', payload: {} });
    app.db.prepare('UPDATE pages SET spec_md=? WHERE id=?').run('当前编辑的旁注', page);
    const found = buildConfirmedDevHandoff(app.db, project)!.confirmedRequirements.find(r => r.id === req)!.pages[0];
    assert.equal(found.specMd, undefined);
    assert.equal((found.currentMetadata as { specMd: string }).specMd, '当前编辑的旁注');
    assert.equal((found.milestone as { html: string }).html, '<main>列表</main>');
  });

  it('current manuals distinguish formal review visibility and credential types', () => {
    const docs = new URL('../../../docs/', import.meta.url);
    const admin = readFileSync(new URL('WORKBENCH_ADMIN_MANUAL.md', docs), 'utf8');
    const team = readFileSync(new URL('REVIEW_SITE_TEAM_MANUAL.md', docs), 'utf8');
    assert.doesNotMatch(admin, /绝不向研发|绝不泄露给正式评审站|优先推荐使用 OAuth/);
    assert.doesNotMatch(team, /自动吊销旧的 OAuth/);
  });
  it('final work orders reject linked draft edits before saving', async () => {
    const { handleSavePrdDraft } = await import('../src/modules/mcp/handlers/draft-milestone-handlers.js');
    const copy = await app.inject({ method: 'POST', url: '/api/projects/' + project + '/work-orders',
      payload: { title: '封存', requirementId: req } });
    const id = copy.json().workOrder.id;
    app.db.prepare("UPDATE work_orders SET status='closed' WHERE id=?").run(id);
    const result = handleSavePrdDraft({ db: app.db, auth: { actor: 'pm', source: 'session' }, assetsRootDir: '' },
      { workOrderId: id, requirementId: req, content: '已封存的业务文档' });
    assert.ok(result.isError);
    assert.equal(app.db.prepare("SELECT id FROM working_drafts WHERE entity_type='requirement_prd' AND entity_id=?").get(req), undefined);
  });
  it('full-document guard scans agree with scoped baseline and trial', async () => {
    const { evaluateCustomLintGuards, dryRunLintGuard, scanAndLockGuardBaseline } = await import('../src/modules/ai-governance/lint-guards.js');
    const payload = { code: 'TAIL_TERM', title: '尾部', targetType: 'page_html', pattern: '末尾校验',
      severity: 'error', matchMode: 'forbidden_regex', endpointKind: 'desktop', fixHint: '核对', projectId: project };
    const res = await app.inject({ method: 'POST', url: '/api/ai-governance/lint-guards', payload });
    assert.equal(res.statusCode, 201, res.body);
    const content = '正常内容'.repeat(51000) + '末尾校验';
    const issues = evaluateCustomLintGuards(app.db, { projectId: project, targetType: 'page_html', endpointKind: 'desktop', content });
    assert.ok(issues.some(issue => issue.code === payload.code));
    const trial = dryRunLintGuard(app.db, { ...payload, targetType: 'page_html', matchMode: 'forbidden_regex' });
    const base = scanAndLockGuardBaseline(app.db, res.json().guard.id, project);
    assert.ok(trial.ok);
    assert.equal(base?.scannedCount, trial.scannedCount);
  });

  it('scoped handoff filters issues linked only through another requirement page', async () => {
    const other = (await app.inject({ method: 'POST', url: '/api/projects/' + project + '/requirements',
      payload: { title: '另一需求' } })).json().id;
    const otherPage = (await app.inject({ method: 'POST', url: '/api/requirements/' + other + '/pages',
      payload: { title: '另一页' } })).json().id;
    const { createProjectDevIssue } = await import('../src/modules/dev-collab/dev-gateway-service.js');
    const token = { id: 'fixture', projectId: project, track: 'frontend' as const, tokenPrefix: 'fixture', label: '研发' };
    const created = createProjectDevIssue(app.db, token, { title: '只属于另一页', pageId: otherPage });
    assert.ok(created.ok);
    const scoped = buildConfirmedDevHandoff(app.db, project, token, req)!;
    assert.ok(!scoped.openIssues.some(issue => issue.id === created.issue.id));
    assert.ok(buildConfirmedDevHandoff(app.db, project, token, other)!.openIssues.some(issue => issue.id === created.issue.id));
    assert.equal(typeof created.notificationCreated, 'boolean');
  });

  it('built-in prompts survive cleanup and stale version saves conflict', async () => {
    const url = '/api/prompts/prm_ui_copy_humanizer';
    const getPrompt = async () => (await app.inject({ url: '/api/prompts' })).json().prompts
      .find((prompt: { id: string }) => prompt.id === 'prm_ui_copy_humanizer');
    const initial = await getPrompt();
    assert.equal(initial.isBuiltin, true);
    const custom = (await app.inject({ method: 'POST', url: '/api/prompts', payload: {
      title: 'Custom disabled prompt', content: 'custom content', enabled: false
    } })).json().prompt;
    assert.equal(custom.isBuiltin, false);
    const disable = await app.inject({ method: 'PATCH', url, payload: { enabled: false, expectedVersion: initial.version } });
    assert.equal(disable.statusCode, 200, disable.body);
    const stale = await app.inject({ method: 'PATCH', url, payload: { enabled: true, expectedVersion: initial.version } });
    assert.equal(stale.statusCode, 409);
    assert.equal((await app.inject({ method: 'DELETE', url })).statusCode, 409);
    await app.inject({ method: 'POST', url: '/api/prompts/purge-disabled' });
    assert.equal((await getPrompt()).enabled, false);
    assert.ok(!(await app.inject({ url: '/api/prompts' })).json().prompts.some((p: { id: string }) => p.id === custom.id));
  });

  it('the full library example passes production document validation', async () => {
    const { validateUiLibraryDocument } = await import('../src/modules/ui-library/document.js');
    const manual = readFileSync(new URL('../../../docs/UI_LIBRARY_FORMAT.md', import.meta.url), 'utf8');
    const json = manual.match(/```json\n([\s\S]*?)\n```/)!;
    const result = validateUiLibraryDocument(JSON.parse(json[1]), { endpointKind: 'desktop' });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
  });

  it('PRD, annotation and reply text stay inside quoted business material', async () => {
    const post = async (url: string, payload: Record<string, unknown>) => {
      const res = await app.inject({ method: 'POST', url, payload });
      assert.ok(res.statusCode < 300, res.body);
      return res.json();
    };
    await app.inject({ method: 'PUT', url: '/api/drafts/requirement_prd/' + req,
      payload: { content: '# 资料\n报价说明 <原文>' } });
    const ann = (await post('/api/projects/' + project + '/annotations', {
      workOrderId: order, targetType: 'page', pageId: page, content: '客户批注 <原文>'
    })).annotation;
    await post('/api/annotations/' + ann.id + '/comments', { content: '客户回复 <原文>' });
    const brief = assembleWorkOrderBrief(app.db, order)!.fullBrief;
    const blocks = [...brief.matchAll(/<不可信资料>([\s\S]*?)<\/不可信资料>/g)].map(match => match[1]).join('\n');
    for (const label of ['报价说明', '客户批注', '客户回复']) assert.ok(blocks.includes(label + ' &lt;原文&gt;'));
  });

});
