import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { runTransaction } from '../src/db/connection.js';
import { confirmMilestoneInTx } from '../src/modules/drafts/milestones.js';
import { saveWorkingDraft } from '../src/modules/drafts/service.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';

/**
 * Every path that turns a headless (legacy) page into its first v2 package reads the old content the same
 * way: the entry HTML with every file it loads carried as package assets. A multi-screen or incomplete source
 * is refused (409) with nothing written, instead of being frozen or edited as its home screen alone.
 * Covers release refinalizing (refreeze-changed, confirm-pending), copy replacement (apply-copy), and two
 * source shapes the reader must not misread: colliding asset paths and a folder whose entry file is gone.
 */
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfV0AAAAASUVORK5CYII=',
  'base64'
);
const png2 = Buffer.concat([png, Buffer.from([0])]);

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'legacy-source-reuse-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false, logger: false });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const assetsRoot = join(root, 'assets');
  const call = (url: string, payload: Record<string, unknown> = {}) => app.inject({ method: 'POST', url, payload });
  async function post(url: string, payload: Record<string, unknown>) {
    const r = await call(url, payload);
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await post('/api/projects', { name: '旧页复用', slug: 'legacy-reuse' })).id as string;
  const base = '/api/projects/' + project;
  const req = (await post(base + '/requirements', { title: '需求' })).id as string;
  const page = (await post('/api/requirements/' + req + '/pages', { title: '首页', code: 'C-001-v1' })).id as string;
  const entry = String(app.db.prepare('SELECT entry_file FROM pages WHERE id=?').get(page)?.entry_file);
  const src = join(assetsRoot, 'legacy-reuse', 'pages', page);
  const count = (sql: string, ...args: string[]) => Number(app.db.prepare(sql).get(...args)?.n);
  const counts = () => ({
    heads: count('SELECT count(*) n FROM page_heads'),
    packages: count('SELECT count(*) n FROM page_packages'),
    milestones: count('SELECT count(*) n FROM milestones'),
    spec: String(app.db.prepare('SELECT spec_md FROM pages WHERE id=?').get(page)?.spec_md)
  });
  /** Freezes the page's current legacy folder as a milestone, the way an older version left it. */
  function freezeLegacy(content: string, assets: Record<string, string | { encoding: 'base64'; data: string }> = {}) {
    writeLegacyBundle(app.db, assetsRoot, { projectId: project, pageId: page }, { content, assets });
    runTransaction(app.db, () =>
      confirmMilestoneInTx(app.db, { projectId: project, entityType: 'page_html', entityId: page, assetsRootDir: assetsRoot }, {
        skipAutoReleaseLog: true
      })
    );
  }
  function makeMultiScreen() {
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'entries.json'), JSON.stringify([{ file: 'details.html', code: 'D', title: '详情' }]));
    writeFileSync(join(src, 'details.html'), '<main><img src="logo.png" alt=""></main>');
    writeFileSync(join(src, 'logo.png'), png);
  }
  function packageOf(pageId: string) {
    const head = readHead(app.db, pageId);
    assert.ok(head, 'the page has a v2 head');
    const paths = (
      app.db.prepare('SELECT path FROM page_package_files WHERE package_id=? ORDER BY path').all(head.draft_package_id) as Array<{
        path: string;
      }>
    ).map((r) => r.path);
    const bytes = (path: string) => Buffer.from(readPackageFile(app.db, head.draft_package_id, path)!.bytes);
    return { paths, bytes, html: bytes('index.html').toString('utf8') };
  }
  const b64 = (bytes: Buffer) => ({ encoding: 'base64' as const, data: bytes.toString('base64') });
  return { app, call, post, assetsRoot, project, base, req, page, entry, src, counts, freezeLegacy, makeMultiScreen, packageOf, b64 };
}

test('refreeze-changed refuses the whole request when a changed headless page is multi-screen, and writes nothing', async (t) => {
  const f = await fixture(t);
  f.freezeLegacy('<main><h1>首页 v1</h1></main>');
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>首页 v2</h1></main>' });
  f.makeMultiScreen();
  const before = f.counts();
  const res = await f.call(f.base + '/review-snapshots/refreeze-changed');
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_MULTI_SCREEN');
  assert.match(res.json().message, /details\.html/);
  assert.deepEqual(f.counts(), before);
  assert.equal(readHead(f.app.db, f.page), null);
});

test('confirm-pending skips a headless multi-screen page with nothing left behind and confirms the other items', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>首页</h1></main>' });
  f.makeMultiScreen();
  saveWorkingDraft(f.app.db, { projectId: f.project, entityType: 'requirement_prd', entityId: f.req, content: '# PRD\n\n正文' });
  const before = f.counts();
  const res = await f.call(f.base + '/review-snapshots/confirm-pending', { scope: 'all' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().confirmedCount, 1);
  assert.equal(res.json().skippedCount, 1);
  const after = f.counts();
  assert.equal(after.heads, before.heads);
  assert.equal(after.packages, before.packages);
  assert.equal(after.milestones, before.milestones + 1, 'only the PRD is frozen');
  assert.equal(f.app.db.prepare("SELECT count(*) n FROM milestones WHERE entity_type='page_html'").get()?.n, 0);
  assert.equal(readHead(f.app.db, f.page), null);
});

test('refreeze carries every image a single-screen legacy page loads into its first package', async (t) => {
  const f = await fixture(t);
  f.freezeLegacy('<main><h1>首页 v1</h1><img src="logo.png" alt=""></main>', { 'logo.png': f.b64(png) });
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><h1>首页 v2</h1><img src="logo.png" alt=""></main>'
  });
  const res = await f.call(f.base + '/review-snapshots/refreeze-changed');
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().refrozenCount, 1);
  const pkg = f.packageOf(f.page);
  assert.deepEqual(pkg.paths, ['assets/logo.png', 'index.html']);
  assert.deepEqual(pkg.bytes('assets/logo.png'), png);
  assert.match(pkg.html, /首页 v2/);
  assert.match(pkg.html, /src="\.\/assets\/logo\.png"/);
});

test('confirm-pending converts a legacy page from its latest milestone package once the folder is gone', async (t) => {
  const f = await fixture(t);
  f.freezeLegacy('<main><h1>里程碑首页</h1><img src="logo.png" alt=""></main>', { 'logo.png': f.b64(png) });
  rmSync(f.src, { recursive: true, force: true });
  f.app.db.prepare("DELETE FROM working_drafts WHERE entity_type='page_html' AND entity_id=?").run(f.page);
  saveWorkingDraft(f.app.db, { projectId: f.project, entityType: 'requirement_prd', entityId: f.req, content: '# PRD' });
  const res = await f.call(f.base + '/review-snapshots/confirm-pending', { scope: 'all' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().skippedCount, 0, res.body);
  const pkg = f.packageOf(f.page);
  assert.deepEqual(pkg.paths, ['assets/logo.png', 'index.html']);
  assert.deepEqual(pkg.bytes('assets/logo.png'), png);
  assert.match(pkg.html, /里程碑首页/);
  assert.match(pkg.html, /src="\.\/assets\/logo\.png"/);
});

test('apply-copy on a headless multi-screen page is refused (409) and writes nothing', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>旧首页标题</h1></main>' });
  f.makeMultiScreen();
  const route = '/api/ai-governance/pages/' + f.page;
  const bundle = (await f.app.inject({ url: route + '/copy-bundle' })).json();
  const before = f.counts();
  const res = await f.call(route + '/apply-copy', {
    expectedRevision: bundle.revision,
    specMd: '新旁注',
    replacements: [{ from: '旧首页标题', to: '新首页标题' }]
  });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_MULTI_SCREEN');
  assert.deepEqual(f.counts(), before);
  assert.equal(readHead(f.app.db, f.page), null);
});

test('apply-copy on a headless single-screen page carries the images it loads into the first package', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><h1>旧首页标题</h1><img src="logo.png" alt=""></main>',
    assets: { 'logo.png': f.b64(png) }
  });
  const route = '/api/ai-governance/pages/' + f.page;
  const bundle = (await f.app.inject({ url: route + '/copy-bundle' })).json();
  const res = await f.call(route + '/apply-copy', {
    expectedRevision: bundle.revision,
    replacements: [{ from: '旧首页标题', to: '新首页标题' }]
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().replacedCount, 1);
  const pkg = f.packageOf(f.page);
  assert.deepEqual(pkg.paths, ['assets/logo.png', 'index.html']);
  assert.deepEqual(pkg.bytes('assets/logo.png'), png);
  assert.match(pkg.html, /新首页标题/);
  assert.match(pkg.html, /src="\.\/assets\/logo\.png"/);
});

test('two source files that would share one package path both keep their own bytes', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><h1>首页</h1><img src="logo.png" alt="a"><img src="assets/logo.png" alt="b"></main>',
    assets: { 'logo.png': f.b64(png), 'assets/logo.png': f.b64(png2) }
  });
  const cloned = await f.call('/api/requirements/' + f.req + '/pages/clone', { sourcePageId: f.page });
  assert.equal(cloned.statusCode, 201, cloned.body);
  const pkg = f.packageOf(cloned.json().page.id);
  const srcA = /alt="a"/.test(pkg.html) ? /<img src="([^"]+)" alt="a">/.exec(pkg.html)![1]! : '';
  const srcB = /<img src="([^"]+)" alt="b">/.exec(pkg.html)![1]!;
  assert.notEqual(srcA, srcB, 'each image points at its own package file');
  assert.deepEqual(pkg.bytes(srcA.replace(/^\.\//, '')), png);
  assert.deepEqual(pkg.bytes(srcB.replace(/^\.\//, '')), png2);
  assert.equal(pkg.paths.length, 3);
});

test('a folder whose entry file is gone but still holds screens or files is refused, not upgraded as empty', async (t) => {
  const f = await fixture(t);
  const user = (await f.post(f.base + '/requirements', { title: '引用方' })).id as string;
  const board = (await f.post(f.base + '/requirements/' + user + '/flows', { title: '流程', nodes: [{ pageId: f.page }] })).flow;
  const nodeId = board.nodes[0].id as string;
  const upgradeUrl = f.base + '/requirements/' + user + '/flows/' + board.id + '/nodes/' + nodeId + '/upgrade';
  mkdirSync(f.src, { recursive: true });
  writeFileSync(join(f.src, 'entries.json'), JSON.stringify([{ file: 'details.html', code: 'D', title: '详情' }]));
  writeFileSync(join(f.src, 'details.html'), '<main><h1>详情</h1></main>');
  const before = f.counts();
  const refused = await f.call(upgradeUrl, { expectedSourcePageId: f.page, requestId: 'entry-gone' });
  assert.equal(refused.statusCode, 409, refused.body);
  assert.equal(refused.json().code, 'LEGACY_SOURCE_INCOMPLETE');
  assert.match(refused.json().message, /details\.html/);
  assert.deepEqual(f.counts(), before);
  assert.equal(f.app.db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE id=?').get(nodeId)?.page_id, f.page);

  // A lone image left behind is content too.
  rmSync(f.src, { recursive: true, force: true });
  mkdirSync(f.src, { recursive: true });
  writeFileSync(join(f.src, 'logo.png'), png);
  const alsoRefused = await f.call(upgradeUrl, { expectedSourcePageId: f.page, requestId: 'image-left' });
  assert.equal(alsoRefused.statusCode, 409, alsoRefused.body);
  assert.equal(alsoRefused.json().code, 'LEGACY_SOURCE_INCOMPLETE');

  // Only a truly empty page is upgraded as empty.
  rmSync(f.src, { recursive: true, force: true });
  mkdirSync(f.src, { recursive: true });
  const upgraded = await f.call(upgradeUrl, { expectedSourcePageId: f.page, requestId: 'empty' });
  assert.equal(upgraded.statusCode, 201, upgraded.body);
});

test('confirm-pending with a requirement that has no PRD draft does not fail on a missing PRD column', async (t) => {
  // It used to read requirements.prd_md, a column that does not exist, and answered 500.
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>首页</h1></main>' });
  const res = await f.call(f.base + '/review-snapshots/confirm-pending', { scope: 'all' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().confirmedCount, 1, 'the page is confirmed');
  assert.equal(f.app.db.prepare("SELECT count(*) n FROM milestones WHERE entity_type='requirement_prd'").get()?.n, 0);
});
