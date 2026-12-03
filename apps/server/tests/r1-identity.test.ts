import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { beforeEach, afterEach, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { loadProjectDictionaries, saveProjectDictionaries } from '../src/modules/project-config/dictionaries.js';
import { resolveProjectRolePermissions } from '../src/modules/project-config/permissions.js';
import { hashPassword } from '../src/utils/crypto.js';
import { sha256 } from '../src/utils/ids.js';

let app: Awaited<ReturnType<typeof createApp>>;
let admin: string;
const password = 'Fixture-Only-2026!';
const passwordHash = hashPassword(password);
const host = 'a.example.test';
const ts = '2026-01-01T00:00:00.000Z';
function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, cookie = admin, payload?: Record<string, unknown>, domain = 'localhost') {
  return app.inject({ method, url, headers: { cookie, host: domain }, payload });
}
function user(id: string, role: string) {
  app.db.prepare('INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)')
    .run(id, id, id, role, passwordHash, ts);
  return 'suria_v2_session=' + createSessionCookieForUser(app.db, id);
}
async function member(role = 'pm', scopeType = 'project', scopeIds: string[] = []) {
  app.db.prepare('INSERT INTO project_members(id,project_id,username,display_name,role,password_hash,scope_type,scope_ids_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run('m', 'a', 'alice', 'Alice', role, passwordHash, scopeType, JSON.stringify(scopeIds), ts, ts);
  const res = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, host);
  assert.equal(res.statusCode, 200, res.body);
  return res.cookies[0].name + '=' + res.cookies[0].value;
}
beforeEach(async () => {
  app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  admin = user('owner', 'admin');
  for (const id of ['a', 'b']) {
    app.db.prepare('INSERT INTO projects(id,slug,name,public_domain,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, id, id, id + '.example.test', ts, ts);
  }
  app.db.prepare("INSERT INTO requirements(id,project_id,code,title,created_at,updated_at) VALUES('r','a','R','Requirement',?,?)").run(ts, ts);
});
afterEach(async () => { await app.close(); });
it('A2 setup requires the deployment credential', async () => {
  app.db.exec('DELETE FROM users');
  assert.equal((await call('POST', '/api/auth/setup', '', { username: 'owner', password })).statusCode, 403);
});
it('A3 ops issues an opaque exchange code before creating a session', async t => {
  const prior = process.env.SURIA_V2_OPS_SECRET;
  process.env.SURIA_V2_OPS_SECRET = password;
  t.after(() => { if (prior === undefined) delete process.env.SURIA_V2_OPS_SECRET; else process.env.SURIA_V2_OPS_SECRET = prior; });
  const res = await app.inject({ method: 'POST', url: '/api/ops/issue-session', headers: { 'x-suria-ops-secret': password } });
  assert.equal(res.statusCode, 200);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM sessions').get()?.n, 1);
  assert.equal(res.json().sessionCookie, undefined);
  assert.equal((await call('GET', res.json().enterUrl, '')).statusCode, 302);
  assert.equal((await call('GET', res.json().enterUrl, '')).statusCode, 401);
});
it('A4 selected PM cannot mutate shared templates', async () => {
  const pm = user('restricted', 'pm');
  app.db.prepare("UPDATE users SET project_scope_mode='selected' WHERE id='restricted'").run();
  for (const path of ['/api/prompts', '/api/prototype-templates', '/api/knowledge/rules']) {
    assert.equal((await call('POST', path, pm, {})).statusCode, 403, path);
  }
});
it('A5 workbench writes require the assigned role', async () => {
  const reviewer = user('reviewer', 'reviewer');
  for (const path of ['/api/projects/a/snapshots', '/api/projects/a/dev-tokens/x/revoke', '/api/work-orders/x/accept', '/api/projects/a/domain/provision']) {
    assert.equal((await call('POST', path, reviewer, {})).statusCode, 403, path);
  }
});
it('G3 reviewer cannot discover or execute acceptance', async () => {
  const reviewer = user('reviewer', 'reviewer');
  const listed = await call('POST', '/mcp', reviewer, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok(!listed.json().result.tools.some((tool: { name: string }) => tool.name === 'accept_work_order'));
  const invoked = await call('POST', '/mcp', reviewer, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'accept_work_order', arguments: {} } });
  assert.match(invoked.json().result.content[0].text, /权限|授权|角色/);
});
it('A6 disabled role suspends its current session and login', async () => {
  const cookie = await member();
  const dict = loadProjectDictionaries(app.db, 'a');
  saveProjectDictionaries(app.db, 'a', { ...dict, memberRoles: dict.memberRoles.map(r => r.key === 'pm' ? { ...r, enabled: false } : r) });
  assert.equal(resolveProjectRolePermissions(app.db, 'a', 'pm').canChangeStatus, false);
  assert.equal((await call('GET', '/api/projects/a/review-data', cookie, undefined, host)).statusCode, 401);
  assert.equal((await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, host)).statusCode, 401);
});
it('A7 member track is bounded and member tokens cannot write product drafts', async () => {
  const cookie = await member('frontend');
  assert.equal((await call('POST', '/api/projects/a/review-dev-prompt', cookie, { requirementId: 'r', track: 'fullstack' }, host)).statusCode, 403);
  assert.equal((await call('POST', '/api/projects/a/dev-tokens', admin, { label: 'fixture', track: 'invalid' })).statusCode, 400);
});
it('G1 product discovery excludes writes for a member token', async () => {
  await member('fullstack');
  app.db.prepare("INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('dt','a','fixture','fullstack',?,'prefix',?,'member:m','personal')").run(sha256('fixture-token'), ts);
  const res = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer fixture-token' }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  assert.ok(res.statusCode === 401 || !res.json().result.tools.some((tool: { name: string }) => tool.name === 'save_page_draft'));
});
it('A8 review host ignores a workbench session', async () => {
  assert.equal((await call('GET', '/api/projects/a/review-data', admin, undefined, host)).statusCode, 401);
});
it('A9 version edits and publication checks enforce member scope', async () => {
  const cookie = await member('pm', 'version', ['allowed']);
  for (const id of ['allowed', 'other']) app.db.prepare('INSERT INTO project_versions(id,project_id,code,title,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, 'a', id, id, ts, ts);
  assert.equal((await call('POST', '/api/projects/a/review-status', cookie, { kind: 'version', id: 'other', status: 'ready' }, host)).statusCode, 403);
  assert.equal((await call('GET', '/api/projects/a/review-dev-prompt?requirementId=r', cookie, undefined, host)).statusCode, 403);
});
it('A10 invalid share scopes and durations are rejected', async () => {
  for (const fields of [{}, { scopeType: 'typo' }, { scopeType: 'requirement', scopeIds: ['missing'] }, { scopeType: 'project', expiresInDays: -1 }]) {
    assert.equal((await call('POST', '/api/projects/a/guest-links', admin, fields)).statusCode, 400);
  }
});
it('A11 logout and password reset invalidate old member cookies', async () => {
  const cookie = await member();
  await call('POST', '/api/projects/a/review-logout', cookie, {}, host);
  assert.equal((await call('GET', '/api/projects/a/review-data', cookie, undefined, host)).statusCode, 401);
  const login = await call('POST', '/api/projects/a/review-login', '', { username: 'alice', password }, host);
  const second = login.cookies[0].name + '=' + login.cookies[0].value;
  assert.equal((await call('PATCH', '/api/projects/a/members/m', admin, { password: 'Rotated-Fixture-2026!' })).statusCode, 200);
  assert.equal((await call('GET', '/api/projects/a/review-data', second, undefined, host)).statusCode, 401);
});
it('A12 external access follows project lifecycle', async () => {
  const cookie = await member();
  const share = await call('POST', '/api/projects/a/guest-links', admin, { scopeType: 'project' });
  assert.equal(share.statusCode, 201);
  app.db.exec("UPDATE projects SET deleted_at='2026-08-01' WHERE id='a'");
  assert.equal((await call('GET', share.json().sharePath, '')).statusCode, 404);
  assert.ok((await call('GET', '/api/projects/a/review-data', cookie)).statusCode >= 400);
});
it('A13 unbound hosts have no workbench entry', async () => {
  assert.equal((await call('GET', '/api/auth/me', '', undefined, 'unbound.example.test')).statusCode, 404);
});
it('A15 favicon documents sandbox uploaded images', async () => {
  app.db.prepare('UPDATE projects SET logo_url=? WHERE id=?').run('data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a');
  const res = await call('GET', '/favicon.svg', '', undefined, host);
  assert.match(String(res.headers['content-security-policy']), /sandbox/);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
});
it('A24 preview needs project access and anonymous branding omits private details', async () => {
  assert.equal((await call('GET', '/api/site-context?mode=formal-review&projectId=a', '')).statusCode, 401);
  app.db.exec("UPDATE projects SET summary='private summary' WHERE id='a'");
  assert.ok(!(await call('GET', '/api/site-context', '', undefined, host)).body.includes('private summary'));
});
it('A25 purge only applies to the observed trash batch', async () => {
  for (const url of ['/api/projects/a/purge', '/api/projects/a?permanent=true']) assert.equal((await call('DELETE', url)).statusCode, 409);
  app.db.prepare('UPDATE projects SET deleted_at=? WHERE id=?').run(ts, 'a');
  assert.equal((await call('DELETE', '/api/projects/a/purge?deletedAt=old')).statusCode, 409);
  assert.equal((await call('DELETE', '/api/projects/a/purge?deletedAt=' + encodeURIComponent(ts))).statusCode, 200);
});
it('B6 restore refuses a reassigned review domain', async () => {
  app.db.exec("UPDATE projects SET deleted_at='yesterday' WHERE id='a'; UPDATE projects SET public_domain='A.example.test' WHERE id='b'");
  assert.equal((await call('POST', '/api/projects/a/restore')).statusCode, 409);
});
it('A26 review payload applies field visibility', async () => {
  const cookie = await member('customer');
  const data = (await call('GET', '/api/projects/a/review-data', cookie, undefined, host)).json();
  assert.ok(!('reviewStatus' in data.requirements[0]));
  assert.ok(!data.specialSpecs.some((s: { category: string }) => s.category === 'workflow_ai'));
});
it('A28 guest verification limits failures per link across addresses', async () => {
  const link = await call('POST', '/api/projects/a/guest-links', admin, { scopeType: 'project', passcode: 'Fixture-Code' });
  const url = link.json().sharePath + '/verify';
  for (let i = 0; i < 10; i++) {
    const res = await app.inject({ method: 'POST', url, headers: { host }, remoteAddress: '192.0.2.' + (i + 1), payload: { passcode: 'wrong' } });
    assert.equal(res.statusCode, 401);
  }
  const next = await app.inject({ method: 'POST', url, headers: { host }, remoteAddress: '192.0.2.20', payload: { passcode: 'Fixture-Code' } });
  assert.equal(next.statusCode, 429);
});
it('A29 member management rejects weak new credentials', async () => {
  const weak = await call('POST', '/api/projects/a/members', admin, { username: 'new', role: 'customer', password: '1', scopeType: 'project' });
  assert.equal(weak.statusCode, 400);
  const cookie = await member();
  assert.equal((await call('PATCH', '/api/projects/a/members/m', admin, { password: 'abc' })).statusCode, 400);
  assert.equal((await call('POST', '/api/projects/a/review-password', cookie, { currentPassword: password, newPassword: 'abc' }, host)).statusCode, 400);
});
it('A37 discovery and invocation share the product and developer tool permission matrices', async () => {
  const { PRODUCT_TOOLS, ACCEPT_WORK_ORDER_TOOL } = await import('../src/modules/mcp/tools.js');
  const { DEV_MCP_TOOLS } = await import('../src/modules/dev-collab/dev-mcp-protocol.js');
  const { productToolDenial, devToolAllowed, PRODUCT_TOOL_PERMISSIONS, DEV_TOOL_PERMISSIONS } = await import('../src/modules/mcp/tool-scope.js');
  const product = [...PRODUCT_TOOLS, ACCEPT_WORK_ORDER_TOOL].map(t => t.name).sort();
  assert.deepEqual(Object.keys(PRODUCT_TOOL_PERMISSIONS).sort(), product);
  assert.deepEqual(Object.keys(DEV_TOOL_PERMISSIONS).sort(), DEV_MCP_TOOLS.map(t => t.name).sort());
  assert.equal(PRODUCT_TOOL_PERMISSIONS.list_requirement_flows, 'read');
  assert.equal(PRODUCT_TOOL_PERMISSIONS.save_requirement_flow, 'product');
  for (const role of ['admin', 'pm', 'designer', 'dev', 'reviewer']) {
    const cookie = user('wb-' + role, role);
    const res = await call('POST', '/mcp', cookie, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const names = res.json().result.tools.map((t: { name: string }) => t.name).sort();
    const auth = { actor: 'fixture', source: 'session' as const, workbenchRole: role };
    assert.deepEqual(names, product.filter(name => !productToolDenial(auth, name)));
    assert.ok(names.includes('list_requirement_flows'));
    assert.equal(names.includes('save_requirement_flow'), role === 'admin' || role === 'pm');
    assert.equal(names.includes('accept_work_order'), role === 'admin' || role === 'pm');
    for (const tool of ['get_proposal_invitation','submit_proposal'])
      assert.equal(names.includes(tool), role === 'admin' || role === 'pm');
    assert.equal(names.includes('execute_work_order_step'), role === 'admin' || role === 'pm');
    assert.ok(!product.some(name => PRODUCT_TOOL_PERMISSIONS[name] !== 'read' &&
      !productToolDenial({ actor: 'fixture', source: 'dev_token', memberRole: role }, name)));
  }
  const memberCookie = await member('designer');
  const rotated = await call('POST', '/api/projects/a/review-agent-token/rotate', memberCookie, {}, host);
  assert.equal(rotated.statusCode, 200, rotated.body);
  const headers = { authorization: 'Bearer ' + rotated.json().rawToken };
  const invoke = (method: string, params?: Record<string, unknown>) => app.inject({ method: 'POST', url: '/dev-mcp', headers, payload: { jsonrpc: '2.0', id: 2, method, params } });
  const tools = (await invoke('tools/list')).json().result.tools.map((t: { name: string }) => t.name);
  assert.equal(tools.includes('publish_contract'), false);
  assert.ok((await invoke('tools/call', { name: 'publish_contract', arguments: {} })).json().result.isError);
  assert.ok(devToolAllowed('get_dev_handoff', { canViewContracts: false }));
});
it('B6 SQLite rejects competing active normalized host bindings', () => {
  assert.throws(() => app.db.exec("UPDATE projects SET public_domain='https://A.example.test.:443/' WHERE id='b'"), /domain/i);
  assert.equal(app.db.prepare("SELECT public_domain FROM projects WHERE id='b'").get()?.public_domain, 'b.example.test');
});
it('A34 production preserves a damaged signing key and refuses startup', async t => {
  const { ensurePersistentAppSecret } = await import('../src/config/startup-checks.js');
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'r1-signing-'));
  const file = join(dir, '.suria-v2-secret');
  const prior = { ...process.env };
  t.after(() => {
    for (const key of ['SURIA_V2_SECRET', 'SURIA_V2_AUTH', 'NODE_ENV']) {
      if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key];
    }
    rmSync(dir, { recursive: true, force: true });
  });
  delete process.env.SURIA_V2_SECRET;
  process.env.NODE_ENV = 'production';
  process.env.SURIA_V2_AUTH = '1';
  writeFileSync(file, 'damaged fixture');
  assert.throws(() => ensurePersistentAppSecret(join(dir, 'fixture.db')), /持久签名密钥/);
  assert.equal(readFileSync(file, 'utf8'), 'damaged fixture');
});
it('A35 ops issues and redeems only for enabled administrators', async t => {
  const prior = process.env.SURIA_V2_OPS_SECRET;
  process.env.SURIA_V2_OPS_SECRET = password;
  t.after(() => { if (prior === undefined) delete process.env.SURIA_V2_OPS_SECRET; else process.env.SURIA_V2_OPS_SECRET = prior; });
  const issue = () => app.inject({ method: 'POST', url: '/api/ops/issue-session', headers: { 'x-suria-ops-secret': password } });
  app.db.exec("UPDATE users SET disabled_at='disabled' WHERE id='owner'");
  user('other', 'dev');
  assert.equal((await issue()).statusCode, 400);
  user('second', 'admin');
  const ticket = await issue();
  assert.equal(ticket.statusCode, 200);
  app.db.exec("UPDATE users SET role='reviewer' WHERE id='second'");
  assert.equal((await call('GET', ticket.json().enterUrl, '')).statusCode, 401);
});
it('A11 legacy cookies survive idempotent upgrades until credentials rotate', async () => {
  const { initReviewCredentials } = await import('../src/modules/review-access/review-credentials.js');
  const { signToken } = await import('../src/utils/crypto.js');
  await member('fullstack');
  const old = 'suria_v2_member=' + signToken({ memberId: 'm', projectId: 'a', role: 'fullstack', username: 'alice', scopeType: 'project', scopeIds: [], exp: Date.now() + 60000 });
  initReviewCredentials(app.db);
  initReviewCredentials(app.db);
  assert.equal((await call('GET', '/api/projects/a/review-data', old, undefined, host)).statusCode, 200);
  const personal = await call('POST', '/api/projects/a/review-agent-token/rotate', old, {}, host);
  const secret = personal.json().rawToken;
  assert.ok(secret);
  assert.equal((await call('PATCH', '/api/projects/a/members/m', admin, { enabled: false })).statusCode, 200);
  assert.equal((await call('PATCH', '/api/projects/a/members/m', admin, { enabled: true })).statusCode, 200);
  assert.equal((await call('GET', '/api/projects/a/review-data', old, undefined, host)).statusCode, 401);
  assert.equal((await app.inject({ url: '/dev-mcp', headers: { authorization: 'Bearer ' + secret } })).statusCode, 401);
});
it('A2 deployment bootstrap is single-use even if the database loses its last user', async t => {
  const prior = process.env.SURIA_V2_SETUP_TOKEN;
  process.env.SURIA_V2_SETUP_TOKEN = password;
  t.after(() => { if (prior === undefined) delete process.env.SURIA_V2_SETUP_TOKEN; else process.env.SURIA_V2_SETUP_TOKEN = prior; });
  const setup = () => app.inject({ method: 'POST', url: '/api/auth/setup', headers: { 'x-suria-setup-token': password }, payload: { username: 'first', password } });
  app.db.exec('DELETE FROM users');
  assert.equal((await setup()).statusCode, 201);
  assert.equal((await setup()).statusCode, 409);
  app.db.exec('DELETE FROM users');
  assert.equal((await setup()).statusCode, 403);
});
it('A25 legacy batches stay safe after restore, another deletion and audit retention', async () => {
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  const first = app.db.prepare("SELECT deleted_at FROM projects WHERE id='a'").get()?.deleted_at;
  assert.equal((await call('POST', '/api/projects/a/restore')).statusCode, 200);
  assert.equal((await call('DELETE', '/api/projects/a')).statusCode, 200);
  app.db.exec('DELETE FROM audit_logs');
  assert.equal((await call('DELETE', '/api/projects/a?permanent=1')).statusCode, 409);
  assert.equal((await call('DELETE', '/api/projects/a/purge?deletedAt=' + first)).statusCode, 409);
  const current = app.db.prepare("SELECT deleted_at FROM projects WHERE id='a'").get()?.deleted_at;
  assert.equal((await call('DELETE', '/api/projects/a/purge?deletedAt=' + current)).statusCode, 200);
});
it('A12 project tokens suspend on trash and resume only for active projects', async () => {
  const res = await call('POST', '/api/projects/a/dev-tokens', admin, { label: 'fixture', track: 'product' });
  const token = res.json().token;
  assert.ok(token);
  const probe = (url: string) => app.inject({ url, headers: { authorization: 'Bearer ' + token } });
  assert.equal((await probe('/mcp')).statusCode, 405);
  await call('DELETE', '/api/projects/a');
  for (const path of ['/mcp', '/dev-mcp', '/api/dev/handoff', '/api/projects/a/proto-sync.mjs']) assert.equal((await probe(path)).statusCode, 401, path);
  await call('POST', '/api/projects/a/restore');
  assert.equal((await probe('/mcp')).statusCode, 405);
});
it('A7 legacy fullstack member credentials narrow to the live role without reissuing', async () => {
  await member('frontend');
  app.db.prepare("INSERT INTO dev_tokens(id,project_id,label,track,token_hash,token_prefix,created_at,review_owner,review_token_kind) VALUES('legacy','a','fixture','fullstack',?,'prefix',?,'member:m','personal')").run(sha256('old-token'), ts);
  const res = await app.inject({ url: '/dev-mcp', headers: { authorization: 'Bearer old-token' } });
  assert.equal(res.statusCode, 405);
  assert.equal(app.db.prepare("SELECT track FROM dev_tokens WHERE id='legacy'").get()?.track, 'frontend');
});
it('A24 favicon ignores foreign query targets on the review host', async () => {
  app.db.prepare('UPDATE projects SET logo_url=? WHERE id=?').run('data:image/png;base64,YQ==', 'a');
  app.db.prepare('UPDATE projects SET logo_url=? WHERE id=?').run('data:image/png;base64,Yg==', 'b');
  const res = await call('GET', '/api/favicon?projectId=b', '', undefined, host);
  assert.equal(res.body, 'a');
  const cookie = user('limited', 'pm');
  app.db.exec("UPDATE users SET project_scope_mode='selected' WHERE id='limited'");
  assert.equal((await call('GET', '/api/favicon?mode=formal-review&projectId=b', cookie)).statusCode, 403);
});
it('A26 scoped snapshot counts and references follow the visible catalog', async () => {
  const base = '/api/projects/a';
  const hidden = (await call('POST', base + '/requirements', admin, { title: 'Private' })).json().id;
  const page = async (requirementId: string, title: string) => {
    const id = (await call('POST', '/api/requirements/' + requirementId + '/pages', admin, { title })).json().id as string;
    // A release needs a main document on every page (B5).
    await call('PUT', '/api/drafts/page_html/' + id, admin, { content: `<main>${title}</main>`, expectedRevision: null });
    return id;
  };
  const a = await page('r', 'Public'), b = await page(hidden, 'Private');
  app.db.prepare('UPDATE pages SET source_page_id=? WHERE id=?').run(b, a);
  confirmReleaseFixture(app, 'a');
  const snap = await call('POST', base + '/snapshots', admin, { versionLabel: 'fixture', activate: true });
  assert.equal(snap.statusCode, 201, snap.body);
  const cookie = await member('customer', 'requirement', ['r']);
  const data = (await call('GET', base + '/review-data', cookie, undefined, host)).json();
  assert.equal(data.activeSnapshot.requirementCount, 1);
  assert.equal(data.activeSnapshot.pageCount, 1);
  assert.equal(data.pages[0].sourcePageId, null);
  const standards = await call('GET', base + '/effective-standards', cookie, undefined, host);
  assert.equal(standards.statusCode, 200);
  assert.ok(!standards.json().standards.some((s: { dimension: string }) => s.dimension === 'workflow_ai'));
});
it('A25 an unversioned legacy purge needs an observed first trash batch', async () => {
  const colleague = user('colleague', 'admin');
  await call('DELETE', '/api/projects/a');
  assert.equal((await call('DELETE', '/api/projects/a/purge', colleague)).statusCode, 409);
  assert.equal((await call('GET', '/api/projects/trash', colleague)).statusCode, 200);
  assert.equal((await call('DELETE', '/api/projects/a/purge', colleague)).statusCode, 200);
});

it('A3 exchange survives restart and consumption persists', async t => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'r1-exchange-'));
  const prior = process.env.SURIA_V2_OPS_SECRET;
  t.after(() => {
    if (prior === undefined) delete process.env.SURIA_V2_OPS_SECRET;
    else process.env.SURIA_V2_OPS_SECRET = prior;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.SURIA_V2_OPS_SECRET = password;
  const open = () => createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false });
  let server = await open();
  try {
    server.db.prepare("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES('owner','owner','Owner','admin',?,?)")
      .run(passwordHash, ts);
    const issued = await server.inject({ method: 'POST', url: '/api/ops/issue-session', headers: { 'x-suria-ops-secret': password } });
    const url = issued.json().enterUrl;
    const code = new URL(url, 'http://localhost').searchParams.get('token')!;
    assert.equal(server.db.prepare('SELECT digest FROM ops_exchange_codes').get()?.digest, sha256(code));
    await server.close();
    server = await open();
    assert.equal((await server.inject({ url })).statusCode, 302);
    await server.close();
    server = await open();
    assert.equal((await server.inject({ url })).statusCode, 401);
    assert.equal(server.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 1);
  } finally {
    await server.close();
  }
});

it('A10 invalid legacy scope fails closed without blocking a valid workbench session', async () => {
  const { signToken } = await import('../src/utils/crypto.js');
  await member();
  const invalid = 'suria_v2_member=' + signToken({ memberId: 'm', projectId: 'a', scopeType: 'unknown', exp: Date.now() + 60000 });
  assert.equal((await call('GET', '/api/projects/a/review-data', invalid, undefined, host)).statusCode, 401);
  assert.equal((await call('GET', '/api/projects', admin + '; ' + invalid)).statusCode, 200);
});
