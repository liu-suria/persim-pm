import { createSharedAsset, saveSharedDraft, publishSharedAsset } from '../src/modules/prototype-v2/shared-assets.js';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { saveAtomicPage } from './fixtures/atomic-page.js';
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
    if (entityType === 'page_html') saveAtomicPage(app.db, entityId, content);
    else saveWorkingDraft(app.db, { projectId, entityType, entityId, content });
    runTransaction(app.db, () => confirmMilestoneInTx(app.db, { projectId, entityType, entityId, assetsRootDir }, { skipAutoReleaseLog: true }));
  };

  it('freezes published shared versions and excludes unpublished and private files', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Pins', slug: 'pins' });
    const asset = createSharedAsset(app.db, { projectId: project.id, logicalPath: 'mobile/theme.css', kind: 'css', content: 'p{}' });
    const pinned = publishSharedAsset(app.db, asset.id, 'test');
    createSharedAsset(app.db, { projectId: project.id, logicalPath: 'mobile/draft.css', kind: 'css', content: 'draft' });
    const privateDir = join(root, 'assets-private', 'pins', 'work-order-attachments');
    mkdirSync(privateDir, { recursive: true });
    writeFileSync(join(privateDir, 'private.txt'), 'private');
    const projectDir = join(root, 'assets', 'pins');
    mkdirSync(join(projectDir, '.git'), { recursive: true });
    writeFileSync(join(projectDir, '.env'), 'private environment');
    writeFileSync(join(projectDir, '.git', 'config'), 'private config');
    const snap = (await ok('POST', `/api/projects/${project.id}/snapshots`, { activate: true })).snapshot;
    const manifest = activeReviewSnapshot(app.db, project.id)!.manifest;
    assert.deepEqual(Object.keys(manifest.sharedAssetPins!), ['mobile/theme.css']);
    assert.equal(manifest.sharedAssetPins!['mobile/theme.css'].version, pinned.version);
    assert.ok(manifest.sharedAssetHash);
    const files = app.db.prepare('SELECT path FROM review_snapshot_files WHERE snapshot_id=?').all(snap.id);
    for (const file of files) assert.doesNotMatch(String(file.path), /private\.txt|\.env|\.git\//);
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
    const asset = createSharedAsset(app.db, { projectId: project.id, logicalPath: 'mobile/theme.css', kind: 'css', content: 'p{}' });
    publishSharedAsset(app.db, asset.id, 'test');
    confirm(app, project.id, 'requirement_prd', req.id, 'PRD');
    confirm(app, project.id, 'page_html', a.id, '<main>A</main>');
    saveSharedDraft(app.db, asset.id, 'main{}');
    publishSharedAsset(app.db, asset.id, 'test');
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
    const shared = createSharedAsset(app.db, { projectId: project.id, logicalPath: 'mobile/shared.css', kind: 'css', content: 'p{}' });
    publishSharedAsset(app.db, shared.id, 'test');
    confirm(app, project.id, 'requirement_prd', req.id, 'PRD');
    confirm(app, project.id, 'page_html', page.id, '<link rel="stylesheet" href="persim:shared/mobile/shared.css"><main>Page</main>');
    return { project, page, shared };
  }

  it('changing only a shared file is not reported as an excluded page change', () => withApp(async (app, root, ok) => {
    const { project, shared } = await sharedProject(app, ok, 'onlyshared');
    saveSharedDraft(app.db, shared.id, 'main{}');
    publishSharedAsset(app.db, shared.id, 'test');
    assert.deepEqual((await ok('GET', `/api/projects/${project.id}/snapshots/preflight`)).unconfirmed, []);
    const snap = (await ok('POST', `/api/projects/${project.id}/snapshots`, { activate: true })).snapshot;
    assert.deepEqual(snap.excludedUnconfirmed ?? [], []);
  }));

  it('rejects a snapshot if shared versions move between preparation and commit', async t => withApp(async (app, _root, ok) => {
    const { project, shared } = await sharedProject(app, ok, 'concurrent');
    const db = app.db;
    const prepare = db.prepare.bind(db);
    let changed = false;
    t.mock.method(db, 'prepare', (sql: string) => {
      const stmt = prepare(sql);
      if (sql.startsWith('INSERT OR IGNORE INTO review_content_blobs')) {
        const run = stmt.run.bind(stmt);
        t.mock.method(stmt, 'run', (hash: string, bytes: Buffer) => {
          if (!changed) {
            changed = true;
            saveSharedDraft(db, shared.id, 'main{color:blue}');
            publishSharedAsset(db, shared.id, 'test');
          }
          return run(hash, bytes);
        });
      }
      return stmt;
    });
    const res = await app.inject({method:'POST', url:`/api/projects/${project.id}/snapshots`, payload:{activate:true}});
    assert.ok(changed);
    assert.equal(res.statusCode, 409, res.body);
    assert.match(res.body, /共享资源发生变化/);
    assert.equal(activeReviewSnapshot(db, project.id)?.id, undefined);
  }));

  it('a page referencing a missing package asset cannot be finalized', () => withApp(async (app, root, ok) => {
    const project = await ok('POST', '/api/projects', { name: 'Broken', slug: 'broken' });
    const req = await ok('POST', `/api/projects/${project.id}/requirements`, { title: '需求' });
    const page = await ok('POST', `/api/requirements/${req.id}/pages`, { title: '页' });
    confirm(app, project.id, 'requirement_prd', req.id, '# PRD\n\n正文');
    saveAtomicPage(app.db, page.id, '<main>页</main><img src="./assets/missing.svg">');
    const res = await app.inject({ method: 'POST', url: '/api/milestones', payload: { entityType: 'page_html', entityId: page.id } });
    assert.equal(res.statusCode, 422, res.body);
    assert.match(res.body, /missing.svg/);
  }));
});
