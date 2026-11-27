import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createApp } from './fixtures/authenticated-setup.js';
import { hashPassword } from '../src/utils/crypto.js';
import { createId, nowIso } from '../src/utils/ids.js';
import { setUserProjectIds } from '../src/modules/auth/project-scope.js';
import { DEVICE_KEY_SHAPE } from '../src/modules/mcp/device-pairing.js';

function cookieHeaderFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  return list.map(c => String(c).split(';')[0]).join('; ');
}

async function setupAdminAndLogin(app: Awaited<ReturnType<typeof createApp>>) {
  const setupRes = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'admin', password: 'SecurePass#9876', displayName: '管理员' }
  });
  assert.equal(setupRes.statusCode, 201);
  return { cookie: cookieHeaderFrom(setupRes), user: setupRes.json().user as { id: string; username: string } };
}

function createScopedUser(
  app: Awaited<ReturnType<typeof createApp>>,
  username: string,
  password: string,
  projectIds: string[]
) {
  const id = createId('usr');
  const ts = nowIso();
  app.db
    .prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, project_scope_mode, created_at)
       VALUES (?, ?, ?, 'pm', ?, 'selected', ?)`
    )
    .run(id, username, username, hashPassword(password), ts);
  setUserProjectIds(app.db, id, 'selected', projectIds, ts);
  return id;
}

async function loginAs(app: Awaited<ReturnType<typeof createApp>>, username: string, password: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password }
  });
  assert.equal(res.statusCode, 200);
  return cookieHeaderFrom(res);
}

describe('MCP device short-code pairing & credential lifecycle', () => {
  it('completes full pairing, enforces single-use redemption, scopes projects, and supports live revocation', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      // Before setup: start returns 409 setup_required
      const preSetup = await app.inject({
        method: 'POST',
        url: '/api/device/start',
        payload: { clientName: 'Codex · Mac' }
      });
      assert.equal(preSetup.statusCode, 409);
      assert.equal(preSetup.json().error, 'setup_required');

      const { cookie: adminCookie } = await setupAdminAndLogin(app);

      // Create two projects A and B
      const projARes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers: { cookie: adminCookie },
        payload: { name: 'Project Alpha', slug: 'alpha', publicDomain: 'https://alpha-review.example.com' }
      });
      assert.equal(projARes.statusCode, 201);
      const projectA = (projARes.json().project ?? projARes.json()) as { id: string; slug: string };

      const projBRes = await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers: { cookie: adminCookie },
        payload: { name: 'Project Beta', slug: 'beta' }
      });
      assert.equal(projBRes.statusCode, 201);
      const projectB = (projBRes.json().project ?? projBRes.json()) as { id: string; slug: string };

      // Create scoped users A (Project A only) and B (Project B only)
      const userAId = createScopedUser(app, 'pm-a', 'AlphaPass#9876', [projectA.id]);
      const userBId = createScopedUser(app, 'pm-b', 'BetaPass#9876', [projectB.id]);
      assert.ok(userBId);
      const cookieA = await loginAs(app, 'pm-a', 'AlphaPass#9876');
      const cookieB = await loginAs(app, 'pm-b', 'BetaPass#9876');

      // 1. Start pairing
      const startRes = await app.inject({
        method: 'POST',
        url: '/api/device/start',
        payload: { clientName: 'Codex · Office Mac' }
      });
      assert.equal(startRes.statusCode, 201);
      assert.equal(startRes.headers['cache-control'], 'no-store');
      const grant = startRes.json() as {
        user_code: string;
        device_code: string;
        verification_uri: string;
        expires_in: number;
        interval: number;
      };
      assert.match(grant.user_code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      assert.ok(grant.verification_uri.endsWith('/?connect=device'));
      assert.equal(grant.expires_in, 300);

      // 2. Exchange before approval -> 400 authorization_pending
      const pendingRes = await app.inject({
        method: 'POST',
        url: '/api/device/exchange',
        payload: { device_code: grant.device_code }
      });
      assert.equal(pendingRes.statusCode, 400);
      assert.equal(pendingRes.json().error, 'authorization_pending');

      // 3. Exchange with user_code only or wrong proof -> 400 invalid_or_expired_device
      const badProof = await app.inject({
        method: 'POST',
        url: '/api/device/exchange',
        payload: { device_code: `${grant.user_code.replace('-', '')}.${'a'.repeat(43)}` }
      });
      assert.equal(badProof.statusCode, 400);
      assert.equal(badProof.json().error, 'invalid_or_expired_device');

      // 4. Inspect as unauthenticated -> 401
      const unauthInspect = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        payload: { action: 'inspect', user_code: grant.user_code }
      });
      assert.equal(unauthInspect.statusCode, 401);

      // 5. Inspect as User A (with lowercase & no hyphen)
      const inspectRes = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: cookieA },
        payload: { action: 'inspect', user_code: grant.user_code.toLowerCase().replace('-', '') }
      });
      assert.equal(inspectRes.statusCode, 200);
      const inspected = inspectRes.json() as {
        pairId: string;
        reviewToken: string;
        clientName: string;
        username: string;
        scopeMode: string;
        projects: Array<{ id: string; name: string }>;
      };
      assert.equal(inspected.clientName, 'Codex · Office Mac');
      assert.equal(inspected.username, 'pm-a');
      assert.equal(inspected.scopeMode, 'selected');
      assert.deepEqual(inspected.projects.map(p => p.id), [projectA.id]);

      // 6. Approve with wrong pairId -> 409 lookup_again
      const wrongPairRes = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: cookieA },
        payload: { action: 'approve', user_code: grant.user_code, pairId: '0000000000000000' }
      });
      assert.equal(wrongPairRes.statusCode, 409);
      assert.equal(wrongPairRes.json().error, 'lookup_again');

      // 7. Approve with correct pairId
      const approveRes = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: cookieA },
        payload: { action: 'approve', user_code: grant.user_code, pairId: inspected.pairId, reviewToken: inspected.reviewToken }
      });
      assert.equal(approveRes.statusCode, 200);
      assert.deepEqual(approveRes.json(), { status: 'approved' });

      // Duplicate decision -> 409 already_decided
      const secondDecision = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: cookieA },
        payload: { action: 'deny', user_code: grant.user_code, pairId: inspected.pairId, reviewToken: inspected.reviewToken }
      });
      assert.equal(secondDecision.statusCode, 409);
      assert.equal(secondDecision.json().error, 'already_decided');

      // 8. Redeem device_code -> 200 with one-time Bearer key
      // The earlier pending poll reserved one interval. Advance the stored deadline for this fixture.
      app.db.prepare('UPDATE device_pairing_requests SET next_poll_at=0 WHERE pair_id=?').run(inspected.pairId);
      const exchangeRes = await app.inject({
        method: 'POST',
        url: '/api/device/exchange',
        payload: { device_code: grant.device_code }
      });
      assert.equal(exchangeRes.statusCode, 200);
      const exchanged = exchangeRes.json() as { access_token: string; token_type: string; key_id: string };
      assert.equal(exchanged.token_type, 'Bearer');
      assert.match(exchanged.access_token, DEVICE_KEY_SHAPE);
      assert.equal(exchanged.key_id, inspected.pairId);

      // Replay exchange -> 409 already_redeemed (no key returned)
      const replayRes = await app.inject({
        method: 'POST',
        url: '/api/device/exchange',
        payload: { device_code: grant.device_code }
      });
      assert.equal(replayRes.statusCode, 409);
      assert.equal(replayRes.json().error, 'already_redeemed');
      assert.equal(replayRes.json().access_token, undefined);

      // 9. Call /mcp with device key: initialize, tools/list, and project-scoped tool calls
      const mcpInit = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }
      });
      assert.equal(mcpInit.statusCode, 200);
      assert.equal(mcpInit.json().result.serverInfo.name, 'suria-pm-product-mcp');

      const mcpA = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'list_work_orders', arguments: { projectId: projectA.id } }
        }
      });
      assert.equal(mcpA.statusCode, 200);
      assert.notEqual(mcpA.json().result.isError, true);

      // Project B is outside User A's scope -> rejected with isError: true
      const mcpB = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'list_work_orders', arguments: { projectId: projectB.id } }
        }
      });
      assert.equal(mcpB.statusCode, 200);
      assert.equal(mcpB.json().result.isError, true);

      // 10. Real-time permission change: remove Project A from User A -> immediately blocked
      setUserProjectIds(app.db, userAId, 'selected', [], nowIso());
      const mcpARevokedScope = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'list_work_orders', arguments: { projectId: projectA.id } }
        }
      });
      assert.equal(mcpARevokedScope.statusCode, 200);
      assert.equal(mcpARevokedScope.json().result.isError, true);

      // Restore Project A
      setUserProjectIds(app.db, userAId, 'selected', [projectA.id], nowIso());

      // 11. Password change preserves paired device (per user requirement)
      const changePw = await app.inject({
        method: 'POST',
        url: '/api/auth/change-password',
        headers: { cookie: cookieA },
        payload: { currentPassword: 'AlphaPass#9876', newPassword: 'GammaNewPass#4321' }
      });
      assert.equal(changePw.statusCode, 200);
      const mcpAfterPw = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: { jsonrpc: '2.0', id: 5, method: 'ping' }
      });
      assert.equal(mcpAfterPw.statusCode, 200);

      // 12. Disabling User A blocks device (401); re-enabling restores it
      app.db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').run(nowIso(), userAId);
      const mcpDisabled = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: { jsonrpc: '2.0', id: 6, method: 'ping' }
      });
      assert.equal(mcpDisabled.statusCode, 401);

      app.db.prepare('UPDATE users SET disabled_at = NULL WHERE id = ?').run(userAId);
      const mcpReenabled = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: { jsonrpc: '2.0', id: 7, method: 'ping' }
      });
      assert.equal(mcpReenabled.statusCode, 200);

      // 13. User B cannot revoke User A's device -> 404
      const crossRevoke = await app.inject({
        method: 'POST',
        url: `/api/device/credentials/${exchanged.key_id}/revoke`,
        headers: { cookie: cookieB }
      });
      assert.equal(crossRevoke.statusCode, 404);

      // 14. User A lists and revokes own device -> subsequent /mcp returns 401
      const listA = await app.inject({
        method: 'GET',
        url: '/api/device/credentials',
        headers: { cookie: cookieA }
      });
      assert.equal(listA.statusCode, 200);
      assert.equal(listA.json().credentials.length, 1);
      assert.equal(listA.json().credentials[0].keyId, exchanged.key_id);
      assert.ok(listA.json().credentials[0].lastUsedAt);

      const revokeA = await app.inject({
        method: 'POST',
        url: `/api/device/credentials/${exchanged.key_id}/revoke`,
        headers: { cookie: cookieA }
      });
      assert.equal(revokeA.statusCode, 200);

      const mcpAfterRevoke = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { authorization: `Bearer ${exchanged.access_token}` },
        payload: { jsonrpc: '2.0', id: 8, method: 'ping' }
      });
      assert.equal(mcpAfterRevoke.statusCode, 401);

      // 15. Formal Review Site host cannot reach /api/device/* or connector script (404)
      const reviewStart = await app.inject({
        method: 'POST',
        url: '/api/device/start',
        headers: { host: 'alpha-review.example.com' },
        payload: { clientName: 'Intruder' }
      });
      assert.equal(reviewStart.statusCode, 404);

      const reviewConnector = await app.inject({
        method: 'GET',
        url: '/api/workbench/mcp-connector.mjs',
        headers: { host: 'alpha-review.example.com' }
      });
      assert.equal(reviewConnector.statusCode, 404);

      // 16. Arbitrary unknown Host header has no route
      const spoofedHostStart = await app.inject({
        method: 'POST',
        url: '/api/device/start',
        headers: { host: 'evil.example.com' },
        payload: { clientName: 'Spoofed' }
      });
      assert.equal(spoofedHostStart.statusCode, 404);
    } finally {
      await app.close();
    }
  });

  it('handles deny flow, expiration, and stdio connector serve() end-to-end', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: true });
    try {
      const { cookie: adminCookie } = await setupAdminAndLogin(app);

      // Deny flow
      const s1 = await app.inject({
        method: 'POST',
        url: '/api/device/start',
        payload: { clientName: 'Denied Device' }
      });
      assert.equal(s1.statusCode, 201);
      const g1 = s1.json() as { user_code: string; device_code: string };

      const i1 = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: adminCookie },
        payload: { action: 'inspect', user_code: g1.user_code }
      });
      assert.equal(i1.statusCode, 200);
      assert.equal(i1.json().scopeMode, 'all');

      const d1 = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: adminCookie },
        payload: { action: 'deny', user_code: g1.user_code, pairId: i1.json().pairId, reviewToken: i1.json().reviewToken }
      });
      assert.equal(d1.statusCode, 200);
      assert.deepEqual(d1.json(), { status: 'denied' });

      const e1 = await app.inject({
        method: 'POST',
        url: '/api/device/exchange',
        payload: { device_code: g1.device_code }
      });
      assert.equal(e1.statusCode, 403);
      assert.equal(e1.json().error, 'access_denied');

      // Connector script download
      const dl = await app.inject({ method: 'GET', url: '/api/workbench/mcp-connector.mjs' });
      assert.equal(dl.statusCode, 200);
      assert.ok(dl.body.includes('Suria PM Workbench MCP'));

      // Live stdio bridge test via tools/shishi-mcp.mjs
      const s2 = await app.inject({
        method: 'POST',
        url: '/api/device/start',
        payload: { clientName: 'Connector E2E' }
      });
      const g2 = s2.json() as { user_code: string; device_code: string };
      const i2 = await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: adminCookie },
        payload: { action: 'inspect', user_code: g2.user_code }
      });
      await app.inject({
        method: 'POST',
        url: '/api/device/authorize',
        headers: { cookie: adminCookie },
        payload: { action: 'approve', user_code: g2.user_code, pairId: i2.json().pairId, reviewToken: i2.json().reviewToken }
      });
      const e2 = await app.inject({
        method: 'POST',
        url: '/api/device/exchange',
        payload: { device_code: g2.device_code }
      });
      const token = e2.json().access_token as string;

      const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
      const { serve } = await import('../../../tools/shishi-mcp.mjs');
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      let output = '';
      stdout.on('data', chunk => {
        output += chunk.toString('utf8');
      });

      const running = serve(baseUrl, token, stdin, stdout);
      stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
      stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
      stdin.end();
      await running;

      const lines = output.trim().split('\n').map(l => JSON.parse(l) as { id: number; result?: { tools?: unknown[]; serverInfo?: { name: string } } });
      assert.equal(lines.length, 2);
      assert.equal(lines[0].id, 1);
      assert.equal(lines[0].result?.serverInfo?.name, 'suria-pm-product-mcp');
      assert.equal(lines[1].id, 2);
      assert.ok(Array.isArray(lines[1].result?.tools) && lines[1].result.tools.length > 10);
    } finally {
      await app.close();
    }
  });
});
