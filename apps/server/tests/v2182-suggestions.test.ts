import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

async function call(app: FastifyInstance, method: HTTPMethods, url: string, payload?: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await app.inject({ method, url, payload, headers });
  assert.ok(res.statusCode < 300, `${method} ${url} → ${res.statusCode} ${res.body}`);
  return res;
}

// v2.18.2: the three non-blocking suggestions left after v2.18.1.
describe('v2.18.2 review suggestions', () => {
  it('the first admin and review-site tokens created while auth was off are marked and retired', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2182-open-'));
    const dbPath = join(root, 'db.sqlite');
    try {
      const open = await createApp({ dbPath, seedDemo: false, requireAuth: false, logger: false });
      await call(open, 'POST', '/api/auth/setup', { username: 'firstadmin', password: 'First-admin-pass-2182' });
      const project = (await call(open, 'POST', '/api/projects', { name: 'Open', slug: 'open' })).json();
      await call(open, 'POST', `/api/projects/${project.id}/members`, {
        username: 'member2182', displayName: '成员', role: 'pm', password: 'Member-pass-2182', scopeType: 'project'
      });
      const login = await call(open, 'POST', `/api/projects/${project.id}/review-login`, { username: 'member2182', password: 'Member-pass-2182' }, { host: 'localhost' });
      const memberCookie = login.cookies.find(c => c.name === 'suria_v2_member')!;
      const rotated = await call(open, 'POST', `/api/projects/${project.id}/review-agent-token/rotate`, {}, { cookie: `${memberCookie.name}=${memberCookie.value}` });
      const prefix = String(rotated.json().rawToken).slice(0, 18);
      await open.close();

      const closed = await createApp({ dbPath, seedDemo: false, requireAuth: true, logger: false });
      try {
        const admin = closed.db.prepare("SELECT created_auth_off FROM users WHERE username = 'firstadmin'").get() as { created_auth_off: number };
        assert.equal(admin.created_auth_off, 1);
        const token = closed.db.prepare('SELECT revoked_at FROM dev_tokens WHERE token_prefix = ?').get(prefix) as { revoked_at: string | null };
        assert.ok(token.revoked_at, 'review-site personal token minted while auth was off is revoked');
      } finally {
        await closed.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a delivery pack from a snapshot carries the confirmed text, not a newer draft', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2182-pack-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    try {
      const project = (await call(app, 'POST', '/api/projects', { name: 'Pack', slug: 'pack' })).json();
      const req = (await call(app, 'POST', `/api/projects/${project.id}/requirements`, { title: '需求' })).json();
      const url = `/api/drafts/requirement_prd/${req.id}`;
      const empty = (await call(app, 'GET', url)).json();
      await call(app, 'PUT', url, { content: '# 定稿\n\nv2182-confirmed-marker', expectedRevision: empty.revision });
      await call(app, 'POST', '/api/milestones', { entityType: 'requirement_prd', entityId: req.id, label: 'v1' });
      const current = (await call(app, 'GET', url)).json();
      await call(app, 'PUT', url, { content: '# 改稿\n\nv2182-draft-marker', expectedRevision: current.revision });
      await call(app, 'POST', `/api/projects/${project.id}/snapshots`, { versionLabel: 'V1', activate: true, acknowledgeUnconfirmed: true });
      const pack = await call(app, 'GET', `/api/projects/${project.id}/export/spec-pack?requirementId=${req.id}`);
      assert.match(pack.body, /v2182-confirmed-marker/);
      assert.doesNotMatch(pack.body, /v2182-draft-marker/);
      // The same snapshot exports the same text after the requirement is trashed; purging it is refused
      // while the release still contains it.
      await call(app, 'DELETE', `/api/requirements/${req.id}`);
      assert.equal((await app.inject({ method: 'DELETE', url: `/api/requirements/${req.id}/purge` })).statusCode, 409);
      const again = await call(app, 'GET', `/api/projects/${project.id}/export/spec-pack`);
      assert.match(again.body, /v2182-confirmed-marker/);
      assert.doesNotMatch(again.body, /v2182-draft-marker/);
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('one /mcp call records the credential as used exactly once', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2182-mcp-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    try {
      const project = (await call(app, 'POST', '/api/projects', { name: 'M', slug: 'm' })).json();
      const token = (await call(app, 'POST', `/api/projects/${project.id}/dev-tokens`, { label: 'agent', track: 'product' })).json().token as string;
      app.db.exec(`CREATE TABLE touch_count (n INTEGER); INSERT INTO touch_count VALUES (0);
        CREATE TRIGGER count_touch AFTER UPDATE OF last_used_at ON dev_tokens BEGIN UPDATE touch_count SET n = n + 1; END;`);
      await call(app, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: `Bearer ${token}` });
      const tools = await call(app, 'POST', '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_work_orders', arguments: { projectId: project.id } } }, { authorization: `Bearer ${token}` });
      assert.equal(tools.statusCode, 200);
      assert.notEqual(tools.json().result?.isError, true, tools.body.slice(0, 300));
      const n = (app.db.prepare('SELECT n FROM touch_count').get() as { n: number }).n;
      assert.equal(n, 2, 'two calls → two timestamp writes');
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
