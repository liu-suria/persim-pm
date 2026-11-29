import { caseReply,realCaseFixture } from './fixtures/rule-review.js';
import { outbound } from '../src/utils/outbound.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import {
  LINT_GUARD_PRESETS,
  buildPatternFromExample
} from '@persim/shared';
import { validateSafeLintRegex } from '../src/modules/ai-governance/lint-guards.js';
import { buildConfirmedDevHandoff } from '../src/modules/dev-collab/dev-gateway-service.js';

const PWD = 'Suria-Test-2026';

function cookieOf(raw: string | string[] | undefined): string {
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
}

async function adminApp(): Promise<{ app: FastifyInstance; admin: { cookie: string } }> {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: PWD } });
  assert.equal(setup.statusCode, 201, setup.body);
  return { app, admin: { cookie: cookieOf(setup.headers['set-cookie']) } };
}

describe('v2.7.11 AI governance · per-project access', () => {
  it('keeps project-scoped accounts inside their projects on every governance route', async t => {
    const { app, admin } = await adminApp();
    try {
      const mk = async (slug: string) =>
        (await app.inject({ method: 'POST', url: '/api/projects', headers: admin, payload: { name: slug, slug } })).json().id as string;
      const pa = await mk('gov-a');
      const pb = await mk('gov-b');
      const woB = (
        await app.inject({ method: 'POST', url: `/api/projects/${pb}/work-orders`, headers: admin, payload: { title: 'B 协作单' } })
      ).json();
      const woBId = (woB.workOrder?.id ?? woB.id) as string;
      assert.ok(woBId, JSON.stringify(woB));

      const guardB = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards',
        headers: admin,
        payload: { scope: 'project', projectId: pb, title: 'B 守卫', pattern: 'phone-frame', fixHint: '去掉外壳' }
      });
      assert.equal(guardB.statusCode, 201, guardB.body);
      const guardBId = guardB.json().guard.id as string;
      const guardGlobal = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards',
        headers: admin,
        payload: { scope: 'global', title: '全局守卫', pattern: 'lorem ipsum', fixHint: '换成真实文案' }
      });
      const guardGlobalId = guardGlobal.json().guard.id as string;

      const created = await app.inject({
        method: 'POST',
        url: '/api/workbench-users',
        headers: admin,
        payload: { username: 'gov-scoped', role: 'pm', password: PWD, projectIds: [pa] }
      });
      assert.equal(created.statusCode, 201, created.body);
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'gov-scoped', password: PWD } });
      const scoped = { cookie: cookieOf(login.headers['set-cookie']) };

      const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
        app.inject({ method, url, headers: scoped, ...(payload ? { payload: payload as Record<string, unknown> } : {}) });

      // Own project works.
      assert.equal((await call('GET', `/api/ai-governance/projects/${pa}/policy`)).statusCode, 200);
      // URL-scoped: project id, slug, work order, guard.
      assert.equal((await call('GET', `/api/ai-governance/projects/${pb}/policy`)).statusCode, 403);
      assert.equal((await call('GET', '/api/projects/gov-b/task-rules')).statusCode, 403);
      assert.equal((await call('PUT', `/api/projects/${pb}/rule-overrides/task_prd_state`, { enabled: false })).statusCode, 403);
      assert.equal((await call('PUT', `/api/projects/${pa}/rule-overrides/task_prd_state`, { enabled: false })).statusCode, 200);
      const projectRule = (await app.inject({ method: 'POST', url: '/api/knowledge/rules', headers: admin,
        payload: { projectId: pb, content: '项目 B 的私有规则草稿' } })).json().rule.id;
      const globalDraft = (await app.inject({ method: 'POST', url: '/api/knowledge/rules', headers: admin,
        payload: { content: '全局草稿中的内部讨论' } })).json().rule.id;
      const globalUrl = '/api/knowledge/rules/' + globalDraft;
      const canSeeGlobal = async () => (await call('GET', '/api/knowledge/rules')).json().rules.find((r: {id:string}) => r.id === globalDraft);
      assert.equal(await canSeeGlobal(), undefined);
      assert.equal((await call('GET', globalUrl + '/versions')).statusCode, 404);
      assert.equal((await call('GET', '/api/knowledge-rules/' + globalDraft + '/versions')).statusCode, 404);
      const config = JSON.stringify({ baseUrl: 'https://test.invalid', model: 'test', apiKey: 'test' });
      app.db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES('scope-review','llm','test',?,'now')").run(config);
      t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content:
        JSON.stringify({ ...caseReply, verdict: 'supplement', reason: '补充签收凭据', acceptance: '检查凭据', suggestedContent: '', relatedRuleIds: [] }),
      } }] }));
      await app.inject({ method: 'PATCH', url: globalUrl, headers: admin, payload: { content: '结算后归档签收凭据。' } });
      const analysis = await app.inject({ method: 'POST', url: globalUrl + '/analyze', headers: admin, payload: await realCaseFixture(app,globalUrl,admin) });
      const activation = await app.inject({ method: 'POST', url: globalUrl + '/confirm', headers: admin, payload: { analysisId: analysis.json().review.analysisId } });
      assert.equal(activation.statusCode, 200, activation.body);
      await app.inject({ method: 'PATCH', url: globalUrl, headers: admin, payload: { content: '尚未审定的草案' } });
      const visible = await canSeeGlobal();
      assert.equal(visible.content, '结算后归档签收凭据。');
      assert.equal(visible.review, undefined);
      const visibleHistory = (await call('GET', globalUrl + '/versions')).json().versions;
      assert.deepEqual(visibleHistory.map((v: {content:string}) => v.content), ['结算后归档签收凭据。']);
      const reader = await app.inject({ method: 'POST', url: '/api/workbench-users', headers: admin,
        payload: { username: 'rule-reader', role: 'reviewer', password: PWD, projectIds: [pa] } });
      assert.equal(reader.statusCode, 201, reader.body);
      const readerLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'rule-reader', password: PWD } });
      const read = async (url: string) => (await app.inject({ url, headers: { cookie: cookieOf(readerLogin.headers['set-cookie']) } })).json();
      const importedId = 'imported-finance-rule';
      const importedUrl = '/api/knowledge/rules/' + importedId;
      const firstBody = '汇款凭证附原始流水号。';
      app.db.prepare("INSERT INTO knowledge_rules(id,scope,category,title,content,enabled,updated_at) VALUES (?,'global','rule','汇款凭证',?,1,'now')")
        .run(importedId, firstBody);
      // An imported effective rule may have no version snapshots of its own.
      const preview = await read('/api/projects/' + pa + '/task-rules');
      assert.ok(preview.rules.some((r: {id:string}) => r.id === importedId));
      const readImported = async () => (await read('/api/knowledge/rules')).rules.find((r: {id:string}) => r.id === importedId);
      assert.equal((await readImported()).content, firstBody);
      assert.deepEqual((await read(importedUrl + '/versions')).versions, []);
      const revised = '汇款凭证附原始流水号和到账日期。';
      await app.inject({ method: 'PATCH', url: importedUrl, headers: admin, payload: { content: revised } });
      assert.equal((await readImported()).content, firstBody);
      assert.equal((await readImported()).review, undefined);
      const importedAnalysis = await app.inject({ method: 'POST', url: importedUrl + '/analyze', headers: admin, payload: await realCaseFixture(app,importedUrl,admin) });
      const accepted = await app.inject({ method: 'POST', url: importedUrl + '/confirm', headers: admin,
        payload: { analysisId: importedAnalysis.json().review.analysisId } });
      assert.equal(accepted.statusCode, 200, accepted.body);
      assert.equal((await readImported()).content, revised);
      await app.inject({ method: 'PATCH', url: importedUrl, headers: admin, payload: { content: '尚未公开的替代口径' } });
      assert.deepEqual((await read(importedUrl + '/versions')).versions.map((v: {content:string}) => v.content), [revised, firstBody]);
      assert.equal((await readImported()).content, revised);
      assert.equal((await readImported()).review, undefined);
      for (const action of ['analyze', 'confirm']) {
        assert.equal((await call('POST', '/api/knowledge/rules/' + projectRule + '/' + action)).statusCode, 403);
        assert.equal((await call('POST', '/api/knowledge/rules/task_prd_state/' + action)).statusCode, 403);
        assert.equal((await call('POST', `/api/projects/${pb}/rule-overrides/task_prd_state/${action}`)).statusCode, 403);
      }
      assert.equal((await call('GET', `/api/ai-governance/work-orders/${woBId}/state`)).statusCode, 403);
      assert.equal((await call('PATCH', `/api/ai-governance/lint-guards/${guardBId}`, { enabled: false })).statusCode, 403);
      // Global guards are readable but not editable by scoped accounts.
      assert.equal((await call('PATCH', `/api/ai-governance/lint-guards/${guardGlobalId}`, { enabled: false })).statusCode, 403);
      assert.equal(
        (await call('POST', '/api/ai-governance/lint-guards', { scope: 'global', title: 'x', pattern: 'x', fixHint: 'x' })).statusCode,
        403
      );
      const ownGuard = await call('POST', '/api/ai-governance/lint-guards', {
        scope: 'project',
        projectId: pa,
        title: 'A 守卫',
        pattern: 'TODO',
        fixHint: '补完'
      });
      assert.equal(ownGuard.statusCode, 201, ownGuard.body);
      // Unfiltered lists drop other projects' rows.
      const guards = (await call('GET', '/api/ai-governance/lint-guards')).json().guards as Array<{ id: string }>;
      const ids = guards.map(g => g.id);
      assert.ok(!ids.includes(guardBId), 'other project guard must not leak');
      assert.ok(ids.includes(guardGlobalId), 'global guard stays visible');
    } finally {
      await app.close();
    }
  });
});


async function openApp() {
  const app = await createApp({ dbPath: ':memory:' });
  const project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Gov', slug: 'gov' } })).json();
  return { app, pid: project.id as string };
}

describe('v2.7.11 AI governance · dictionaries, vocabulary and routing', () => {
  it('drives risk flags and model routing from the project dictionary', async () => {
    const { app, pid } = await openApp();
    try {
      const dicts = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/dictionaries` })).json().dictionaries;
      assert.deepEqual(
        dicts.riskFlags.map((f: { key: string }) => f.key),
        ['financial', 'auth_permission', 'external_notify', 'destructive_state']
      );
      // Disable financial, rename auth, route external_notify to Gemini, add a custom flag.
      const riskFlags = dicts.riskFlags.map((f: Record<string, unknown>) =>
        f.key === 'financial'
          ? { ...f, enabled: false }
          : f.key === 'auth_permission'
            ? { ...f, label: '账号权限' }
            : f.key === 'external_notify'
              ? { ...f, preferredPersona: 'gemini' }
              : f
      );
      riskFlags.push({ key: 'privacy', label: '隐私合规', deepChecks: ['个人信息需脱敏展示'], preferredPersona: 'codex' });
      const saved = await app.inject({ method: 'PUT', url: `/api/projects/${pid}/dictionaries`, payload: { riskFlags } });
      assert.equal(saved.statusCode, 200, saved.body);

      const preview = (
        await app.inject({
          method: 'POST',
          url: `/api/ai-governance/projects/${pid}/routing-preview`,
          payload: { title: '订单通知', riskFlags: ['external_notify'] }
        })
      ).json();
      assert.equal(preview.recommendation.recommendedPersona, 'gemini');
      assert.ok(!preview.riskFlagOptions.some((f: { key: string }) => f.key === 'financial'), 'disabled flag hidden');
      const privacy = (
        await app.inject({ method: 'POST', url: `/api/ai-governance/projects/${pid}/routing-preview`, payload: { title: '资料页', riskFlags: ['privacy'] } })
      ).json();
      assert.equal(privacy.recommendation.recommendedPersona, 'codex');

      // Creation keeps only enabled keys.
      const wo = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${pid}/work-orders`,
          payload: { title: '隐私改版', riskFlags: ['financial', 'privacy', 'bogus'], modelPersona: 'codex', styleProbeMode: true }
        })
      ).json();
      const woId = (wo.workOrder?.id ?? wo.id) as string;
      const state = (await app.inject({ method: 'GET', url: `/api/ai-governance/work-orders/${woId}/state` })).json();
      assert.deepEqual(state.riskFlags, ['privacy']);
      const listed = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/work-orders` })).json().workOrders as Array<{
        id: string;
        riskFlags: string[];
        modelPersona: string;
        styleProbeMode: boolean;
      }>;
      const row = listed.find(o => o.id === woId)!;
      assert.deepEqual(row.riskFlags, ['privacy'], 'list endpoint carries governance columns');
      assert.equal(row.modelPersona, 'codex');
      assert.equal(row.styleProbeMode, true);
      assert.equal(state.modelPersona, 'codex');
      assert.equal(state.styleProbeMode, true);
      assert.ok(state.riskFlagOptions.some((f: { key: string; label: string }) => f.key === 'auth_permission' && f.label === '账号权限'));

      const brief = (await app.inject({ method: 'GET', url: `/api/work-orders/${woId}/brief` })).json();
      assert.match(brief.fullBrief, /隐私合规/);
      assert.match(brief.fullBrief, /个人信息需脱敏展示/);

      const handoff = buildConfirmedDevHandoff(app.db, pid) as { vocabulary: Record<string, unknown> } | null;
      assert.ok(handoff);
      const vocab = handoff.vocabulary as {
        riskFlags: Array<{ key: string }>;
        modelPersonas: Array<{ key: string }>;
        circuitBreakerActions: unknown[];
        siblingCheckStatuses: unknown[];
      };
      assert.deepEqual(vocab.riskFlags.map(f => f.key), ['auth_permission', 'external_notify', 'destructive_state', 'privacy']);
      assert.deepEqual(vocab.modelPersonas.map(m => m.key), ['auto', 'claude', 'gemini', 'codex']);
      assert.equal(vocab.circuitBreakerActions.length, 3);
      assert.equal(vocab.siblingCheckStatuses.length, 3);
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.11 AI governance · regex-free lint guards', () => {
  it('ships presets that pass the ReDoS guard and catch their own examples', () => {
    assert.ok(LINT_GUARD_PRESETS.length >= 8);
    for (const preset of LINT_GUARD_PRESETS) {
      const check = validateSafeLintRegex(preset.pattern);
      assert.ok(check.ok, `${preset.id}: ${check.ok ? '' : check.error}`);
      if (check.ok) assert.ok(check.regex.test(preset.example), `${preset.id} should match its example`);
    }
  });

  it('escapes a pasted bad example into a safe rule with loose spacing, digits and punctuation', () => {
    const pattern = buildPatternFromExample('暂无数据，请点击右上角 (+) 按钮 3 次');
    const check = validateSafeLintRegex(pattern);
    assert.ok(check.ok);
    if (!check.ok) return;
    assert.ok(check.regex.test('暂无数据,请点击右上角(+)按钮 12 次'));
    assert.ok(!check.regex.test('暂无数据'));
    assert.equal(buildPatternFromExample('   '), '');
    assert.equal(validateSafeLintRegex(buildPatternFromExample('a'.repeat(500))).ok, true, 'long examples are truncated');
  });

  it('test-runs an unsaved rule against current drafts without saving it', async () => {
    const { app, pid } = await openApp();
    try {
      const req = (await app.inject({ method: 'POST', url: `/api/projects/${pid}/requirements`, payload: { title: '下单' } })).json();
      await app.inject({
        method: 'PUT',
        url: `/api/drafts/requirement_prd/${req.id}`,
        payload: { content: '# 下单\n\n退款规则：TODO\n', expectedRevision: null }
      });
      const run = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards/dry-run',
        payload: { projectId: pid, pattern: 'TODO', targetType: 'requirement_prd' }
      });
      assert.equal(run.statusCode, 200, run.body);
      assert.equal(run.json().violationCount, 1);
      assert.match(run.json().hits[0].snippet, /TODO/);
      const required = (
        await app.inject({
          method: 'POST',
          url: '/api/ai-governance/lint-guards/dry-run',
          payload: { projectId: pid, pattern: '验收标准', matchMode: 'required_regex', targetType: 'requirement_prd' }
        })
      ).json();
      assert.equal(required.violationCount, 1);
      const bad = await app.inject({
        method: 'POST',
        url: '/api/ai-governance/lint-guards/dry-run',
        payload: { projectId: pid, pattern: '(a+)+', targetType: 'requirement_prd' }
      });
      assert.equal(bad.statusCode, 400, 'ReDoS guard still applies');
      const guards = (await app.inject({ method: 'GET', url: `/api/ai-governance/lint-guards?projectId=${pid}` })).json().guards;
      assert.equal(guards.length, 0, 'dry run never saves');
    } finally {
      await app.close();
    }
  });
});
