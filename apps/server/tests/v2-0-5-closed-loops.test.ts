import { outbound } from '../src/utils/outbound.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

function extractCookieHeader(setCookies: string | string[] | undefined): string {
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  return list
    .map(raw => raw.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

async function readReqBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('Suria PM v2.0.5 — 5 Closed-Loop Backend Workflows', () => {
  let tempDir: string;
  let dbPath: string;
  let app: FastifyInstance;
  let authApp: FastifyInstance;
  let projectId: string;
  let requirementId: string;
  let pageWithDraftId: string;
  let pageWithoutDraftId: string;
  let mockServer: Server;
  const receivedRequests: Array<{ method: string; url: string; headers: IncomingMessage['headers']; body: string }> = [];

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v205-cl-test-'));
    dbPath = join(tempDir, 'suria-v205-cl.db');
    app = await createApp({ dbPath, seedDemo: false, logger: false });
    authApp = await createApp({ dbPath, seedDemo: false, logger: false, requireAuth: true });

    // Start local HTTP server to test integration connectivity cleanly
    mockServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const body = await readReqBody(req);
      receivedRequests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body
      });

      if (req.url === '/feishu-ok' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 0, msg: 'success' }));
        return;
      }
      if (req.url === '/feishu-biz-err' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 19024, msg: 'Key Words Not Found' }));
        return;
      }
      if (req.url === '/bark/push' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 200, message: 'success' }));
        return;
      }
      if (req.url === '/v1/models' && req.method === 'GET') {
        if (req.headers.authorization === 'Bearer sk-test-secret-12345') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'gpt-4o' }] }));
        } else {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
        }
        return;
      }
      if (req.url === '/webhook-no-head') {
        if (req.method === 'HEAD') {
          res.writeHead(405);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    // Create project, requirement, and two pages (one with draft, one without)
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'V205 闭环测试项目',
        company: 'Suria Labs',
        publicDomain: 'https://review-cl.example.com'
      }
    });
    assert.equal(projRes.statusCode, 201);
    projectId = projRes.json().id;

    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: {
        code: 'REQ-CL-01',
        title: '批量确认与评审闭环需求',
        summary: '验证 v2.0.5 闭环能力'
      }
    });
    assert.equal(reqRes.statusCode, 201);
    requirementId = reqRes.json().id;

    const p1Res = await app.inject({
      method: 'POST',
      url: `/api/requirements/${requirementId}/pages`,
      payload: { code: 'PG-CL-01', title: '有草稿的页面' }
    });
    assert.equal(p1Res.statusCode, 201);
    pageWithDraftId = p1Res.json().id;

    const p2Res = await app.inject({
      method: 'POST',
      url: `/api/requirements/${requirementId}/pages`,
      payload: { code: 'PG-CL-02', title: '无草稿的页面' }
    });
    assert.equal(p2Res.statusCode, 201);
    pageWithoutDraftId = p2Res.json().id;
  });

  after(async () => {
    await authApp.close();
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: Admin password change (POST /api/auth/change-password)', async () => {
    // Setup initial admin user on authApp
    const setupRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        username: 'admin',
        password: 'oldPassword123',
        displayName: '系统管理员'
      }
    });
    assert.equal(setupRes.statusCode, 201);
    const cookie = extractCookieHeader(setupRes.headers['set-cookie']);
    assert.ok(cookie.includes('suria_v2_session='));

    // Unauthenticated request rejected when requireAuth is true
    const unauthRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      payload: { currentPassword: 'oldPassword123', newPassword: 'newPassword456' }
    });
    assert.equal(unauthRes.statusCode, 401);

    // Short new password rejected
    const shortRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie },
      payload: { currentPassword: 'oldPassword123', newPassword: '123' }
    });
    assert.equal(shortRes.statusCode, 400);

    // Wrong current password rejected
    const wrongRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie },
      payload: { currentPassword: 'wrongPassword', newPassword: 'newPassword456' }
    });
    assert.equal(wrongRes.statusCode, 401);

    // Valid password change succeeds
    const okRes = await authApp.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie },
      payload: { currentPassword: 'oldPassword123', newPassword: 'newPassword456' }
    });
    assert.equal(okRes.statusCode, 200);
    assert.deepEqual(okRes.json(), { ok: true });

    // Verify updated_at and audit log were written
    const userRow = app.db
      .prepare('SELECT updated_at FROM users WHERE username = ?')
      .get('admin') as { updated_at: string | null };
    assert.ok(userRow.updated_at);

    const auditRow = app.db
      .prepare("SELECT action, actor FROM audit_logs WHERE action = 'auth.password_changed' ORDER BY created_at DESC LIMIT 1")
      .get() as { action: string; actor: string } | undefined;
    assert.equal(auditRow?.action, 'auth.password_changed');
    assert.equal(auditRow?.actor, 'admin');

    // Old password can no longer login; new password can
    const oldLogin = await authApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'oldPassword123' }
    });
    assert.equal(oldLogin.statusCode, 401);

    const newLogin = await authApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'newPassword456' }
    });
    assert.equal(newLogin.statusCode, 200);

    // Works without cookie when auth is disabled (uses first admin user)
    const noAuthChangeRes = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      payload: { currentPassword: 'newPassword456', newPassword: 'finalPassword789' }
    });
    assert.equal(noAuthChangeRes.statusCode, 200);
    assert.deepEqual(noAuthChangeRes.json(), { ok: true });
  });

  it('Test 2: System diagnostics (GET /api/system/diagnostics) and host-guard isolation', async () => {
    const diagRes = await app.inject({
      method: 'GET',
      url: '/api/system/diagnostics'
    });
    assert.equal(diagRes.statusCode, 200);
    const diag = diagRes.json();

    assert.match(String(diag.version), /^\d+\.\d+\.\d+$/);
    assert.equal(typeof diag.dbSizeBytes, 'number');
    assert.ok(diag.dbSizeBytes > 0);
    assert.equal(diag.walMode, true);
    assert.equal(diag.integrityOk, true);
    assert.equal(diag.integrityMessage, 'ok');
    assert.ok(diag.tablesCount >= 25);
    assert.equal(diag.counts.projects, 1);
    assert.equal(diag.counts.requirements, 1);
    assert.equal(diag.counts.pages, 2);
    assert.equal(typeof diag.counts.milestones, 'number');
    assert.equal(typeof diag.counts.workOrders, 'number');
    assert.equal(typeof diag.counts.prompts, 'number');
    assert.equal(typeof diag.counts.rules, 'number');
    assert.equal(typeof diag.counts.members, 'number');
    assert.equal(diag.boundDomains.length, 1);
    assert.equal(diag.boundDomains[0].projectId, projectId);
    assert.equal(diag.boundDomains[0].publicDomain, 'https://review-cl.example.com');

    // Blocked on formal review host with 404
    const reviewHostRes = await app.inject({
      method: 'GET',
      url: '/api/system/diagnostics',
      headers: { host: 'review-cl.example.com' }
    });
    assert.equal(reviewHostRes.statusCode, 404);

    // Requires auth on authApp when unauthenticated
    const unauthDiag = await authApp.inject({
      method: 'GET',
      url: '/api/system/diagnostics'
    });
    assert.equal(unauthDiag.statusCode, 401);

    // In-memory DB safely falls back to dbSizeBytes: 0
    const memApp = await createApp({ dbPath: ':memory:', seedDemo: false, logger: false });
    try {
      const memDiag = await memApp.inject({ method: 'GET', url: '/api/system/diagnostics' });
      assert.equal(memDiag.statusCode, 200);
      assert.equal(memDiag.json().dbSizeBytes, 0);
      assert.equal(memDiag.json().integrityOk, true);
    } finally {
      await memApp.close();
    }
  });

  it('Test 3: Batch confirm all milestones for a requirement (POST /api/requirements/:id/confirm-all)', async () => {
    // 404 for unknown requirement
    const notFoundRes = await app.inject({
      method: 'POST',
      url: '/api/requirements/req_nonexistent/confirm-all',
      payload: {}
    });
    assert.equal(notFoundRes.statusCode, 404);

    // Save current draft on requirement PRD and on pageWithDraftId (leave pageWithoutDraftId empty)
    const prdDraftRes = await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${requirementId}`,
      payload: {
        content: '# 需求 PRD\n\n## 背景与目标\n验证批量确认里程碑。\n\n## 验收标准\n- 一键确认全部草稿',
        note: 'PRD 初稿'
      }
    });
    assert.equal(prdDraftRes.statusCode, 200);

    saveAtomicPage(app.db, pageWithDraftId, '<!doctype html><html><body><h1>测试原型</h1></body></html>');

    // Add an enabled Feishu integration pointing to an unreachable port to ensure notification failure never breaks confirm-all
    await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'feishu',
        name: 'Unreachable Feishu',
        projectId,
        enabled: true,
        config: { webhookUrl: 'http://127.0.0.1:1/feishu-dead' }
      }
    });

    const batchRes = await app.inject({
      method: 'POST',
      url: `/api/requirements/${requirementId}/confirm-all`,
      payload: {
        checklist: (await app.inject({ method: 'GET', url: `/api/requirements/${requirementId}/confirm-all/preview` })).json().checklist,
        summaryNote: 'v2.0.5 评审定稿',
        confirmedBy: 'pm_lead'
      }
    });
    assert.equal(batchRes.statusCode, 200);
    const data = batchRes.json();
    assert.equal(data.ok, true);
    assert.equal(data.requirementId, requirementId);
    assert.equal(data.confirmedCount, 2); // 1 PRD + 1 pageWithDraftId
    assert.equal(data.skippedCount, 1); // pageWithoutDraftId
    assert.equal(data.milestones.length, 2);
    assert.equal(data.publicDomain, 'https://review-cl.example.com');

    // Verify audit log
    const auditRow = app.db
      .prepare("SELECT action, actor, entity_id FROM audit_logs WHERE action = 'milestone.batch_confirmed' ORDER BY created_at DESC LIMIT 1")
      .get() as { action: string; actor: string; entity_id: string } | undefined;
    assert.equal(auditRow?.action, 'milestone.batch_confirmed');
    assert.equal(auditRow?.actor, 'pm_lead');
    assert.equal(auditRow?.entity_id, requirementId);

    // Verify pageWithoutDraftId still has confirmed_version = 0
    const p2Row = app.db
      .prepare('SELECT confirmed_version FROM pages WHERE id = ?')
      .get(pageWithoutDraftId) as { confirmed_version: number };
    assert.equal(p2Row.confirmed_version, 0);
  });

  it('Test 4: Formal review annotation automatically creates workbench notification', async () => {
    const recipient = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/members`,
      payload: { username: 'annotation_reader', password: 'review-password-123', role: 'pm', scopeType: 'project' } });
    assert.equal(recipient.statusCode, 201, recipient.body);
    const longContent = '客户批注：按钮颜色需要更醒目，且在移动端需要增加点击热区大小，方便单手操作。'.repeat(4);
    const annRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations`,
      payload: {
        pageId: pageWithDraftId,
        targetType: 'page',
        content: longContent,
        authorName: '王总',
        authorRole: 'customer'
      }
    });
    assert.equal(annRes.statusCode, 201);

    const ntfRes = await app.inject({
      method: 'GET',
      url: `/api/notifications?projectId=${projectId}`
    });
    assert.equal(ntfRes.statusCode, 200);
    const items = ntfRes.json().items as Array<{
      type: string;
      title: string;
      body: string;
      targetTab: string;
      targetId: string | null;
      isRead: boolean;
    }>;

    const match = items.find(i => i.type === 'review_annotation');
    assert.ok(match, 'Expected review_annotation notification to be created');
    assert.equal(match.title, '收到新的批注（王总）');
    assert.equal(match.body.length, 140);
    assert.equal(match.targetTab, 'work-orders');
    assert.equal(match.targetId, pageWithDraftId);
    assert.equal(match.isRead, false);
  });

  it('Test 5: Integration connectivity test (POST /api/integrations/:id/test)', async t => {
    await new Promise<void>((resolve, reject) => {
      mockServer.once('error', reject);
      mockServer.listen(0, '127.0.0.1', () => resolve());
    });
    t.after(() => new Promise<void>(resolve => mockServer.close(() => resolve())));
    const addr = mockServer.address();
    assert.ok(addr && typeof addr === 'object');
    const mockBaseUrl = `http://127.0.0.1:${addr.port}`;

    t.mock.method(outbound, 'fetch', (url: string, init: RequestInit) => {
      assert.equal(new URL(url).origin, mockBaseUrl);
      return fetch(url, { ...init, redirect: 'error' });
    });
    // 404 for unknown integration
    const missingRes = await app.inject({
      method: 'POST',
      url: '/api/integrations/int_nonexistent/test'
    });
    assert.equal(missingRes.statusCode, 404);

    // 1) Feishu success
    const feishuCreate = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'feishu',
        name: 'Test Feishu OK',
        config: { webhookUrl: `${mockBaseUrl}/feishu-ok` }
      }
    });
    const feishuId = feishuCreate.json().integration.id;
    const feishuTest = await app.inject({
      method: 'POST',
      url: `/api/integrations/${feishuId}/test`
    });
    assert.equal(feishuTest.statusCode, 200);
    assert.equal(feishuTest.json().ok, true);
    assert.equal(feishuTest.json().statusCode, 200);
    assert.equal(typeof feishuTest.json().latencyMs, 'number');

    // 2) Bark success
    const barkCreate = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'bark',
        name: 'Test Bark OK',
        config: { endpoint: `${mockBaseUrl}/bark/push`, deviceKey: 'dev-key-01' }
      }
    });
    const barkId = barkCreate.json().integration.id;
    const barkTest = await app.inject({
      method: 'POST',
      url: `/api/integrations/${barkId}/test`
    });
    assert.equal(barkTest.statusCode, 200);
    assert.equal(barkTest.json().ok, true);
    assert.equal(barkTest.json().statusCode, 200);

    // 3) LLM /models with Bearer auth (local HTTP test mock explicitly authorized via PERSIM_MODEL_TARGETS)
    const prevModelTargets = process.env.PERSIM_MODEL_TARGETS;
    process.env.PERSIM_MODEL_TARGETS = JSON.stringify({ [mockBaseUrl]: '127.0.0.1' });
    try {
      const llmCreate = await app.inject({
        method: 'POST',
        url: '/api/integrations',
        payload: {
          kind: 'llm',
          name: 'Test OpenAI',
          config: { baseUrl: `${mockBaseUrl}/v1`, apiKey: 'sk-test-secret-12345' }
        }
      });
      const llmId = llmCreate.json().integration.id;
      const llmTest = await app.inject({
        method: 'POST',
        url: `/api/integrations/${llmId}/test`
      });
      assert.equal(llmTest.statusCode, 200);
      assert.equal(llmTest.json().ok, true);
      assert.equal(llmTest.json().statusCode, 200);
    } finally {
      if (prevModelTargets === undefined) delete process.env.PERSIM_MODEL_TARGETS;
      else process.env.PERSIM_MODEL_TARGETS = prevModelTargets;
    }

    // 4) Generic webhook with HEAD 405 -> GET fallback
    const whCreate = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'webhook',
        name: 'Test Generic Webhook',
        config: { url: `${mockBaseUrl}/webhook-no-head` }
      }
    });
    const whId = whCreate.json().integration.id;
    const whTest = await app.inject({
      method: 'POST',
      url: `/api/integrations/${whId}/test`
    });
    assert.equal(whTest.statusCode, 200);
    assert.equal(whTest.json().ok, true);
    assert.equal(whTest.json().statusCode, 200);

    // 5) Unreachable host returns HTTP 200 with ok: false, statusCode: null (never 500)
    const deadCreate = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'webhook',
        name: 'Dead Endpoint',
        config: { endpoint: 'http://127.0.0.1:1/unreachable' }
      }
    });
    const deadId = deadCreate.json().integration.id;
    const deadTest = await app.inject({
      method: 'POST',
      url: `/api/integrations/${deadId}/test`
    });
    assert.equal(deadTest.statusCode, 200);
    assert.equal(deadTest.json().ok, false);
    assert.equal(deadTest.json().statusCode, null);
    assert.equal(typeof deadTest.json().latencyMs, 'number');
    assert.ok(deadTest.json().message.length > 0);

    // 6) Missing URL returns HTTP 200 with ok: false, statusCode: null
    const emptyCreate = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        kind: 'webhook',
        name: 'Empty Config',
        config: {}
      }
    });
    const emptyId = emptyCreate.json().integration.id;
    const emptyTest = await app.inject({
      method: 'POST',
      url: `/api/integrations/${emptyId}/test`
    });
    assert.equal(emptyTest.statusCode, 200);
    assert.equal(emptyTest.json().ok, false);
    assert.equal(emptyTest.json().statusCode, null);
  });
});
