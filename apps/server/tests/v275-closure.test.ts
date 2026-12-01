import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { createSessionCookieForUser, SESSION_COOKIE_NAME } from '../src/modules/auth/workbench-session.js';
import { hashPassword } from '../src/utils/crypto.js';
import { collectStartupWarnings } from '../src/config/startup-checks.js';
import { runSchemaMigrations } from '../src/db/migrations.js';

const HOST = 'v275.example.test';

function firstCookie(raw: string | string[] | undefined): string {
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
}

async function makeProject(app: FastifyInstance, slug = 'v275', domain: string | null = HOST) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: slug, slug, publicDomain: domain }
  });
  assert.equal(res.statusCode, 201, res.body);
  const projectId = res.json().id as string;
  const req = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/requirements`,
    payload: { title: '需求' }
  });
  const page = await app.inject({
    method: 'POST',
    url: `/api/requirements/${req.json().id}/pages`,
    payload: { title: '页面' }
  });
  return { projectId, reqId: req.json().id as string, pageId: page.json().id as string };
}

async function addMember(app: FastifyInstance, projectId: string, username: string, role: string) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/members`,
    payload: { scopeType: 'project', username, displayName: username, role, password: 'Password123!' }
  });
  assert.equal(res.statusCode, 201, res.body);
  const login = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/review-login`,
    headers: { host: HOST },
    payload: { username, password: 'Password123!' }
  });
  assert.equal(login.statusCode, 200, login.body);
  return firstCookie(login.headers['set-cookie']);
}

describe('v2.7.5 closure: route policy, host cache, proxy trust', () => {
  it('scopes review-site routes to the host project, including page lineage', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const own = await makeProject(app, 'v275-own');
      const other = await makeProject(app, 'v275-other', 'other.example.test');
      const ownData = await app.inject({ method: 'GET', url: `/api/projects/${own.projectId}/review-data`, headers: { host: HOST } });
      assert.equal(ownData.statusCode, 200);
      const foreign = await app.inject({ method: 'GET', url: `/api/projects/${other.projectId}/review-data`, headers: { host: HOST } });
      assert.equal(foreign.statusCode, 404);
      const foreignLineage = await app.inject({ method: 'GET', url: `/api/pages/${other.pageId}/lineage`, headers: { host: HOST } });
      assert.equal(foreignLineage.statusCode, 404, 'lineage of another project must stay hidden');
      const workbenchApi = await app.inject({ method: 'GET', url: '/api/projects', headers: { host: HOST } });
      assert.equal(workbenchApi.statusCode, 404);
      const mcp = await app.inject({ method: 'POST', url: '/mcp', headers: { host: HOST }, payload: {} });
      assert.equal(mcp.statusCode, 404);
    } finally {
      await app.close();
    }
  });

  it('picks up a changed public domain immediately (revision-invalidated host map)', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId } = await makeProject(app, 'v275-dom');
      assert.equal((await app.inject({ method: 'GET', url: '/api/projects', headers: { host: HOST } })).statusCode, 404);
      const patch = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, payload: { publicDomain: 'moved.example.test' } });
      assert.equal(patch.statusCode, 200, patch.body);
      assert.equal((await app.inject({ method: 'GET', url: '/api/projects', headers: { host: HOST } })).statusCode, 200);
      assert.equal(
        (await app.inject({ method: 'GET', url: '/api/projects', headers: { host: 'moved.example.test' } })).statusCode,
        404
      );
    } finally {
      await app.close();
    }
  });

  it('ignores X-Forwarded-Host from untrusted peers so the review guard cannot be bypassed', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      await makeProject(app, 'v275-xfh');
      const spoofed = await app.inject({
        method: 'GET',
        url: '/api/projects',
        remoteAddress: '203.0.113.9',
        headers: { host: HOST, 'x-forwarded-host': 'workbench.local' }
      });
      assert.equal(spoofed.statusCode, 404, 'public client must not override the host');
      const viaProxy = await app.inject({
        method: 'GET',
        url: '/api/projects',
        remoteAddress: '127.0.0.1',
        headers: { host: 'internal:3200', 'x-forwarded-host': HOST }
      });
      assert.equal(viaProxy.statusCode, 404, 'trusted local proxy forwards the review host');
    } finally {
      await app.close();
    }
  });

  it('enforces workbench roles on configuration endpoints and throttles login', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'Suria-Test-2026' } });
      const admin = firstCookie(setup.headers['set-cookie']);
      const proj = await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers: { cookie: admin },
        payload: { name: 'roles', slug: 'v275-roles' }
      });
      const projectId = proj.json().id as string;

      app.db
        .prepare(`INSERT INTO users (id, username, display_name, role, password_hash, created_at) VALUES ('usr_designer', 'des', 'des', 'designer', ?, ?)`)
        .run(hashPassword('Suria-Test-2026'), new Date().toISOString());
      const designer = `${SESSION_COOKIE_NAME}=${createSessionCookieForUser(app.db, 'usr_designer')}`;

      const cfg = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-configs`, headers: { cookie: designer } });
      assert.equal(cfg.statusCode, 200, 'reading config stays open to every workbench user');
      const put = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/status-configs`,
        headers: { cookie: designer },
        payload: { page: cfg.json().statusConfigs.page }
      });
      assert.equal(put.statusCode, 403);
      const adminPut = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/status-configs`,
        headers: { cookie: admin },
        payload: { page: cfg.json().statusConfigs.page }
      });
      assert.equal(adminPut.statusCode, 200, adminPut.body);

      for (let i = 0; i < 10; i += 1) {
        const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'wrong-pass' } });
        assert.equal(bad.statusCode, 401);
      }
      const locked = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'Suria-Test-2026' } });
      assert.equal(locked.statusCode, 429);
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.5 closure: status & dictionary loops', () => {
  it('restricts a status to its allowedRoles on the review site', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId, pageId } = await makeProject(app, 'v275-roles-st');
      const cfg = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-configs` })).json().statusConfigs;
      const page = cfg.page.map((it: Record<string, unknown>) => (it.key === 'testing' ? { ...it, allowedRoles: ['qa'] } : it));
      const put = await app.inject({ method: 'PUT', url: `/api/projects/${projectId}/status-configs`, payload: { page } });
      assert.equal(put.statusCode, 200, put.body);
      assert.deepEqual(put.json().statusConfigs.page.find((it: { key: string }) => it.key === 'testing').allowedRoles, ['qa']);

      const fe = await addMember(app, projectId, 'fe', 'frontend');
      const qa = await addMember(app, projectId, 'qa', 'qa');
      const feTry = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: HOST, cookie: fe },
        payload: { kind: 'page', id: pageId, status: 'testing' }
      });
      assert.equal(feTry.statusCode, 403, feTry.body);
      const qaTry = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: HOST, cookie: qa },
        payload: { kind: 'page', id: pageId, status: 'testing' }
      });
      assert.equal(qaTry.statusCode, 200, qaTry.body);
    } finally {
      await app.close();
    }
  });

  it('reports status usage and migrates entities off a retired status atomically', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId, pageId } = await makeProject(app, 'v275-migrate');
      app.db.prepare("UPDATE pages SET review_status = 'queued' WHERE id = ?").run(pageId);
      const cfg = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-configs` })).json().statusConfigs;
      const page = cfg.page.map((it: Record<string, unknown>) => (it.key === 'queued' ? { ...it, enabled: false } : it));
      await app.inject({ method: 'PUT', url: `/api/projects/${projectId}/status-configs`, payload: { page } });

      const usage = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-configs/usage` })).json().usage;
      const queued = usage.page.find((u: { key: string }) => u.key === 'queued');
      assert.deepEqual(queued, { key: 'queued', count: 1, configured: true, enabled: false });

      const badTarget = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/status-configs/migrate`,
        payload: { kind: 'page', from: 'queued', to: 'queued' }
      });
      assert.equal(badTarget.statusCode, 400);
      const mig = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/status-configs/migrate`,
        payload: { kind: 'page', from: 'queued', to: 'testing' }
      });
      assert.equal(mig.statusCode, 200, mig.body);
      assert.equal(mig.json().migrated, 1);
      const row = app.db.prepare('SELECT review_status FROM pages WHERE id = ?').get(pageId) as { review_status: string };
      assert.equal(row.review_status, 'testing');
    } finally {
      await app.close();
    }
  });

  it('validates priority and page change role against the project dictionary on both PATCH routes', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId, reqId, pageId } = await makeProject(app, 'v275-prio');
      for (const url of [`/api/requirements/${reqId}`, `/api/projects/${projectId}/requirements/${reqId}`]) {
        const bad = await app.inject({ method: 'PATCH', url, payload: { priority: 'p9' } });
        assert.equal(bad.statusCode, 400, `${url}: ${bad.body}`);
      }
      const dicts = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/dictionaries` })).json().dictionaries;
      await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/dictionaries`,
        payload: {
          priorities: [...dicts.priorities, { key: 'p9', label: '远期', bgColor: '#fff', textColor: '#000', borderColor: '#ccc' }]
        }
      });
      const ok = await app.inject({ method: 'PATCH', url: `/api/requirements/${reqId}`, payload: { priority: 'p9' } });
      assert.equal(ok.statusCode, 200, ok.body);
      assert.equal(ok.json().priority, 'p9');

      const badRole = await app.inject({ method: 'PATCH', url: `/api/pages/${pageId}`, payload: { changeRole: 'nonsense' } });
      assert.equal(badRole.statusCode, 400, badRole.body);
      const goodRole = await app.inject({ method: 'PATCH', url: `/api/pages/${pageId}`, payload: { changeRole: 'context' } });
      assert.equal(goodRole.statusCode, 200, goodRole.body);
    } finally {
      await app.close();
    }
  });

  it('drives dev issue statuses and open counts from the dictionary and normalises role flags', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId } = await makeProject(app, 'v275-issues', null);
      const dicts = (await app.inject({ method: 'GET', url: `/api/projects/${projectId}/dictionaries` })).json().dictionaries;
      const saved = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/dictionaries`,
        payload: {
          devIssueStatuses: [
            ...dicts.devIssueStatuses,
            { key: 'blocked', label: '阻塞', bgColor: '#fee2e2', textColor: '#991b1b', borderColor: 'red;}<x' }
          ],
          memberRoles: dicts.memberRoles.map((r: Record<string, unknown>) =>
            r.key === 'pm' ? { ...r, canEditSpec: 'false' } : r
          )
        }
      });
      assert.equal(saved.statusCode, 200, saved.body);
      const out = saved.json().dictionaries;
      const blocked = out.devIssueStatuses.find((s: { key: string }) => s.key === 'blocked');
      assert.equal(blocked.isOpen, true);
      assert.equal(blocked.borderColor, '#cbd5e1', 'unsafe colour replaced');
      assert.equal(out.devIssueStatuses.find((s: { key: string }) => s.key === 'closed').isOpen, false);
      assert.equal(out.memberRoles.find((r: { key: string }) => r.key === 'pm').canEditSpec, false);

      const issue = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/dev-issues`, payload: { title: '联调阻塞' } });
      assert.equal(issue.statusCode, 201, issue.body);
      const issueId = issue.json().issue.id as string;
      const bogus = await app.inject({ method: 'PATCH', url: `/api/dev-issues/${issueId}`, payload: { status: 'bogus' } });
      assert.equal(bogus.statusCode, 400);
      const toBlocked = await app.inject({ method: 'PATCH', url: `/api/dev-issues/${issueId}`, payload: { status: 'blocked' } });
      assert.equal(toBlocked.statusCode, 200, toBlocked.body);

      const summary = await app.inject({ method: 'GET', url: `/api/projects/${projectId}` });
      assert.equal(summary.json().openIssueCount, 1, 'custom open status counts as unresolved');
      await app.inject({ method: 'PATCH', url: `/api/dev-issues/${issueId}`, payload: { status: 'closed' } });
      assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${projectId}` })).json().openIssueCount, 0);
    } finally {
      await app.close();
    }
  });
});

describe('v2.7.5 closure: ops', () => {
  it('replays migration receipts across builds and completes a partial intake migration without losing history', async (t) => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    t.after(() => app.close());
    const { projectId, reqId } = await makeProject(app, 'replay');
    const db = app.db;
    db.prepare(`INSERT INTO project_intake (id,project_id,owner,source,quote,created_at,create_intent)
      VALUES ('entry',?,'owner','interview','handover','2026-11-30','follow up')`).run(projectId);

    // A startup interrupted between adding the column and creating the history table.
    db.exec(`DROP TABLE project_intake_recoveries;
      DELETE FROM schema_migrations WHERE version='202612_project_intake_history'`);
    runSchemaMigrations(db);
    db.prepare(`INSERT INTO project_intake_recoveries
      (entry_id,kind,target,audience,previous_action,restored_by,restored_at)
      VALUES ('entry','requirement',?,'team','attach','owner','2026-11-30')`).run(reqId);

    // A different build can produce different function checksums for the same schema.
    db.exec('UPDATE schema_migrations SET checksum=NULL');
    runSchemaMigrations(db);
    runSchemaMigrations(db);
    assert.equal(db.prepare("SELECT create_intent FROM project_intake WHERE id='entry'").get()?.create_intent, 'follow up');
    assert.deepEqual(db.prepare("SELECT target FROM project_intake_recoveries WHERE entry_id='entry'").all().map(r => r.target), [reqId]);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  });

  it('records migration checksums so unchanged steps are skipped on the next boot', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const rows = app.db.prepare('SELECT version, checksum FROM schema_migrations').all() as Array<{ checksum: string | null }>;
      assert.ok(rows.length > 0);
      assert.ok(rows.every(r => typeof r.checksum === 'string' && r.checksum.length === 16));
    } finally {
      await app.close();
    }
  });

  it('flags insecure production configuration at startup', () => {
    const warnings = collectStartupWarnings({ NODE_ENV: 'production', SURIA_V2_AUTH: '0' });
    assert.equal(warnings.filter(w => w.level === 'error').length, 2);
    assert.deepEqual(collectStartupWarnings({ SURIA_V2_AUTH: '1', SURIA_V2_SECRET: 'x'.repeat(32) }), []);
  });
});
