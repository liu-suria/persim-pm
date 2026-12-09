import { saveAtomicPage } from './fixtures/atomic-page.js';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import test, { type TestContext } from 'node:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { readPackageFile } from '../src/modules/prototype-v2/package-store.js';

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

test('a page upgrades into a new atomic head; source preconditions and durable request retries prevent extra versions', async (t) => {
  const { app, call, project, page, board, url, files, root } = await fixture(t);
  const html = '<main>数据库里的最新草稿</main>';
  const source = saveAtomicPage(app.db, page, html);
  const body = { expectedSourcePageId: page, requestId: 'first' };
  assert.equal((await call('POST', url, {})).statusCode, 400);
  assert.equal((await call('POST', url, { ...body, expectedUpdatedAt: 'stale' })).statusCode, 409);
  const result = await Promise.all([call('POST', url, body), call('POST', url, body)]);
  assert.deepEqual(result.map((r) => r.statusCode).sort(), [200, 201]);
  const next = result[0].json();
  assert.equal(next.pageId, result[1].json().pageId);
  assert.equal(next.flow.nodes[0].pageId, next.pageId);
  assert.ok(next.flow.updatedAt > board.updatedAt);
  const head = readHead(app.db, next.pageId);
  assert.ok(head, 'the new version is an atomic v2 head');
  assert.match(Buffer.from(readPackageFile(app.db, head.draft_package_id, 'index.html')!.bytes).toString('utf8'), /数据库里的最新草稿/);
  assert.equal(existsSync(join(files, next.pageId)), false);
  assert.equal(readHead(app.db, page)?.draft_package_id, source.packageId);
  assert.equal((await call('POST', url, { ...body, changeNote: 'different' })).statusCode, 409);
  assert.equal((await call('POST', url, { ...body, requestId: 'stale' })).statusCode, 409);
  assert.equal(
    (await call('POST', url, { expectedSourcePageId: next.pageId, requestId: 'second' })).json().versionNum,
    3
  );
  assert.equal((await call('POST', url, body)).json().pageId, next.pageId);
  assert.ok(root);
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
