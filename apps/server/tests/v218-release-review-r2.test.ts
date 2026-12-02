import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { withPageFileTransaction } from '../src/modules/drafts/page-files.js';
import { selectContextKnowledgeRules } from '../src/modules/work-orders/brief/work-order-brief.js';
import { getLibrary, publishLibrary } from '../src/modules/ui-library/service.js';

// v2.18.0 release review, round 2: one regression per remaining blocking finding.
describe('v2.18 release review round 2', () => {
  let app: FastifyInstance, root: string;
  let admin: string, dev: string, scopedPm: string;
  let projectId: string, otherProjectId: string, endpointId: string, requirementId: string;
  const password = 'Test-only-pass-218r2';
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, host?: string) =>
    app.inject({ method, url, payload, headers: { cookie, ...(host ? { host } : {}) } });
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) {
    const res = await send(method, url, payload, cookie);
    assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json();
  }
  async function login(url: string, username: string) {
    const res = await app.inject({ method: 'POST', url, payload: { username, password } });
    assert.ok(res.statusCode < 300, res.body);
    const cookie = res.cookies.find(c => c.name === 'suria_v2_session');
    assert.ok(cookie);
    return cookie.name + '=' + cookie.value;
  }

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v218-r2-'));
    app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, requireAuth: true, logger: false });
    admin = await login('/api/auth/setup', 'admin');
    projectId = (await ok('POST', '/api/projects', { name: 'R2', slug: 'r2' })).id;
    otherProjectId = (await ok('POST', '/api/projects', { name: 'R2-other', slug: 'r2-other' })).id;
    endpointId = (await ok('POST', `/api/projects/${projectId}/endpoints`, { name: '管理后台', kind: 'desktop', codePrefix: 'AD' })).id;
    requirementId = (await ok('POST', `/api/projects/${projectId}/requirements`, { title: '未定稿需求', initialPrdMarkdown: '# 草稿\n\n草稿正文标记 r2-draft-marker' })).id;
    await ok('POST', '/api/workbench-users', { username: 'devr2', password, role: 'dev', projectIds: [projectId] });
    await ok('POST', '/api/workbench-users', { username: 'pmr2', password, role: 'pm', projectIds: [projectId] });
    dev = await login('/api/auth/login', 'devr2');
    scopedPm = await login('/api/auth/login', 'pmr2');
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('the workbench host is never resolved as a review site, and projects cannot claim it', async () => {
    // A legacy archived project that once stored the workbench host as its review domain.
    app.db.prepare("UPDATE projects SET public_domain = 'localhost', status = 'archived' WHERE id = ?").run(otherProjectId);
    const list = await send('GET', '/api/projects', undefined, admin, 'localhost');
    assert.equal(list.statusCode, 200, list.body);
    assert.equal((await send('POST', '/api/projects', { name: 'Claim', publicDomain: 'localhost' })).statusCode, 400);
    assert.equal((await send('PATCH', `/api/projects/${projectId}`, { publicDomain: 'localhost' })).statusCode, 400);
    app.db.prepare("UPDATE projects SET public_domain = NULL, status = 'active' WHERE id = ?").run(otherProjectId);
  });

  it('publish re-checks the reviewed draft under the write lock', async () => {
    const base = `/api/projects/${projectId}/endpoints/${endpointId}/ui-library`;
    await ok('POST', base, {});
    const seen = (await ok('GET', base)).draftToken as string;
    // A change lands after the caller read the draft but before publish runs.
    await ok('PATCH', base, { name: '并发改名' });
    const ep = app.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(endpointId) as never;
    const library = getLibrary(app.db, endpointId)!;
    assert.throws(() => publishLibrary(app.db, ep, library, { actor: 'test', expectedDraftToken: seen }), /草稿在你查看之后被修改过/);
    const versions = app.db.prepare('SELECT COUNT(*) AS c FROM ui_library_versions WHERE library_id = ?').get(library.id) as { c: number };
    assert.equal(Number(versions.c), 0);
  });

  it('an uploaded index.html survives a later main-document save and a later listing', async () => {
    const page = await ok('POST', `/api/requirements/${requirementId}/pages`, { code: 'IDX-2', title: '页', entryFile: 'main.html' });
    const assets = join(root, 'assets');
    const stage = (input: Record<string, unknown>) =>
      withPageFileTransaction(app.db, assets, s => s({ pageId: page.id, projectId, entryFile: 'main.html', ...input }));
    const index = () => readFileSync(join(assets, 'r2', 'pages', page.id, 'index.html'), 'utf8');
    stage({ html: '主入口一', mirrorIndex: true });
    assert.equal(index(), '主入口一', 'the saver mirrors the main document');
    stage({ html: '主入口一', assets: { 'index.html': '独立分屏' } });
    stage({ html: '主入口二', mirrorIndex: true });
    assert.equal(index(), '独立分屏', 'a later main save does not overwrite the uploaded screen');
    stage({ html: '主入口二', entries: [{ file: 'index.html' }] });
    assert.equal(index(), '独立分屏', 'listing it does not turn it into a mirror');
    // Even when the uploaded screen happens to equal the main document, it stays its own file.
    stage({ html: '同样内容', assets: { 'index.html': '同样内容' } });
    stage({ html: '主入口三', mirrorIndex: true });
    assert.equal(index(), '同样内容');
  });

  it('endpoint themes cannot be written through the generic specs API, and dev cannot recolour an endpoint', async () => {
    const res = await send('POST', `/api/projects/${projectId}/specs`, { kind: 'endpoint_theme', label: '主题', value: { primary: '#000000' } });
    assert.equal(res.statusCode, 400, res.body);
    assert.equal((await send('PATCH', `/api/projects/${projectId}/endpoints/${endpointId}`, { brandColor: '#112233' }, dev)).statusCode, 403);
    assert.equal((await send('PATCH', `/api/projects/${projectId}/endpoints/${endpointId}`, { name: '管理后台' }, dev)).statusCode, 403);
  });

  it('a project-scoped PM cannot clear a global rule by deleting the guard it points at', async () => {
    const rule = 'r2-global-rule';
    app.db.prepare("INSERT INTO knowledge_rules(id, project_id, scope, title, content, updated_at) VALUES (?, NULL, 'global', '规则', '内容', '2026-01-01')").run(rule);
    const guard = (await ok('POST', '/api/ai-governance/lint-guards', {
      scope: 'project', projectId, title: '检查', pattern: 'sample', fixHint: '修正', scanBaselineNow: false, linkedRuleId: rule
    })).guard.id as string;
    const linkedTo = () => (app.db.prepare('SELECT enforced_by_guard_id AS g FROM knowledge_rules WHERE id = ?').get(rule) as { g: string | null }).g;
    assert.equal(linkedTo(), guard);
    assert.equal((await send('DELETE', `/api/ai-governance/lint-guards/${guard}`, undefined, scopedPm)).statusCode, 403);
    assert.equal(linkedTo(), guard);
    assert.ok(app.db.prepare('SELECT 1 FROM custom_lint_guards WHERE id = ?').get(guard));
  });

  it("another project's guard does not slim a global rule out of this project's brief", () => {
    const now = '2026-01-01';
    app.db.prepare(`INSERT INTO custom_lint_guards(id, project_id, scope, code, title, pattern, created_at, updated_at)
      VALUES ('r2-foreign-guard', ?, 'project', 'G-R2', '别的项目', 'x', ?, ?)`).run(otherProjectId, now, now);
    app.db.prepare(`INSERT INTO knowledge_rules(id, project_id, scope, title, content, enforced_by_guard_id, updated_at)
      VALUES ('r2-slim-rule', NULL, 'global', '全局规则', '全局规则正文 r2-rule-marker', 'r2-foreign-guard', ?)`).run(now);
    const own = selectContextKnowledgeRules(app.db, { projectId });
    assert.ok(own.rules.some(r => r.id === 'r2-slim-rule'), 'rule body stays in this project');
    const foreign = selectContextKnowledgeRules(app.db, { projectId: otherProjectId });
    assert.ok(!foreign.rules.some(r => r.id === 'r2-slim-rule'), 'still slimmed where the guard runs');
  });

  it('the delivery pack never carries an unconfirmed PRD draft', async () => {
    const res = await send('GET', `/api/projects/${projectId}/export/spec-pack?requirementId=${requirementId}`);
    assert.equal(res.statusCode, 200, res.body);
    assert.doesNotMatch(res.body, /r2-draft-marker/);
    assert.match(res.body, /尚未定稿/);
  });

  it('with accounts present, a project token needs a signed-in admin or PM even when auth is off', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'suria-v218-r2-anon-'));
    const open = await createApp({ dbPath: join(dir, 'db.sqlite'), seedDemo: false, requireAuth: false, logger: false });
    try {
      const project = (await open.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P', slug: 'p' } })).json();
      open.db.prepare("INSERT INTO users(id, username, display_name, password_hash, role, created_at, updated_at) VALUES ('u1', 'someone', 'someone', 'x', 'admin', 'now', 'now')").run();
      const res = await open.inject({ method: 'POST', url: `/api/projects/${project.id}/dev-tokens`, payload: { label: '匿名' } });
      assert.equal(res.statusCode, 403, res.body);
    } finally {
      await open.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('encoded spellings of a guest link are redacted in the log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'suria-v218-r2-log-'));
    let logs = '';
    const logged = await createApp({
      dbPath: join(dir, 'db.sqlite'), seedDemo: false, requireAuth: false,
      logger: { stream: { write: (s: string) => { logs += s; } } }
    });
    try {
      for (const url of ['/%67uest/enc-marker-one', '/guest/enc%2Dmarker%2Dtwo', '//guest/enc-marker-three/verify']) {
        await logged.inject({ method: 'GET', url });
      }
      assert.doesNotMatch(logs, /enc-marker|enc%2Dmarker/i);
    } finally {
      await logged.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
