import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { runGate } from '../src/modules/prototype-v2/gate.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';
import { renderAtomicDocument } from '../src/modules/prototype-v2/render.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';

/**
 * Converting a headless legacy page must not silently drop content:
 * - index.html is the mirror of the entry only when it is byte-identical to the entry content actually used;
 *   an index.html that entries.json lists as its own screen is a screen, whatever else the folder holds.
 * - a reference that carries a fragment or query (an SVG sprite `icons.svg#approve`) keeps it.
 */
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="approve"/><symbol id="reject"/></svg>';

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'legacy-source-screens-'));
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
  const project = (await post('/api/projects', { name: '旧页转换', slug: 'legacy-screens' })).id as string;
  const req = (await post('/api/projects/' + project + '/requirements', { title: '需求' })).id as string;
  const page = (await post('/api/requirements/' + req + '/pages', { title: '首页', code: 'H-001', entryFile: 'home.html' })).id as string;
  assert.equal(app.db.prepare('SELECT entry_file FROM pages WHERE id=?').get(page)?.entry_file, 'home.html');
  const src = join(assetsRoot, 'legacy-screens', 'pages', page);
  const clone = () => call('/api/requirements/' + req + '/pages/clone', { sourcePageId: page });
  function packageOf(pageId: string) {
    const head = readHead(app.db, pageId);
    assert.ok(head, 'the page has a v2 head');
    const paths = (
      app.db.prepare('SELECT path FROM page_package_files WHERE package_id=? ORDER BY path').all(head.draft_package_id) as Array<{ path: string }>
    ).map((r) => r.path);
    const html = Buffer.from(readPackageFile(app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8');
    return { head, paths, html };
  }
  return { app, assetsRoot, project, req, page, src, clone, packageOf };
}

test('4a: a DB-only home.html entry with entries.json listing index.html as its own screen is refused as multi-screen', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><h1>首页正文</h1></main>',
    entries: [
      { file: 'home.html', title: '首页' },
      { file: 'index.html', title: '列表', html: '<main><h1>列表屏</h1></main>' },
    ],
  });
  // The entry's body lives only in the database (draft); no physical home.html.
  rmSync(join(f.src, 'home.html'));
  const before = Number(f.app.db.prepare('SELECT count(*) n FROM page_heads').get()?.n);
  const res = await f.clone();
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_MULTI_SCREEN');
  assert.match(res.json().message ?? res.json().error, /index\.html/);
  assert.equal(Number(f.app.db.prepare('SELECT count(*) n FROM page_heads').get()?.n), before, 'nothing is written');
});

test('4a: an index.html that differs from the DB-only entry is a screen even when entries.json does not list it', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>新首页</h1></main>' });
  rmSync(join(f.src, 'home.html'));
  writeFileSync(join(f.src, 'index.html'), '<main><h1>另一屏</h1></main>');
  const res = await f.clone();
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_MULTI_SCREEN');
});

test('4a: an index.html byte-identical to the DB-only entry is its mirror, and the copy converts', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>镜像首页</h1></main>' });
  rmSync(join(f.src, 'home.html'));
  const res = await f.clone();
  assert.equal(res.statusCode, 201, res.body);
  assert.match(f.packageOf(res.json().page.id).html, /镜像首页/);
});

test('4b: sprite references keep their fragment (and query) through conversion, the gate and rendering', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content:
      '<main><svg><use href="icons.svg#approve"></use></svg><svg><use href="icons.svg#reject"></use></svg>' +
      '<img src="icons.svg?theme=dark&v=2#approve" alt="a"><div style="background:url(icons.svg#reject)"></div></main>',
    assets: { 'icons.svg': svg },
  });
  const res = await f.clone();
  assert.equal(res.statusCode, 201, res.body);
  const pkg = f.packageOf(res.json().page.id);
  assert.deepEqual(pkg.paths, ['assets/icons.svg', 'index.html']);
  assert.match(pkg.html, /href="\.\/assets\/icons\.svg#approve"/);
  assert.match(pkg.html, /href="\.\/assets\/icons\.svg#reject"/);
  // The old `v=` cache buster is the one query part that is dropped (the gate refuses it in v2).
  assert.match(pkg.html, /src="\.\/assets\/icons\.svg\?theme=dark#approve"/);
  assert.match(pkg.html, /url\(\.\/assets\/icons\.svg#reject\)/);

  // The publish-stage closure check resolves a suffixed reference to its file.
  const assets = { 'assets/icons.svg': new TextEncoder().encode(svg) };
  const report = runGate('publish', { html: pkg.html, assets, endpointKind: 'mobile', views: [], navRefs: [], sharedRefs: [], publishedSharedPaths: new Set<string>() });
  assert.deepEqual(report.errors.filter((e) => e.ruleId === 'P2_ASSET_CLOSURE'), []);

  // Rendering keeps the fragment after the package query instead of swallowing it.
  const out = renderAtomicDocument(f.app.db, {
    projectId: f.project, pageId: res.json().page.id, packageId: pkg.head.draft_package_id, mode: 'draft'
  }).html;
  assert.match(out, /\/assets\/icons\.svg\?pkg=[^"#]+#approve"/);
  assert.match(out, /\/assets\/icons\.svg\?theme=dark&(?:amp;)?pkg=[^"#]+#approve"/);
});

test('4b: a reference whose suffix cannot be carried faithfully is refused with 409', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><img src="icons.svg#a b" alt=""></main>',
    assets: { 'icons.svg': svg },
  });
  const res = await f.clone();
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_SOURCE_INCOMPLETE');
});
