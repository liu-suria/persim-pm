import { openDatabase } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { assembleWorkOrderBrief } from '../src/modules/work-orders/brief/work-order-brief.js';
import { withPageFileTransaction } from '../src/modules/drafts/page-files.js';
import { resolveReviewSiteProject } from '../src/modules/isolation/host-guard.js';

// v2.18.0 release review, round 3.
describe('v2.18 release review round 3', () => {
  let app: FastifyInstance, root: string, admin: string, dev: string;
  let projectId: string, otherProjectId: string, requirementId: string;
  const password = 'Test-only-pass-218r3';
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) =>
    app.inject({ method, url, payload, headers: { cookie } });
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
    const res = await send(method, url, payload);
    assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json();
  }
  async function login(url: string, username: string) {
    const res = await app.inject({ method: 'POST', url, payload: { username, password } });
    assert.ok(res.statusCode < 300, res.body);
    const cookie = res.cookies.find(c => c.name === 'suria_v2_session')!;
    return cookie.name + '=' + cookie.value;
  }
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v218-r3-'));
    const legacyDb = openDatabase(join(root, 'db.sqlite'));
    initSchema(legacyDb);
    const now = '2026-01-01';
    // Inserted in this order (rowid order), with ids that sort the other way.
    legacyDb.prepare(`INSERT INTO projects(id, slug, name, public_domain, status, created_at, updated_at) VALUES ('zz-first', 'dup-first', '先', 'dup.review.example', 'active', ?, ?)`).run(now, now);
    legacyDb.prepare(`INSERT INTO projects(id, slug, name, public_domain, status, created_at, updated_at) VALUES ('aa-second', 'dup-second', '后', 'dup.review.example', 'active', ?, ?)`).run(now, now);
    legacyDb.close();
    app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, requireAuth: true, logger: false });
    admin = await login('/api/auth/setup', 'admin');
    projectId = (await ok('POST', '/api/projects', { name: 'R3', slug: 'r3', publicDomain: 'r3.review.example' })).id;
    otherProjectId = (await ok('POST', '/api/projects', { name: 'R3-other', slug: 'r3-other' })).id;
    requirementId = (await ok('POST', `/api/projects/${projectId}/requirements`, { title: '需求' })).id;
    await ok('POST', '/api/workbench-users', { username: 'devr3', password, role: 'dev', projectIds: [projectId] });
    dev = await login('/api/auth/login', 'devr3');
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('a failed save leaves the live mirror marker untouched', async () => {
    const page = await ok('POST', `/api/requirements/${requirementId}/pages`, { code: 'IDX-3', title: '页', entryFile: 'main.html' });
    const assets = join(root, 'assets');
    const stage = (input: Record<string, unknown>) =>
      withPageFileTransaction(app.db, assets, s => s({ pageId: page.id, projectId, entryFile: 'main.html', ...input }));
    const dir = join(assets, 'r3', 'pages', page.id);
    stage({ html: 'A', mirrorIndex: true });
    const markerBefore = readFileSync(join(dir, '.suria-index-mirror'), 'utf8');
    // Uploads its own index.html but lists a screen that is missing → the save fails.
    assert.throws(() => stage({ html: 'A', assets: { 'index.html': '独立' }, entries: [{ file: 'missing.html' }] }));
    assert.equal(readFileSync(join(dir, '.suria-index-mirror'), 'utf8'), markerBefore);
    stage({ html: 'C', mirrorIndex: true });
    assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), 'C', 'the mirror keeps following the main document');
  });

  it('two projects cannot share one review domain, in any spelling', async () => {
    for (const domain of ['r3.review.example', 'R3.REVIEW.EXAMPLE', 'r3.review.example.']) {
      assert.equal((await send('PATCH', `/api/projects/${otherProjectId}`, { publicDomain: domain })).statusCode, 409);
      assert.equal((await send('POST', '/api/projects', { name: 'dup', publicDomain: domain })).statusCode, 409);
    }
    assert.equal(resolveReviewSiteProject(app.db, 'r3.review.example')?.id, projectId);
  });

  it('the generic specs API applies the admin/pm limit to project configuration kinds', async () => {
    const res = await send('POST', `/api/projects/${projectId}/specs`, { kind: 'project_dictionary', label: '优先级', value: { p9: '测试' } }, dev);
    assert.equal(res.statusCode, 403, res.body);
    const glossary = await send('POST', `/api/projects/${projectId}/specs`, { kind: 'glossary', label: '术语', value: { term: '工单' } }, dev);
    assert.equal(glossary.statusCode, 403, glossary.body);
  });

  it("work orders keep a global rule whose guard belongs to another project", async () => {
    const now = '2026-01-01';
    app.db.prepare(`INSERT INTO custom_lint_guards(id, project_id, scope, code, title, pattern, created_at, updated_at)
      VALUES ('r3-foreign-guard', ?, 'project', 'G-R3', '别的项目', 'x', ?, ?)`).run(otherProjectId, now, now);
    app.db.prepare(`INSERT INTO knowledge_rules(id, project_id, scope, title, content, enforced_by_guard_id, updated_at)
      VALUES ('r3-rule', NULL, 'global', '全局规则', '全局规则正文 r3-rule-marker', 'r3-foreign-guard', ?)`).run(now);
    const { workOrder } = await ok('POST', `/api/projects/${projectId}/work-orders`, { title: '对照', requirementId });
    for (const dialect of ['claude', 'codex', 'gemini'] as const) {
      assert.match(assembleWorkOrderBrief(app.db, workOrder.id, { dialect })!.fullBrief, /r3-rule-marker/);
    }
  });

  it('every requirement write moves updatedAt forward, so a stale copy always gets 409', async () => {
    for (let i = 0; i < 64; i++) {
      const created = await ok('POST', `/api/projects/${projectId}/requirements`, { title: '并发 ' + i });
      const first = await send('PATCH', `/api/requirements/${created.id}`, { title: '甲 ' + i, expectedUpdatedAt: created.updatedAt });
      assert.equal(first.statusCode, 200, first.body);
      const stale = await send('PATCH', `/api/requirements/${created.id}`, { title: '乙 ' + i, expectedUpdatedAt: created.updatedAt });
      assert.equal(stale.statusCode, 409, `round ${i}: ${stale.body}`);
    }
  });

  it('an unmarked index.html from before v2.18 is kept when it is listed for the first time', async () => {
    const page = await ok('POST', `/api/requirements/${requirementId}/pages`, { code: 'IDX-4', title: '页', entryFile: 'main.html' });
    const assets = join(root, 'assets');
    const stage = (input: Record<string, unknown>) =>
      withPageFileTransaction(app.db, assets, s => s({ pageId: page.id, projectId, entryFile: 'main.html', ...input }));
    const dir = join(assets, 'r3', 'pages', page.id);
    stage({ html: 'A', assets: { 'index.html': 'A' } });
    // Simulate a page saved by the pre-2.18 saver: no identity marker on disk.
    if (existsSync(join(dir, '.suria-index-mirror'))) unlinkSync(join(dir, '.suria-index-mirror'));
    stage({ html: 'B', entries: [{ file: 'index.html' }] });
    assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), 'A');
    assert.doesNotMatch(readFileSync(join(dir, 'entries.json'), 'utf8'), /mirrorsMain/);
  });

  it('legacy duplicate review domains keep resolving to the project that owned them before the upgrade', () => {
    assert.equal(resolveReviewSiteProject(app.db, 'dup.review.example')?.id, 'zz-first');
  });
});
