import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';

/**
 * A page without a v2 head may hold several screens: the entry HTML (on disk or as a legacy draft), an
 * entries.json manifest, extra screen files and the images they load. A revised copy (clone or flow-node
 * upgrade) becomes a v2 head. A single-screen source must bring every image it loads into the package; a
 * multi-screen source cannot be folded into views faithfully on the server, so the copy is refused before
 * anything is written, instead of silently keeping only the home screen.
 */
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfV0AAAAASUVORK5CYII=',
  'base64'
);
const png2 = Buffer.concat([png, Buffer.from([0])]);

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'legacy-multiscreen-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false, logger: false });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const call = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload });
  async function post(url: string, payload: Record<string, unknown>) {
    const r = await call(url, payload);
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await post('/api/projects', { name: '多屏旧页', slug: 'legacy-multi' })).id as string;
  const base = '/api/projects/' + project;
  const owner = (await post(base + '/requirements', { title: '源需求' })).id as string;
  const user = (await post(base + '/requirements', { title: '引用方' })).id as string;
  const page = (await post('/api/requirements/' + owner + '/pages', { title: '首页', code: 'C-001-v1' })).id as string;
  const entry = String(app.db.prepare('SELECT entry_file FROM pages WHERE id=?').get(page)?.entry_file);
  const src = join(root, 'assets', 'legacy-multi', 'pages', page);
  mkdirSync(src, { recursive: true });
  const board = (await post(base + '/requirements/' + user + '/flows', { title: '流程', nodes: [{ pageId: page }] })).flow;
  const nodeId = board.nodes[0].id as string;
  const upgradeUrl = base + '/requirements/' + user + '/flows/' + board.id + '/nodes/' + nodeId + '/upgrade';
  const cloneUrl = '/api/requirements/' + owner + '/pages/clone';
  const count = (sql: string, ...args: string[]) => Number(app.db.prepare(sql).get(...args)?.n);
  /** The multi-screen legacy page of v124-page-lifecycle: entry, manifest, detail screen and its image. */
  function writeMultiScreen() {
    writeFileSync(join(src, entry), '<main><h1>首页</h1></main>');
    writeFileSync(join(src, 'entries.json'), JSON.stringify([{ file: 'details.html', code: 'D', title: '详情' }]));
    writeFileSync(join(src, 'details.html'), '<main><img src="logo.png" alt=""></main>');
    writeFileSync(join(src, 'logo.png'), png);
  }
  function assertNothingWritten() {
    assert.equal(app.db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE id=?').get(nodeId)?.page_id, page);
    assert.equal(count('SELECT count(*) n FROM pages WHERE source_page_id=?', page), 0);
    assert.equal(count('SELECT count(*) n FROM pages WHERE project_id=?', project), 1);
    assert.equal(count('SELECT count(*) n FROM page_heads'), 0);
    assert.equal(count('SELECT count(*) n FROM page_packages'), 0);
    assert.equal(count('SELECT count(*) n FROM flow_node_upgrade_requests'), 0);
    assert.deepEqual(readdirSync(join(src, '..')), [page]);
  }
  function packageOf(pageId: string) {
    const head = readHead(app.db, pageId);
    assert.ok(head, 'the copy is a v2 head');
    const paths = (
      app.db.prepare('SELECT path FROM page_package_files WHERE package_id=? ORDER BY path').all(head.draft_package_id) as Array<{
        path: string;
      }>
    ).map((r) => r.path);
    const bytes = (path: string) => Buffer.from(readPackageFile(app.db, head.draft_package_id, path)!.bytes);
    return { paths, bytes, html: bytes('index.html').toString('utf8') };
  }
  return { app, call, project, page, entry, src, nodeId, upgradeUrl, cloneUrl, writeMultiScreen, assertNothingWritten, packageOf };
}

test('cloning a headless multi-screen legacy page is refused before anything is written', async (t) => {
  const f = await fixture(t);
  f.writeMultiScreen();
  const res = await f.call(f.cloneUrl, { sourcePageId: f.page });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_MULTI_SCREEN');
  assert.match(res.json().message, /旧版多屏原型.*需先迁移为原子原型 v2 后再创建改版/);
  assert.match(res.json().message, /details\.html/);
  f.assertNothingWritten();
});

test('upgrading a flow node on a headless multi-screen legacy page is refused and the node keeps its page', async (t) => {
  const f = await fixture(t);
  f.writeMultiScreen();
  const res = await f.call(f.upgradeUrl, { expectedSourcePageId: f.page, requestId: 'multi-screen' });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_MULTI_SCREEN');
  f.assertNothingWritten();
  // An extra screen file counts even when no entries.json names it.
  rmSync(join(f.src, 'entries.json'));
  const again = await f.call(f.upgradeUrl, { expectedSourcePageId: f.page, requestId: 'extra-html' });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(again.json().code, 'LEGACY_MULTI_SCREEN');
  f.assertNothingWritten();
});

test('a single-screen legacy page brings every image it loads into the copy and the upgraded node', async (t) => {
  const f = await fixture(t);
  const html =
    '<style>.hero{background:url("img/bg.png") no-repeat}</style>' +
    '<main><div class="hero"></div><img src="logo.png" srcset="logo.png 1x, img/bg.png 2x" alt="">' +
    '<img src="/project-assets/legacy-multi/pages/' + f.page + '/img/bg.png?v=2" alt=""></main>';
  writeFileSync(join(f.src, f.entry), html);
  // The mirror an old save wrote of the entry file is not a second screen.
  if (f.entry !== 'index.html') writeFileSync(join(f.src, 'index.html'), html);
  mkdirSync(join(f.src, 'img'));
  writeFileSync(join(f.src, 'logo.png'), png);
  writeFileSync(join(f.src, 'img', 'bg.png'), png2);
  writeFileSync(join(f.src, 'unused.png'), png);

  const check = (pageId: string) => {
    const pkg = f.packageOf(pageId);
    assert.deepEqual(pkg.paths, ['assets/img/bg.png', 'assets/logo.png', 'index.html']);
    assert.deepEqual(pkg.bytes('assets/logo.png'), png);
    assert.deepEqual(pkg.bytes('assets/img/bg.png'), png2);
    assert.match(pkg.html, /url\("\.\/assets\/img\/bg\.png"\)/);
    assert.match(pkg.html, /src="\.\/assets\/logo\.png" srcset="\.\/assets\/logo\.png 1x, \.\/assets\/img\/bg\.png 2x"/);
    assert.doesNotMatch(pkg.html, /project-assets|"logo\.png|"img\/bg\.png/);
  };
  const cloned = await f.call(f.cloneUrl, { sourcePageId: f.page });
  assert.equal(cloned.statusCode, 201, cloned.body);
  check(cloned.json().page.id);

  const upgraded = await f.call(f.upgradeUrl, { expectedSourcePageId: f.page, requestId: 'single-screen' });
  assert.equal(upgraded.statusCode, 201, upgraded.body);
  const next = upgraded.json().pageId as string;
  assert.equal(upgraded.json().flow.nodes[0].pageId, next);
  check(next);
  // The source folder is migration input only: untouched.
  assert.deepEqual(readFileSync(join(f.src, f.entry), 'utf8'), html);
});

test('a legacy draft entry takes its images from the page folder; a missing image refuses the copy', async (t) => {
  const f = await fixture(t);
  const draft = '<main><h1>草稿首页</h1><img src="./photo.png" alt=""></main>';
  f.app.db
    .prepare(
      `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
       VALUES ('wd_old', ?, 'page_html', ?, 'current', ?, '', '', 'old', '2026-01-01T00:00:00Z')`
    )
    .run(f.project, f.page, draft);
  const missing = await f.call(f.upgradeUrl, { expectedSourcePageId: f.page, requestId: 'missing' });
  assert.equal(missing.statusCode, 409, missing.body);
  assert.equal(missing.json().code, 'LEGACY_SOURCE_INCOMPLETE');
  assert.match(missing.json().message, /photo\.png/);
  const refusedClone = await f.call(f.cloneUrl, { sourcePageId: f.page });
  assert.equal(refusedClone.statusCode, 409, refusedClone.body);
  f.assertNothingWritten();

  writeFileSync(join(f.src, 'photo.png'), png);
  const saved = await f.call(f.upgradeUrl, { expectedSourcePageId: f.page, requestId: 'with-photo' });
  assert.equal(saved.statusCode, 201, saved.body);
  const pkg = f.packageOf(saved.json().pageId);
  assert.deepEqual(pkg.paths, ['assets/photo.png', 'index.html']);
  assert.match(pkg.html, /草稿首页/);
  assert.match(pkg.html, /src="\.\/assets\/photo\.png"/);
});

test('a legacy page that loads a local stylesheet or script is refused rather than copied without it', async (t) => {
  const f = await fixture(t);
  writeFileSync(join(f.src, f.entry), '<main><h1>首页</h1></main><script src="app.js"></script>');
  writeFileSync(join(f.src, 'app.js'), 'console.log(1)');
  const res = await f.call(f.cloneUrl, { sourcePageId: f.page });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_SOURCE_INCOMPLETE');
  assert.match(res.json().message, /app\.js/);
  f.assertNothingWritten();
});
