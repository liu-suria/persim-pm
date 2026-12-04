import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp, type CreateAppOptions } from '../src/app.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { sha256 } from '../src/utils/ids.js';
import { signToken } from '../src/utils/crypto.js';
import { SESSION_COOKIE_NAME } from '../src/modules/auth/workbench-session.js';
import { setUserProjectIds } from '../src/modules/auth/project-scope.js';
import { savePersonalPushConfig } from '../src/modules/notifications/push-channels.js';
import { buildReviewDevPrompt, buildRoleAgentGuide } from '../src/modules/review/prompt-builder.js';
import { buildWorkbenchMcpConnectorScript } from '../src/modules/mcp/connector-template.js';

const origin = 'https://workbench.example';
const ts = new Date().toISOString();
const token = 'spk_' + 'a'.repeat(16) + '.' + 'b'.repeat(43);

async function fixture(t: TestContext, options: Partial<CreateAppOptions> = {}) {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, ...options });
  t.after(() => app.close());
  const { db } = app;
  function user(id: string, role: string) {
    db.prepare('INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES(?,?,?,?,?,?)')
      .run(id, id, id, role, 'test-password-hash-' + id, ts);
  }
  function session(uid: string, sid = 'sid-' + uid) {
    const exp = Date.now() + 3600000;
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(sid, uid, new Date(exp).toISOString(), ts);
    return SESSION_COOKIE_NAME + '=' + signToken({ sid, uid, exp });
  }
  user('admin', 'admin');
  const admin = session('admin');
  const post = (url: string, payload: Record<string, unknown>, cookie = admin) =>
    app.inject({ method: 'POST', url, payload, headers: { cookie } });
  const start = async (remoteAddress = '192.0.2.123') => {
    const res = await app.inject({ method: 'POST', url: '/api/device/start',
      remoteAddress, payload: { clientName: 'Test Mac' } });
    assert.equal(res.statusCode, 201);
    return res.json();
  };
  const auth = (action: string, code: string, cookie = admin, reviewed: Record<string, unknown> = {}) =>
    post('/api/device/authorize', { ...reviewed, user_code: code, action }, cookie);
  function device(owner: string) {
    db.prepare('INSERT INTO device_credentials(key_id,owner_id,name,token_hash,display_prefix,created_at) VALUES(?,?,?,?,?,?)')
      .run(token.slice(4, 20), owner, 'fixture', sha256(token), token.slice(0,12), ts);
  }
  const mcp = (method: string, params = {}) => app.inject({ method: 'POST', url: '/mcp',
    headers: { authorization: 'Bearer ' + token }, payload: { id: 1, jsonrpc: '2.0', method, params } });
  return { app, db, admin, session, user, start, auth, device, mcp, post };
}

it('gates device inspection and approval by current workbench role', async t => {
  const f = await fixture(t);
  f.user('review', 'reviewer');
  const cookie = f.session('review');
  const g = await f.start();
  for (const action of ['inspect', 'approve']) {
    const res = await f.auth(action, g.user_code, cookie);
    assert.equal(res.statusCode, 403);
    assert.match(res.body, /管理员.*产品经理/);
  }
});

it('checks the device role in tool discovery and acceptance dispatch', async t => {
  const f = await fixture(t);
  f.device('admin');
  for (const role of ['admin', 'pm', 'reviewer']) {
    f.db.prepare('UPDATE users SET role=? WHERE id=?').run(role, 'admin');
    const list = (await f.mcp('tools/list')).json().result.tools;
    assert.equal(list.some((tool: {name: string}) => tool.name === 'accept_work_order'), role !== 'reviewer');
    const res = await f.mcp('tools/call', { name: 'accept_work_order', arguments: {} });
    const error = JSON.parse(res.json().result.content[0].text).error;
    if (role === 'reviewer') assert.match(error, /验收/);
    else assert.equal(error, 'workOrderId is required');
  }
});

it('binds each one-time review to the pairing, session, account and current project scope', async t => {
  const f = await fixture(t);
  f.user('pm', 'pm');
  const cookie = f.session('pm');
  const otherSession = f.session('pm', 'second-session');
  const { user_code } = await f.start();
  const inspect = async () => (await f.auth('inspect', user_code, cookie)).json();
  const reviewed = await inspect();
  assert.equal(typeof reviewed.reviewToken, 'string');
  assert.equal((await f.auth('approve', user_code, cookie, { pairId: reviewed.pairId })).statusCode, 409);
  assert.equal((await f.auth('deny', user_code, otherSession, reviewed)).statusCode, 409);
  assert.equal((await f.auth('approve', user_code, cookie, reviewed)).statusCode, 409, 'a stale review must be renewed');
  const accountReview = await inspect();
  assert.equal((await f.auth('approve', user_code, f.admin, accountReview)).statusCode, 409);
});

it('requires a fresh review after project scope changes and permits only one decision', async t => {
  const f = await fixture(t);
  f.user('pm', 'pm');
  const cookie = f.session('pm');
  const { user_code } = await f.start();
  const inspect = async () => (await f.auth('inspect', user_code, cookie)).json();
  const scopeReview = await inspect();
  setUserProjectIds(f.db, 'pm', 'selected', [], ts);
  assert.equal((await f.auth('approve', user_code, cookie, scopeReview)).json().error, 'lookup_again');
  const fresh = await inspect();
  assert.notEqual(fresh.reviewToken, scopeReview.reviewToken);
  assert.equal((await f.auth('deny', user_code, cookie, fresh)).statusCode, 200);
  assert.equal((await f.auth('approve', user_code, cookie, fresh)).statusCode, 409);
});

it('expires review tokens independently and rejects a token from another pairing', async t => {
  const f = await fixture(t);
  const a = await f.start(), b = await f.start();
  const first = (await f.auth('inspect', a.user_code)).json();
  const second = (await f.auth('inspect', b.user_code)).json();
  assert.equal((await f.auth('approve', b.user_code, f.admin, { ...first, pairId: second.pairId })).statusCode, 409);
  f.db.prepare("UPDATE device_pairing_reviews SET expires_at='2000-01-01'").run();
  assert.equal((await f.auth('deny', a.user_code, f.admin, first)).json().error, 'lookup_again');
});

it('accepts device credentials only in the Authorization header', async t => {
  const f = await fixture(t);
  f.device('admin');
  assert.equal((await f.app.inject('/mcp?token=' + token)).statusCode, 401);
  assert.equal((await f.app.inject({ url: '/mcp', headers: { 'x-dev-token': token } })).statusCode, 401);
  assert.equal((await f.mcp('ping')).statusCode, 200);
});

it('keeps generated review guides, prompts and configuration free of credentials', () => {
  const opts = { projectName: 'Test', projectSlug: 'test', origin, role: 'frontend', token };
  const guide = buildRoleAgentGuide(opts);
  assert.equal(guide.mcpUrl, origin + '/dev-mcp');
  assert.match(guide.mcpConfigJson, /Authorization.*Bearer <[^>]+>/);
  const input = { ...opts, rawToken: token, reqRow: { code: 'R', title: 'Test', id: 'r', confirmed_version: 1 },
    pages: [], apiDocItems: [], contracts: [], track: 'frontend' as const, isQaPrompt: false };
  const prompt = buildReviewDevPrompt(input);
  assert.match(prompt, /Authorization: Bearer </);
  for (const example of [JSON.stringify(guide), prompt]) {
    assert.ok(!example.includes(token));
    assert.doesNotMatch(example, /[?&]token=/);
  }
  const modal = readFileSync(new URL('../../web/src/review-site/AgentGuideModal.tsx', import.meta.url), 'utf8');
  // No OAuth entry: the server has no OAuth flow since v2.11, so offering one would be a dead end.
  assert.doesNotMatch(modal, /OAuth/);
  assert.doesNotMatch(modal, /--token \$\{rawToken/);
});

it('redacts repeated and encoded query token parameters in application request logs', async t => {
  let logs = '';
  const f = await fixture(t, { logger: { stream: { write: (s: string) => { logs += s; } } } });
  f.db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  f.db.prepare("INSERT INTO dev_tokens(id,project_id,label,token_hash,token_prefix,created_at) VALUES('d','p','test',?,'prefix','now')")
    .run(sha256('first-log-marker'));
  assert.equal((await f.app.inject('/api/dev/handoff?token=first-log-marker&view=public')).statusCode, 200);
  assert.equal((await f.post('/dev-mcp?token=first-log-marker', { id: 1, jsonrpc: '2.0', method: 'ping' }, '')).statusCode, 200);
  await f.app.inject('/api/dev/handoff?token=first-log-marker&view=public&%74oken=second-log-marker');
  await f.app.inject({ method: 'POST', url: '/missing-path?token=unmatched-log-marker', headers: { cookie: f.admin } });
  assert.match(logs, /view=public/);
  assert.doesNotMatch(logs, /first-log-marker|second-log-marker|unmatched-log-marker/);
});

it('scrubs credential rows, secret settings and stale bytes from a manual backup', async t => {
  const f = await fixture(t);
  f.device('admin');
  const g = await f.start();
  const review = (await f.auth('inspect', g.user_code)).json();
  const db = f.db;
  db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','p','now','now')");
  db.exec("UPDATE users SET totp_secret='totp-backup-marker'");
  db.exec("INSERT INTO project_members(id,project_id,username,display_name,password_hash,created_at,updated_at) VALUES('m','p','m','m','member-password-marker','now','now')");
  db.exec("INSERT INTO guest_links(id,project_id,token_hash,passcode_hash,created_at) VALUES('g','p','guest-hash-marker','passcode-marker','now')");
  db.exec("INSERT INTO integrations(id,name,provider,config_json,updated_at) VALUES('i','i','test','{\"apiKey\":\"integration-marker\"}','now')");
  db.exec("INSERT INTO dev_tokens(id,project_id,label,token_hash,token_prefix,created_at) VALUES('d','p','test','dev-hash-marker','dev-prefix-marker','now')");
  for (const project of ['p', null]) savePersonalPushConfig(db, project, 'user:test', {
    channelType: 'webhook', endpoint: 'https://test.example/push-marker', secret: 'push-secret-marker' });
  db.exec(`INSERT INTO oauth_codes(code_hash,client_id,redirect_uri,code_challenge,principal_type,expires_at,created_at)
    VALUES('oauth-code-marker','client','https://example.test','oauth-challenge-marker','workbench_admin','later','now');
    INSERT INTO oauth_tokens(token_hash,refresh_token_hash,client_id,principal_type,expires_at,created_at)
    VALUES('oauth-access-marker','oauth-refresh-marker','client','workbench_admin','later','now')`);
  const proof = db.prepare('SELECT proof_hash FROM device_pairing_requests').get()!.proof_hash as string;
  const res = await f.app.inject({ url: '/api/system/database-backup', headers: { cookie: f.admin } });
  assert.equal(res.statusCode, 200);
  const dir = mkdtempSync(join(tmpdir(), 'device-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'backup.db');
  writeFileSync(file, res.rawPayload);
  const copy = new DatabaseSync(file);
  try {
    for (const table of ['sessions', 'guest_links', 'dev_tokens', 'device_pairing_requests', 'device_pairing_decisions',
      'device_credentials', 'device_pairing_reviews', 'device_pairing_rate_limits', 'oauth_codes', 'oauth_tokens']) {
      assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM ' + table).get()!.n, 0, table);
    }
    assert.equal(copy.prepare('SELECT config_json FROM integrations').get()!.config_json, '{}');
    assert.equal(copy.prepare('SELECT totp_secret FROM users').get()!.totp_secret, null);
    assert.equal(copy.prepare('SELECT password_hash FROM users').get()!.password_hash, '');
    assert.equal(copy.prepare('SELECT password_hash FROM project_members').get()!.password_hash, '');
    assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM system_settings WHERE key GLOB 'push_channel:*'").get()!.n, 0);
    assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM project_standard_overrides WHERE kind='member_push_channel'").get()!.n, 0);
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM projects').get()!.n, 1);
    assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(), []);
    for (const marker of [g.user_code.replace('-', ''), proof, sha256(token), sha256(review.reviewToken), 'sid-admin',
      'oauth-code-marker', 'oauth-challenge-marker', 'oauth-access-marker', 'oauth-refresh-marker', 'guest-hash-marker',
      'passcode-marker', 'dev-hash-marker', 'dev-prefix-marker', 'member-password-marker', 'test-password-hash-admin',
      'totp-backup-marker', 'integration-marker', 'push-marker', 'push-secret-marker']) {
      assert.equal(res.rawPayload.includes(marker), false, 'Export retained a fixture secret');
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_links').get()!.n, 1);
  } finally { copy.close(); }
});

it('isolates Keychain identities and requires an explicit profile or replacement', async () => {
  const connector = await import('../../../tools/shishi-mcp.mjs');
  const items = new Map<string, {profile: string; key: string}>();
  const storage = {
    list: () => [...items].map(([account, {profile}]) => ({account, profile})),
    read: (account: string) => items.get(account)?.key,
    write: (account: string, profile: string, key: string) => items.set(account, { profile, key }),
    remove: (account: string) => items.delete(account)
  };
  const vault = connector.profileVault(origin, storage);
  const second = token.replace('a'.repeat(16), 'c'.repeat(16));
  vault.save(token, 'first', token.slice(4,20));
  assert.equal(vault.read(), token);
  assert.throws(() => vault.save(second, 'second', second.slice(4,20)), /--replace.*--profile|--profile.*--replace/);
  vault.save(second, 'second', second.slice(4,20), { profile: 'office' });
  assert.equal(items.size, 2);
  assert.throws(() => vault.read(), /--profile/);
  assert.equal(vault.read('office'), second);
  assert.throws(() => vault.read('missing'), /profile/i);
  const third = token.replace('a'.repeat(16), 'd'.repeat(16));
  vault.save(third, 'third', third.slice(4,20), { profile: 'office', replace: true });
  assert.equal(vault.read('office'), third);
  assert.equal(items.size, 2);
  assert.ok([...items.keys()].every(account => !account.includes(token)));
  const elsewhere = connector.profileVault('https://another.example', storage);
  assert.throws(() => elsewhere.read(), /profile/i);
  items.clear();
  items.set(origin, { profile: 'old Keychain label', key: token });
  assert.equal(vault.read(), token);
  assert.throws(() => vault.save(second, 'second', second.slice(4, 20)), /--replace/);
  vault.save(second, 'second', second.slice(4, 20), { replace: true });
  assert.equal(items.has(origin), false);
  assert.equal(vault.read(), second);
  const raw = readFileSync(new URL('../../../tools/shishi-mcp.mjs', import.meta.url), 'utf8');
  assert.equal(buildWorkbenchMcpConnectorScript('https://pm.example.com'), raw);
});

it('lists, saves and reads profiles against a real temporary macOS Keychain', { skip: process.platform !== 'darwin' }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'shishi-kc-'));
  const kc = join(dir, 'test.keychain-db');
  try {
    execFileSync('/usr/bin/security', ['create-keychain', '-p', 'testpass', kc]);
    execFileSync('/usr/bin/security', ['unlock-keychain', '-p', 'testpass', kc]);
    const script = readFileSync(new URL('../../../tools/shishi-mcp.mjs', import.meta.url), 'utf8');
    const match = script.match(/const listAccountsScript = `([\s\S]*?)`;/);
    assert.ok(match, 'listAccountsScript should exist');
    const runList = () => JSON.parse(
      execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', match[1]!, '--', 'Suria PM Workbench MCP', kc], { encoding: 'utf8' })
    );
    assert.deepEqual(runList(), []);
    execFileSync('/usr/bin/security', ['add-generic-password', '-s', 'Suria PM Workbench MCP', '-a', 'acct-1', '-l', 'work', '-w', token, kc]);
    assert.deepEqual(runList(), [{ account: 'acct-1', profile: 'work' }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('requires a real session for authorization, listing and revocation even with auth disabled', async t => {
  const f = await fixture(t, { requireAuth: false });
  const g = await f.start();
  for (const action of ['inspect', 'approve', 'deny']) assert.equal((await f.auth(action, g.user_code, '')).statusCode, 401);
  assert.equal((await f.app.inject('/api/device/credentials')).statusCode, 401);
  assert.equal((await f.post('/api/device/credentials/example/revoke', {}, '')).statusCode, 401);
  assert.equal((await f.auth('inspect', g.user_code)).statusCode, 200);
});

it('counts successful and unsuccessful code lookups before checking a code', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = await fixture(t);
  const g = await f.start();
  for (let i = 0; i < 8; i++) {
    const valid = i % 2 === 0;
    assert.equal((await f.auth('inspect', valid ? g.user_code : 'invalid')).statusCode, valid ? 200 : 404);
  }
  for (const code of [g.user_code, 'invalid']) assert.equal((await f.auth('inspect', code)).statusCode, 429);
});

it('enforces the advertised exchange interval across approval', async t => {
  const f = await fixture(t);
  const g = await f.start();
  const poll = () => f.post('/api/device/exchange', { device_code: g.device_code });
  assert.equal((await poll()).json().error, 'authorization_pending');
  assert.equal((await poll()).json().error, 'slow_down');
  const reviewed = (await f.auth('inspect', g.user_code)).json();
  assert.equal((await f.auth('approve', g.user_code, f.admin, reviewed)).statusCode, 200);
  assert.equal((await poll()).json().error, 'slow_down');
  f.db.exec('UPDATE device_pairing_requests SET next_poll_at=0');
  assert.equal((await poll()).json().username, 'admin');
});

it('shows the server-observed request time, network summary and granted operations', async t => {
  const f = await fixture(t);
  const g = await f.start();
  const reviewed = (await f.auth('inspect', g.user_code)).json();
  assert.equal(reviewed.requestedAt, f.db.prepare('SELECT created_at FROM device_pairing_requests').get()!.created_at);
  assert.equal(reviewed.ipSummary, '192.0.2.0/24');
  const ipv6 = await f.start('2001::1:2:3:4:5:6');
  assert.equal((await f.auth('inspect', ipv6.user_code)).json().ipSummary, '2001:0:1::/48');
  const modal = readFileSync(new URL('../../web/src/components/ConnectAgentModal.tsx', import.meta.url), 'utf8');
  for (const field of ['inspected.reviewToken','inspected.ipSummary','inspected.requestedAt','写入','验收']) assert.ok(modal.includes(field), field);
});

it('uses the configured origin for both downloads and sends one response for denied hosts', async t => {
  let logs = '';
  const f = await fixture(t, { logger: { stream: { write: (s: string) => { logs += s; } } } });
  f.db.prepare("INSERT INTO system_settings(key,value,updated_at) VALUES('workbenchUrl',?,?)").run(origin, ts);
  for (const url of ['/api/workbench/mcp-connector.mjs','/api/skills/shishi-workbench/SKILL.md']) {
    const headers = { host: 'workbench.example:1234' };
    const res = await f.app.inject({ url, headers });
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.includes(origin));
    assert.ok(!res.body.includes(headers.host));
    assert.equal((await f.app.inject({ url, headers: { host: 'unknown.example' } })).statusCode, 404);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(logs, /Reply was already sent|FST_ERR_REP_ALREADY_SENT|ERR_HTTP_HEADERS_SENT/);
});

it('upgrades existing pairing requests idempotently without invalidating pending codes', async t => {
  const f = await fixture(t);
  const g = await f.start();
  const reset = f.db.prepare("DELETE FROM schema_migrations WHERE version='202611_device_pairing_reviews'");
  f.db.exec(`DROP TABLE device_pairing_reviews;
    ALTER TABLE device_pairing_requests DROP COLUMN next_poll_at;
    ALTER TABLE device_pairing_requests DROP COLUMN ip_summary`);
  for (let i = 0; i < 2; i++) {
    reset.run();
    runSchemaMigrations(f.db);
  }
  const reviewed = (await f.auth('inspect', g.user_code)).json();
  assert.equal(reviewed.ipSummary, null);
  assert.equal((await f.auth('approve', g.user_code, f.admin, reviewed)).statusCode, 200);
});
