import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { hashPassword } from '../src/utils/crypto.js';
import { setUserProjectIds } from '../src/modules/auth/project-scope.js';

// ADR-020: one guard refuses every project-scoped request while the project is in the trash,
// so a page opened before the delete cannot change, push or hard-delete anything.
let app: Awaited<ReturnType<typeof createApp>>;
let admin: string;
const password = 'Fixture-Only-2026!';
const ts = '2026-01-01T00:00:00.000Z';
function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, cookie = admin, payload?: Record<string, unknown>, host = 'localhost', viewer?: string) {
  return app.inject({ method, url, headers: { cookie, host, ...(viewer ? { 'x-expected-viewer': viewer } : {}) }, payload });
}
/** The viewer a review page loaded now is bound to (X-Review-Viewer). */
async function pageViewer(cookie: string, host = 'localhost') {
  const res = await call('GET', '/api/projects/a/review-data?lite=1', cookie, undefined, host);
  assert.equal(res.statusCode, 200, res.body);
  return String(res.headers['x-review-viewer']);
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

  const { domain, deletedAt } = refused.json();
  assert.equal((await call('POST', '/api/projects/a/restore', admin, { releaseDomain: domain, deletedAt })).statusCode, 200);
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

it('a confirmed restore applies only to the domain and trash batch the dialog showed', async () => {
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  app.db.exec("UPDATE projects SET public_domain='a.example.test' WHERE id='b'");
  const conflict = (await call('POST', '/api/projects/a/restore')).json();
  const confirm = { releaseDomain: conflict.domain, deletedAt: conflict.deletedAt };

  // The other project lets the domain go while the dialog is open: the restore still drops it.
  app.db.exec("UPDATE projects SET public_domain='b2.example.test' WHERE id='b'");
  assert.equal((await call('POST', '/api/projects/a/restore', admin, confirm)).statusCode, 200);
  assert.ok(!(app.db.prepare("SELECT public_domain FROM projects WHERE id='a'").get() as { public_domain: string | null }).public_domain);

  // A dialog left over from an earlier trash batch does nothing to the current one.
  app.db.exec("UPDATE projects SET public_domain='a.example.test' WHERE id='a'");
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  const stale = await call('POST', '/api/projects/a/restore', admin, confirm);
  assert.equal(stale.statusCode, 409);
  assert.ok(app.db.prepare("SELECT deleted_at FROM projects WHERE id='a'").get()?.deleted_at);
});

it('integrations, MCP and bulk actions leave a trashed project alone', async () => {
  app.db.exec(`
    INSERT INTO integrations(id,project_id,provider,name,config_json,updated_at) VALUES('hook','a','feishu','群','{"webhookUrl":"https://example.test/hook"}','${ts}');
    INSERT INTO knowledge_rules(id,project_id,scope,category,title,content,enabled,updated_at) VALUES('rule','a','project','rule','停用规则','x',0,'${ts}');
    INSERT INTO notifications(id,project_id,type,title,created_at) VALUES('note','a','comment','回收站项目的通知','${ts}');
  `);
  assert.equal((await call('GET', '/api/notifications')).json().items.length, 1);
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);

  assert.equal((await call('POST', '/api/integrations/hook/test')).statusCode, 404);
  assert.equal((await call('DELETE', '/api/integrations/hook')).statusCode, 404);
  assert.equal(count("SELECT COUNT(*) AS n FROM integrations WHERE id='hook'"), 1);

  assert.equal((await call('POST', '/api/knowledge/rules/purge-disabled', admin, {})).statusCode, 200);
  assert.equal(count("SELECT COUNT(*) AS n FROM knowledge_rules WHERE id='rule'"), 1);
  assert.equal((await call('GET', '/api/notifications')).json().items.length, 0);

  const mcp = await app.inject({
    method: 'POST', url: '/mcp', headers: { cookie: admin, host: 'localhost' },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_prd_draft', arguments: { requirementId: 'r', content: '回收站中写入' } } }
  });
  assert.equal(mcp.json().result.isError, true, mcp.body);
  assert.match(mcp.json().result.content[0].text, /项目不存在/);
});

it('credentials can still be revoked while the project is in the trash', async () => {
  app.db.exec(`INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at) VALUES('tok','a','leaked','fullstack','hash','prefix','${ts}')`);
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  assert.equal((await call('POST', '/api/projects/a/dev-tokens/tok/revoke')).statusCode, 200);
  assert.ok(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='tok'").get()?.revoked_at);
});

it('an old review page signs out after its domain moved to another project', async () => {
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', 'pm', hashPassword(password), 'project', '[]', ts, ts);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, 'a.example.test');
  const member = login.cookies[0].name + '=' + login.cookies[0].value;
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  app.db.exec("UPDATE projects SET public_domain='a.example.test' WHERE id='b'");
  assert.equal((await call('POST', '/api/projects/a/review-logout', member, undefined, 'a.example.test')).statusCode, 200);
  assert.equal(count('SELECT COUNT(*) AS n FROM revoked_review_sessions'), 1);
});

it('a project whose slug is "trash" does not hide the trash list', async () => {
  app.db.exec("UPDATE projects SET slug='trash' WHERE id='a'");
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  const list = await call('GET', '/api/projects/trash');
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.json().projects.map((p: { id: string }) => p.id), ['a']);
});

it('a project slugged like a collection route keeps its own authorization', async () => {
  app.db.exec("UPDATE projects SET slug='trash' WHERE id='b'");
  app.db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES('pm','pm','PM','pm',?,?)").run(hashPassword(password), ts);
  setUserProjectIds(app.db, 'pm', 'selected', ['a'], ts);
  const pm = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'pm');
  assert.equal((await call('DELETE', '/api/projects/trash', pm)).statusCode, 403);
  assert.equal(app.db.prepare("SELECT deleted_at FROM projects WHERE id='b'").get()?.deleted_at, null);
  assert.equal((await call('GET', '/api/projects/trash', pm)).statusCode, 200);
});

it('a review member revokes their own dev tokens while the project is in the trash', async () => {
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', 'pm', hashPassword(password), 'project', '[]', ts, ts);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, 'a.example.test');
  const member = login.cookies[0].name + '=' + login.cookies[0].value;
  app.db.exec(`INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('mine','a','x','fullstack','h','p','${ts}','member:m','requirement')`);
  const viewer = await pageViewer(member, 'a.example.test');
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  // A page from before 1.2.31 sends no viewer and, as in 1.2.30, cannot act on a trashed project.
  assert.equal((await call('POST', '/api/projects/a/review-dev-token/revoke', member, {}, 'a.example.test')).statusCode, 404);
  assert.equal(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='mine'").get()?.revoked_at, null);
  const res = await call('POST', '/api/projects/a/review-dev-token/revoke', member, {}, 'a.example.test', viewer);
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='mine'").get()?.revoked_at);
  // Without a valid member cookie nothing is revoked.
  assert.equal((await call('POST', '/api/projects/a/review-dev-token/revoke', '', {}, 'a.example.test', viewer)).statusCode, 403);
});

it('integrations of a trashed project are neither listed nor saved by id', async () => {
  app.db.exec(`INSERT INTO integrations(id,project_id,provider,name,config_json,updated_at) VALUES('hook','a','feishu','群','{}','${ts}')`);
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  assert.equal((await call('GET', '/api/integrations')).json().integrations.length, 0);
  const save = await call('POST', '/api/integrations', admin, { id: 'hook', kind: 'feishu', name: '群', config: { webhookUrl: 'https://example.test/other' } });
  assert.equal(save.statusCode, 404);
  assert.equal((app.db.prepare("SELECT config_json FROM integrations WHERE id='hook'").get() as { config_json: string }).config_json, '{}');
});

it('an unconfirmed release request from an old page is refused', async () => {
  // The conflict the old dialog saw is gone; `true` would restore with the domain still bound.
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  assert.equal((await call('POST', '/api/projects/a/restore', admin, { releaseDomain: true })).statusCode, 409);
  assert.ok(app.db.prepare("SELECT deleted_at FROM projects WHERE id='a'").get()?.deleted_at);
});

it('workbench self-revocation in the trash revokes only the workbench account’s tokens', async () => {
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', 'pm', hashPassword(password), 'project', '[]', ts, ts);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, 'a.example.test');
  assert.equal(login.statusCode, 200, login.body);
  const both = admin + '; ' + login.cookies[0].name + '=' + login.cookies[0].value;
  app.db.exec(`
    INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('wb','a','x','fullstack','h1','p','${ts}','user:owner','requirement');
    INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('mem','a','x','fullstack','h2','p','${ts}','member:m','requirement');
  `);
  const viewer = await pageViewer(both);
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  const res = await call('POST', '/api/projects/a/review-dev-token/revoke', both, {}, 'localhost', viewer);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().revoked, 1);
  assert.ok(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='wb'").get()?.revoked_at);
  assert.equal(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='mem'").get()?.revoked_at, null);
});

it('self-revocation keeps the workbench project scope and does not reveal which projects exist', async () => {
  app.db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES('pm','pm','PM','pm',?,?)").run(hashPassword(password), ts);
  setUserProjectIds(app.db, 'pm', 'selected', ['b'], ts);
  const pm = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'pm');
  app.db.exec(`INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('old','a','x','fullstack','h','p','${ts}','user:pm','requirement')`);
  // A page that names no viewer is asked to refresh; one that names this account is still out of scope.
  assert.equal((await call('POST', '/api/projects/a/review-dev-token/revoke', pm, {})).statusCode, 409);
  assert.equal((await call('POST', '/api/projects/a/review-dev-token/revoke', pm, {}, 'localhost', 'user:pm')).statusCode, 403);
  assert.equal(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='old'").get()?.revoked_at, null);
  const missing = await call('POST', '/api/projects/nope/review-dev-token/revoke', '', {});
  const existing = await call('POST', '/api/projects/a/review-dev-token/revoke', '', {});
  assert.equal(missing.statusCode, existing.statusCode);
  assert.equal(missing.body, existing.body);
});

it('a pre-upgrade page of a workbench account outside the project scope revokes nothing', async () => {
  app.db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES('pm','pm','PM','pm',?,?)").run(hashPassword(password), ts);
  setUserProjectIds(app.db, 'pm', 'selected', ['b'], ts);
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', 'pm', hashPassword(password), 'project', '[]', ts, ts);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, 'a.example.test');
  const both = 'suria_v2_session=' + createSessionCookieForUser(app.db, 'pm') + '; ' + login.cookies[0].name + '=' + login.cookies[0].value;
  app.db.exec(`INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('mem','a','x','fullstack','h','p','${ts}','member:m','requirement')`);
  // The workbench host ignores the member cookie; the old page is asked to refresh, nothing is revoked.
  assert.equal((await call('POST', '/api/projects/a/review-dev-token/revoke', both, {})).statusCode, 409);
  assert.equal(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='mem'").get()?.revoked_at, null);
});

it('a pre-upgrade page cannot revoke through a domain that moved to another project, as in 1.2.30', async () => {
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', 'pm', hashPassword(password), 'project', '[]', ts, ts);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, 'a.example.test');
  const member = login.cookies[0].name + '=' + login.cookies[0].value;
  app.db.exec(`INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('mem','a','x','fullstack','h','p','${ts}','member:m','requirement')`);
  app.db.exec("UPDATE projects SET public_domain=NULL WHERE id='a'; UPDATE projects SET public_domain='a.example.test' WHERE id='b'");
  assert.equal((await call('POST', '/api/projects/a/review-dev-token/revoke', member, {}, 'a.example.test')).statusCode, 404);
  assert.equal(app.db.prepare("SELECT revoked_at FROM dev_tokens WHERE id='mem'").get()?.revoked_at, null);
});
