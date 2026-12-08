import { workbenchVersion } from '../src/version.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { resolveAssetsRootDir } from '../src/utils/assets-root.js';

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

describe('Suria PM v2.0.0 Milestone 2 Backend', () => {
  let tempDir: string;
  let app: FastifyInstance;
  let projectId: string;
  let reqId: string;
  let epCustomerId: string;
  let epTechId: string;
  let page1Id: string;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v2-m2-test-'));
    const dbPath = join(tempDir, 'suria-m2.db');
    app = await createApp({ dbPath, seedDemo: true, logger: false });

    const projRes = await app.inject({ method: 'GET', url: '/api/projects' });
    const project = projRes.json().projects[0];
    projectId = project.id;

    const detailRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}` });
    const endpoints = detailRes.json().endpoints;
    epCustomerId = endpoints[0].id;
    epTechId = endpoints[1].id;

    const reqsRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/requirements` });
    const req1 = reqsRes.json().requirements.find((r: { code: string }) => r.code === 'REQ-001');
    reqId = req1.id;

    const pagesRes = await app.inject({ method: 'GET', url: `/api/requirements/${reqId}/pages` });
    page1Id = pagesRes.json().pages[0].id;
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: Work order + 4D annotations + to-work-order idempotency + rework-with-annotations + accept', async () => {
    // Create 2 4D annotations on the prototype canvas
    const ann1Res = await app.inject({
      method: 'POST',
      url: '/api/annotations',
      payload: {
        projectId,
        pageId: page1Id,
        targetType: 'prototype',
        category: 'layout',
        xPct: 42.5,
        yPct: 78.2,
        cssSelector: '.footer .cta',
        elementTag: 'button',
        entryName: 'booking-fast.html',
        viewport: 'mobile-390',
        anchorText: '立即预约',
        content: '预约主按钮高度需加大到 48px 并增加 loading 防连点态',
        authorName: '张总监',
        authorRole: 'cpo'
      }
    });
    assert.equal(ann1Res.statusCode, 201);
    const ann1 = ann1Res.json().annotation;
    assert.equal(ann1.cssSelector, '.footer .cta');
    assert.equal(ann1.status, 'open');

    const ann2Res = await app.inject({
      method: 'POST',
      url: '/api/annotations',
      payload: {
        projectId,
        pageId: page1Id,
        category: 'copy',
        xPct: 18.0,
        yPct: 24.5,
        cssSelector: '.header h1',
        elementTag: 'h1',
        viewport: 'mobile-390',
        anchorText: '星河服务管家 · 空调深度清洗',
        content: '副标题补充「不满意免费返工」承诺',
        authorName: '李产品',
        authorRole: 'pm'
      }
    });
    assert.equal(ann2Res.statusCode, 201);
    const ann2 = ann2Res.json().annotation;

    // Convert annotations to a work order
    const toWoRes1 = await app.inject({
      method: 'POST',
      url: '/api/annotations/to-work-order',
      payload: {
        projectId,
        annotationIds: [ann1.id, ann2.id],
        title: '预约页首屏与主按钮修订',
        note: '优先处理移动端 390px 交互体验'
      }
    });
    assert.equal(toWoRes1.statusCode, 201);
    const toWo1 = toWoRes1.json();
    assert.equal(toWo1.created, true);
    assert.equal(toWo1.boundCount, 2);
    assert.ok(toWo1.workOrder.brief.includes('.footer .cta'));

    // Idempotent second call with the same annotations returns the same work order without duplicating
    const toWoRes2 = await app.inject({
      method: 'POST',
      url: '/api/annotations/to-work-order',
      payload: {
        projectId,
        annotationIds: [ann1.id, ann2.id]
      }
    });
    assert.equal(toWoRes2.statusCode, 200);
    assert.equal(toWoRes2.json().created, false);
    assert.equal(toWoRes2.json().workOrder.id, toWo1.workOrder.id);

    // Resolve ann2, leaving ann1 open
    const patchAnn2 = await app.inject({
      method: 'PATCH',
      url: `/api/annotations/${ann2.id}`,
      payload: { status: 'resolved' }
    });
    assert.equal(patchAnn2.statusCode, 200);
    assert.equal(patchAnn2.json().annotation.status, 'resolved');

    const stageUrl = `/api/work-orders/${toWo1.workOrder.id}/stage-action`;
    await app.inject({ method: 'POST', url: stageUrl, payload: { action: 'confirm_scope' } });
    await app.inject({ method: 'POST', url: stageUrl, payload: { action: 'submit_review' } });
    // Trigger rework-with-annotations -> should only collect open ann1, append structured Chinese checklist, set status='rework'
    const reworkRes = await app.inject({
      method: 'POST',
      url: `/api/work-orders/${toWo1.workOrder.id}/rework-with-annotations`,
      payload: { note: '请重点核对防连点逻辑' }
    });
    assert.equal(reworkRes.statusCode, 200);
    const reworkData = reworkRes.json();
    assert.equal(reworkData.annotationCount, 1);
    assert.equal(reworkData.workOrder.status, 'rework');
    assert.ok(reworkData.workOrder.brief.includes('返工修改清单'));
    assert.ok(reworkData.workOrder.brief.includes('.footer .cta'));
    assert.ok(reworkData.workOrder.brief.includes('42.5%'));
    assert.ok(reworkData.workOrder.brief.includes('mobile-390'));

    await app.inject({ method: 'POST', url: stageUrl, payload: { action: 'start_task', taskId: 'prototype' } });
    // v2.7.14: acceptance needs a resubmitted order, and open annotations block it unless the
    // PM explicitly accepts with open issues (they stay open instead of being closed silently).
    await app.inject({
      method: 'PATCH',
      url: `/api/work-orders/${toWo1.workOrder.id}`,
      payload: { status: 'awaiting_review' }
    });
    const blockedAccept = await app.inject({
      method: 'POST',
      url: `/api/work-orders/${toWo1.workOrder.id}/accept`,
      payload: { actor: 'cpo' }
    });
    assert.equal(blockedAccept.statusCode, 409);
    assert.equal(blockedAccept.json().code, 'open_annotations');

    // Accept work order
    const acceptRes = await app.inject({
      method: 'POST',
      url: `/api/work-orders/${toWo1.workOrder.id}/accept`,
      payload: { actor: 'cpo', acceptWithOpenAnnotations: true }
    });
    assert.equal(acceptRes.statusCode, 200);
    assert.equal(acceptRes.json().workOrder.status, 'accepted');

    // Verify audit_logs recorded rework and accept
    const auditActions = app.db
      .prepare('SELECT action FROM audit_logs WHERE entity_id = ? ORDER BY created_at ASC')
      .all(toWo1.workOrder.id) as Array<{ action: string }>;
    const actions = auditActions.map(a => a.action);
    assert.ok(actions.includes('work_order.rework_with_annotations'));
    assert.ok(actions.includes('work_order.accepted'));
  });

  it('Test 2: Guest link create/passcode/verify/revoke + review-data + Spec Pack HTML export + page-graph dead-link detection', async () => {
    // 2a. Guest link with passcode
    const createLinkRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/guest-links`,
      payload: {
        scopeType: 'project',
        label: 'Q4 外部业务方终审',
        passcode: 'suria-2026',
        watermark: '星河业务评审专用 · 严禁外传',
        expiresInDays: 3
      }
    });
    assert.equal(createLinkRes.statusCode, 201);
    const createdLink = createLinkRes.json();
    assert.ok(createdLink.token);
    assert.equal(createdLink.sharePath, `/guest/${createdLink.token}`);
    assert.equal(createdLink.link.hasPasscode, true);
    assert.equal(createdLink.link.tokenHash, undefined, 'Must NEVER return tokenHash');
    assert.equal(createdLink.link.passcodeHash, undefined, 'Must NEVER return passcodeHash');

    // GET /guest/:token prompts for passcode with warm editorial design
    const promptRes = await app.inject({ method: 'GET', url: createdLink.sharePath });
    assert.equal(promptRes.statusCode, 200);
    assert.match(String(promptRes.headers['content-type']), /text\/html/);
    assert.ok(promptRes.body.includes('访问口令'));
    assert.ok(promptRes.body.includes('#FAF7F2'));
    assert.ok(!promptRes.body.includes('柿柿 AI'), 'Formal review guest page must not leak workbench brand');
    assert.ok(promptRes.body.includes('项目预览视图'));

    // Wrong passcode rejected
    const badVerify = await app.inject({
      method: 'POST',
      url: `/guest/${createdLink.token}/verify`,
      payload: { passcode: 'wrong-pass' }
    });
    assert.equal(badVerify.statusCode, 401);

    // Valid passcode sets HttpOnly cookie, increments access_count, redirects to formal-review
    const goodVerify = await app.inject({
      method: 'POST',
      url: `/guest/${createdLink.token}/verify`,
      payload: { passcode: 'suria-2026' }
    });
    assert.equal(goodVerify.statusCode, 302);
    assert.equal(
      goodVerify.headers.location,
      `/?mode=formal-review&guest=1&projectId=${encodeURIComponent(projectId)}`
    );
    const guestCookie = extractCookiePair(goodVerify.headers['set-cookie'], 'suria_v2_guest');
    assert.ok(guestCookie, 'Expected suria_v2_guest cookie to be set');

    // Verify access_count incremented and review-data returns guestSession
    const listLinks = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/guest-links` });
    const foundLink = listLinks.json().links.find((l: { id: string }) => l.id === createdLink.link.id);
    assert.equal(foundLink.accessCount, 1);

    const reviewRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-data`,
      headers: { cookie: guestCookie }
    });
    assert.equal(reviewRes.statusCode, 200);
    const reviewData = reviewRes.json();
    assert.equal(reviewData.guestSession.linkId, createdLink.link.id);
    assert.equal(reviewData.guestSession.watermark, '星河业务评审专用 · 严禁外传');
    assert.ok(reviewData.pages.some((p: { previewHtml: string }) => /<!doctype html>/i.test(p.previewHtml)));

    // Revoke link -> subsequent access returns 410
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/guest-links/${createdLink.link.id}/revoke`
    });
    assert.equal(revokeRes.statusCode, 200);
    assert.equal(revokeRes.json().link.isRevoked, true);

    const afterRevokeRes = await app.inject({ method: 'GET', url: createdLink.sharePath });
    assert.equal(afterRevokeRes.statusCode, 410);

    // 2b. Publish an OpenAPI contract & test Spec Pack HTML export (including XSS escaping)
    const contractRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/contracts`,
      payload: {
        requirementId: reqId,
        title: '清洗预约接口 <script>alert(1)</script>',
        format: 'json',
        version: '1.2.0',
        status: 'published',
        specText: JSON.stringify({
          openapi: '3.1.0',
          info: { title: 'Booking API', version: '1.2.0' },
          paths: {
            '/api/v1/bookings': {
              get: { summary: '查询预约列表' },
              post: { summary: '创建清洗预约' }
            }
          }
        })
      }
    });
    assert.equal(contractRes.statusCode, 201);

    const specRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/export/spec-pack?download=1`
    });
    assert.equal(specRes.statusCode, 200);
    assert.match(String(specRes.headers['content-type']), /text\/html/);
    assert.match(String(specRes.headers['content-disposition']), /attachment; filename=/);
    assert.ok(specRes.body.includes('@media print'), 'Spec Pack must include print stylesheet');
    assert.ok(!/<(?:script|link)[^>]+https?:\/\//i.test(specRes.body), 'Spec Pack must have zero external CDNs');
    assert.ok(!specRes.body.includes('<script>alert(1)</script>'), 'Spec Pack must escape HTML');
    assert.ok(specRes.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(specRes.body.includes('/api/v1/bookings'));

    // 2c. Dead-link detection and cross-endpoint jumps (now reported by the page graph)
    // Markup links are scanned from old legacy content (an older version's draft row; page content is v2 only now):
    // a legacy page linking to PG-002 (cross-endpoint) AND to a broken PG-999.
    const legacyLinks = (await app.inject({
      method: 'POST',
      url: `/api/requirements/${reqId}/pages`,
      payload: { title: '旧版链接页', code: 'PG-LEGACY', endpointId: epCustomerId }
    })).json().id as string;
    writeLegacyBundle(app.db, resolveAssetsRootDir(app.db.location()), { projectId, pageId: legacyLinks }, {
      content: `<div><a href="#page=PG-002">去师傅端</a><button data-page="PG-999">失效跳转</button></div>`
    });
    // Create an orphan page PG-ORPHAN
    await app.inject({
      method: 'POST',
      url: `/api/requirements/${reqId}/pages`,
      payload: {
        title: '孤立测试页',
        code: 'PG-ORPHAN',
        endpointId: epCustomerId,
        initialHtml: '<div>No links here</div>'
      }
    });

    // v2.15: the separate flow-map scan is gone; the page graph is the one place for links and their health.
    const gone = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/flow-map` });
    assert.equal(gone.statusCode, 404);
    const graphRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/page-graph?source=live` });
    assert.equal(graphRes.statusCode, 200);
    const graph = graphRes.json();
    const page1Code = graph.nodes.find((n: { id: string }) => n.id === legacyLinks).code;
    // Cross-endpoint jumps are not a supported link, so PG-002 (师傅端) is not an edge of PG-001.
    assert.ok(!graph.edges.some((e: { sourcePageId: string; targetCode: string; broken: boolean }) =>
      e.sourcePageId === legacyLinks && e.targetCode === 'PG-002' && !e.broken));
    assert.ok(graph.health.brokenLinks.some((b: { sourceCode: string; targetCode: string }) =>
      b.sourceCode === page1Code && b.targetCode === 'PG-999'));
    assert.equal(graph.view, 'live');
    assert.ok(epTechId);
  });

  it('Test 3: OpenAPI YAML contract publish + dev_issues create/patch/to-work-order + Agent/MCP state API', async () => {
    const yamlSpec = `openapi: 3.1.0
info:
  title: Technician Dispatch API
  version: 1.0.0
paths:
  /api/v1/dispatch/orders:
    get:
      summary: 获取派单池
    post:
      summary: 师傅抢单确认
  /api/v1/dispatch/checkin:
    post:
      summary: 围栏打卡提交
`;
    const yamlRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/contracts`,
      payload: {
        requirementId: reqId,
        title: '师傅端派单契约 (YAML)',
        format: 'yaml',
        specText: yamlSpec,
        version: '1.0.0'
      }
    });
    assert.equal(yamlRes.statusCode, 201);
    const yamlContract = yamlRes.json().contract;
    assert.equal(yamlContract.endpointCount, 3);
    assert.equal(yamlContract.pathsSummary.length, 3);

    // Invalid JSON spec rejected with 400
    const badSpecRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/contracts`,
      payload: { title: 'Broken', format: 'json', specText: '{not-valid-json' }
    });
    assert.equal(badSpecRes.statusCode, 400);

    // Create dev issue
    const issueRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-issues`,
      payload: {
        requirementId: reqId,
        contractId: yamlContract.id,
        fromTrack: 'frontend',
        toTrack: 'backend',
        category: 'api_gap',
        title: '派单列表缺少距当前位置公里数字段',
        description: '原型卡片需要展示 1.8km，但 GET /api/v1/dispatch/orders 未返回 distance_m 字段'
      }
    });
    assert.equal(issueRes.statusCode, 201);
    const issue = issueRes.json().issue;
    assert.equal(issue.status, 'open');

    // Patch dev issue with reply
    const patchIssue = await app.inject({
      method: 'PATCH',
      url: `/api/dev-issues/${issue.id}`,
      payload: { status: 'in_progress', reply: '后端将在契约 v1.0.1 补充 distance_m 整数字段' }
    });
    assert.equal(patchIssue.statusCode, 200);
    assert.equal(patchIssue.json().issue.reply, '后端将在契约 v1.0.1 补充 distance_m 整数字段');

    // Convert dev issue to work order
    const toWoRes = await app.inject({
      method: 'POST',
      url: `/api/dev-issues/${issue.id}/to-work-order`
    });
    assert.equal(toWoRes.statusCode, 201);
    const toWo = toWoRes.json();
    assert.equal(toWo.created, true);
    assert.equal(toWo.issue.workOrderId, toWo.workOrder.id);

    // Agent / MCP read state endpoint returns compact structured state
    const stateRes = await app.inject({
      method: 'GET',
      url: `/api/agent/projects/${projectId}/state`
    });
    assert.equal(stateRes.statusCode, 200);
    const state = stateRes.json();
    assert.equal(state.project.id, projectId);
    assert.ok(state.requirements.length >= 3);
    assert.equal(typeof state.requirements[0].draftStatus.hasCurrent, 'boolean');
    assert.ok(state.publishedContracts.length >= 2);
    assert.ok(state.openDevIssues.some((i: { id: string }) => i.id === issue.id));
    assert.ok(state.openWorkOrders.some((w: { id: string }) => w.id === toWo.workOrder.id));
  });

  it('Test 4: Optional Auth setup/login/logout/session gating when requireAuth: true', async () => {
    const authDir = mkdtempSync(join(tmpdir(), 'suria-v2-auth-test-'));
    const authApp = await createApp({
      dbPath: join(authDir, 'auth.db'),
      seedDemo: true,
      requireAuth: true,
      logger: false
    });

    try {
      // Unauthenticated request to protected API -> 401
      const unauthProj = await authApp.inject({ method: 'GET', url: '/api/projects' });
      assert.equal(unauthProj.statusCode, 401);

      // Exempt routes remain accessible
      const healthRes = await authApp.inject({ method: 'GET', url: '/api/health' });
      assert.equal(healthRes.statusCode, 200);
      const favRes = await authApp.inject({ method: 'GET', url: '/api/favicon?mode=workbench' });
      assert.equal(favRes.statusCode, 200);
      const favSvgRes = await authApp.inject({ method: 'GET', url: '/favicon.svg' });
      assert.equal(favSvgRes.statusCode, 200);

      const meBefore = await authApp.inject({ method: 'GET', url: '/api/auth/me' });
      assert.equal(meBefore.statusCode, 200);
      assert.equal(meBefore.json().authenticated, false);
      assert.equal(meBefore.json().needsSetup, true);
      assert.equal(meBefore.json().authRequired, true);

      // Initial admin setup
      const setupRes = await authApp.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'admin', password: 'StrongPassword123', displayName: '产品负责人' }
      });
      assert.equal(setupRes.statusCode, 201);
      assert.equal(setupRes.json().user.username, 'admin');
      assert.equal(setupRes.json().user.passwordHash, undefined);
      const setupCookie = extractCookiePair(setupRes.headers['set-cookie'], 'suria_v2_session');
      assert.ok(setupCookie, 'Expected suria_v2_session cookie from setup');

      // Duplicate setup rejected with 409
      const dupSetup = await authApp.inject({
        method: 'POST',
        url: '/api/auth/setup',
        payload: { username: 'other', password: 'AnotherPassword123' }
      });
      assert.equal(dupSetup.statusCode, 409);

      // Authenticated access succeeds
      const authProj = await authApp.inject({
        method: 'GET',
        url: '/api/projects',
        headers: { cookie: setupCookie }
      });
      assert.equal(authProj.statusCode, 200);
      assert.ok(authProj.json().projects.length >= 1);

      // Logout invalidates session
      const logoutRes = await authApp.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: setupCookie }
      });
      assert.equal(logoutRes.statusCode, 200);

      const afterLogoutProj = await authApp.inject({
        method: 'GET',
        url: '/api/projects',
        headers: { cookie: setupCookie }
      });
      assert.equal(afterLogoutProj.statusCode, 401);

      // Login with wrong password -> 401
      const badLogin = await authApp.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'wrong' }
      });
      assert.equal(badLogin.statusCode, 401);

      // Login with correct password -> 200 + session cookie
      const goodLogin = await authApp.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'StrongPassword123' }
      });
      assert.equal(goodLogin.statusCode, 200);
      const loginCookie = extractCookiePair(goodLogin.headers['set-cookie'], 'suria_v2_session');
      assert.ok(loginCookie);

      const meAfter = await authApp.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: loginCookie }
      });
      assert.equal(meAfter.json().authenticated, true);
      assert.equal(meAfter.json().user.username, 'admin');
    } finally {
      await authApp.close();
      rmSync(authDir, { recursive: true, force: true });
    }
  });

  it('Test 5: Ops API (issue-session, enter, diagnose) & HTTPS trustProxy cookie hygiene', async () => {
    const opsDir = mkdtempSync(join(tmpdir(), 'suria-v2-ops-test-'));
    const opsApp = await createApp({
      dbPath: join(opsDir, 'ops.db'),
      seedDemo: true,
      requireAuth: true,
      logger: false
    });

    const prevSecret = process.env.PERSIM_OPS_SECRET;
    try {
      // 1. Unconfigured env var -> 503
      delete process.env.PERSIM_OPS_SECRET;
      const unconfRes = await opsApp.inject({
        method: 'POST',
        url: '/api/ops/issue-session',
        payload: { ttlMinutes: 10 }
      });
      assert.equal(unconfRes.statusCode, 503);

      // 2. Configure valid secret (>= 16 chars)
      const opsSecret = 'suria-ops-secret-test-2026-abcdef';
      process.env.PERSIM_OPS_SECRET = opsSecret;

      // Missing header -> 401
      const missingSecretRes = await opsApp.inject({
        method: 'POST',
        url: '/api/ops/issue-session',
        payload: { ttlMinutes: 10 }
      });
      assert.equal(missingSecretRes.statusCode, 401);

      // Wrong header -> 403
      const wrongSecretRes = await opsApp.inject({
        method: 'POST',
        url: '/api/ops/issue-session',
        headers: { 'x-suria-ops-secret': 'wrong-secret-value-123456' },
        payload: { ttlMinutes: 10 }
      });
      assert.equal(wrongSecretRes.statusCode, 403);

      // No admin user initialized yet -> 400
      const noAdminRes = await opsApp.inject({
        method: 'POST',
        url: '/api/ops/issue-session',
        headers: { 'x-suria-ops-secret': opsSecret },
        payload: { ttlMinutes: 10, reason: 'pre-setup check' }
      });
      assert.equal(noAdminRes.statusCode, 400);

      // Initialize admin user (also verify Secure cookie when behind HTTPS proxy)
      const setupRes = await opsApp.inject({
        method: 'POST',
        url: '/api/auth/setup',
        headers: { 'x-forwarded-proto': 'https' },
        payload: { username: 'opsadmin', password: 'StrongPassword123', displayName: '运维管理员' }
      });
      assert.equal(setupRes.statusCode, 201);
      const rawSetCookie = String(
        Array.isArray(setupRes.headers['set-cookie'])
          ? setupRes.headers['set-cookie'].join('; ')
          : setupRes.headers['set-cookie'] ?? ''
      );
      assert.ok(rawSetCookie.includes('HttpOnly'), 'Session cookie must be HttpOnly');
      assert.ok(rawSetCookie.includes('SameSite=Lax'), 'Session cookie must be SameSite=Lax');
      assert.ok(rawSetCookie.includes('Secure'), 'Session cookie must be Secure under HTTPS proxy');

      // 3. Issue diagnostic ops session
      const issueRes = await opsApp.inject({
        method: 'POST',
        url: '/api/ops/issue-session',
        headers: { 'x-suria-ops-secret': opsSecret },
        payload: { ttlMinutes: 15, reason: 'automated-health-check' }
      });
      assert.equal(issueRes.statusCode, 200);
      const issued = issueRes.json();
      assert.equal(issued.ok, true);
      assert.ok(issued.expiresAt);
      assert.equal(issued.sessionCookie, undefined);
      assert.ok(issued.enterUrl.startsWith('/api/ops/enter?token='));

      // 4. GET /api/ops/enter sets valid session cookie and redirects 302 to /
      const enterRes = await opsApp.inject({
        method: 'GET',
        url: issued.enterUrl
      });
      assert.equal(enterRes.statusCode, 302);
      assert.equal(enterRes.headers.location, '/');
      const opsCookie = extractCookiePair(enterRes.headers['set-cookie'], 'suria_v2_session');
      assert.ok(opsCookie, 'Expected suria_v2_session cookie from /api/ops/enter');

      // Reusing one-time enter token fails with 401
      const replayEnterRes = await opsApp.inject({
        method: 'GET',
        url: issued.enterUrl
      });
      assert.equal(replayEnterRes.statusCode, 401);

      // Session cookie accesses protected /api/projects with 200
      const projRes = await opsApp.inject({
        method: 'GET',
        url: '/api/projects',
        headers: { cookie: opsCookie }
      });
      assert.equal(projRes.statusCode, 200);
      assert.ok(projRes.json().projects.length >= 1);

      // 5. GET /api/ops/diagnose
      const diagUnauth = await opsApp.inject({ method: 'GET', url: '/api/ops/diagnose' });
      assert.equal(diagUnauth.statusCode, 401);

      const diagRes = await opsApp.inject({
        method: 'GET',
        url: '/api/ops/diagnose',
        headers: { 'x-suria-ops-secret': opsSecret }
      });
      assert.equal(diagRes.statusCode, 200);
      const diag = diagRes.json();
      assert.equal(diag.ok, true);
      assert.equal(diag.version, workbenchVersion);
      assert.equal(diag.wal, true);
      assert.ok(diag.dbSizeBytes > 0);
      assert.equal(diag.tables.users, 1);
      assert.ok(diag.tables.sessions >= 2);
      assert.ok(diag.tables.projects >= 1);
      assert.equal(typeof diag.tables.knowledge_rules, 'number');
      assert.ok(Array.isArray(diag.projects) && diag.projects.length >= 1);
      assert.ok(
        diag.recentAudits.some((a: { action: string }) => a.action === 'ops.issue_session'),
        'recentAudits should include ops.issue_session'
      );
      assert.ok(
        diag.recentAudits.some((a: { action: string }) => a.action === 'ops.enter'),
        'recentAudits should include ops.enter'
      );
    } finally {
      if (prevSecret === undefined) {
        delete process.env.PERSIM_OPS_SECRET;
      } else {
        process.env.PERSIM_OPS_SECRET = prevSecret;
      }
      await opsApp.close();
      rmSync(opsDir, { recursive: true, force: true });
    }
  });
});
