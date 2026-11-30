import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import test, { type TestContext } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { saveWorkingDraft } from '../src/modules/drafts/service.js';

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'flow-v124-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const call = (method: 'POST' | 'DELETE' | 'GET', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, payload });
  async function post(url: string, payload: Record<string, unknown>) {
    const r = await call('POST', url, payload);
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await post('/api/projects', { name: '升级回归', slug: 'upgrade-test' })).id;
  const base = '/api/projects/' + project;
  const a = (await post(base + '/requirements', { title: '源' })).id;
  const b = (await post(base + '/requirements', { title: '引用方' })).id;
  const page = (await post('/api/requirements/' + a + '/pages', { title: '页面', code: 'C-001-v1' })).id;
  async function flow(owner: string) {
    return (await post(base + '/requirements/' + owner + '/flows', { title: '流程', nodes: [{ pageId: page }] })).flow;
  }
  const board = await flow(b);
  const url = base + '/requirements/' + b + '/flows/' + board.id + '/nodes/' + board.nodes[0].id + '/upgrade';
  const files = join(root, 'assets', 'upgrade-test', 'pages');
  return { root, app, call, post, project, base, a, b, page, flow, board, url, files };
}

test('DB-only current draft is cloned, source preconditions and durable request retries prevent extra versions', async (t) => {
  const { app, call, project, page, board, url, files } = await fixture(t);
  const html = '<main>数据库里的最新草稿</main>';
  saveWorkingDraft(app.db, { projectId: project, entityType: 'page_html', entityId: page, content: html });
  const body = { expectedSourcePageId: page, requestId: 'first' };
  assert.equal((await call('POST', url, {})).statusCode, 400);
  assert.equal((await call('POST', url, { ...body, expectedUpdatedAt: 'stale' })).statusCode, 409);
  const result = await Promise.all([call('POST', url, body), call('POST', url, body)]);
  assert.deepEqual(result.map((r) => r.statusCode).sort(), [200, 201]);
  const next = result[0].json();
  assert.equal(next.pageId, result[1].json().pageId);
  assert.equal(next.flow.nodes[0].pageId, next.pageId);
  assert.ok(next.flow.updatedAt > board.updatedAt);
  assert.equal(readFileSync(join(files, next.pageId, 'index.html'), 'utf8'), html);
  const draft = (id: string) =>
    app.db.prepare("SELECT content FROM working_drafts WHERE entity_id=? AND slot='current'").get(id)?.content;
  assert.equal(draft(next.pageId), html);
  assert.equal(draft(page), html);
  assert.equal((await call('POST', url, { ...body, changeNote: 'different' })).statusCode, 409);
  assert.equal((await call('POST', url, { ...body, requestId: 'stale' })).statusCode, 409);
  assert.equal(
    (await call('POST', url, { expectedSourcePageId: next.pageId, requestId: 'second' })).json().versionNum,
    3
  );
  assert.equal((await call('POST', url, body)).json().pageId, next.pageId);
});

test('file-backed multiscreen packages clone independently and a post-install failure restores node, files and receipt', async (t) => {
  const { app, call, page, url, files, board } = await fixture(t);
  const src = join(files, page);
  mkdirSync(src, { recursive: true });
  const entries = JSON.stringify([{ file: 'details.html', code: 'D', title: '详情' }]);
  const entry = String(app.db.prepare('SELECT entry_file FROM pages WHERE id=?').get(page)?.entry_file);
  writeFileSync(join(src, entry), '<main>首页</main>');
  writeFileSync(join(src, 'entries.json'), entries);
  writeFileSync(join(src, 'details.html'), '<img src="logo.png">');
  writeFileSync(join(src, 'logo.png'), Buffer.from([0, 5, 255]));
  const body = { expectedSourcePageId: page, requestId: 'asset-upgrade' };
  app.db.exec(
    "CREATE TRIGGER fail_file_commit BEFORE INSERT ON page_file_commits BEGIN SELECT RAISE(ABORT,'simulated commit failure'); END"
  );
  const failed = await call('POST', url, body);
  assert.equal(failed.statusCode, 500, failed.body);
  assert.deepEqual(readdirSync(files), [page]);
  assert.equal(
    app.db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE id=?').get(board.nodes[0].id)?.page_id,
    page
  );
  assert.equal(app.db.prepare('SELECT count(*) n FROM pages WHERE source_page_id=?').get(page)?.n, 0);
  assert.equal(app.db.prepare('SELECT count(*) n FROM flow_node_upgrade_requests').get()?.n, 0);
  app.db.exec('DROP TRIGGER fail_file_commit');
  const saved = await call('POST', url, body);
  assert.equal(saved.statusCode, 201, saved.body);
  const dst = join(files, saved.json().pageId);
  for (const name of readdirSync(src)) assert.deepEqual(readFileSync(join(src, name)), readFileSync(join(dst, name)));
  writeFileSync(join(dst, 'logo.png'), 'changed');
  assert.deepEqual(readFileSync(join(src, 'logo.png')), Buffer.from([0, 5, 255]));
});

test('page and requirement deletion respect live and trashed board references; project purge clears its boards first', async (t) => {
  const { app, call, a, b, page, flow, base, project } = await fixture(t);
  await flow(a);
  const req = (id: string) => '/api/requirements/' + id;
  const pg = '/api/pages/' + page;
  for (const path of [pg, req(a)]) assert.equal((await call('DELETE', path)).statusCode, 409);
  assert.equal((await call('DELETE', req(b))).statusCode, 200);
  assert.equal((await call('DELETE', pg)).statusCode, 200);
  assert.equal((await call('DELETE', pg + '/purge')).statusCode, 409);
  assert.equal((await call('POST', req(b) + '/restore', {})).statusCode, 409);
  assert.equal((await call('POST', pg + '/restore', {})).statusCode, 200);
  assert.equal((await call('POST', req(b) + '/restore', {})).statusCode, 200);
  assert.equal((await call('DELETE', req(b))).statusCode, 200);
  assert.equal((await call('DELETE', req(a))).statusCode, 200);
  assert.equal((await call('DELETE', req(a) + '/purge')).statusCode, 409);
  assert.equal((await call('DELETE', req(b) + '/purge')).statusCode, 200);
  assert.equal((await call('DELETE', req(a) + '/purge')).statusCode, 200);
  const c = (await call('POST', base + '/requirements', { title: '整项目' })).json().id;
  const p = (await call('POST', req(c) + '/pages', { title: '新页' })).json().id;
  const board = await call('POST', base + '/requirements/' + c + '/flows', { title: '待清理', nodes: [{ pageId: p }] });
  assert.equal(board.statusCode, 201, board.body);
  assert.equal((await call('DELETE', base)).statusCode, 200);
  const stamp = String(app.db.prepare('SELECT deleted_at FROM projects WHERE id=?').get(project)?.deleted_at);
  const purge = await call('DELETE', base + '/purge?deletedAt=' + encodeURIComponent(stamp));
  assert.equal(purge.statusCode, 200, purge.body);
  assert.equal(app.db.prepare('SELECT 1 FROM requirement_flow_nodes LIMIT 1').get(), undefined);
});

test('upgrading relocates absolute self URLs in DB HTML, nested CSS and JS; dynamic source requests leave the board intact', async (t) => {
  const { app, call, files, page, project, url, board } = await fixture(t);
  const src = join(files, page),
    prefix = '/project-assets/upgrade-test/pages/' + page + '/';
  mkdirSync(join(src, 'ui'), { recursive: true });
  const html =
    '<link rel="stylesheet" href="' +
    prefix +
    'ui/screen.css"><script src="https://example.org' +
    prefix +
    'ui/app.js"></script>';
  const entry = String(app.db.prepare('SELECT entry_file FROM pages WHERE id=?').get(page)?.entry_file);
  writeFileSync(join(src, entry), html);
  saveWorkingDraft(app.db, { projectId: project, entityType: 'page_html', entityId: page, content: html });
  writeFileSync(join(src, 'ui', 'screen.css'), 'main{background:url("' + prefix + 'icon.png?mode=1#icon")}');
  writeFileSync(join(src, 'icon.png'), Buffer.from([1, 2, 3]));
  writeFileSync(join(src, 'data.json'), '{"version":1}');
  const script = join(src, 'ui', 'app.js');
  writeFileSync(script, "fetch('/project-assets/'+window.project+'/pages/'+window.source+'/data.json')");
  const body = { expectedSourcePageId: page, requestId: 'relocate' };
  const blocked = await call('POST', url, body);
  assert.equal(blocked.statusCode, 409, blocked.body);
  assert.equal(
    app.db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE id=?').get(board.nodes[0].id)?.page_id,
    page
  );
  writeFileSync(script, 'fetch("' + prefix + 'data.json")');
  const saved = await call('POST', url, body);
  assert.equal(saved.statusCode, 201, saved.body);
  const next = saved.json().pageId,
    dst = join(files, next),
    nextPrefix = '/project-assets/upgrade-test/pages/' + next + '/';
  for (const name of [entry, 'ui/screen.css', 'ui/app.js']) {
    const source = readFileSync(join(src, name), 'utf8');
    assert.ok(source.includes(prefix));
    assert.equal(readFileSync(join(dst, name), 'utf8'), source.replaceAll(prefix, nextPrefix));
  }
  assert.equal(
    app.db.prepare("SELECT content FROM working_drafts WHERE entity_id=? AND slot='current'").get(next)?.content,
    html.replaceAll(prefix, nextPrefix)
  );
  rmSync(src, { recursive: true });
  assert.equal(readFileSync(join(dst, 'ui/app.js'), 'utf8'), 'fetch("' + nextPrefix + 'data.json")');
  assert.equal(readFileSync(join(dst, 'data.json'), 'utf8'), '{"version":1}');
  assert.deepEqual(readFileSync(join(dst, 'icon.png')), Buffer.from([1, 2, 3]));
});

test('upgrade receipt schema is available to fresh and upgraded SQLite databases without starting HTTP', () => {
  const db = new DatabaseSync(':memory:');
  try {
    initSchema(db);
    const exists = () =>
      Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='flow_node_upgrade_requests'").get());
    assert.ok(exists());
    db.exec(
      "DROP TABLE flow_node_upgrade_requests; DELETE FROM schema_migrations WHERE version='202612_v1_2_4_flow_upgrade_requests'"
    );
    runSchemaMigrations(db);
    assert.ok(exists());
    runSchemaMigrations(db);
    assert.ok(exists());
  } finally {
    db.close();
  }
});
