import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';

/**
 * A headless page whose content is a current legacy draft is exported like every other headless page: read
 * whole through the legacy source reader (the draft is the main document) with the files it loads, so the
 * imported page's first head keeps its images. A source that cannot be read whole fails the export (409).
 */
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfV0AAAAASUVORK5CYII=',
  'base64'
);

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'portable-headless-draft-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false, logger: false });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const assetsRoot = join(root, 'assets');
  async function post(url: string, payload: Record<string, unknown>) {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await post('/api/projects', { name: '草稿页导出', slug: 'headless-draft' })).id as string;
  const req = (await post('/api/projects/' + project + '/requirements', { title: '需求' })).id as string;
  const page = (await post('/api/requirements/' + req + '/pages', { title: '草稿页', code: 'D-001' })).id as string;
  const exportBundle = () => app.inject({ method: 'GET', url: `/api/projects/${project}/export/portable` });
  return { app, assetsRoot, project, page, exportBundle };
}

test('5: a headless page with a current draft is exported with the images it loads and imported with them', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><h1>草稿正文</h1><img src="logo.png" alt=""></main>',
    assets: { 'logo.png': { encoding: 'base64', data: png.toString('base64') } },
  });
  assert.equal(readHead(f.app.db, f.page), null);

  const exported = await f.exportBundle();
  assert.equal(exported.statusCode, 200, exported.body);
  const bundle = exported.json();
  const content = bundle.pageContents.find((c: { pageId: string }) => c.pageId === f.page);
  assert.ok(content, 'the drafted page is exported as page content');
  assert.deepEqual(content.files.map((x: { path: string }) => x.path).sort(), ['assets/logo.png', 'index.html']);
  assert.equal(
    bundle.workingDrafts.filter((d: { entity_id: string }) => d.entity_id === f.page).length,
    0,
    'its HTML no longer travels a second time as an HTML-only draft'
  );

  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const copy = res.json().projectId as string;
  const imported = (f.app.db.prepare('SELECT id FROM pages WHERE project_id=? AND title=?').get(copy, '草稿页') as { id: string }).id;
  const head = readHead(f.app.db, imported);
  assert.ok(head, 'the imported page has a v2 head');
  const paths = (
    f.app.db.prepare('SELECT path FROM page_package_files WHERE package_id=? ORDER BY path').all(head.draft_package_id) as Array<{ path: string }>
  ).map((r) => r.path);
  assert.deepEqual(paths, ['assets/logo.png', 'index.html']);
  assert.deepEqual(Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'assets/logo.png')!.bytes), png);
  const index = Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8');
  assert.match(index, /草稿正文/);
  assert.match(index, /src="\.\/assets\/logo\.png"/);
});

test('5: a headless drafted page that cannot be read whole fails the export with a 409 naming the page', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, {
    content: '<main><h1>草稿正文</h1><img src="gone.png" alt=""></main>',
  });
  const exported = await f.exportBundle();
  assert.equal(exported.statusCode, 409, exported.body);
  assert.match(exported.json().error, /草稿页/);
});

test('5: a v1 bundle carrying a headless page as an HTML-only draft still imports', async (t) => {
  const f = await fixture(t);
  writeLegacyBundle(f.app.db, f.assetsRoot, { projectId: f.project, pageId: f.page }, { content: '<main><h1>旧包正文</h1></main>' });
  const bundle = (await f.exportBundle()).json();
  // Rewrite it the way an older export carried the page: no page content, its HTML as a working draft.
  const content = bundle.pageContents.find((c: { pageId: string }) => c.pageId === f.page);
  const html = Buffer.from(content.files.find((x: { path: string }) => x.path === 'index.html').base64, 'base64').toString('utf8');
  bundle.pageContents = bundle.pageContents.filter((c: { pageId: string }) => c.pageId !== f.page);
  bundle.workingDrafts.push({ id: 'wd_old', entity_type: 'page_html', entity_id: f.page, slot: 'current', content: html, content_hash: '' });
  const res = await f.app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  assert.equal(res.statusCode, 201, res.body);
  const imported = (f.app.db.prepare('SELECT id FROM pages WHERE project_id=? AND title=?').get(res.json().projectId, '草稿页') as { id: string }).id;
  const head = readHead(f.app.db, imported);
  assert.ok(head);
  assert.match(Buffer.from(readPackageFile(f.app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8'), /旧包正文/);
});
