import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { saveWorkingDraft } from '../src/modules/drafts/service.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';

const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfV0AAAAASUVORK5CYII=',
  'base64'
);
const page = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'atomic-clone-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false, logger: false });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  async function call(method: 'POST' | 'PUT' | 'GET', url: string, payload?: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '克隆', slug: 'atomic-clone' })).id as string;
  const base = '/api/projects/' + project;
  const req = (await call('POST', base + '/requirements', { title: '需求' })).id as string;
  const pageId = (await call('POST', '/api/requirements/' + req + '/pages', { title: '首页', code: 'C-001-v1' })).id as string;
  function commit(html: string, assets: Record<string, Uint8Array> = {}) {
    const prepared = prepareAtomicPage(app.db, { projectId: project, pageId, html, assets, endpointKind: 'mobile' });
    assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
    return commitAtomicPage(app.db, prepared, { projectId: project, pageId, actor: 'test', origin: 'editor' });
  }
  const files = (packageId: string) =>
    (
      app.db.prepare('SELECT path FROM page_package_files WHERE package_id=? ORDER BY path').all(packageId) as Array<{
        path: string;
      }>
    ).map((r) => r.path);
  const fileText = (packageId: string, path: string) =>
    Buffer.from(readPackageFile(app.db, packageId, path)!.bytes).toString('utf8');
  return { root, app, call, project, base, req, pageId, commit, files, fileText };
}

const SOURCE_HTML = page('<h1>当前 v2 正文</h1><img src="./assets/mark.svg" alt=""><img src="./assets/bg.png" alt="">');
const SOURCE_ASSETS = { 'assets/mark.svg': svg, 'assets/bg.png': new Uint8Array(png) };

function assertSameAtomicPackage(f: Awaited<ReturnType<typeof fixture>>, newPageId: string) {
  const source = readHead(f.app.db, f.pageId)!;
  const head = readHead(f.app.db, newPageId);
  assert.ok(head, 'the new page has its own v2 head');
  assert.equal(head.revision, 1);
  assert.notEqual(head.draft_package_id, source.draft_package_id);
  assert.deepEqual(f.files(head.draft_package_id), f.files(source.draft_package_id));
  assert.deepEqual(f.files(head.draft_package_id), ['assets/bg.png', 'assets/mark.svg', 'index.html']);
  assert.equal(f.fileText(head.draft_package_id, 'index.html'), f.fileText(source.draft_package_id, 'index.html'));
  assert.deepEqual(
    Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'assets/bg.png')!.bytes),
    png
  );
  const pkg = f.app.db
    .prepare('SELECT page_id, origin, origin_ref FROM page_packages WHERE id=?')
    .get(head.draft_package_id) as { page_id: string; origin: string; origin_ref: string };
  assert.deepEqual({ ...pkg }, { page_id: newPageId, origin: 'clone', origin_ref: f.pageId });
  // No legacy residue: v2 pages never read working_drafts or the disk folder.
  const draft = f.app.db
    .prepare("SELECT 1 FROM working_drafts WHERE entity_type='page_html' AND entity_id=?")
    .get(newPageId);
  assert.equal(draft, undefined);
  assert.equal(existsSync(join(f.root, 'assets', 'atomic-clone', 'pages', newPageId)), false);
}

test('upgrading a flow node on a v2 page copies the whole current package into a new atomic head', async (t) => {
  const f = await fixture(t);
  const other = (await f.call('POST', f.base + '/requirements', { title: '引用方' })).id as string;
  const flow = (
    await f.call('POST', f.base + '/requirements/' + other + '/flows', { title: '流程', nodes: [{ pageId: f.pageId }] })
  ).flow;
  f.commit(SOURCE_HTML, SOURCE_ASSETS);
  const url = f.base + '/requirements/' + other + '/flows/' + flow.id + '/nodes/' + flow.nodes[0].id + '/upgrade';
  const next = await f.call('POST', url, { expectedSourcePageId: f.pageId, requestId: 'v2-upgrade' });
  assertSameAtomicPackage(f, next.pageId);
  assert.match(f.fileText(readHead(f.app.db, next.pageId)!.draft_package_id, 'index.html'), /当前 v2 正文/);

  // Replaying the same request returns the same page and does not commit a second head.
  const again = await f.call('POST', url, { expectedSourcePageId: f.pageId, requestId: 'v2-upgrade' });
  assert.equal(again.pageId, next.pageId);
  assert.equal(readHead(f.app.db, next.pageId)!.revision, 1);
});

test('cloning a v2 page copies the whole current package into a new atomic head', async (t) => {
  const f = await fixture(t);
  // A migrated source maps its old entry file to a view (packages are sealed, so set it at commit); the copy keeps it.
  const prepared = prepareAtomicPage(f.app.db, {
    projectId: f.project, pageId: f.pageId, html: SOURCE_HTML, assets: SOURCE_ASSETS, endpointKind: 'mobile'
  });
  assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
  prepared.views = prepared.views.map((v) => ({ ...v, legacyFile: 'receipt-detail.html' }));
  commitAtomicPage(f.app.db, prepared, { projectId: f.project, pageId: f.pageId, actor: 'test', origin: 'editor' });
  const other = (await f.call('POST', f.base + '/requirements', { title: '改版需求' })).id as string;
  const sourcePkg = readHead(f.app.db, f.pageId)!.draft_package_id;
  const res = await f.call('POST', '/api/requirements/' + other + '/pages/clone', { sourcePageId: f.pageId });
  assert.equal(res.clonedFrom, f.pageId);
  assertSameAtomicPackage(f, res.page.id);
  const views = (pkg: string) =>
    (f.app.db.prepare('SELECT view_key, legacy_file FROM page_views WHERE package_id=? ORDER BY view_key').all(pkg) as Array<
      { view_key: string; legacy_file: string }
    >).map((v) => ({ ...v }));
  const cloned = views(readHead(f.app.db, res.page.id)!.draft_package_id);
  assert.ok(cloned.length > 0);
  assert.deepEqual(cloned, views(sourcePkg));
  assert.ok(cloned.every((v) => v.legacy_file === 'receipt-detail.html'));

  // A later ordinary edit of the copy keeps the mapping for the view keys it still has.
  const copyId = res.page.id as string;
  const edited = prepareAtomicPage(f.app.db, {
    projectId: f.project, pageId: copyId, html: SOURCE_HTML.replace('当前 v2 正文', '改过的文案'), assets: SOURCE_ASSETS, endpointKind: 'mobile'
  });
  assert.equal(edited.ok, true, JSON.stringify(edited.report.errors));
  commitAtomicPage(f.app.db, edited, { projectId: f.project, pageId: copyId, actor: 'test', origin: 'editor', expectedRevision: 1 });
  const head2 = readHead(f.app.db, copyId)!;
  assert.equal(head2.revision, 2);
  assert.deepEqual(views(head2.draft_package_id), cloned);
});

test('cloning a page without a v2 head keeps the legacy draft copy', async (t) => {
  const f = await fixture(t);
  saveWorkingDraft(f.app.db, {
    projectId: f.project,
    entityType: 'page_html',
    entityId: f.pageId,
    content: '<h1>旧稿</h1>'
  });
  const res = await f.call('POST', '/api/requirements/' + f.req + '/pages/clone', { sourcePageId: f.pageId });
  assert.equal(readHead(f.app.db, res.page.id), null);
  const draft = f.app.db
    .prepare("SELECT content FROM working_drafts WHERE entity_type='page_html' AND entity_id=? AND slot='current'")
    .get(res.page.id) as { content: string } | undefined;
  assert.equal(draft?.content, '<h1>旧稿</h1>');
});
