import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { hashPassword } from '../src/utils/crypto.js';

// ADR-020: one guard refuses every project-scoped request while the project is in the trash,
// so a page opened before the delete cannot change, push or hard-delete anything.
let app: Awaited<ReturnType<typeof createApp>>;
let admin: string;
const password = 'Fixture-Only-2026!';
const ts = '2026-01-01T00:00:00.000Z';
function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, cookie = admin, payload?: Record<string, unknown>, host = 'localhost') {
  return app.inject({ method, url, headers: { cookie, host }, payload });
}
const count = (sql: string) => (app.db.prepare(sql).get() as { n: number }).n;

beforeEach(async () => {
  app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  app.db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES('owner','owner','Owner','admin',?,?)").run(hashPassword(password), ts);
  admin = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'owner');
  for (const id of ['a', 'b']) {
    app.db.prepare('INSERT INTO projects(id,slug,name,public_domain,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, id, id, id + '.example.test', ts, ts);
  }
  app.db.exec(`
    INSERT INTO requirements(id,project_id,code,title,created_at,updated_at) VALUES('r','a','R','Requirement','${ts}','${ts}');
    INSERT INTO work_orders(id,project_id,title,created_at,updated_at) VALUES('wo','a','Work order','${ts}','${ts}');
    INSERT INTO work_order_comments(id,work_order_id,author_name,content,created_at) VALUES('c','wo','pm','kept','${ts}');
    INSERT INTO dev_issues(id,project_id,title,created_at,updated_at) VALUES('di','a','Issue','${ts}','${ts}');
  `);
});
afterEach(async () => { await app.close(); });

it('refuses entity routes of a trashed project and keeps its data for restore', async () => {
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  const notifications = count('SELECT COUNT(*) AS n FROM notifications');
  const refused: Array<[('GET' | 'POST' | 'PATCH' | 'DELETE'), string, Record<string, unknown>?]> = [
    ['DELETE', '/api/work-orders/wo'],
    ['GET', '/api/work-orders/wo/comments'],
    ['POST', '/api/work-orders/wo/comments', { authorName: 'pm', content: 'late' }],
    ['GET', '/api/projects/a/requirements/r'],
    ['PATCH', '/api/projects/a/requirements/r', { title: 'changed in the trash' }],
    ['PATCH', '/api/dev-issues/di', { reply: 'late reply' }],
    ['POST', '/api/requirements/r/confirm-all', {}],
    ['GET', '/api/projects/a/work-orders/wo/attachments']
  ];
  for (const [method, url, payload] of refused) {
    assert.equal((await call(method, url, admin, payload)).statusCode, 404, `${method} ${url}`);
  }
  assert.equal(count("SELECT COUNT(*) AS n FROM notifications"), notifications);
  assert.equal(count("SELECT COUNT(*) AS n FROM milestones WHERE project_id='a'"), 0);

  assert.equal((await call('POST', '/api/projects/a/restore')).statusCode, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM work_orders WHERE id='wo'"), 1);
  assert.equal(count("SELECT COUNT(*) AS n FROM work_order_comments WHERE id='c'"), 1);
  assert.equal((app.db.prepare("SELECT title FROM requirements WHERE id='r'").get() as { title: string }).title, 'Requirement');
  assert.equal((app.db.prepare("SELECT reply FROM dev_issues WHERE id='di'").get() as { reply: string }).reply, '');
  assert.equal((await call('GET', '/api/projects/a/requirements/r')).statusCode, 200);
});

it('restore asks before releasing a review domain another project now uses', async () => {
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  app.db.exec("UPDATE projects SET public_domain='a.example.test' WHERE id='b'");

  const refused = await call('POST', '/api/projects/a/restore');
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json().code, 'REVIEW_DOMAIN_TAKEN');
  assert.ok(app.db.prepare("SELECT deleted_at FROM projects WHERE id='a'").get()?.deleted_at);

  assert.equal((await call('POST', '/api/projects/a/restore', admin, { releaseDomain: true })).statusCode, 200);
  const a = app.db.prepare("SELECT deleted_at, public_domain FROM projects WHERE id='a'").get() as { deleted_at: string | null; public_domain: string | null };
  assert.equal(a.deleted_at, null);
  assert.ok(!a.public_domain);
  assert.equal((app.db.prepare("SELECT public_domain FROM projects WHERE id='b'").get() as { public_domain: string }).public_domain, 'a.example.test');
});

it('review sign-out on a trashed project domain revokes the session for good', async () => {
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', 'pm', hashPassword(password), 'project', '[]', ts, ts);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, 'a.example.test');
  assert.equal(login.statusCode, 200, login.body);
  const member = login.cookies[0].name + '=' + login.cookies[0].value;
  assert.equal((await call('GET', '/api/projects/a/review-data', member, undefined, 'a.example.test')).statusCode, 200);

  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  assert.equal((await call('POST', '/api/projects/a/review-logout', member, undefined, 'a.example.test')).statusCode, 200);
  assert.equal((await call('POST', '/api/projects/a/restore')).statusCode, 200);
  const after = await call('GET', '/api/projects/a/review-data', member, undefined, 'a.example.test');
  assert.notEqual(after.statusCode, 200);
});
