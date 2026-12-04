import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { resolveRequireAuthDefault, resolveSeedDemoDefault } from '../src/config/startup-checks.js';
import { createLoginThrottle } from '../src/utils/login-guard.js';
import { initSchema } from '../src/db/schema.js';
import { openDatabase } from '../src/db/connection.js';

function firstCookie(raw: string | string[] | undefined): string {
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
}

async function makeProject(app: FastifyInstance, headers: Record<string, string> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/projects',
    headers,
    payload: { name: 'v276', slug: `v276-${Math.random().toString(36).slice(2, 8)}` }
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().id as string;
}

describe('v2.7.6 production defaults', () => {
  it('turns auth on and demo seeding off in production unless explicitly overridden', () => {
    assert.equal(resolveRequireAuthDefault({ NODE_ENV: 'production' }), true);
    assert.equal(resolveRequireAuthDefault({ NODE_ENV: 'production', PERSIM_AUTH: '0' }), false);
    assert.equal(resolveRequireAuthDefault({ NODE_ENV: 'development' }), false);
    assert.equal(resolveRequireAuthDefault({ PERSIM_AUTH: '1' }), true);
    assert.equal(resolveSeedDemoDefault({ NODE_ENV: 'production' }), false);
    assert.equal(resolveSeedDemoDefault({ NODE_ENV: 'production', PERSIM_DEMO: 'true' }), true);
    assert.equal(resolveSeedDemoDefault({ NODE_ENV: 'development' }), true);
  });

  it('rejects createLoginThrottle on an uninitialized database until initSchema is called', () => {
    const freshDb = openDatabase(':memory:');
    try {
      assert.throws(
        () => createLoginThrottle(freshDb, 3),
        /initSchema\(db\).*login_failures|login_failures.*initSchema\(db\)/
      );
      initSchema(freshDb);
      const throttle = createLoginThrottle(freshDb, 2);
      throttle.recordFailure('ip|tester');
      assert.equal(throttle.isThrottled('ip|tester'), false);
      throttle.recordFailure('ip|tester');
      assert.equal(throttle.isThrottled('ip|tester'), true);
      throttle.clear('ip|tester');
      assert.equal(throttle.isThrottled('ip|tester'), false);
    } finally {
      freshDb.close();
    }
  });

  it('keeps login failure counters in SQLite so every process shares them', () => {
    const db = openDatabase(':memory:');
    initSchema(db);
    const a = createLoginThrottle(db, 3);
    const b = createLoginThrottle(db, 3);
    a.recordFailure('ip|admin');
    b.recordFailure('ip|admin');
    a.recordFailure('ip|admin');
    assert.equal(b.isThrottled('ip|admin'), true, 'second instance sees the shared counter');
    b.clear('ip|admin');
    assert.equal(a.isThrottled('ip|admin'), false);
    db.close();
  });
});

describe('v2.7.6 workbench accounts', () => {
  it('lets an admin create, demote, disable and delete accounts with last-admin protection', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'Suria-Test-2026' } });
      const admin = { cookie: firstCookie(setup.headers['set-cookie']) };
      const me = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: admin })).json().user;

      const created = await app.inject({
        method: 'POST',
        url: '/api/workbench-users',
        headers: admin,
        payload: { username: 'designer1', role: 'designer', password: 'Suria-Test-2026' }
      });
      assert.equal(created.statusCode, 201, created.body);
      const designerId = created.json().user.id as string;

      // The designer can log in but cannot manage accounts or change project config.
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'designer1', password: 'Suria-Test-2026' } });
      assert.equal(login.statusCode, 200);
      const designer = { cookie: firstCookie(login.headers['set-cookie']) };
      assert.equal((await app.inject({ method: 'GET', url: '/api/workbench-users', headers: designer })).statusCode, 403);
      const pid = await makeProject(app, admin);
      const cfg = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/status-configs`, headers: designer })).json().statusConfigs;
      assert.equal(
        (await app.inject({ method: 'PUT', url: `/api/projects/${pid}/status-configs`, headers: designer, payload: { page: cfg.page } })).statusCode,
        403
      );

      // Promote to PM → config allowed.
      assert.equal((await app.inject({ method: 'PATCH', url: `/api/workbench-users/${designerId}`, headers: admin, payload: { role: 'pm' } })).statusCode, 200);
      assert.equal(
        (await app.inject({ method: 'PUT', url: `/api/projects/${pid}/status-configs`, headers: designer, payload: { page: cfg.page } })).statusCode,
        200
      );

      // Disabling revokes the session immediately.
      assert.equal((await app.inject({ method: 'PATCH', url: `/api/workbench-users/${designerId}`, headers: admin, payload: { disabled: true } })).statusCode, 200);
      assert.equal((await app.inject({ method: 'GET', url: '/api/auth/me', headers: designer })).json().authenticated, false);
      assert.equal(
        (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'designer1', password: 'Suria-Test-2026' } })).statusCode,
        401
      );

      // Guards: cannot demote / disable / delete the last admin (yourself).
      assert.equal((await app.inject({ method: 'PATCH', url: `/api/workbench-users/${me.id}`, headers: admin, payload: { role: 'pm' } })).statusCode, 400);
      assert.equal((await app.inject({ method: 'PATCH', url: `/api/workbench-users/${me.id}`, headers: admin, payload: { disabled: true } })).statusCode, 400);
      assert.equal((await app.inject({ method: 'DELETE', url: `/api/workbench-users/${me.id}`, headers: admin })).statusCode, 400);
      assert.equal((await app.inject({ method: 'DELETE', url: `/api/workbench-users/${designerId}`, headers: admin })).statusCode, 200);
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.6 status & dictionary loops', () => {
  it('renames a custom status key and migrates every entity atomically; built-in keys are protected', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const pid = await makeProject(app);
      const cfg = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/status-configs` })).json().statusConfigs;
      const custom = { ...cfg.page[0], key: 'ux_review', label: '体验走查', isDefault: false };
      await app.inject({ method: 'PUT', url: `/api/projects/${pid}/status-configs`, payload: { page: [...cfg.page, custom] } });
      const req = (await app.inject({ method: 'POST', url: `/api/projects/${pid}/requirements`, payload: { title: 'R' } })).json();
      const pg = (await app.inject({ method: 'POST', url: `/api/requirements/${req.id}/pages`, payload: { title: 'P' } })).json();
      app.db.prepare("UPDATE pages SET review_status = 'ux_review' WHERE id = ?").run(pg.id);

      const builtin = await app.inject({
        method: 'POST',
        url: `/api/projects/${pid}/status-configs/rename`,
        payload: { kind: 'page', from: 'testing', to: 'qa_testing' }
      });
      assert.equal(builtin.statusCode, 400);

      const renamed = await app.inject({
        method: 'POST',
        url: `/api/projects/${pid}/status-configs/rename`,
        payload: { kind: 'page', from: 'ux_review', to: 'ux_walkthrough' }
      });
      assert.equal(renamed.statusCode, 200, renamed.body);
      assert.equal(renamed.json().migrated, 1);
      const keys = renamed.json().statusConfigs.page.map((it: { key: string }) => it.key);
      assert.ok(keys.includes('ux_walkthrough') && !keys.includes('ux_review'));
      const row = app.db.prepare('SELECT review_status FROM pages WHERE id = ?').get(pg.id) as { review_status: string };
      assert.equal(row.review_status, 'ux_walkthrough');
    } finally {
      await app.close();
    }
  });

  it('auto-registers unknown dev issue categories and exposes the vocabulary to agents', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const pid = await makeProject(app);
      const issue = await app.inject({
        method: 'POST',
        url: `/api/projects/${pid}/dev-issues`,
        payload: { title: 'agent issue', category: 'perf_regression' }
      });
      assert.equal(issue.statusCode, 201, issue.body);
      const dict = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/dictionaries` })).json().dictionaries;
      assert.ok(dict.devIssueCategories.some((c: { key: string }) => c.key === 'perf_regression'));

      // Same key again (different case) does not create a duplicate.
      await app.inject({ method: 'POST', url: `/api/projects/${pid}/dev-issues`, payload: { title: 'again', category: 'PERF_REGRESSION' } });
      const dict2 = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/dictionaries` })).json().dictionaries;
      assert.equal(dict2.devIssueCategories.filter((c: { key: string }) => c.key.toLowerCase() === 'perf_regression').length, 1);

      const { buildConfirmedDevHandoff } = await import('../src/modules/dev-collab/confirmed-handoff.js');
      const handoff = buildConfirmedDevHandoff(app.db, pid) as unknown as {
        vocabulary: Record<string, Array<{ key: string }>>;
      };
      assert.ok(handoff.vocabulary.pageStatuses.some(s => s.key === 'testing'));
      assert.ok(handoff.vocabulary.devIssueCategories.some(s => s.key === 'perf_regression'));
      assert.ok(handoff.vocabulary.priorities.some(s => s.key === 'p0'));
    } finally {
      await app.close();
    }
  });

  it('counts todo dev issues by the dictionary open flag', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const pid = await makeProject(app);
      const dict = (await app.inject({ method: 'GET', url: `/api/projects/${pid}/dictionaries` })).json().dictionaries;
      await app.inject({
        method: 'PUT',
        url: `/api/projects/${pid}/dictionaries`,
        payload: {
          devIssueStatuses: [
            ...dict.devIssueStatuses,
            { key: 'blocked', label: '阻塞', bgColor: '#fee2e2', textColor: '#991b1b', borderColor: '#fecaca', isOpen: true }
          ]
        }
      });
      const issue = (await app.inject({ method: 'POST', url: `/api/projects/${pid}/dev-issues`, payload: { title: 'blocked one' } })).json();
      await app.inject({ method: 'PATCH', url: `/api/dev-issues/${issue.issue.id}`, payload: { status: 'blocked' } });
      const todos = await app.inject({ method: 'GET', url: `/api/todos?projectId=${pid}` });
      assert.equal(todos.statusCode, 200, todos.body);
      assert.ok(todos.body.includes('blocked one'), 'custom open status shows up in todos');
    } finally {
      await app.close();
    }
  });
});
