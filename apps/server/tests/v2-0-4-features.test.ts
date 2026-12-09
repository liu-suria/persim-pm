import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';

function extractCookieHeader(setCookies: string | string[] | undefined): string {
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  return list
    .map(raw => raw.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

describe('Suria PM v2.0.4 System Settings, Site Context, CRUD, Notifications & Search', () => {
  let tempDir: string;
  let app: FastifyInstance;
  let authApp: FastifyInstance;
  let projectAId: string;
  let projectASlug: string;
  let projectBId: string;
  let projectBSlug: string;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v204-test-'));
    const dbPath = join(tempDir, 'suria-v204.db');
    app = await createApp({ dbPath, seedDemo: false, logger: false });

    const projARes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'V204 Alpha 产品',
        company: 'Alpha Labs',
        summary: '用于 v2.0.4 评审站与 CRUD 验证',
        publicDomain: 'https://review-v204.alpha.example.com',
        brandColor: '#D95D39'
      }
    });
    assert.equal(projARes.statusCode, 201);
    projectAId = projARes.json().id;
    projectASlug = projARes.json().slug;

    const projBRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'V204 Beta 产品',
        company: 'Beta Labs',
        publicDomain: 'review-v204.beta.example.com',
        brandColor: '#2563EB'
      }
    });
    assert.equal(projBRes.statusCode, 201);
    projectBId = projBRes.json().id;
    projectBSlug = projBRes.json().slug;

    // Second app instance sharing the same SQLite DB with requireAuth: true
    authApp = await createApp({ dbPath, seedDemo: false, logger: false, requireAuth: true });
  });

  after(async () => {
    await authApp.close();
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: System settings GET/PATCH, SQLite backup VACUUM INTO, and host-guard blocking /api/system/*', async () => {
    // Derived workbenchUrl from forwarded headers when not set in DB
    const initialRes = await app.inject({
      method: 'GET',
      url: '/api/system/settings',
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'pm.custom.example.com'
      }
    });
    assert.equal(initialRes.statusCode, 200);
    const initial = initialRes.json();
    assert.equal(initial.workbenchUrl, 'https://pm.custom.example.com');
    assert.equal(initial.previewUrlTemplate, '{workbenchUrl}/preview/{slug}');
    assert.equal(initial.siteName, '柿柿 AI · 产品工作台');

    // Invalid workbenchUrl rejected
    const badPatch = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: { workbenchUrl: 'not-a-url' }
    });
    assert.equal(badPatch.statusCode, 400);

    // Valid PATCH persists to SQLite
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: {
        workbenchUrl: 'https://pm.example.com/',
        previewUrlTemplate: '{workbenchUrl}/r/{slug}',
        siteName: '柿柿 AI · 企业工作台'
      }
    });
    assert.equal(patchRes.statusCode, 200);
    assert.deepEqual(patchRes.json(), {
      workbenchUrl: 'https://pm.example.com',
      previewUrlTemplate: '{workbenchUrl}/r/{slug}',
      siteName: '柿柿 AI · 企业工作台',
      proxyUrl: '',
      proxyConfigured: false,
      proxyForGithub: false
    });

    const reloaded = await app.inject({ method: 'GET', url: '/api/system/settings' });
    assert.equal(reloaded.statusCode, 200);
    assert.equal(reloaded.json().workbenchUrl, 'https://pm.example.com');
    assert.equal(reloaded.json().siteName, '柿柿 AI · 企业工作台');

    // Online backup returns valid SQLite binary
    const backupRes = await app.inject({ method: 'GET', url: '/api/system/backup' });
    assert.equal(backupRes.statusCode, 200);
    assert.equal(backupRes.headers['content-type'], 'application/octet-stream');
    assert.match(
      String(backupRes.headers['content-disposition']),
      /^attachment; filename="suria-v2-redacted-export-\d{8}-\d{6}\.sqlite"$/
    );
    const headerStr = backupRes.rawPayload.subarray(0, 16).toString('utf8');
    assert.equal(headerStr, 'SQLite format 3\0');

    // Formal review host blocks /api/system/* with 404
    const reviewHost = 'review-v204.alpha.example.com';
    const blockedSettings = await app.inject({
      method: 'GET',
      url: '/api/system/settings',
      headers: { host: reviewHost }
    });
    assert.equal(blockedSettings.statusCode, 404);

    const blockedBackup = await app.inject({
      method: 'GET',
      url: '/api/system/backup',
      headers: { host: reviewHost }
    });
    assert.equal(blockedBackup.statusCode, 404);
  });

  it('Test 2: Site context (workbench vs formal review host & query), slug auth cookies, project annotations, and review-logout', async () => {
    const reviewHost = 'review-v204.alpha.example.com';

    // Workbench mode site-context is accessible even with requireAuth: true
    const wbCtx = await authApp.inject({
      method: 'GET',
      url: '/api/site-context',
      headers: { host: 'pm.example.com' }
    });
    assert.equal(wbCtx.statusCode, 200);
    assert.equal(wbCtx.json().mode, 'workbench');
    assert.equal(wbCtx.json().siteName, '柿柿 AI · 企业工作台');

    // Formal review mode via host
    const hostCtx = await authApp.inject({
      method: 'GET',
      url: '/api/site-context',
      headers: { host: reviewHost }
    });
    assert.equal(hostCtx.statusCode, 200);
    assert.equal(hostCtx.json().mode, 'formal-review');
    assert.equal(hostCtx.json().project.id, projectAId);
    assert.equal(hostCtx.json().project.slug, projectASlug);
    assert.equal(hostCtx.json().authenticated, false);
    assert.equal(hostCtx.json().authType, null);

    // Formal review mode via query parameter using slug
    const queryCtx = await authApp.inject({
      method: 'GET',
      url: `/api/site-context?mode=formal-review&projectId=${projectASlug}`,
      headers: { host: 'pm.example.com' }
    });
    assert.equal(queryCtx.statusCode, 401);

    // Create a project member for Project A
    const createMem = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/members`,
      payload: {
        scopeType: 'project',
        username: 'client_alice',
        displayName: 'Alice 客户评审',
        role: 'customer',
        password: 'review-password-123'
      }
    });
    assert.equal(createMem.statusCode, 201);

    // Log in via formal review host using project slug
    const loginRes = await authApp.inject({
      method: 'POST',
      url: `/api/projects/${projectASlug}/review-login`,
      headers: { host: reviewHost },
      payload: { username: 'client_alice', password: 'review-password-123' }
    });
    assert.equal(loginRes.statusCode, 200);
    const memberCookie = extractCookieHeader(loginRes.headers['set-cookie']);
    assert.ok(memberCookie.includes('suria_v2_member='));

    // Site context now shows authenticated member
    const authedCtx = await authApp.inject({
      method: 'GET',
      url: '/api/site-context',
      headers: { host: reviewHost, cookie: memberCookie }
    });
    assert.equal(authedCtx.statusCode, 200);
    assert.equal(authedCtx.json().authenticated, true);
    assert.equal(authedCtx.json().authType, 'member');
    assert.equal(authedCtx.json().member.username, 'client_alice');

    // Review data accessible by SLUG with member cookie under requireAuth: true
    const reviewDataBySlug = await authApp.inject({
      method: 'GET',
      url: `/api/projects/${projectASlug}/review-data`,
      headers: { host: reviewHost, cookie: memberCookie }
    });
    assert.equal(reviewDataBySlug.statusCode, 200);
    assert.equal(reviewDataBySlug.json().project.id, projectAId);

    // Post & list annotations on formal review host using SLUG
    const postAnn = await authApp.inject({
      method: 'POST',
      url: `/api/projects/${projectASlug}/annotations`,
      headers: { host: reviewHost, cookie: memberCookie },
      payload: {
        content: '顶部导航按钮字号可以再放大一些',
        authorName: 'Alice 客户评审',
        authorRole: 'customer',
        xPct: 32.5,
        yPct: 18.0
      }
    });
    assert.equal(postAnn.statusCode, 201);
    assert.equal(postAnn.json().annotation.projectId, projectAId);

    const listAnn = await authApp.inject({
      method: 'GET',
      url: `/api/projects/${projectASlug}/annotations`,
      headers: { host: reviewHost, cookie: memberCookie }
    });
    assert.equal(listAnn.statusCode, 200);
    assert.equal(listAnn.json().annotations.length, 1);

    // Cross-project annotations on formal review host must 404
    const crossAnn = await authApp.inject({
      method: 'GET',
      url: `/api/projects/${projectBSlug}/annotations`,
      headers: { host: reviewHost, cookie: memberCookie }
    });
    assert.equal(crossAnn.statusCode, 404);

    // Review logout clears cookies on formal review host
    const logoutRes = await authApp.inject({
      method: 'POST',
      url: `/api/projects/${projectASlug}/review-logout`,
      headers: { host: reviewHost, cookie: memberCookie }
    });
    assert.equal(logoutRes.statusCode, 200);
    assert.equal(logoutRes.json().ok, true);
    const clearedCookies = String(logoutRes.headers['set-cookie']);
    assert.ok(clearedCookies.includes('suria_v2_member='));
    assert.ok(clearedCookies.includes('suria_v2_guest='));
  });

  it('Test 3: Missing CRUD routes for requirements, pages, contracts, and work orders + comments', async () => {
    // Create requirement + page + draft
    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/requirements`,
      payload: {
        title: '待删除与编辑测试需求',
        initialPrdMarkdown: '# PRD Draft'
      }
    });
    assert.equal(reqRes.statusCode, 201);
    const reqId = reqRes.json().id;

    const pageRes = await app.inject({
      method: 'POST',
      url: `/api/requirements/${reqId}/pages`,
      payload: {
        title: '旧页面标题',
        code: 'PG-OLD',
        initialHtml: '<h1>Old Page</h1>'
      }
    });
    assert.equal(pageRes.statusCode, 201);
    const pageId = pageRes.json().id;

    // PATCH /api/pages/:id
    const patchPage = await app.inject({
      method: 'PATCH',
      url: `/api/pages/${pageId}`,
      payload: {
        title: '新页面标题',
        code: 'PG-NEW',
        entryFile: 'new-page.html',
        sortOrder: 5
      }
    });
    assert.equal(patchPage.statusCode, 200);
    assert.equal(patchPage.json().title, '新页面标题');
    assert.equal(patchPage.json().code, 'PG-NEW');
    assert.equal(patchPage.json().entryFile, 'new-page.html');
    assert.equal(patchPage.json().sortOrder, 5);

    // DELETE /api/pages/:id
    const delPage = await app.inject({ method: 'DELETE', url: `/api/pages/${pageId}` });
    assert.equal(delPage.statusCode, 200);
    assert.equal(delPage.json().ok, true);

    // v2.7.14: delete moves the page to the trash; purge cleans up its drafts
    assert.equal((await app.inject({ method: 'GET', url: `/api/drafts/page_html/${pageId}` })).statusCode, 404);
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/pages/${pageId}/purge` })).statusCode, 200);
    const orphanPageDraft = app.db
      .prepare(`SELECT COUNT(*) AS c FROM working_drafts WHERE entity_type = 'page_html' AND entity_id = ?`)
      .get(pageId) as { c: number };
    assert.equal(Number(orphanPageDraft.c), 0);

    // DELETE /api/requirements/:id
    const delReq = await app.inject({ method: 'DELETE', url: `/api/requirements/${reqId}` });
    assert.equal(delReq.statusCode, 200);
    assert.equal(delReq.json().ok, true);
    assert.equal((await app.inject({ method: 'DELETE', url: `/api/requirements/${reqId}/purge` })).statusCode, 200);

    const orphanReqDraft = app.db
      .prepare(`SELECT COUNT(*) AS c FROM working_drafts WHERE entity_type = 'requirement_prd' AND entity_id = ?`)
      .get(reqId) as { c: number };
    assert.equal(Number(orphanReqDraft.c), 0);

    // Contracts PATCH & DELETE
    const ctrRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/contracts`,
      payload: {
        title: '订单接口契约',
        version: '1.0.0',
        format: 'json',
        specText: JSON.stringify({
          openapi: '3.0.3',
          paths: { '/api/orders': { get: { summary: 'List orders' } } }
        })
      }
    });
    assert.equal(ctrRes.statusCode, 201);
    const contractId = ctrRes.json().contract.id;

    const patchCtr = await app.inject({
      method: 'PATCH',
      url: `/api/contracts/${contractId}`,
      payload: {
        title: '订单接口契约 v2',
        version: '2.0.0',
        status: 'deprecated',
        specText: JSON.stringify({
          openapi: '3.0.3',
          paths: {
            '/api/orders': { get: { summary: 'List orders' }, post: { summary: 'Create order' } }
          }
        })
      }
    });
    assert.equal(patchCtr.statusCode, 200);
    assert.equal(patchCtr.json().contract.title, '订单接口契约 v2');
    assert.equal(patchCtr.json().contract.status, 'deprecated');
    assert.equal(patchCtr.json().contract.endpointCount, 2);

    // 'active' alias maps cleanly to 'published'
    const reactivateCtr = await app.inject({
      method: 'PATCH',
      url: `/api/contracts/${contractId}`,
      payload: { status: 'active' }
    });
    assert.equal(reactivateCtr.statusCode, 200);
    assert.equal(reactivateCtr.json().contract.status, 'published');

    const delCtr = await app.inject({ method: 'DELETE', url: `/api/contracts/${contractId}` });
    assert.equal(delCtr.statusCode, 200);
    assert.equal(delCtr.json().ok, true);

    // Work Orders PATCH (summary/assignee/status), comments GET/POST, DELETE
    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/work-orders`,
      payload: {
        title: '首页卡片动效优化工单',
        goal: '优化卡片 hover 反馈'
      }
    });
    assert.equal(woRes.statusCode, 201);
    const woId = woRes.json().workOrder.id;

    const patchWo = await app.inject({
      method: 'PATCH',
      url: `/api/work-orders/${woId}`,
      payload: {
        title: '首页卡片动效优化工单（已更新）',
        summary: '增加 150ms 缓动过渡',
        status: 'in_progress',
        priority: 'p0',
        assignee: 'fe-ai'
      }
    });
    assert.equal(patchWo.statusCode, 200);
    assert.equal(patchWo.json().workOrder.goal, '增加 150ms 缓动过渡');
    assert.equal(patchWo.json().workOrder.assignee, 'fe-ai');
    assert.equal(patchWo.json().workOrder.status, 'in_progress');

    const postComment = await app.inject({
      method: 'POST',
      url: `/api/work-orders/${woId}/comments`,
      payload: {
        authorName: '产品经理',
        authorRole: 'pm',
        content: '请优先保证移动端滑动流畅度'
      }
    });
    assert.equal(postComment.statusCode, 201);
    assert.equal(postComment.json().comment.content, '请优先保证移动端滑动流畅度');

    const getComments = await app.inject({
      method: 'GET',
      url: `/api/work-orders/${woId}/comments`
    });
    assert.equal(getComments.statusCode, 200);
    assert.equal(getComments.json().comments.length, 1);

    const delWo = await app.inject({ method: 'DELETE', url: `/api/work-orders/${woId}` });
    assert.equal(delWo.statusCode, 200);
    assert.equal(delWo.json().ok, true);

    const deletedComments = app.db
      .prepare('SELECT COUNT(*) AS c FROM work_order_comments WHERE work_order_id = ?')
      .get(woId) as { c: number };
    assert.equal(Number(deletedComments.c), 0);
  });

  it('Test 4: Notifications inbox & expanded global search (workOrders, devIssues, prompts)', async () => {
    // Clear existing notifications from earlier tests
    await app.inject({ method: 'POST', url: '/api/notifications/read-all' });

    // Create work order -> notification
    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/work-orders`,
      payload: {
        title: '通知与搜索联调工单-Omega',
        goal: '验证全局检索与通知推送'
      }
    });
    assert.equal(woRes.statusCode, 201);
    const woId = woRes.json().workOrder.id;

    const stageUrl = `/api/work-orders/${woId}/stage-action`;
    await app.inject({ method: 'POST', url: stageUrl, payload: { action: 'confirm_scope' } });
    await app.inject({ method: 'POST', url: stageUrl, payload: { action: 'submit_review' } });
    // Rework & Accept -> notifications
    await app.inject({
      method: 'POST',
      url: `/api/work-orders/${woId}/rework-with-annotations`,
      payload: { note: '按钮对比度不足' }
    });
    await app.inject({ method: 'POST', url: stageUrl, payload: { action: 'start_task', taskId: 'prototype' } });
    // v2.7.14: the AI resubmits before the PM can accept.
    await app.inject({
      method: 'PATCH',
      url: `/api/work-orders/${woId}`,
      payload: { status: 'awaiting_review' }
    });
    await app.inject({
      method: 'POST',
      url: `/api/work-orders/${woId}/accept`,
      payload: { note: '已达标' }
    });

    // The issue notification needs a recipient matched by its project rule.
    const memberRes = await app.inject({ method: 'POST', url: `/api/projects/${projectAId}/members`,
      payload: { username: 'issue_reader', password: 'review-password-123', role: 'pm', scopeType: 'project' } });
    assert.equal(memberRes.statusCode, 201, memberRes.body);

    // Create dev issue & reply -> notifications
    const issueRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/dev-issues`,
      payload: {
        title: 'Omega 接口字段类型确认',
        description: 'price 字段返回分还是元？'
      }
    });
    assert.equal(issueRes.statusCode, 201);
    const issueId = issueRes.json().issue.id;

    await app.inject({
      method: 'PATCH',
      url: `/api/dev-issues/${issueId}`,
      payload: { reply: '统一以分为单位返回整数', status: 'resolved' }
    });

    // Check unread notifications (should have 5 new unread items)
    const notifRes = await app.inject({
      method: 'GET',
      url: '/api/notifications?unreadOnly=1&limit=30'
    });
    assert.equal(notifRes.statusCode, 200);
    const notifData = notifRes.json();
    assert.equal(notifData.unreadCount, 5);
    assert.equal(notifData.items.length, 5);

    // Mark one as read
    const firstId = notifData.items[0].id;
    const readOne = await app.inject({
      method: 'POST',
      url: `/api/notifications/${firstId}/read`
    });
    assert.equal(readOne.statusCode, 200);

    const afterOne = await app.inject({
      method: 'GET',
      url: '/api/notifications?unreadOnly=1'
    });
    assert.equal(afterOne.json().unreadCount, 4);

    // Mark all as read
    const readAll = await app.inject({ method: 'POST', url: '/api/notifications/read-all' });
    assert.equal(readAll.statusCode, 200);

    const afterAll = await app.inject({
      method: 'GET',
      url: '/api/notifications?unreadOnly=1'
    });
    assert.equal(afterAll.json().unreadCount, 0);
    assert.equal(afterAll.json().items.length, 0);

    // Create a prompt template for search verification
    const promptRes = await app.inject({
      method: 'POST',
      url: '/api/prompts',
      payload: {
        slug: 'omega-review-prompt',
        role: 'product',
        title: 'Omega 专属评审提示词',
        description: '用于验证全局搜索提示词命中',
        content: '你是资深产品评审专家。'
      }
    });
    assert.equal(promptRes.statusCode, 201);

    // Expanded global search hits workOrders, devIssues, and prompts
    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/search?q=Omega'
    });
    assert.equal(searchRes.statusCode, 200);
    const search = searchRes.json();
    assert.ok(search.workOrders.some((w: { id: string }) => w.id === woId));
    assert.ok(search.devIssues.some((i: { id: string }) => i.id === issueId));
    assert.ok(search.prompts.some((p: { slug: string }) => p.slug === 'omega-review-prompt'));
  });
});
