import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { createSharedAsset, publishSharedAsset } from '../src/modules/prototype-v2/shared-assets.js';

const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
const page = (text: string, extra = '') => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${text}</title>${extra}</head>
<body>
  <div data-view-outlet></div>
  <template data-view="main" data-view-title="Main" data-default>
    <main class="m-card"><h1>${text}</h1><img src="./assets/mark.svg" alt=""></main>
  </template>
  <template data-view="empty" data-view-title="Empty"><p>空</p></template>
</body>
</html>`;

async function fixture(t: TestContext) {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  async function call(method: 'POST' | 'GET', url: string, payload?: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '迁移源', slug: 'portable-v2' })).id as string;
  const base = '/api/projects/' + project;
  await call('POST', base + '/endpoints', { name: 'Mobile', code: 'user', kind: 'mobile', codePrefix: 'C' });
  const req = (await call('POST', base + '/requirements', { title: '需求' })).id as string;
  const newPage = async (title: string) => (await call('POST', '/api/requirements/' + req + '/pages', { title })).id as string;
  function commit(pageId: string, html: string, legacyFile?: string) {
    const prepared = prepareAtomicPage(app.db, {
      projectId: project, pageId, html, assets: { 'assets/mark.svg': svg }, endpointKind: 'mobile'
    });
    assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
    if (legacyFile) prepared.views = prepared.views.map((v) => ({ ...v, legacyFile }));
    return commitAtomicPage(app.db, prepared, { projectId: project, pageId, actor: 'test', origin: 'editor' });
  }
  return { app, call, project, req, newPage, commit };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function headSnapshot(f: Fixture, pageId: string) {
  const head = readHead(f.app.db, pageId);
  assert.ok(head, 'page ' + pageId + ' has a v2 head');
  const files = (
    f.app.db.prepare('SELECT path FROM page_package_files WHERE package_id = ? ORDER BY path').all(head.draft_package_id) as Array<{ path: string }>
  ).map(({ path }) => [path, Buffer.from(readPackageFile(f.app.db, head.draft_package_id, path)!.bytes).toString('base64')]);
  const views = (
    f.app.db.prepare('SELECT view_key, legacy_file FROM page_views WHERE package_id = ? ORDER BY view_key').all(head.draft_package_id) as Array<{
      view_key: string; legacy_file: string;
    }>
  ).map((v) => ({ ...v }));
  return { head, files, views };
}

function importedPageId(f: Fixture, projectId: string, title: string): string {
  return (f.app.db.prepare('SELECT id FROM pages WHERE project_id = ? AND title = ?').get(projectId, title) as { id: string }).id;
}

test('full export carries every page head (files, assets, view keys) and import recreates them as v2 heads', async (t) => {
  const f = await fixture(t);
  const shared = createSharedAsset(f.app.db, {
    projectId: f.project, logicalPath: 'mobile/base.css', endpointKind: 'mobile', kind: 'css', title: 'Base',
    content: '@layer project.shared { .m-card { padding: 16px; } }',
  });
  publishSharedAsset(f.app.db, shared.id, 'designer', { note: 'v1 base' });
  const link = '<link rel="stylesheet" href="persim:shared/mobile/base.css">';

  const a = await f.newPage('首页');
  const b = await f.newPage('详情');
  await f.newPage('空白'); // never had content
  f.commit(a, page('首页 当前正文', link), 'home.html');
  f.commit(b, page('详情 旧正文'));
  f.commit(b, page('详情 当前正文'));
  // Stale pre-migration legacy HTML left behind on a page that is now v2: it must not travel as content.
  f.app.db
    .prepare(
      `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
       VALUES ('wd_stale', ?, 'page_html', ?, 'current', ?, '', '', 'old', '2026-01-01T00:00:00Z')`
    )
    .run(f.project, a, page('首页 迁移前的旧正文'));

  const exported = await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` });
  assert.equal(exported.statusCode, 200, exported.body);
  const bundle = exported.json();
  assert.equal(bundle.format, 'persim-project-bundle/v2');
  assert.equal(bundle.pageContents.length, 2, 'both heads are exported');
  assert.equal(
    bundle.workingDrafts.filter((d: { entity_type: string }) => d.entity_type.startsWith('page')).length,
    0,
    'stale legacy page HTML of a v2 page is not exported as content'
  );
  assert.equal(bundle.sharedAssets.length, 1);
  const pageLine = bundle.manifest.included.find((i: { label: string }) => i.label === '页面原型正文（v2）');
  assert.equal(pageLine?.count, 2);

  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const copy = res.json().projectId as string;
  assert.equal(res.json().counts.pageContents, 2);
  assert.equal(Number(f.app.db.prepare('SELECT COUNT(*) AS n FROM page_heads WHERE project_id = ?').get(copy)!.n), 2);

  for (const title of ['首页', '详情']) {
    const source = headSnapshot(f, importedPageId(f, f.project, title));
    const target = headSnapshot(f, importedPageId(f, copy, title));
    assert.deepEqual(target.files, source.files, title + ': same package files');
    assert.deepEqual(target.views, source.views, title + ': same views and legacy entry-file mapping');
    // History is not carried: the imported page starts at revision 1 with no previous slot.
    assert.equal(target.head.revision, 1);
    assert.equal(target.head.previous_package_id, null);
    const pkg = f.app.db.prepare('SELECT origin FROM page_packages WHERE id = ?').get(target.head.draft_package_id) as { origin: string };
    assert.equal(pkg.origin, 'import');
  }
  const homeHtml = Buffer.from(
    readPackageFile(f.app.db, readHead(f.app.db, importedPageId(f, copy, '首页'))!.draft_package_id, 'index.html')!.bytes
  ).toString('utf8');
  assert.match(homeHtml, /首页 当前正文/);
  assert.doesNotMatch(homeHtml, /迁移前的旧正文/);
  assert.equal(readHead(f.app.db, importedPageId(f, copy, '空白')), null);
  // No legacy page HTML is written by the import.
  assert.equal(
    f.app.db.prepare("SELECT 1 FROM working_drafts WHERE project_id = ? AND entity_type LIKE 'page%'").get(copy),
    undefined
  );
  // The referenced shared asset was carried and published in the new project.
  const asset = f.app.db
    .prepare("SELECT latest_version, status FROM shared_assets WHERE project_id = ? AND logical_path = 'mobile/base.css'")
    .get(copy) as { latest_version: number; status: string };
  assert.deepEqual({ ...asset }, { latest_version: 1, status: 'active' });
});

test('an older bundle with only legacy drafts still imports: the current draft becomes a v2 head, previous is dropped', async (t) => {
  const f = await fixture(t);
  const a = await f.newPage('旧页');
  const exported = await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` });
  const bundle = exported.json();
  // Shape of a bundle written before page heads were exported.
  bundle.format = 'persim-project-bundle/v1';
  delete bundle.pageContents;
  delete bundle.sharedAssets;
  delete bundle.manifest;
  bundle.workingDrafts = [
    { id: 'd1', entity_type: 'page_html', entity_id: a, slot: 'current', content: page('旧包当前正文'), content_hash: '' },
    { id: 'd2', entity_type: 'page_html', entity_id: a, slot: 'previous', content: page('旧包上一版'), content_hash: '' },
  ];
  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const copy = res.json().projectId as string;
  const pageId = importedPageId(f, copy, '旧页');
  const head = readHead(f.app.db, pageId);
  assert.ok(head);
  assert.equal(head.revision, 1);
  assert.equal(head.previous_package_id, null);
  assert.match(Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8'), /旧包当前正文/);
  assert.equal(f.app.db.prepare("SELECT 1 FROM working_drafts WHERE project_id = ? AND entity_type LIKE 'page%'").get(copy), undefined);
});

test('a page present in both pageContents and legacy drafts imports once, from its v2 content', async (t) => {
  const f = await fixture(t);
  const a = await f.newPage('双份');
  f.commit(a, page('双份 v2 正文'));
  const bundle = (await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` })).json();
  bundle.workingDrafts.push({ id: 'd1', entity_type: 'page_html', entity_id: a, slot: 'current', content: page('双份 旧正文'), content_hash: '' });
  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const head = readHead(f.app.db, importedPageId(f, res.json().projectId, '双份'))!;
  assert.equal(head.revision, 1);
  assert.match(Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8'), /双份 v2 正文/);
});

test('an imported project is atomic like a new one, so MCP can save first content on a new empty page', async (t) => {
  const f = await fixture(t);
  const bundle = (await f.app.inject({ method: 'GET', url: `/api/projects/${f.project}/export/portable` })).json();
  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const copy = res.json().projectId as string;
  assert.equal(f.app.db.prepare('SELECT prototype_mode FROM projects WHERE id = ?').get(copy)?.prototype_mode, 'atomic');

  const reqId = (f.app.db.prepare('SELECT id FROM requirements WHERE project_id = ?').get(copy) as { id: string }).id;
  const { token } = await f.call('POST', `/api/projects/${copy}/dev-tokens`, { label: 'Agent', track: 'product' });
  const mcp = async (name: string, args: Record<string, unknown>) => {
    const r = await f.app.inject({
      method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    assert.equal(r.statusCode, 200, r.body);
    const result = r.json().result as { isError?: boolean; content: Array<{ text: string }> };
    return { isError: result.isError === true, body: JSON.parse(result.content[0]!.text) };
  };
  const pageId = (await mcp('create_or_update_page', { requirementId: reqId, title: '新页' })).body.page.id as string;
  const saved = await mcp('save_page_draft', { pageId, content: page('导入后第一版').replace('<img src="./assets/mark.svg" alt="">', '') });
  assert.equal(saved.isError, false, JSON.stringify(saved.body));
  assert.equal(readHead(f.app.db, pageId)?.revision, 1);
});
