import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { PORTABLE_BUNDLE_MAX_BYTES, PORTABLE_IMPORT_BODY_LIMIT } from '../src/modules/projects/portable-limits.js';
import { sha256 } from '../src/utils/ids.js';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');

const legacyHtml = (text: string, img = 'logo.png') => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${text}</title></head>
<body><main><h1>${text}</h1><img src="${img}" alt=""></main></body>
</html>`;

async function fixture(t: TestContext) {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  async function call(method: 'POST' | 'GET', url: string, payload?: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '迁移源', slug: 'portable-fidelity' })).id as string;
  const base = '/api/projects/' + project;
  await call('POST', base + '/endpoints', { name: 'Web', code: 'admin', kind: 'desktop', codePrefix: 'A' });
  const req = (await call('POST', base + '/requirements', { title: '需求' })).id as string;
  const newPage = async (title: string) => (await call('POST', '/api/requirements/' + req + '/pages', { title })).id as string;
  return { app, call, project, req, newPage };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A legacy milestone: content plus a frozen package of page files (as the pre-v2 confirm flow stored it). */
function addMilestone(f: Fixture, pageId: string, html: string, files: Record<string, Uint8Array>) {
  const id = 'ms_' + pageId;
  const prefix = 'pages/' + pageId + '/';
  f.app.db
    .prepare(
      `INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, summary_json, confirmed_at)
       VALUES (?, ?, 'page_html', ?, 1, 'v1', ?, ?, ?, '2026-01-01T00:00:00Z')`
    )
    .run(id, f.project, pageId, html, sha256(html), JSON.stringify({ packageFiles: Object.keys(files).map((p) => prefix + p) }));
  f.app.db.prepare('INSERT INTO milestone_page_packages (milestone_id, entry_file) VALUES (?, ?)').run(id, 'index.html');
  for (const [path, bytes] of Object.entries(files)) {
    const hash = sha256(bytes);
    f.app.db.prepare('INSERT OR IGNORE INTO milestone_asset_blobs (hash, bytes) VALUES (?, ?)').run(hash, bytes);
    f.app.db.prepare('INSERT INTO milestone_asset_files (milestone_id, path, hash) VALUES (?, ?, ?)').run(id, prefix + path, hash);
  }
}

function importedPageId(f: Fixture, projectId: string, title: string): string {
  return (f.app.db.prepare('SELECT id FROM pages WHERE project_id = ? AND title = ?').get(projectId, title) as { id: string }).id;
}

// ---------- A. content that lives only in a legacy milestone ----------

test('A: a headless page whose content lives only in its latest milestone is exported with its files and imported as a v2 head', async (t) => {
  const f = await fixture(t);
  const pageId = await f.newPage('里程碑页');
  addMilestone(f, pageId, legacyHtml('里程碑正文'), { 'logo.png': png });
  assert.equal(readHead(f.app.db, pageId), null);

  const exported = await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` });
  assert.equal(exported.statusCode, 200, exported.body);
  const bundle = exported.json();
  const content = bundle.pageContents.find((c: { pageId: string }) => c.pageId === pageId);
  assert.ok(content, 'milestone-only content is exported as page content');
  assert.deepEqual(content.files.map((x: { path: string }) => x.path).sort(), ['assets/logo.png', 'index.html']);

  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const copy = res.json().projectId as string;
  const head = readHead(f.app.db, importedPageId(f, copy, '里程碑页'));
  assert.ok(head, 'the imported page has a v2 head');
  const index = Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8');
  assert.match(index, /里程碑正文/);
  assert.match(index, /\.\/assets\/logo\.png/);
  assert.deepEqual(Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'assets/logo.png')!.bytes), Buffer.from(png));
});

test('A: a milestone-only page that cannot be read completely fails the export with a 409 naming the page', async (t) => {
  const f = await fixture(t);
  const pageId = await f.newPage('多屏旧页');
  const html = legacyHtml('多屏首屏');
  addMilestone(f, pageId, html, { 'index.html': new TextEncoder().encode(html), 'detail.html': new TextEncoder().encode(legacyHtml('第二屏')), 'logo.png': png });
  const exported = await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` });
  assert.equal(exported.statusCode, 409, exported.body);
  assert.match(exported.json().error, /多屏旧页/);
  assert.match(exported.json().error, /导出/);
});

test('A: a milestone-only page with a missing referenced file fails the export with a 409 naming the page', async (t) => {
  const f = await fixture(t);
  const pageId = await f.newPage('缺图旧页');
  addMilestone(f, pageId, legacyHtml('缺图', 'gone.png'), { 'logo.png': png });
  const exported = await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` });
  assert.equal(exported.statusCode, 409, exported.body);
  assert.match(exported.json().error, /缺图旧页/);
});

// ---------- B. view attributes ----------

const twoViews = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>双视图</title></head>
<body>
  <div data-view-outlet></div>
  <template data-view="main" data-title="主界面"><main><h1>主</h1><img src="./assets/mark.svg" alt=""></main></template>
  <template data-view="dialogs" data-title="弹窗集合"><p>弹窗</p></template>
</body>
</html>`;

/** Commits a head the way the migration tool writes one: view rows carry attributes the HTML does not spell out. */
function commitMigrated(f: Fixture, pageId: string) {
  const prepared = prepareAtomicPage(f.app.db, { projectId: f.project, pageId, html: twoViews, assets: { 'assets/mark.svg': svg }, endpointKind: 'desktop' });
  assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
  prepared.views = prepared.views.map((v) =>
    v.viewKey === 'dialogs'
      ? { ...v, title: '弹窗集合', reviewOnly: true, legacyFile: 'dialogs.html' }
      : { ...v, title: '主界面', legacyFile: 'index.html' }
  );
  commitAtomicPage(f.app.db, prepared, { projectId: f.project, pageId, actor: 'migration', origin: 'migration' });
}

function viewRows(f: Fixture, pageId: string) {
  const head = readHead(f.app.db, pageId)!;
  return (
    f.app.db
      .prepare(
        `SELECT view_key, title, sort_order, mount_mode, scenario_json, is_default, review_only, legacy_file
         FROM page_views WHERE package_id = ? ORDER BY sort_order`
      )
      .all(head.draft_package_id) as Array<Record<string, unknown>>
  ).map((r) => ({ ...r }));
}

test('B: every navigation/rendering attribute of page_views survives export and import (review_only, title, default, order)', async (t) => {
  const f = await fixture(t);
  const pageId = await f.newPage('迁移页');
  commitMigrated(f, pageId);
  const source = viewRows(f, pageId);
  assert.equal(source.find((v) => v.view_key === 'dialogs')?.review_only, 1);

  const bundle = (await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` })).json();
  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  assert.deepEqual(viewRows(f, importedPageId(f, res.json().projectId, '迁移页')), source);
});

test('B: imported view attributes are validated', async (t) => {
  const f = await fixture(t);
  const pageId = await f.newPage('迁移页');
  commitMigrated(f, pageId);
  const bundle = (await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` })).json();
  const views = () => bundle.pageContents[0].views as Array<Record<string, unknown>>;
  const original = structuredClone(views());
  const projectCount = () => Number(f.app.db.prepare('SELECT COUNT(*) AS n FROM projects').get()!.n);
  const before = projectCount();

  const attempt = async (mutate: (v: Array<Record<string, unknown>>) => void) => {
    bundle.pageContents[0].views = structuredClone(original);
    mutate(views());
    return f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  };
  // Wrong types are refused before anything is written.
  let r = await attempt((v) => { v[1]!.reviewOnly = 'yes'; });
  assert.equal(r.statusCode, 400, r.body);
  r = await attempt((v) => { v[0]!.title = 42; });
  assert.equal(r.statusCode, 400, r.body);
  r = await attempt((v) => { v[0]!.title = 'x'.repeat(500); });
  assert.equal(r.statusCode, 400, r.body);
  r = await attempt((v) => { v[0]!.isDefault = false; v[1]!.isDefault = false; });
  assert.equal(r.statusCode, 400, r.body);
  // The gate still judges the result: the default view cannot be review-only.
  r = await attempt((v) => { v[0]!.reviewOnly = true; });
  assert.equal(r.statusCode, 422, r.body);
  assert.equal(projectCount(), before, 'refused imports leave nothing behind');
  // An older bundle without attributes still imports (HTML-derived values).
  r = await attempt((v) => { for (const x of v) { delete x.title; delete x.reviewOnly; delete x.isDefault; } });
  assert.equal(r.statusCode, 201, r.body);
});

// ---------- C. export size versus import limit ----------

test('C: export and import share one size limit; an export that import would refuse is a 413 stating size and limit', async (t) => {
  const f = await fixture(t);
  assert.ok(PORTABLE_BUNDLE_MAX_BYTES < PORTABLE_IMPORT_BODY_LIMIT, 'export leaves room for the import envelope');
  // Each package passes the gate's size limits (2 MiB per asset, 8 MiB per package), but the project holds
  // ~31 MiB of raw assets: ~41 MiB once base64-encoded in the bundle, more than import accepts.
  const assetBytes = 2 * 1024 * 1024 - 64 * 1024;
  const imgs = [0, 1, 2, 3].map((i) => `<img src="./assets/big${i}.png" alt="">`).join('');
  const html = twoViews.replace('<img src="./assets/mark.svg" alt="">', '<img src="./assets/mark.svg" alt="">' + imgs);
  for (let p = 0; p < 4; p++) {
    const pageId = await f.newPage('大图页' + p);
    const assets: Record<string, Uint8Array> = { 'assets/mark.svg': svg };
    for (let i = 0; i < 4; i++) {
      const big = new Uint8Array(assetBytes);
      big.set(png);
      big[100] = p * 4 + i; // distinct blobs
      assets[`assets/big${i}.png`] = big;
    }
    const prepared = prepareAtomicPage(f.app.db, { projectId: f.project, pageId, html, assets, endpointKind: 'desktop' });
    assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
    commitAtomicPage(f.app.db, prepared, { projectId: f.project, pageId, actor: 'test', origin: 'editor' });
  }

  const exported = await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` });
  assert.equal(exported.statusCode, 413, exported.body.slice(0, 300));
  const error = exported.json().error as string;
  assert.match(error, /MiB/);
  assert.match(error, new RegExp(String(Math.floor(PORTABLE_IMPORT_BODY_LIMIT / 1024 / 1024))));
});

test('C: the import route accepts bodies up to the shared limit and refuses larger ones with 413', async (t) => {
  const f = await fixture(t);
  const over = '{"bundle":{"pad":"' + 'x'.repeat(PORTABLE_IMPORT_BODY_LIMIT) + '"}}';
  const r = await f.app.inject({
    method: 'POST', url: '/api/projects/import-portable', payload: over, headers: { 'content-type': 'application/json' },
  });
  assert.equal(r.statusCode, 413);
  const under = '{"bundle":{"pad":"' + 'x'.repeat(PORTABLE_BUNDLE_MAX_BYTES) + '"}}';
  const ok = await f.app.inject({
    method: 'POST', url: '/api/projects/import-portable', payload: under, headers: { 'content-type': 'application/json' },
  });
  assert.equal(ok.statusCode, 400, 'a body within the limit reaches the handler (and is refused for its format)');
});
