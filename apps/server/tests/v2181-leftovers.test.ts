import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';

// v2.18.1: the four items left over after the v2.18.0 release review.
describe('v2.18.1 leftovers', () => {
  it('a delivery pack built from a snapshot leaves out requirements that were not confirmed at release', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2181-pack-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    try {
      const post = async (url: string, payload: Record<string, unknown>) => {
        const res = await app.inject({ method: 'POST', url, payload });
        assert.ok(res.statusCode < 300, `${url} → ${res.statusCode} ${res.body}`);
        return res.json();
      };
      const project = await post('/api/projects', { name: 'Pack', slug: 'pack' });
      const req = await post(`/api/projects/${project.id}/requirements`, {
        title: '未定稿', initialPrdMarkdown: '# 草稿\n\n草稿正文 v2181-draft-marker'
      });
      await post(`/api/projects/${project.id}/snapshots`, { versionLabel: 'V1', activate: true, acknowledgeUnconfirmed: true });
      const res = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/export/spec-pack?requirementId=${req.id}` });
      assert.equal(res.statusCode, 200, res.body);
      assert.doesNotMatch(res.body, /v2181-draft-marker/);
      assert.match(res.body, /需求数：0/);
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('credentials minted while auth was off are retired when auth is turned on; accounts are flagged', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2181-open-'));
    const dbPath = join(root, 'db.sqlite');
    try {
      const open = await createApp({ dbPath, seedDemo: false, requireAuth: false, logger: false });
      const project = (await open.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Open', slug: 'open' } })).json();
      const created = await open.inject({
        method: 'POST', url: '/api/workbench-users',
        payload: { username: 'openpm', password: 'Open-mode-pass-2181', role: 'pm' }
      });
      assert.equal(created.statusCode, 201, created.body);
      assert.equal(created.json().user.createdWhileAuthOff, true);
      const login = await open.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'openpm', password: 'Open-mode-pass-2181' } });
      const cookie = login.cookies.find(c => c.name === 'suria_v2_session')!;
      const token = await open.inject({
        method: 'POST', url: `/api/projects/${project.id}/dev-tokens`,
        payload: { label: '开放期间', track: 'product' }, headers: { cookie: `${cookie.name}=${cookie.value}` }
      });
      assert.equal(token.statusCode, 201, token.body);
      const tokenId = token.json().item.id as string;
      const userId = created.json().user.id as string;
      open.db.prepare(`INSERT INTO device_credentials (key_id, owner_id, source, name, token_hash, display_prefix, created_at, issued_auth_off)
        VALUES ('dev-open', ?, 'device', '开放期间设备', 'hash-open', 'spk_dev', 'now', 1)`).run(userId);
      await open.close();

      const closed = await createApp({ dbPath, seedDemo: false, requireAuth: true, logger: false });
      try {
        const tok = closed.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(tokenId) as { revoked_at: string | null };
        assert.ok(tok.revoked_at, 'token minted while open is revoked');
        const dev = closed.db.prepare("SELECT revoked_at FROM device_credentials WHERE key_id = 'dev-open'").get() as { revoked_at: string | null };
        assert.ok(dev.revoked_at, 'device credential minted while open is revoked');
        const user = closed.db.prepare('SELECT created_auth_off FROM users WHERE id = ?').get(userId) as { created_auth_off: number };
        assert.equal(user.created_auth_off, 1);
      } finally {
        await closed.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('/mcp turns away an unauthenticated caller before reading a large body', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2181-mcp-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, requireAuth: true, logger: false });
    try {
      const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(20 * 1024 * 1024) } });
      const res = await app.inject({ method: 'POST', url: '/mcp', headers: { 'content-type': 'application/json' }, payload: big });
      assert.equal(res.statusCode, 401, res.body.slice(0, 200));
      assert.equal(res.json().error.code, -32001);
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('project tokens issued before issuers were recorded are flagged in the token list', async () => {
    const root = mkdtempSync(join(tmpdir(), 'suria-v2181-legacy-'));
    const app = await createApp({ dbPath: join(root, 'db.sqlite'), seedDemo: false, logger: false });
    try {
      const project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'L', slug: 'l' } })).json();
      app.db.prepare(`INSERT INTO dev_tokens (id, project_id, label, track, token_hash, token_prefix, created_at)
        VALUES ('legacy', ?, '旧令牌', 'product', 'legacy-hash', 'suria_dev_legacy', 'now')`).run(project.id);
      app.db.prepare(`INSERT INTO dev_tokens (id, project_id, label, track, token_hash, token_prefix, created_at, issued_by_user_id, issued_by_role)
        VALUES ('modern', ?, '新令牌', 'product', 'modern-hash', 'suria_dev_modern', 'now', 'u1', 'pm')`).run(project.id);
      const list = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/dev-tokens` })).json().tokens as Array<{ id: string; issuerUnknown: boolean }>;
      assert.equal(list.find(t => t.id === 'legacy')?.issuerUnknown, true);
      assert.equal(list.find(t => t.id === 'modern')?.issuerUnknown, false);
    } finally {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
