import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { MEMBER_COOKIE_NAME } from '../src/modules/project-config/config-shared.js';

function extractCookiePair(setCookieHeader: string | string[] | undefined, cookieName: string): string | null {
  if (!setCookieHeader) return null;
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of list) {
    const firstPart = raw.split(';')[0]?.trim();
    if (firstPart && firstPart.startsWith(`${cookieName}=`)) {
      return firstPart;
    }
  }
  return null;
}

describe('Suria PM v2.0.2 Feature Parity Backend', () => {
  let tempDir: string;
  let app: FastifyInstance;
  let projectId: string;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v2-parity-test-'));
    const dbPath = join(tempDir, 'suria-parity.db');
    app = await createApp({ dbPath, seedDemo: true, logger: false });

    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: '配置中心测试项目', company: 'Suria Labs', brandColor: '#2563EB' }
    });
    assert.equal(projRes.statusCode, 201);
    projectId = projRes.json().id;
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: Project members CRUD, never leaks password_hash, and review-login works (including under requireAuth)', async () => {
    // Create member
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/members`,
      payload: {
        scopeType: 'project',
        username: 'client_alice',
        displayName: '客户张总',
        role: 'customer',
        password: 'SecretPassword!2026',
        canViewPrd: true,
        canDownloadPrd: false
      }
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json().member;
    assert.equal(created.username, 'client_alice');
    assert.equal(created.displayName, '客户张总');
    assert.equal(created.role, 'customer');
    assert.equal(created.canViewPrd, true);
    assert.equal(created.canDownloadPrd, false);
    assert.equal(created.enabled, true);
    assert.equal('password_hash' in created, false);
    assert.equal('passwordHash' in created, false);

    // Duplicate username rejected with 409
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/members`,
      payload: { scopeType: 'project', username: 'client_alice', password: 'AnotherPassword123' }
    });
    assert.equal(dupRes.statusCode, 409);

    // List members never leaks password_hash
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/members`
    });
    assert.equal(listRes.statusCode, 200);
    const members = listRes.json().members;
    assert.equal(members.length, 1);
    assert.equal('password_hash' in members[0], false);
    assert.equal(JSON.stringify(members).includes('scrypt$'), false);

    // Verify DB actually stored scrypt$ hash
    const dbRow = app.db
      .prepare('SELECT password_hash FROM project_members WHERE id = ?')
      .get(created.id) as { password_hash: string };
    assert.ok(dbRow.password_hash.startsWith('scrypt$'));

    // Review login with wrong password -> 401
    const badLogin = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-login`,
      payload: { username: 'client_alice', password: 'wrong-password' }
    });
    assert.equal(badLogin.statusCode, 401);

    // Review login with valid credentials -> 200 + signed HttpOnly cookie
    const loginRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-login`,
      payload: { username: 'client_alice', password: 'SecretPassword!2026' }
    });
    assert.equal(loginRes.statusCode, 200);
    const loginBody = loginRes.json();
    assert.equal(loginBody.ok, true);
    assert.equal(loginBody.member.username, 'client_alice');
    assert.equal('password_hash' in loginBody.member, false);
    const memberCookie = extractCookiePair(loginRes.headers['set-cookie'], MEMBER_COOKIE_NAME);
    assert.ok(memberCookie, 'review-login must set suria_v2_member cookie');

    // PATCH member: update permissions, password, and disable
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/members/${created.id}`,
      payload: {
        displayName: '客户张总(VIP)',
        role: 'pm',
        canDownloadPrd: true,
        password: 'NewPassword#2026',
        enabled: false
      }
    });
    assert.equal(patchRes.statusCode, 200);
    const patched = patchRes.json().member;
    assert.equal(patched.displayName, '客户张总(VIP)');
    assert.equal(patched.role, 'pm');
    assert.equal(patched.canDownloadPrd, true);
    assert.equal(patched.enabled, false);

    // Disabled member cannot login
    const disabledLogin = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-login`,
      payload: { username: 'client_alice', password: 'NewPassword#2026' }
    });
    assert.equal(disabledLogin.statusCode, 401);

    // Re-enable and verify new password works under requireAuth: true
    await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/members/${created.id}`,
      payload: { enabled: true }
    });

    const authDir = mkdtempSync(join(tmpdir(), 'suria-v2-parity-auth-'));
    const authApp = await createApp({
      dbPath: join(authDir, 'auth.db'),
      seedDemo: true,
      requireAuth: true
    });
    try {
      // Unauthenticated protected route returns 401
      const unauthProj = await authApp.inject({ method: 'GET', url: '/api/projects' });
      assert.equal(unauthProj.statusCode, 401);

      // Bind the seeded project to the host used by its review members.
      const seededProj = authApp.db.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string };
      const reviewHost = 'parity.example.test';
      authApp.db.prepare('UPDATE projects SET public_domain=? WHERE id=?').run(reviewHost, seededProj.id);
      // First setup admin to create member via API
      const setupRes = await authApp.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'admin', password: 'Parity-Check-2026', displayName: 'Admin' }
      });
      assert.equal(setupRes.statusCode, 201);
      const adminCookie = extractCookiePair(setupRes.headers['set-cookie'], 'suria_v2_session');
      assert.ok(adminCookie);

      const createMem = await authApp.inject({
        method: 'POST',
        url: `/api/projects/${seededProj.id}/members`,
        headers: { cookie: adminCookie },
        payload: { scopeType: 'project', username: 'reviewer1', password: 'ReviewPass!99' }
      });
      assert.equal(createMem.statusCode, 201);

      // Call review-login WITHOUT workbench session cookie -> must be exempt (200)
      const exemptLogin = await authApp.inject({
        method: 'POST',
        url: `/api/projects/${seededProj.id}/review-login`,
        headers: { host: reviewHost },
        payload: { username: 'reviewer1', password: 'ReviewPass!99' }
      });
      assert.equal(exemptLogin.statusCode, 200);
      assert.equal(exemptLogin.json().ok, true);
      const revCookie = extractCookiePair(exemptLogin.headers['set-cookie'], MEMBER_COOKIE_NAME);
      assert.ok(revCookie);

      // Member cookie can read review-data even under requireAuth: true
      const revDataRes = await authApp.inject({
        method: 'GET',
        url: `/api/projects/${seededProj.id}/review-data`,
        headers: { host: reviewHost, cookie: revCookie }
      });
      assert.equal(revDataRes.statusCode, 200);
    } finally {
      await authApp.close();
      rmSync(authDir, { recursive: true, force: true });
    }

    // Delete member
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/members/${created.id}`
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().ok, true);

    const listAfterDel = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/members`
    });
    assert.equal(listAfterDel.json().members.length, 0);
  });

  it('Test 2: Endpoints PATCH and DELETE', async () => {
    const createEp = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints`,
      payload: {
        name: '商家端小程序',
        code: 'merchant-mp',
        kind: 'miniprogram',
        brandColor: '#10B981',
        techStack: 'Taro + React'
      }
    });
    assert.equal(createEp.statusCode, 201);
    const ep = createEp.json();

    const patchEp = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/endpoints/${ep.id}`,
      payload: {
        name: '商家端管理后台',
        code: 'merchant-web',
        kind: 'desktop',
        brandColor: '#F59E0B',
        techStack: 'Vue 3 + Vite',
        status: 'archived'
      }
    });
    assert.equal(patchEp.statusCode, 200);
    const updated = patchEp.json().endpoint;
    assert.equal(updated.name, '商家端管理后台');
    assert.equal(updated.code, 'merchant-web');
    assert.equal(updated.kind, 'desktop');
    assert.equal(updated.brandColor, '#F59E0B');
    assert.equal(updated.techStack, 'Vue 3 + Vite');
    assert.equal(updated.status, 'archived');

    const delEp = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/endpoints/${ep.id}`
    });
    assert.equal(delEp.statusCode, 200);
    assert.equal(delEp.json().ok, true);

    const listEp = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/endpoints`
    });
    assert.equal(listEp.json().endpoints.length, 0);
  });

  it('Test 3: Project specs CRUD with kind filter and safe JSON parsing', async () => {
    const gRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/specs`,
      payload: {
        kind: 'glossary',
        key: 'sku',
        label: 'SKU 最小库存单位',
        value: { definition: 'Stock Keeping Unit', examples: ['AC-CLEAN-1P'] }
      }
    });
    assert.equal(gRes.statusCode, 201);
    const glossary = gRes.json().spec;
    assert.equal(glossary.kind, 'glossary');
    assert.equal(glossary.key, 'sku');
    assert.deepEqual(glossary.value, { definition: 'Stock Keeping Unit', examples: ['AC-CLEAN-1P'] });

    const pRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/specs`,
      payload: {
        kind: 'persona',
        label: '门店店长',
        value: { ageRange: '28-40', goals: ['降低损耗', '提升核销率'] }
      }
    });
    assert.equal(pRes.statusCode, 201);
    const persona = pRes.json().spec;

    // Filter by kind
    const filtered = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/specs?kind=glossary`
    });
    assert.equal(filtered.statusCode, 200);
    assert.equal(filtered.json().specs.length, 1);
    assert.equal(filtered.json().specs[0].id, glossary.id);

    // List all
    const allSpecs = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/specs`
    });
    assert.equal(allSpecs.json().specs.length, 2);

    // Update spec
    const patchSpec = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/specs/${glossary.id}`,
      payload: {
        label: 'SKU 标准商品单元',
        value: { definition: 'Updated definition' }
      }
    });
    assert.equal(patchSpec.statusCode, 200);
    assert.equal(patchSpec.json().spec.label, 'SKU 标准商品单元');
    assert.deepEqual(patchSpec.json().spec.value, { definition: 'Updated definition' });

    // Delete spec
    const delSpec = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/specs/${persona.id}`
    });
    assert.equal(delSpec.statusCode, 200);
    assert.equal(delSpec.json().ok, true);
  });

  it('Test 4: Dev access tokens create (raw token once, never leaks token_hash) and revoke', async () => {
    const createTok = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-tokens`,
      payload: { label: 'Cursor MCP 前端联调', track: 'frontend' }
    });
    assert.equal(createTok.statusCode, 201);
    const body = createTok.json();
    assert.ok(typeof body.token === 'string' && body.token.startsWith('suria_dev_'));
    assert.equal(body.item.label, 'Cursor MCP 前端联调');
    assert.equal(body.item.track, 'frontend');
    assert.equal(body.item.tokenPrefix, body.token.slice(0, 18));
    assert.equal(body.item.revokedAt, null);
    assert.equal('token_hash' in body.item, false);
    assert.equal('tokenHash' in body.item, false);

    // List tokens never returns raw token or token_hash
    const listTok = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/dev-tokens`
    });
    assert.equal(listTok.statusCode, 200);
    const tokens = listTok.json().tokens;
    assert.equal(tokens.length, 1);
    assert.equal(JSON.stringify(tokens).includes(body.token), false);
    assert.equal('token_hash' in tokens[0], false);

    // Revoke token
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-tokens/${body.item.id}/revoke`
    });
    assert.equal(revokeRes.statusCode, 200);
    assert.ok(revokeRes.json().item.revokedAt, 'revokedAt must be set');
  });

  it('Test 5: Knowledge rules CRUD with category & q search', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/knowledge/rules',
      payload: {
        category: 'rule',
        title: '移动端按钮最小热区规范',
        content: '所有主要交互按钮高度不得低于 44px，避免误触。',
        scope: 'global'
      }
    });
    assert.equal(r1.statusCode, 201);
    const rule1 = r1.json().rule;
    assert.equal(rule1.category, 'rule');
    assert.equal(rule1.enabled, false);
    assert.equal(r1.json().review.content, rule1.content);

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/knowledge/rules',
      payload: {
        category: 'template',
        title: 'CPO PRD 标准大纲模板',
        content: '包含背景、JTBD、核心流程、异常状态与埋点验收。',
        scope: 'project',
        projectId
      }
    });
    assert.equal(r2.statusCode, 201);
    const rule2 = r2.json().rule;

    // Filter by category and q
    const searchRes = await app.inject({
      method: 'GET',
      url: `/api/knowledge/rules?category=template&q=${encodeURIComponent('JTBD')}`
    });
    assert.equal(searchRes.statusCode, 200);
    const found = searchRes.json().rules;
    assert.equal(found.length, 1);
    assert.equal(found[0].id, rule2.id);

    // Patch rule
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/knowledge/rules/${rule1.id}`,
      payload: { title: '移动端触控热区 48px 规范', enabled: false }
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().review.title, '移动端触控热区 48px 规范');
    assert.equal(patchRes.json().rule.enabled, false);

    // Delete rule
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/knowledge/rules/${rule1.id}`
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.json().ok, true);
  });

  it('Test 6: Integrations upsert + secret masking and audit logs', async () => {
    const rawApiKey = 'sk-live-supersecret-99887766';
    const rawWebhookSecret = 'whsec_very_secret_signing_key';
    const rawToken = 'ghp_1234567890abcdef';

    const createInt = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'feishu',
        name: '飞书评审通知机器人',
        config: {
          webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo',
          apiKey: rawApiKey,
          webhookSecret: rawWebhookSecret,
          nested: { token: rawToken, secret: 'short' }
        },
        enabled: true
      }
    });
    assert.equal(createInt.statusCode, 201);
    const int1 = createInt.json().integration;
    assert.equal(int1.kind, 'feishu');
    assert.equal(int1.config.webhookUrl, 'https://open.feishu.cn/***');

    // GET /api/integrations must NEVER leak plaintext secrets
    const listInt = await app.inject({ method: 'GET', url: '/api/integrations' });
    assert.equal(listInt.statusCode, 200);
    const rawJson = JSON.stringify(listInt.json());
    assert.equal(rawJson.includes(rawApiKey), false, 'apiKey must be masked');
    assert.equal(rawJson.includes(rawWebhookSecret), false, 'webhookSecret must be masked');
    assert.equal(rawJson.includes(rawToken), false, 'nested token must be masked');
    assert.equal(rawJson.includes('"short"'), false, 'short secret must be masked');

    const listed = listInt.json().integrations.find((x: { id: string }) => x.id === int1.id);
    assert.ok(listed);
    assert.ok(String(listed.config.apiKey).includes('***'));
    assert.ok(String(listed.config.webhookSecret).includes('***'));
    assert.ok(String(listed.config.nested.token).includes('***'));
    assert.equal(listed.config.nested.secret, '***');

    // Upsert same kind+name updates in place and preserves masked secret
    const upsertInt = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'feishu',
        name: '飞书评审通知机器人',
        config: {
          webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/updated',
          apiKey: listed.config.apiKey,
          webhookSecret: listed.config.webhookSecret
        },
        enabled: false
      }
    });
    assert.equal(upsertInt.statusCode, 201);
    assert.equal(upsertInt.json().integration.id, int1.id);
    assert.equal(upsertInt.json().integration.enabled, false);

    // Verify stored DB still preserved rawApiKey when masked value was sent back
    const dbInt = app.db
      .prepare('SELECT config_json FROM integrations WHERE id = ?')
      .get(int1.id) as { config_json: string };
    assert.equal(JSON.parse(dbInt.config_json).apiKey, rawApiKey);

    // Delete integration
    const delInt = await app.inject({
      method: 'DELETE',
      url: `/api/integrations/${int1.id}`
    });
    assert.equal(delInt.statusCode, 200);
    assert.equal(delInt.json().ok, true);

    // Audit logs endpoint returns recent logs respecting limit
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/audit-logs?limit=10'
    });
    assert.equal(auditRes.statusCode, 200);
    const logs = auditRes.json().logs;
    assert.ok(Array.isArray(logs) && logs.length > 0 && logs.length <= 10);
    assert.ok(logs.some((l: { action: string }) => l.action === 'integration.delete'));
  });
});
