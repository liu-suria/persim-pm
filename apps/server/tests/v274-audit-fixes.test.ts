import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

function firstCookie(raw: string | string[] | undefined): string {
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
}

async function setupProject(app: FastifyInstance, adminCookie?: string) {
  const headers = adminCookie ? { cookie: adminCookie } : {};
  const projRes = await app.inject({
    method: 'POST',
    url: '/api/projects',
    headers,
    payload: { name: 'v274审计', slug: 'v274-audit', publicDomain: 'v274.example.test' }
  });
  assert.equal(projRes.statusCode, 201, projRes.body);
  const projectId = projRes.json().id as string;
  const reqA = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/requirements`,
    headers,
    payload: { title: '需求A' }
  });
  const reqB = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/requirements`,
    headers,
    payload: { title: '需求B' }
  });
  const pageA = await app.inject({
    method: 'POST',
    url: `/api/requirements/${reqA.json().id}/pages`,
    headers,
    payload: { title: '页面A' }
  });
  const pageB = await app.inject({
    method: 'POST',
    url: `/api/requirements/${reqB.json().id}/pages`,
    headers,
    payload: { title: '页面B' }
  });
  return {
    projectId,
    reqAId: reqA.json().id as string,
    reqBId: reqB.json().id as string,
    pageAId: pageA.json().id as string,
    pageBId: pageB.json().id as string,
    pageA: pageA.json(),
    headers
  };
}

async function memberLogin(app: FastifyInstance, projectId: string, username: string) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/review-login`,
    headers: { host: 'v274.example.test' },
    payload: { username, password: 'Password123!' }
  });
  assert.equal(res.statusCode, 200, res.body);
  return firstCookie(res.headers['set-cookie']);
}

describe('v2.7.4 audit fixes', () => {
  it('applies the configured default page/requirement status and rejects disabled statuses', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: '默认状态', slug: 'v274-default', publicDomain: 'v274.example.test' }
      });
      const projectId = projRes.json().id as string;
      const cfg = (
        await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-configs` })
      ).json().statusConfigs;
      const page = cfg.page.map((it: Record<string, unknown>) => ({
        ...it,
        isDefault: it.key === 'designing',
        enabled: it.key !== 'queued'
      }));
      const put = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/status-configs`,
        payload: { page }
      });
      assert.equal(put.statusCode, 200, put.body);

      const req = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '需求' }
      });
      const pg = await app.inject({
        method: 'POST',
        url: `/api/requirements/${req.json().id}/pages`,
        payload: { title: '新页面' }
      });
      assert.equal(pg.statusCode, 201);
      const rd = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/review-data` });
      const created = rd.json().pages.find((p: { id: string }) => p.id === pg.json().id);
      assert.equal(created.reviewStatus, 'designing');

      // A disabled built-in status can no longer be set
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: { scopeType: 'project', username: 'adm', displayName: '管理员', role: 'admin', password: 'Password123!' }
      });
      const adm = await memberLogin(app, projectId, 'adm');
      const disabled = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v274.example.test', cookie: adm },
        payload: { kind: 'page', id: pg.json().id, status: 'queued' }
      });
      assert.equal(disabled.statusCode, 400);
      const enabled = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v274.example.test', cookie: adm },
        payload: { kind: 'page', id: pg.json().id, status: 'testing' }
      });
      assert.equal(enabled.statusCode, 200, enabled.body);
    } finally {
      await app.close();
    }
  });

  it('invalidates the review-data ETag when an endpoint viewport changes', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId } = await setupProject(app);
      const ep = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints`,
        payload: { name: '用户端', code: 'app', kind: 'mobile' }
      });
      assert.equal(ep.statusCode, 201, ep.body);
      const before = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/review-data` });
      const etag = String(before.headers.etag);
      const patch = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/endpoints/${ep.json().id}`,
        payload: { viewportWidth: 414, viewportHeight: 896, deviceFrame: 'phone' }
      });
      assert.equal(patch.statusCode, 200);
      const after = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-data`,
        headers: { 'if-none-match': etag }
      });
      assert.equal(after.statusCode, 200, 'stale 304 after viewport change');
    } finally {
      await app.close();
    }
  });

  it('gates review-site spec edits on DB role permissions + requirement scope, also under PERSIM_AUTH', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'admin', password: 'Suria-Test-2026' }
      });
      const admin = firstCookie(setup.headers['set-cookie']);
      const { projectId, reqAId, pageAId, pageBId, headers } = await setupProject(app, admin);

      const scoped = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        headers,
        payload: {
          username: 'pm_scoped',
          displayName: '范围PM',
          role: 'pm',
          password: 'Password123!',
          scopeType: 'requirement',
          scopeIds: [reqAId]
        }
      });
      assert.equal(scoped.statusCode, 201, scoped.body);
      const pmCookie = await memberLogin(app, projectId, 'pm_scoped');

      const ok = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-pages/${pageAId}/spec`,
        headers: { host: 'v274.example.test', cookie: pmCookie },
        payload: { specMd: '范围内修改' }
      });
      assert.equal(ok.statusCode, 200, `in-scope edit must pass the auth hook: ${ok.body}`);

      const outOfScope = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-pages/${pageBId}/spec`,
        headers: { host: 'v274.example.test', cookie: pmCookie },
        payload: { specMd: '越权修改' }
      });
      assert.equal(outOfScope.statusCode, 403);

      // Downgrade in DB: the still-valid cookie (role=pm) must not keep edit rights
      const memberId = scoped.json().id ?? scoped.json().member?.id;
      const downgrade = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/members/${memberId}`,
        headers,
        payload: { role: 'customer' }
      });
      assert.equal(downgrade.statusCode, 200, downgrade.body);
      const stale = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}/review-pages/${pageAId}/spec`,
        headers: { host: 'v274.example.test', cookie: pmCookie },
        payload: { specMd: '降级后修改' }
      });
      assert.equal(stale.statusCode, 403);
    } finally {
      await app.close();
    }
  });

  it('revokes other workbench sessions on password change', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'admin', password: 'Suria-Test-2026' }
      });
      const deviceA = firstCookie(setup.headers['set-cookie']);
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'Suria-Test-2026' }
      });
      const deviceB = firstCookie(login.headers['set-cookie']);
      const change = await app.inject({
        method: 'POST',
        url: '/api/auth/change-password',
        headers: { cookie: deviceA },
        payload: { currentPassword: 'Suria-Test-2026', newPassword: 'newPassword456' }
      });
      assert.equal(change.statusCode, 200);
      const meA = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: deviceA } });
      const meB = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: deviceB } });
      assert.equal(meA.json().authenticated, true);
      assert.equal(meB.json().authenticated, false);
    } finally {
      await app.close();
    }
  });

  it('uses project-configured labels in status-change notifications and dedupes dictionary keys', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const { projectId, pageAId } = await setupProject(app);
      const cfg = (
        await app.inject({ method: 'GET', url: `/api/projects/${projectId}/status-configs` })
      ).json().statusConfigs;
      const page = cfg.page.map((it: Record<string, unknown>) =>
        it.key === 'in_progress' ? { ...it, label: '研发进行时' } : it
      );
      await app.inject({ method: 'PUT', url: `/api/projects/${projectId}/status-configs`, payload: { page } });
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        payload: { scopeType: 'project', username: 'adm', displayName: '管理员', role: 'admin', password: 'Password123!' }
      });
      const recipient = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/members`,
        payload: { scopeType: 'project', username: 'status_qa', role: 'qa', password: 'Password123!' } });
      assert.equal(recipient.statusCode, 201, recipient.body);
      const adm = await memberLogin(app, projectId, 'adm');
      const upd = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-status`,
        headers: { host: 'v274.example.test', cookie: adm },
        payload: { kind: 'page', id: pageAId, status: 'in_progress' }
      });
      assert.equal(upd.statusCode, 200, upd.body);
      const ntf = await app.inject({ method: 'GET', url: '/api/notifications' });
      assert.equal(ntf.statusCode, 200, ntf.body);
      const titles = JSON.stringify(ntf.json());
      assert.ok(titles.includes('页面状态变更') || titles.includes('页面状态更新'), titles);
      assert.ok(titles.includes('研发进行时'), titles);

      const dict = await app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/dictionaries`,
        payload: {
          priorities: [
            { key: 'p0', label: 'P0' },
            { key: 'P0', label: '重复' },
            { key: ' p9 ', label: ' 自定义 ' }
          ]
        }
      });
      assert.equal(dict.statusCode, 200);
      const keys = dict.json().dictionaries.priorities.map((p: { key: string }) => p.key);
      assert.deepEqual(keys, ['p0', 'p9']);
    } finally {
      await app.close();
    }
  });
});
