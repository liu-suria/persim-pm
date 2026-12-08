import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { openDatabase } from '../src/db/connection.js';
import { resolveAssetsRootDir } from '../src/utils/assets-root.js';
import { runTransaction } from '../src/db/connection.js';
import { confirmMilestoneInTx } from '../src/modules/drafts/milestones.js';
import { saveWorkingDraft } from '../src/modules/drafts/service.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { resolveMemberAllowedRequirementIds } from '../src/modules/project-config/permissions.js';
import { activeReviewSnapshot } from '../src/modules/review-access/snapshot-store.js';

// v2.19.0 pre-release gate: one regression per blocking finding.
describe('v2.19.0 release gate', () => {
  it('a backup the service cannot touch does not stop the database from opening', () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v219-perm-'));
    const backups = join(root, 'data', 'backups');
    mkdirSync(backups, { recursive: true });
    const locked = join(backups, 'suria-v2-auto-20261127-010101.sqlite');
    writeFileSync(locked, 'x');
    chmodSync(locked, 0o000); // like a root-owned copy: the service user can neither open nor chmod it
    try {
      const db = openDatabase(join(root, 'data', 'db.sqlite'));
      db.close();
    } finally {
      chmodSync(locked, 0o600);
      rmSync(root, { recursive: true, force: true });
    }
  });

  async function withApp(fn: (app: FastifyInstance, root: string, ok: (m: HTTPMethods, u: string, p?: Record<string, unknown>) => Promise<any>) => Promise<void>, opts: Record<string, unknown> = {}) {
    const root = mkdtempSync(join(tmpdir(), 'suria-v219-gate-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false, ...opts });
    const ok = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => {
      const res = await app.inject({ method, url, payload });
      assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
      return res.json();
    };
    try { await fn(app, root, ok); } finally { await app.close(); rmSync(root, { recursive: true, force: true }); }
  }
  const confirm = (app: FastifyInstance, projectId: string, entityType: 'page_html' | 'requirement_prd', entityId: string, content: string) => {
    const assetsRootDir = resolveAssetsRootDir(app.db.location());
    // Release-gate cases are about old legacy page packages on disk: a page's draft is seeded as old data.
    if (entityType === 'page_html') writeLegacyBundle(app.db, assetsRootDir, { projectId, pageId: entityId }, { content });
    else saveWorkingDraft(app.db, { projectId, entityType, entityId, content });
    runTransaction(app.db, () => confirmMilestoneInTx(app.db, { projectId, entityType, entityId, assetsRootDir }, { skipAutoReleaseLog: true }));
  };

  it('project-level files are published from disk; hidden files and other page folders stay out', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Dyn', slug: 'dyn' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    const other = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '未定稿页' });
    const base = join(resolveAssetsRootDir(app.db.location()), 'dyn');
    for (const [path, body] of [['shared/navigation.js', 'window.nav = 1;'], ['.env', 'SECRET=x'], ['.git/config', 'x'],
      ['Pages/other/ordinary.txt', 'x'], [`pages/${other.id}/draft.js`, 'x'], ['work-order-attachments/a.txt', 'x']]) {
      mkdirSync(join(base, path, '..'), { recursive: true });
      writeFileSync(join(base, path), body);
    }
    confirm(app, project.id, 'requirement_prd', req.id, '# PRD\n\n正文');
    confirm(app, project.id, 'page_html', page.id,
      "<main id=app></main><script>const s = document.createElement('script'); s.src = '/project-assets/dyn/shared/' + 'navigation.js'; document.body.append(s);</script>");
    const snap = (await ok('POST', `/api/projects/${project.id}/snapshots`, { activate: true, acknowledgeUnconfirmed: true })).snapshot;
    const paths = (app.db.prepare("SELECT path FROM review_snapshot_files WHERE snapshot_id=? AND path LIKE 'assets/%'").all(snap.id) as Array<{ path: string }>).map(r => r.path);
    assert.ok(paths.includes('assets/shared/navigation.js'), 'shared script is in the snapshot');
    for (const hidden of ['assets/.env', 'assets/.git/config', 'assets/Pages/other/ordinary.txt', `assets/pages/${other.id}/draft.js`, 'assets/work-order-attachments/a.txt']) {
      assert.ok(!paths.includes(hidden), hidden + ' stays out');
    }
  }));

  it('a dynamic page in a project without an asset folder can be confirmed', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Empty', slug: 'empty' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    confirm(app, project.id, 'page_html', page.id, "<main></main><script>const n='a'; fetch('data:text/plain,' + n);</script>");
    const res = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/snapshots`, payload: { activate: true, acknowledgeUnconfirmed: true } });
    assert.equal(res.statusCode, 201, res.body);
  }));

  it('requirement and version links still reach a confirmed page whose PRD is not confirmed', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Scope', slug: 'scope' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '只定稿原型' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    const version = await ok('POST', `/api/projects/${project.id}/versions`, { code: 'V1', title: 'V1', requirementIds: [req.id] });
    confirm(app, project.id, 'page_html', page.id, '<main>原型</main>');
    await ok('POST', `/api/projects/${project.id}/snapshots`, { activate: true, acknowledgeUnconfirmed: true });
    const catalog = activeReviewSnapshot(app.db, project.id)!.manifest.catalog;
    assert.ok(resolveMemberAllowedRequirementIds(app.db, project.id, 'requirement', [req.id], catalog)!.has(req.id));
    const versionId = (version.version ?? version).id;
    assert.ok(resolveMemberAllowedRequirementIds(app.db, project.id, 'version', [versionId], catalog)!.has(req.id));
  }));

  it('a shared data file changed between two page confirmations does not block publishing', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Data', slug: 'data' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    const a = await ok('POST', `/api/requirements/${req.id}/pages`, { title: 'A' });
    const b = await ok('POST', `/api/requirements/${req.id}/pages`, { title: 'B' });
    const data = join(resolveAssetsRootDir(app.db.location()), 'data', 'data');
    mkdirSync(data, { recursive: true });
    confirm(app, project.id, 'requirement_prd', req.id, '# PRD\n\n正文');
    writeFileSync(join(data, 'unrelated.json'), '{"v":1}');
    confirm(app, project.id, 'page_html', a.id, '<main>A</main>');
    writeFileSync(join(data, 'unrelated.json'), '{"v":2}');
    confirm(app, project.id, 'page_html', b.id, '<main>B</main>');
    const res = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/snapshots`, payload: { activate: true, acknowledgeUnconfirmed: true } });
    assert.equal(res.statusCode, 201, res.body);
  }));

  it('a candidate can be activated while other work is unconfirmed, once that is acknowledged', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Cand', slug: 'cand' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    confirm(app, project.id, 'requirement_prd', req.id, '# PRD\n\n正文');
    const cand = (await ok('POST', `/api/projects/${project.id}/snapshots`, {})).snapshot;
    await ok('POST', `/api/projects/${project.id}/requirements`, { title: '新草稿' });
    const url = `/api/projects/${project.id}/snapshots/${cand.id}/activate`;
    assert.equal((await app.inject({ method: 'POST', url, payload: {} })).statusCode, 409);
    assert.equal((await ok('POST', url, { acknowledgeUnconfirmed: true })).snapshot.status, 'active');
  }));

  it('a local health probe by IP works once the workbench domain is configured', () => withApp(async (app) => {
    app.db.prepare("INSERT OR REPLACE INTO system_settings(key, value, updated_at) VALUES('workbenchUrl', 'https://pm.example.test', 'now')").run();
    const health = await app.inject({ method: 'GET', url: '/api/health', headers: { host: '127.0.0.1:4200' } });
    assert.equal(health.statusCode, 200, health.body);
    const other = await app.inject({ method: 'GET', url: '/api/projects', headers: { host: '127.0.0.1:4200' } });
    assert.equal(other.statusCode, 404);
  }, { requireAuth: true }));

  it('a link naming the requirement by code also reaches a confirmed page whose PRD is not confirmed', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Code', slug: 'code' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '只定稿原型' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    confirm(app, project.id, 'page_html', page.id, '<main>原型</main>');
    await ok('POST', `/api/projects/${project.id}/snapshots`, { activate: true, acknowledgeUnconfirmed: true });
    const catalog = activeReviewSnapshot(app.db, project.id)!.manifest.catalog;
    assert.ok(resolveMemberAllowedRequirementIds(app.db, project.id, 'requirement', [req.code], catalog)!.has(req.id));
  }));

  async function sharedProject(app: FastifyInstance, ok: (m: HTTPMethods, u: string, p?: Record<string, unknown>) => Promise<any>, slug: string) {
    const project = await ok('POST', '/api/projects', { name: slug, slug });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    const shared = join(resolveAssetsRootDir(app.db.location()), slug, 'shared');
    mkdirSync(shared, { recursive: true });
    writeFileSync(join(shared, 'app.js'), 'v1');
    writeFileSync(join(shared, 'data.json'), '{"v":1}');
    confirm(app, project.id, 'requirement_prd', req.id, '# PRD\n\n正文');
    confirm(app, project.id, 'page_html', page.id, `<main></main><script src="/project-assets/${slug}/shared/app.js"></script>`);
    return { project, page, shared };
  }

  it('changing only a shared file is not reported as an excluded page change', () => withApp(async (app, root, ok) => {
    const { project, shared } = await sharedProject(app, ok, 'onlyshared');
    writeFileSync(join(shared, 'app.js'), 'v2');
    assert.deepEqual((await ok('GET', `/api/projects/${project.id}/snapshots/preflight`)).unconfirmed, []);
    const snap = (await ok('POST', `/api/projects/${project.id}/snapshots`, { activate: true })).snapshot;
    assert.deepEqual(snap.excludedUnconfirmed ?? [], []);
  }));

  it('a shared folder swapped during publishing is refused instead of mixing two batches', async t => withApp(async (app, root, ok) => {
    const { project, shared } = await sharedProject(app, ok, 'swap');
    const db = app.db, prepare = db.prepare.bind(db);
    let swapped = false;
    t.mock.method(db, 'prepare', (sql: string) => {
      const stmt = prepare(sql);
      if (sql.startsWith('INSERT OR IGNORE INTO review_content_blobs')) {
        const run = stmt.run.bind(stmt);
        t.mock.method(stmt, 'run', (hash: string, bytes: Buffer) => {
          // Right after shared/app.js v1 is read, another process swaps the whole shared batch.
          if (!swapped && Buffer.from(bytes).toString() === 'v1') {
            swapped = true;
            writeFileSync(join(shared, 'app.js'), 'v2');
            writeFileSync(join(shared, 'data.json'), '{"v":2}');
          }
          return run(hash, bytes);
        });
      }
      return stmt;
    });
    const res = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/snapshots`, payload: { activate: true } });
    assert.ok(swapped);
    assert.equal(res.statusCode, 409, res.body);
  }));

  it('an asset root that is a symbolic link is refused when publishing', () => withApp(async (app, root, ok) => {
    const { project } = await sharedProject(app, ok, 'linked');
    const assets = resolveAssetsRootDir(app.db.location());
    renameSync(assets, assets + '-real');
    symlinkSync(assets + '-real', assets);
    const res = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/snapshots`, payload: { activate: true, acknowledgeUnconfirmed: true } });
    assert.equal(res.statusCode, 409, res.body);
  }));

  it('a reference broken at the source does not block the release; a file left out of the package does', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Broken', slug: 'broken' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    confirm(app, project.id, 'requirement_prd', req.id, '# PRD\n\n正文');
    confirm(app, project.id, 'page_html', page.id, '<main>页</main><script src="./never-existed.js"></script><script src="./late.js"></script>');
    const url = `/api/projects/${project.id}/snapshots`;
    assert.equal((await app.inject({ method: 'POST', url, payload: { activate: true } })).statusCode, 201);
    const folder = join(resolveAssetsRootDir(app.db.location()), 'broken', 'pages', page.id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'late.js'), 'added after confirmation');
    const res = await app.inject({ method: 'POST', url, payload: { activate: true, acknowledgeUnconfirmed: true } });
    assert.equal(res.statusCode, 409, res.body);
    assert.match(res.json().error, /重新定稿/);
  }));
});
