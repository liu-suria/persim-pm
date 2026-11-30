import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { withPageFileTransaction } from '../src/modules/drafts/page-files.js';

// v2.18.0 release review, round 1: one regression per blocking finding.
describe('v2.18 release review round 1', () => {
  let app: FastifyInstance, root: string;
  let admin: string, dev: string, designer: string, pm: string;
  let projectId: string, endpointId: string, requirementId: string;
  const password = 'Test-only-pass-218r1';
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) =>
    app.inject({ method, url, payload, headers: { cookie } });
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
    root = mkdtempSync(join(tmpdir(), 'suria-v218-r1-'));
    app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, requireAuth: true, logger: false });
    admin = await login('/api/auth/setup', 'admin');
    projectId = (await ok('POST', '/api/projects', { name: 'R1', slug: 'r1' })).id;
    endpointId = (await ok('POST', `/api/projects/${projectId}/endpoints`, { name: '管理后台', kind: 'desktop', codePrefix: 'AD' })).id;
    requirementId = (await ok('POST', `/api/projects/${projectId}/requirements`, { title: '需求' })).id;
    for (const role of ['pm', 'dev', 'designer']) {
      await ok('POST', '/api/workbench-users', { username: role + 'r1', password, role, projectIds: [projectId] });
    }
    pm = await login('/api/auth/login', 'pmr1');
    dev = await login('/api/auth/login', 'devr1');
    designer = await login('/api/auth/login', 'designerr1');
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('workbench publish needs the reviewed draft fingerprint and refuses a draft changed since', async () => {
    const base = `/api/projects/${projectId}/endpoints/${endpointId}/ui-library`;
    await ok('POST', base, {});
    const seen = (await ok('GET', base)).draftToken as string;
    assert.ok(seen);
    assert.equal((await send('POST', base + '/publish', {})).statusCode, 400);
    await ok('PATCH', base, { name: '别人改过的库名' }, designer);
    const stale = await send('POST', base + '/publish', { expectedDraftToken: seen });
    assert.equal(stale.statusCode, 409, stale.body);
    const fresh = (await ok('GET', base)).draftToken as string;
    assert.equal((await ok('POST', base + '/publish', { expectedDraftToken: fresh })).version, 1);
  });

  it('a separately uploaded index.html is not overwritten when it gets listed as a screen', async () => {
    const page = await ok('POST', `/api/requirements/${requirementId}/pages`, { code: 'IDX-1', title: '页', entryFile: 'main.html' });
    const assets = join(root, 'assets');
    const stage = (input: Record<string, unknown>) =>
      withPageFileTransaction(app.db, assets, s => s({ pageId: page.id, projectId, entryFile: 'main.html', ...input }));
    stage({ html: '主入口', assets: { 'index.html': '独立分屏正文' } });
    stage({ html: '主入口', entries: [{ file: 'index.html' }] });
    const dir = join(assets, 'r1', 'pages', page.id);
    assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), '独立分屏正文');
    assert.doesNotMatch(readFileSync(join(dir, 'entries.json'), 'utf8'), /mirrorsMain/);
  });

  it('endpoint theme writes over REST follow the UI editor roles', async () => {
    const url = `/api/projects/${projectId}/endpoints/${endpointId}/style-kit`;
    assert.equal((await send('PUT', url, { presetKey: 'modern_saas' }, dev)).statusCode, 403);
    assert.notEqual((await send('PUT', url, { presetKey: 'modern_saas' }, designer)).statusCode, 403);
  });

  it('deleting a lint guard only clears a rule that still points at it', async () => {
    const rule = 'r1-global-rule';
    app.db.prepare("INSERT INTO knowledge_rules(id, project_id, scope, title, content, updated_at) VALUES (?, NULL, 'global', '规则', '内容', '2026-01-01')").run(rule);
    const base = { scope: 'project', projectId, title: '检查', pattern: 'sample', fixHint: '修正', scanBaselineNow: false };
    const oldGuard = (await ok('POST', '/api/ai-governance/lint-guards', { ...base, linkedRuleId: rule })).guard.id as string;
    const newGuard = (await ok('POST', '/api/ai-governance/lint-guards', { ...base, title: '新检查' })).guard.id as string;
    app.db.prepare('UPDATE knowledge_rules SET enforced_by_guard_id = ? WHERE id = ?').run(newGuard, rule);
    await ok('DELETE', `/api/ai-governance/lint-guards/${oldGuard}`, undefined, pm);
    const row = app.db.prepare('SELECT enforced_by_guard_id FROM knowledge_rules WHERE id = ?').get(rule) as { enforced_by_guard_id: string | null };
    assert.equal(row.enforced_by_guard_id, newGuard);
  });
});

describe('v2.18 release review round 1 · credentials outside auth', () => {
  it('project tokens minted anonymously while auth was off are revoked once auth is on', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v218-r1-anon-'));
    const dbPath = join(root, 'db.sqlite');
    try {
      const open = await createApp({ dbPath, seedDemo: false, requireAuth: false, logger: false });
      const project = (await open.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Anon', slug: 'anon' } })).json();
      const res = await open.inject({ method: 'POST', url: `/api/projects/${project.id}/dev-tokens`, payload: { label: '本地', track: 'product' } });
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.json().viewer, 'local');
      const listing = await open.inject({ url: `/api/projects/${project.id}/dev-tokens` });
      assert.equal(listing.json().viewer, 'local');
      const tokenId = res.json().item.id as string;
      await open.close();
      const closed = await createApp({ dbPath, seedDemo: false, requireAuth: true, logger: false });
      const row = closed.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(tokenId) as { revoked_at: string | null };
      assert.ok(row.revoked_at, 'anonymous token should be revoked when auth is enabled');
      await closed.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('guest share credentials in the path never reach the request log', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v218-r1-log-'));
    let logs = '';
    const app = await createApp({
      dbPath: join(root, 'db.sqlite'),
      seedDemo: false,
      requireAuth: false,
      logger: { stream: { write: (s: string) => { logs += s; } } }
    });
    try {
      await app.inject({ method: 'GET', url: '/guest/guest-path-log-marker' });
      await app.inject({ method: 'POST', url: '/guest/guest-path-log-marker/verify', payload: {} });
      assert.match(logs, /\/guest\/\[REDACTED\]/);
      assert.doesNotMatch(logs, /guest-path-log-marker/);
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
