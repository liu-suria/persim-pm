import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { registerObservability } from '../src/modules/observability/index.js';
import { openDatabase } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import { runRestoreDrill, runSqliteMaintenance } from '../src/db/maintenance.js';
import { validateWorkbenchPassword } from '../src/utils/password-policy.js';
import { totpCode } from '../src/utils/totp.js';

const PWD = 'Suria-Test-2026';

function cookieOf(raw: string | string[] | undefined): string {
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
}

async function adminApp(): Promise<{ app: FastifyInstance; admin: { cookie: string } }> {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: PWD } });
  assert.equal(setup.statusCode, 201, setup.body);
  return { app, admin: { cookie: cookieOf(setup.headers['set-cookie']) } };
}

async function login(app: FastifyInstance, username: string, password = PWD, otp?: string) {
  return app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password, ...(otp ? { otp } : {}) } });
}

describe('v2.7.10 observability', () => {
  it('echoes request ids, hides 5xx internals and serves admin-only metrics', async () => {
    const { app, admin } = await adminApp();
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health', headers: { 'x-request-id': 'nginx-abc-12345' } });
      assert.equal(health.headers['x-request-id'], 'nginx-abc-12345');
      const generated = await app.inject({ method: 'GET', url: '/api/health', headers: { 'x-request-id': 'bad id!' } });
      assert.match(String(generated.headers['x-request-id']), /^[0-9a-f-]{36}$/);

      // 5xx handler on a minimal instance (routes cannot be added to a started app).
      const mini = Fastify({ genReqId: () => 'req-fixed-0001' });
      mini.decorate('db', openDatabase(':memory:'));
      registerObservability(mini, {});
      mini.get('/boom', async () => {
        throw new Error('SQLITE secret table users_password_hash');
      });
      const boom = await mini.inject({ method: 'GET', url: '/boom' });
      assert.equal(boom.statusCode, 500);
      assert.ok(!boom.body.includes('SQLITE'), 'internal message must not leak');
      assert.equal(boom.json().requestId, 'req-fixed-0001');
      assert.equal(boom.headers['x-request-id'], 'req-fixed-0001');
      await mini.close();
      // A real 404 still counts in metrics.
      await app.inject({ method: 'GET', url: '/api/does-not-exist', headers: admin });

      const metrics = await app.inject({ method: 'GET', url: '/api/metrics', headers: admin });
      assert.equal(metrics.statusCode, 200, metrics.body);
      assert.ok(metrics.json().requests.total >= 3);
      assert.ok(metrics.json().requests.byStatus['4xx'] >= 1);
      const prom = await app.inject({ method: 'GET', url: '/api/metrics?format=prometheus', headers: admin });
      assert.match(prom.body, /suria_requests_total \d+/);

      await app.inject({
        method: 'POST',
        url: '/api/workbench-users',
        headers: admin,
        payload: { username: 'pm1', role: 'pm', password: PWD }
      });
      const pm = { cookie: cookieOf((await login(app, 'pm1')).headers['set-cookie']) };
      assert.equal((await app.inject({ method: 'GET', url: '/api/metrics', headers: pm })).statusCode, 403);
      assert.equal((await app.inject({ method: 'GET', url: '/api/audit-logs', headers: pm })).statusCode, 403);
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.10 account security', () => {
  it('enforces a NIST-style password policy', () => {
    assert.equal(validateWorkbenchPassword('short1'), '密码至少 8 位');
    assert.ok(validateWorkbenchPassword('password123'));
    assert.ok(validateWorkbenchPassword('alice-rocks-2026', 'alice'));
    assert.equal(validateWorkbenchPassword('correct horse battery staple'), null);
  });

  it('requires a TOTP code after enrolment, audits failures, and lets an admin reset it', async () => {
    const { app, admin } = await adminApp();
    try {
      const setup = await app.inject({ method: 'POST', url: '/api/auth/2fa/setup', headers: admin, payload: {} });
      assert.equal(setup.statusCode, 200, setup.body);
      const { secret, otpauthUrl } = setup.json();
      assert.match(otpauthUrl, /^otpauth:\/\/totp\//);

      assert.equal(
        (await app.inject({ method: 'POST', url: '/api/auth/2fa/enable', headers: admin, payload: { code: '000000' } })).statusCode,
        400
      );
      const enable = await app.inject({ method: 'POST', url: '/api/auth/2fa/enable', headers: admin, payload: { code: totpCode(secret) } });
      assert.equal(enable.statusCode, 200, enable.body);

      const noOtp = await login(app, 'admin');
      assert.equal(noOtp.statusCode, 401);
      assert.equal(noOtp.json().otpRequired, true);
      assert.equal((await login(app, 'admin', PWD, '123456')).statusCode, 401);
      const ok = await login(app, 'admin', PWD, totpCode(secret));
      assert.equal(ok.statusCode, 200, ok.body);

      const audit = app.db
        .prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'auth.login_failed'")
        .get() as { c: number };
      assert.ok(audit.c >= 1, 'failed OTP is audited');

      const me = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: admin })).json().user;
      // A second admin resets the first admin's 2FA (lost phone).
      await app.inject({ method: 'POST', url: '/api/workbench-users', headers: admin, payload: { username: 'admin2', role: 'admin', password: PWD } });
      const admin2 = { cookie: cookieOf((await login(app, 'admin2')).headers['set-cookie']) };
      const reset = await app.inject({ method: 'PATCH', url: `/api/workbench-users/${me.id}`, headers: admin2, payload: { resetTwoFactor: true } });
      assert.equal(reset.statusCode, 200, reset.body);
      assert.equal((await login(app, 'admin')).statusCode, 200, 'password alone works again');
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.10 per-project workbench access', () => {
  it('restricts a scoped user to assigned projects across URLs and lists', async () => {
    const { app, admin } = await adminApp();
    try {
      const mk = async (slug: string) =>
        (await app.inject({ method: 'POST', url: '/api/projects', headers: admin, payload: { name: slug, slug } })).json().id as string;
      const pa = await mk('scope-a');
      const pb = await mk('scope-b');
      const reqB = (await app.inject({ method: 'POST', url: `/api/projects/${pb}/requirements`, headers: admin, payload: { title: 'B 需求' } })).json();

      const created = await app.inject({
        method: 'POST',
        url: '/api/workbench-users',
        headers: admin,
        payload: { username: 'scoped', role: 'pm', password: PWD, projectIds: [pa] }
      });
      assert.equal(created.statusCode, 201, created.body);
      assert.deepEqual(created.json().user.projectIds, [pa]);
      const scoped = { cookie: cookieOf((await login(app, 'scoped')).headers['set-cookie']) };

      const list = (await app.inject({ method: 'GET', url: '/api/projects', headers: scoped })).json().projects as Array<{ id: string }>;
      assert.deepEqual(list.map(p => p.id), [pa]);
      assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${pa}/requirements`, headers: scoped })).statusCode, 200);
      assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${pb}/requirements`, headers: scoped })).statusCode, 403);
      assert.equal((await app.inject({ method: 'GET', url: '/api/projects/scope-b/requirements', headers: scoped })).statusCode, 403, 'slug too');
      assert.equal((await app.inject({ method: 'PATCH', url: `/api/requirements/${reqB.id}`, headers: scoped, payload: { title: 'x' } })).statusCode, 403);
      assert.equal((await app.inject({ method: 'POST', url: '/api/projects', headers: scoped, payload: { name: 'n', slug: 'n1' } })).statusCode, 403);

      const search = (await app.inject({ method: 'GET', url: '/api/search?q=B', headers: scoped })).body;
      assert.ok(!search.includes('B 需求'), 'search must not leak other projects');

      // Explicitly restoring the all-project grant restores full access.
      const uid = created.json().user.id as string;
      await app.inject({ method: 'PATCH', url: `/api/workbench-users/${uid}`, headers: admin, payload: { projectScopeMode: 'all' } });
      assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${pb}/requirements`, headers: scoped })).statusCode, 200);
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.10 off-site backups & restore drill', () => {
  it('copies verified backups to SURIA_V2_BACKUP_COPY_DIR and drills a restore', () => {
    const dir = mkdtempSync(join(tmpdir(), 'suria-offsite-'));
    const db = openDatabase(join(dir, 'suria.db'));
    try {
      initSchema(db);
      const copyDir = join(dir, 'offsite');
      const res = runSqliteMaintenance(db, join(dir, 'suria.db'), { createBackup: true, maxBackups: 3, copyDir });
      assert.ok(res.backupFile);
      assert.deepEqual(readdirSync(copyDir), [res.backupFile]);
      const drill = runRestoreDrill(join(copyDir, res.backupFile!));
      assert.equal(drill.ok, true, JSON.stringify(drill));
      assert.equal(drill.quickCheck, 'ok');
      assert.equal(drill.tables.projects, 0);
      assert.equal(runRestoreDrill(join(dir, 'missing.sqlite')).ok, false);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
