import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { memberNotificationFilter } from '../src/modules/notifications/visibility.js';

function extractCookieHeader(
  setCookieHeader: string | string[] | undefined,
  cookieName: string
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const matched = list.find(item => item.startsWith(`${cookieName}=`));
  assert.ok(matched, `Expected Set-Cookie header for ${cookieName}`);
  return matched.split(';')[0]!;
}

describe('Suria PM v2 Annotations, Member Self-Service Password & Configurable Notification Routing', () => {
  let app: FastifyInstance;
  let adminCookie: string;

  let projectId: string;
  let projectSlug: string;
  let requirementId: string;
  let pageId: string;
  let workOrderId: string;

  let pmMemberId: string;
  let frontendMemberId: string;
  let qaMemberId: string;
  let customerMemberId: string;

  let pmCookie: string;
  let frontendCookie: string;
  let qaCookie: string;
  let customerCookie: string;

  const reviewHost = 'review.ann-notify.example.com';

  before(async () => {
    app = await createApp({
      dbPath: ':memory:',
      seedDemo: false,
      logger: false,
      requireAuth: true
    });

    // 1. Setup workbench admin
    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: {
        username: 'admin',
        password: 'Workbench-Owner-2026',
        displayName: 'Workbench Admin'
      }
    });
    assert.equal(setupRes.statusCode, 201);
    adminCookie = extractCookieHeader(setupRes.headers['set-cookie'], 'suria_v2_session');

    // 2. Create project with formal review host
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Annotations & Notifications E2E Project',
        company: 'Suria QA Corp',
        publicDomain: `https://${reviewHost}`,
        brandColor: '#D95D39'
      }
    });
    assert.equal(projRes.statusCode, 201);
    projectId = projRes.json().id;
    projectSlug = projRes.json().slug;

    // 3. Create requirement, page, and work order
    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      headers: { cookie: adminCookie },
      payload: {
        code: 'REQ-ANN-01',
        title: '评审批注与消息路由闭环需求',
        summary: '验证评审批注 CRUD、工单 Brief 闭环、自助改密及通知路由'
      }
    });
    assert.equal(reqRes.statusCode, 201);
    requirementId = reqRes.json().id;

    const pageRes = await app.inject({
      method: 'POST',
      url: `/api/requirements/${requirementId}/pages`,
      headers: { cookie: adminCookie },
      payload: {
        code: 'PG-ANN-01',
        title: '订单结算评审页',
        entryFile: 'checkout.html'
      }
    });
    assert.equal(pageRes.statusCode, 201);
    pageId = pageRes.json().id;

    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/work-orders`,
      headers: { cookie: adminCookie },
      payload: {
        title: '优化订单结算页交互',
        goal: '根据评审批注完成结算页交互与校验修复',
        requirementId,
        pageId,
        workflowType: 'prototype'
      }
    });
    assert.equal(woRes.statusCode, 201);
    workOrderId = woRes.json().workOrder.id;

    // 4. Create project members: pm, frontend, qa, customer
    const memberSpecs = [
      { username: 'pm_alice', displayName: 'Alice PM', role: 'pm', password: 'pm-secret-1' },
      {
        username: 'fe_bob',
        displayName: 'Bob Frontend',
        role: 'frontend',
        password: 'fe-secret-1'
      },
      { username: 'qa_carol', displayName: 'Carol QA', role: 'qa', password: 'qa-secret-1' },
      {
        username: 'cust_dave',
        displayName: 'Dave Customer',
        role: 'customer',
        password: 'cust-secret-1'
      }
    ];

    const createdMembers: Record<string, string> = {};
    for (const spec of memberSpecs) {
      const mRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/members`,
        headers: { cookie: adminCookie },
        payload: { scopeType: 'project', ...spec }
      });
      assert.equal(mRes.statusCode, 201);
      createdMembers[spec.role] = mRes.json().member.id;
    }
    pmMemberId = createdMembers.pm!;
    frontendMemberId = createdMembers.frontend!;
    qaMemberId = createdMembers.qa!;
    customerMemberId = createdMembers.customer!;

    // 5. Log in each member via /api/projects/:id/review-login
    const loginMember = async (username: string, password: string): Promise<string> => {
      const loginRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectSlug}/review-login`,
        headers: { host: reviewHost },
        payload: { username, password }
      });
      assert.equal(loginRes.statusCode, 200);
      assert.equal(loginRes.json().ok, true);
      return extractCookieHeader(loginRes.headers['set-cookie'], 'suria_v2_member');
    };

    pmCookie = await loginMember('pm_alice', 'pm-secret-1');
    frontendCookie = await loginMember('fe_bob', 'fe-secret-1');
    qaCookie = await loginMember('qa_carol', 'qa-secret-1');
    customerCookie = await loginMember('cust_dave', 'cust-secret-1');
  });

  after(async () => {
    await app.close();
  });

  it('Flow 1: Global Review Annotations CRUD, Comments & Work Order / MCP Brief Closed-Loop', async () => {
    // 1. Member posts an annotation on the page (unassigned to workOrderId directly)
    const createAnnRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations`,
      headers: { host: reviewHost, cookie: frontendCookie },
      payload: {
        pageId,
        targetType: 'page',
        category: 'interaction',
        xPct: 42.5,
        yPct: 68.0,
        cssSelector: '#submit-order-btn',
        elementTag: 'button',
        anchorText: '提交订单',
        content: '提交订单按钮缺少防重复点击 loading 状态',
        authorName: 'Bob Frontend',
        authorRole: 'frontend'
      }
    });
    assert.equal(createAnnRes.statusCode, 201);
    const createdAnn = createAnnRes.json().annotation;
    assert.ok(createdAnn.id);
    assert.equal(createdAnn.pageId, pageId);
    assert.equal(createdAnn.status, 'open');
    assert.deepEqual(createdAnn.comments, []);

    // 2. Member edits the annotation content via PATCH /api/projects/:id/annotations/:annId
    const updatedContent = '提交订单按钮需增加 loading 态并在 3 秒内禁止重复点击';
    const patchContentRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/annotations/${createdAnn.id}`,
      headers: { host: reviewHost, cookie: frontendCookie },
      payload: { content: updatedContent }
    });
    assert.equal(patchContentRes.statusCode, 200);
    assert.equal(patchContentRes.json().annotation.content, updatedContent);

    // 3. Member adds a comment via POST /api/projects/:id/annotations/:annId/comments
    const commentContent = '已确认交互规范，后端接口也同步加了幂等 token 校验';
    const addCommentRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations/${createdAnn.id}/comments`,
      headers: { host: reviewHost, cookie: pmCookie },
      payload: {
        content: commentContent,
        authorName: 'Alice PM',
        authorRole: 'pm'
      }
    });
    assert.equal(addCommentRes.statusCode, 201);
    const commentBody = addCommentRes.json();
    assert.equal(commentBody.comment.content, commentContent);
    assert.equal(commentBody.comment.authorName, 'Alice PM');
    assert.equal(commentBody.annotation.comments.length, 1);

    // 4. GET /api/projects/:id/annotations returns updated content + comments array
    const listProjAnnRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/annotations?pageId=${pageId}`,
      headers: { host: reviewHost, cookie: frontendCookie }
    });
    assert.equal(listProjAnnRes.statusCode, 200);
    const projAnns = listProjAnnRes.json().annotations as Array<{
      id: string;
      content: string;
      status: string;
      comments: Array<{ content: string; authorName: string }>;
    }>;
    const matchedProjAnn = projAnns.find(a => a.id === createdAnn.id);
    assert.ok(matchedProjAnn, 'Expected created annotation in project annotations list');
    assert.equal(matchedProjAnn.content, updatedContent);
    assert.equal(matchedProjAnn.comments.length, 1);
    assert.equal(matchedProjAnn.comments[0]!.content, commentContent);

    // 5. GET /api/annotations?projectId=...&workOrderId=...&requirementId=...&includeUnassigned=1
    //    includes the unassigned page annotation + comments
    const closedLoopRes = await app.inject({
      method: 'GET',
      url: `/api/annotations?projectId=${projectId}&workOrderId=${workOrderId}&requirementId=${requirementId}&includeUnassigned=1`,
      headers: { cookie: adminCookie }
    });
    assert.equal(closedLoopRes.statusCode, 200);
    const closedLoopAnns = closedLoopRes.json().annotations as Array<{
      id: string;
      content: string;
      comments: Array<{ content: string }>;
    }>;
    const matchedClosedLoop = closedLoopAnns.find(a => a.id === createdAnn.id);
    assert.ok(matchedClosedLoop, 'Expected unassigned page annotation in work order closed-loop query');
    assert.equal(matchedClosedLoop.content, updatedContent);
    assert.equal(matchedClosedLoop.comments.length, 1);
    assert.equal(matchedClosedLoop.comments[0]!.content, commentContent);

    // 6. GET /api/work-orders/:id/brief includes the annotation and its comment thread
    const briefRes = await app.inject({
      method: 'GET',
      url: `/api/work-orders/${workOrderId}/brief`,
      headers: { cookie: adminCookie }
    });
    assert.equal(briefRes.statusCode, 200);
    const briefBody = briefRes.json();
    assert.equal(briefBody.metadata.openAnnotationCount, 1);
    assert.ok(
      typeof briefBody.fullBrief === 'string' && briefBody.fullBrief.includes(updatedContent),
      'Expected fullBrief to include updated annotation content'
    );
    assert.ok(
      briefBody.fullBrief.includes(commentContent),
      'Expected fullBrief to include annotation comment thread'
    );
    assert.ok(
      briefBody.fullBrief.includes('Alice PM'),
      'Expected fullBrief to include comment author'
    );

    // 7. Member marks annotation resolved -> PATCH { status: 'resolved' }
    const resolveRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/annotations/${createdAnn.id}`,
      headers: { host: reviewHost, cookie: pmCookie },
      payload: { status: 'resolved' }
    });
    assert.equal(resolveRes.statusCode, 200);
    assert.equal(resolveRes.json().annotation.status, 'resolved');

    // Verify resolved annotation is no longer counted as open in work order brief
    const briefAfterResolve = await app.inject({
      method: 'GET',
      url: `/api/work-orders/${workOrderId}/brief`,
      headers: { cookie: adminCookie }
    });
    assert.equal(briefAfterResolve.statusCode, 200);
    assert.equal(briefAfterResolve.json().metadata.openAnnotationCount, 0);

    // 8. Create another annotation and delete it via DELETE /api/projects/:id/annotations/:annId
    const secondAnnRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations`,
      headers: { host: reviewHost, cookie: qaCookie },
      payload: {
        pageId,
        targetType: 'page',
        content: '临时批注待删除',
        authorName: 'Carol QA',
        authorRole: 'qa'
      }
    });
    assert.equal(secondAnnRes.statusCode, 201);
    const secondAnnId = secondAnnRes.json().annotation.id;

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/annotations/${secondAnnId}`,
      headers: { host: reviewHost, cookie: qaCookie }
    });
    assert.equal(deleteRes.statusCode, 200);
    assert.deepEqual(deleteRes.json(), { deleted: true, id: secondAnnId });

    // Confirm deleted annotation is gone
    const verifyDeletedRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/annotations?pageId=${pageId}`,
      headers: { host: reviewHost, cookie: qaCookie }
    });
    assert.equal(verifyDeletedRes.statusCode, 200);
    const remainingIds = (verifyDeletedRes.json().annotations as Array<{ id: string }>).map(
      a => a.id
    );
    assert.ok(!remainingIds.includes(secondAnnId), 'Deleted annotation should not be returned');
    assert.ok(remainingIds.includes(createdAnn.id), 'Resolved annotation should still exist');
  });

  it('Flow 2: Member Self-Service Password Change', async () => {
    // 1. Wrong currentPassword -> 401
    const wrongPwdRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-password`,
      headers: { host: reviewHost, cookie: frontendCookie },
      payload: {
        currentPassword: 'wrong-current-password',
        newPassword: 'fe-new-secret-2'
      }
    });
    assert.equal(wrongPwdRes.statusCode, 401);

    // 2. Valid currentPassword + newPassword -> 200 { ok: true }
    const changePwdRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-password`,
      headers: { host: reviewHost, cookie: frontendCookie },
      payload: {
        currentPassword: 'fe-secret-1',
        newPassword: 'fe-new-secret-2'
      }
    });
    assert.equal(changePwdRes.statusCode, 200);
    assert.deepEqual(changePwdRes.json(), { ok: true });

    // 3. Old password fails with 401 on review-login
    const oldLoginRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-login`,
      headers: { host: reviewHost },
      payload: { username: 'fe_bob', password: 'fe-secret-1' }
    });
    assert.equal(oldLoginRes.statusCode, 401);

    // 4. New password succeeds on review-login
    const newLoginRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-login`,
      headers: { host: reviewHost },
      payload: { username: 'fe_bob', password: 'fe-new-secret-2' }
    });
    assert.equal(newLoginRes.statusCode, 200);
    assert.equal(newLoginRes.json().ok, true);
    assert.equal(newLoginRes.json().member.id, frontendMemberId);
    frontendCookie = extractCookieHeader(newLoginRes.headers['set-cookie'], 'suria_v2_member');
  });

  it('Flow 3: Configurable Notification Routing Rules, Per-Account Read Isolation & Targeted Release Notify', async () => {
    // 1. GET /api/projects/:id/notification-rules returns defaults
    const getRulesRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/notification-rules`,
      headers: { cookie: adminCookie }
    });
    assert.equal(getRulesRes.statusCode, 200);
    const rulesBody = getRulesRes.json();
    assert.ok(Array.isArray(rulesBody.rules.statusRules.ready));
    assert.ok(rulesBody.rules.statusRules.ready.includes('frontend'));
    assert.ok(rulesBody.rules.statusRules.ready.includes('qa'));
    assert.ok(Array.isArray(rulesBody.rules.statusRules.testing));
    assert.ok(rulesBody.rules.statusRules.testing.includes('qa'));

    // Move requirement to 'organizing' first (new requirements start in 'ready'),
    // then clear existing unread items for frontend & qa so unread counts are exact.
    const toOrgRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-status`,
      headers: { host: reviewHost, cookie: pmCookie },
      payload: { kind: 'requirement', id: requirementId, status: 'organizing' }
    });
    assert.equal(toOrgRes.statusCode, 200);

    for (const cookie of [frontendCookie, qaCookie]) {
      const readAllRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-notifications/read-all`,
        headers: { host: reviewHost, cookie }
      });
      assert.equal(readAllRes.statusCode, 200);
    }

    // 2. PM updates status of requirement to 'ready'
    const toReadyRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-status`,
      headers: { host: reviewHost, cookie: pmCookie },
      payload: { kind: 'requirement', id: requirementId, status: 'ready' }
    });
    assert.equal(toReadyRes.statusCode, 200);
    assert.equal(toReadyRes.json().reviewStatus, 'ready');

    // 3. Verify frontend sees the unread status_changed notification, while customer does NOT
    const feNotifsRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: frontendCookie }
    });
    assert.equal(feNotifsRes.statusCode, 200);
    const feNotifs = feNotifsRes.json() as {
      items: Array<{ id: string; type: string; entityId: string | null; isRead: boolean }>;
      unreadCount: number;
    };
    assert.equal(feNotifs.unreadCount, 1);
    const readyNotif = feNotifs.items.find(
      n => n.type === 'status_changed' && n.entityId === requirementId && !n.isRead
    );
    assert.ok(readyNotif, 'Expected frontend member to receive unread status_changed notification');

    const custNotifsRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: customerCookie }
    });
    assert.equal(custNotifsRes.statusCode, 200);
    const custNotifs = custNotifsRes.json().items as Array<{ id: string; type: string }>;
    assert.ok(
      !custNotifs.some(n => n.id === readyNotif.id || n.type === 'status_changed'),
      'Customer member must NOT see status_changed notifications'
    );

    // 4. Frontend marks it read -> frontend unreadCount drops to 0, while QA STILL sees it unread!
    const feMarkReadRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-notifications/${readyNotif.id}/read`,
      headers: { host: reviewHost, cookie: frontendCookie }
    });
    assert.equal(feMarkReadRes.statusCode, 200);
    assert.deepEqual(feMarkReadRes.json(), { ok: true, id: readyNotif.id });

    const feAfterReadRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: frontendCookie }
    });
    assert.equal(feAfterReadRes.statusCode, 200);
    assert.equal(feAfterReadRes.json().unreadCount, 0);
    const feUpdatedItem = (
      feAfterReadRes.json().items as Array<{ id: string; isRead: boolean }>
    ).find(n => n.id === readyNotif.id);
    assert.ok(feUpdatedItem);
    assert.equal(feUpdatedItem.isRead, true);

    const qaNotifsRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: qaCookie }
    });
    assert.equal(qaNotifsRes.statusCode, 200);
    assert.equal(qaNotifsRes.json().unreadCount, 1);
    const qaSameItem = (
      qaNotifsRes.json().items as Array<{ id: string; isRead: boolean }>
    ).find(n => n.id === readyNotif.id);
    assert.ok(qaSameItem, 'QA should see the same status_changed notification');
    assert.equal(
      qaSameItem.isRead,
      false,
      'Per-account read isolation: QA must still see the notification as unread'
    );

    // 5. Workbench admin updates rules via PUT /api/projects/:id/notification-rules
    //    setting testing -> ['qa'] only, and verifies persistence + routing behavior
    const putRulesRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/notification-rules`,
      headers: { cookie: adminCookie },
      payload: {
        rules: {
          ...rulesBody.rules,
          statusRules: {
            ...rulesBody.rules.statusRules,
            testing: ['qa']
          }
        }
      }
    });
    assert.equal(putRulesRes.statusCode, 200);
    assert.equal(putRulesRes.json().ok, true);
    assert.deepEqual(putRulesRes.json().rules.statusRules.testing, ['qa']);

    const verifyRulesRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/notification-rules`,
      headers: { cookie: adminCookie }
    });
    assert.equal(verifyRulesRes.statusCode, 200);
    assert.deepEqual(verifyRulesRes.json().rules.statusRules.testing, ['qa']);

    // Verify runtime routing of updated 'testing' rule: workbench admin moves req to 'testing'
    // -> QA receives it, PM does NOT (even though default testing included 'pm')
    const toTestingRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/review-status`,
      headers: { cookie: adminCookie },
      payload: { kind: 'requirement', id: requirementId, status: 'testing' }
    });
    assert.equal(toTestingRes.statusCode, 200);

    const qaAfterTesting = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: qaCookie }
    });
    assert.equal(qaAfterTesting.statusCode, 200);
    const testingNotif = (
      qaAfterTesting.json().items as Array<{
        id: string;
        type: string;
        body: string;
        targetMemberIds: string[];
      }>
    ).find(n => n.type === 'status_changed' && n.id !== readyNotif.id);
    assert.ok(testingNotif, 'QA should receive testing status_changed notification');
    assert.deepEqual(testingNotif.targetMemberIds, [qaMemberId]);

    const pmAfterTesting = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: pmCookie }
    });
    assert.equal(pmAfterTesting.statusCode, 200);
    assert.ok(
      !(pmAfterTesting.json().items as Array<{ id: string }>).some(n => n.id === testingNotif.id),
      'PM should NOT receive testing notification after rule was narrowed to [qa]'
    );

    // 6. Workbench admin sends targeted release notification via POST /api/projects/:id/release-notify
    //    with memberIds: [qaMemberId] -> QA receives it, frontend does NOT
    const releaseTitle = 'v2.0.6 提测发布通知（仅 QA）';
    const releaseNotifyRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/release-notify`,
      headers: { cookie: adminCookie },
      payload: {
        title: releaseTitle,
        body: '请 QA 同学重点回归订单结算页防重复提交逻辑',
        memberIds: [qaMemberId]
      }
    });
    assert.equal(releaseNotifyRes.statusCode, 201);
    const releaseBody = releaseNotifyRes.json();
    assert.equal(releaseBody.ok, true);
    assert.equal(releaseBody.notifiedCount, 1);
    const releaseNotifId = releaseBody.notification.id as string;

    const qaReleaseCheck = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: qaCookie }
    });
    assert.equal(qaReleaseCheck.statusCode, 200);
    const qaReleaseItem = (
      qaReleaseCheck.json().items as Array<{ id: string; title: string; isRead: boolean }>
    ).find(n => n.id === releaseNotifId);
    assert.ok(qaReleaseItem, 'QA should receive targeted release notification');
    assert.equal(qaReleaseItem.title, releaseTitle);
    assert.equal(qaReleaseItem.isRead, false);

    const feReleaseCheck = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-notifications`,
      headers: { host: reviewHost, cookie: frontendCookie }
    });
    assert.equal(feReleaseCheck.statusCode, 200);
    assert.ok(
      !(feReleaseCheck.json().items as Array<{ id: string }>).some(n => n.id === releaseNotifId),
      'Frontend must NOT receive targeted release notification addressed only to QA'
    );

    // Sanity check unused member IDs were created properly
    assert.ok(pmMemberId && customerMemberId);
  });

  async function enterGuestLink(payload: Record<string, unknown>): Promise<string> {
    const linkRes = await app.inject({
      method: 'POST', url: `/api/projects/${projectId}/guest-links`, headers: { cookie: adminCookie }, payload
    });
    assert.equal(linkRes.statusCode, 201);
    const sharePath = linkRes.json().link?.sharePath ?? linkRes.json().sharePath;
    const enterRes = await app.inject({ method: 'GET', url: sharePath, headers: { host: reviewHost } });
    const raw = enterRes.headers['set-cookie'];
    const cookie = (Array.isArray(raw) ? raw : raw ? [raw] : []).find(c => c.startsWith('suria_v2_guest='))?.split(';')[0] ?? '';
    assert.ok(cookie, 'Expected suria_v2_guest cookie');
    return cookie;
  }

  it('limits guests to annotations on what the review site publishes to them', async () => {
    // A second requirement with a confirmed page, then a published snapshot, then a page added after it.
    const otherReq = (await app.inject({
      method: 'POST', url: `/api/projects/${projectId}/requirements`, headers: { cookie: adminCookie },
      payload: { code: 'REQ-ANN-02', title: '另一条需求', summary: '访客范围外' }
    })).json().id as string;
    const otherPage = (await app.inject({
      method: 'POST', url: `/api/requirements/${otherReq}/pages`, headers: { cookie: adminCookie },
      payload: { code: 'PG-ANN-02', title: '另一条需求的页面', entryFile: 'other.html' }
    })).json().id as string;
    confirmReleaseFixture(app, projectId);
    const published = await app.inject({
      method: 'POST', url: `/api/projects/${projectId}/snapshots`, headers: { cookie: adminCookie }, payload: { activate: true }
    });
    assert.equal(published.statusCode, 201, published.body);
    const draftPage = (await app.inject({
      method: 'POST', url: `/api/requirements/${requirementId}/pages`, headers: { cookie: adminCookie },
      payload: { code: 'PG-ANN-DRAFT', title: '快照之后新增的页面', entryFile: 'draft.html' }
    })).json().id as string;

    const annotate = async (payload: Record<string, unknown>) => {
      const res = await app.inject({
        method: 'POST', url: `/api/projects/${projectId}/annotations`, headers: { cookie: adminCookie },
        payload: { xPct: 10, yPct: 10, category: 'feedback', ...payload }
      });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().annotation.id as string;
    };
    const onPublished = await annotate({ pageId, targetType: 'page', content: '已定稿页面上的批注', reviewSource: 'snapshot' });
    const onDraft = await annotate({ pageId: draftPage, targetType: 'page', content: '未定稿页面上的批注' });
    const global = await annotate({ targetType: 'project', content: '项目全局讨论' });
    const purged = await annotate({ pageId: otherPage, targetType: 'page', content: '页面被永久删除后的讨论' });
    // Purging a page keeps its discussion but clears the page reference.
    app.db.prepare('UPDATE annotations SET page_id = NULL WHERE id = ?').run(purged);

    const listAs = async (headers: Record<string, string>, query = '') => {
      const res = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/annotations${query}`, headers });
      assert.equal(res.statusCode, 200, res.body);
      return new Set((res.json().annotations as Array<{ id: string }>).map(a => a.id));
    };
    const replyAs = (headers: Record<string, string>, annId: string, query = '') => app.inject({
      method: 'POST', url: `/api/projects/${projectId}/annotations/${annId}/comments${query}`, headers,
      payload: { content: '访客回复', authorName: '访客', authorRole: 'admin' }
    });

    // Project-wide guest link: only discussion on what the active snapshot publishes.
    const projectGuest = await enterGuestLink({ scopeType: 'project', label: '全项目访客' });
    const guestHeaders = { host: reviewHost, cookie: projectGuest };
    const seen = await listAs(guestHeaders);
    assert.ok(seen.has(onPublished));
    for (const hidden of [onDraft, global, purged]) {
      assert.ok(!seen.has(hidden), `guest must not see ${hidden}`);
      assert.equal((await replyAs(guestHeaders, hidden)).statusCode, 403);
    }
    assert.equal((await replyAs(guestHeaders, onPublished)).statusCode, 201);

    // Requirement-scoped guest link: a purged page's or project-wide discussion is not theirs either.
    const reqGuest = await enterGuestLink({ scopeType: 'requirement', scopeIds: [requirementId], label: '单需求访客' });
    const reqSeen = await listAs({ host: reviewHost, cookie: reqGuest });
    assert.ok(reqSeen.has(onPublished));
    for (const hidden of [onDraft, global, purged]) assert.ok(!reqSeen.has(hidden), `requirement guest must not see ${hidden}`);

    // A guest link only counts on the project's review host. On the workbench host the guest cookie is
    // ignored, so a browser holding both acts as the workbench and a guest cookie alone is no identity.
    const both = { cookie: `${adminCookie}; ${projectGuest}` };
    assert.ok((await listAs(both)).has(onDraft), 'the workbench keeps its own access');
    const guestOnWorkbench = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/annotations`, headers: { cookie: projectGuest } });
    assert.equal(guestOnWorkbench.statusCode, 401);
    const replyOffHost = await replyAs({ cookie: projectGuest }, onPublished);
    assert.equal(replyOffHost.statusCode, 401);

    // Guests comment and reply but never edit or delete.
    const asGuest = (method: 'PATCH' | 'DELETE', annId: string) => app.inject({
      method, url: `/api/projects/${projectId}/annotations/${annId}`, headers: guestHeaders,
      ...(method === 'PATCH' ? { payload: { status: 'resolved' } } : {})
    });
    assert.equal((await asGuest('PATCH', onPublished)).statusCode, 401);
    assert.equal((await asGuest('DELETE', onPublished)).statusCode, 401);

    // Work-order threads and discussion on a version the snapshot has not published stay internal.
    const onWorkOrder = await annotate({ pageId, targetType: 'page', workOrderId, content: '工单内部讨论' });
    app.db.prepare(
      `INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, confirmed_at)
       VALUES ('ms_ann_v99', ?, 'page_html', ?, 99, 'v99', '<p>v99</p>', 'hash-ann-v99', '2026-12-02T00:00:00.000Z')`
    ).run(projectId, pageId);
    const onNewVersion = await annotate({ pageId, targetType: 'page', milestoneId: 'ms_ann_v99', content: '未发布新版本上的讨论' });
    const guestNow = await listAs(guestHeaders);
    assert.ok(guestNow.has(onPublished));
    for (const hidden of [onWorkOrder, onNewVersion]) {
      assert.ok(!guestNow.has(hidden), `guest must not see ${hidden}`);
      assert.equal((await replyAs(guestHeaders, hidden)).statusCode, 403);
    }

    // A requirement-scoped member is not notified about discussion on a version the snapshot has not published.
    const scoped = app.db.prepare('SELECT scope_type, scope_ids_json FROM project_members WHERE id = ?').get(frontendMemberId)!;
    app.db.prepare("UPDATE project_members SET scope_type = 'requirement', scope_ids_json = ? WHERE id = ?")
      .run(JSON.stringify([requirementId]), frontendMemberId);
    const notifies = memberNotificationFilter(app.db, projectId, frontendMemberId);
    const replyEvent = (annotationId: string) => ({ type: 'annotation_reply', entityType: 'annotation', entityId: annotationId, annotationId, targetMemberIds: [frontendMemberId] });
    assert.equal(notifies(replyEvent(onPublished)), true);
    assert.equal(notifies(replyEvent(onNewVersion)), false);
    app.db.prepare('UPDATE project_members SET scope_type = ?, scope_ids_json = ? WHERE id = ?')
      .run(scoped.scope_type as string, scoped.scope_ids_json as string, frontendMemberId);

    // Opened on the workbench host, a guest link moves to the project's review host.
    const token = (await app.inject({
      method: 'POST', url: `/api/projects/${projectId}/guest-links`, headers: { cookie: adminCookie }, payload: { scopeType: 'project', label: '换域名' }
    })).json();
    const sharePath = token.link?.sharePath ?? token.sharePath;
    const offHost = await app.inject({ method: 'GET', url: sharePath });
    assert.equal(offHost.statusCode, 302);
    assert.equal(offHost.headers.location, `https://${reviewHost}${sharePath}`);
    assert.ok(![offHost.headers['set-cookie']].flat().some(c => c?.startsWith('suria_v2_guest=')));

    // Once revoked, the link's cookie reaches nothing.
    const linkId = app.db.prepare("SELECT id FROM guest_links WHERE label = '全项目访客'").get()!.id;
    assert.equal((await app.inject({ method: 'POST', url: `/api/guest-links/${linkId}/revoke`, headers: { cookie: adminCookie } })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${projectId}/annotations`, headers: guestHeaders })).statusCode, 401);
  });

  it('allows guests to create pin annotations and reply while blocking resolve/edit/delete', async () => {
    const linkRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/guest-links`,
      headers: { cookie: adminCookie },
      payload: { scopeType: 'project', label: '客户评审团' }
    });
    assert.equal(linkRes.statusCode, 201);
    const sharePath = linkRes.json().link?.sharePath ?? linkRes.json().sharePath;
    assert.ok(sharePath, 'Expected guest sharePath');

    const enterRes = await app.inject({
      method: 'GET',
      url: sharePath,
      headers: { host: reviewHost }
    });
    const setCookieHeader = enterRes.headers['set-cookie'];
    const rawCookies = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
    const guestCookie = rawCookies.find(c => c.startsWith('suria_v2_guest='))?.split(';')[0] ?? '';
    assert.ok(guestCookie, 'Expected suria_v2_guest cookie');

    // 1. Guest creates a pin annotation (role spoofing as admin is forced to guest)
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations`,
      headers: { host: reviewHost, cookie: guestCookie },
      payload: {
        pageId,
        targetType: 'page',
        xPct: 33.5,
        yPct: 62.0,
        anchorText: 'pin:33.5,62.0',
        content: '访客建议：这个按钮颜色可以再醒目一点',
        authorName: '业务方-王总',
        authorRole: 'admin',
        category: 'feedback'
      }
    });
    assert.equal(createRes.statusCode, 201);
    const ann = createRes.json().annotation;
    assert.equal(ann.authorName, '业务方-王总');
    assert.equal(ann.authorRole, 'guest');
    assert.equal(ann.xPct, 33.5);
    assert.equal(ann.yPct, 62);

    // 2. Guest replies to the annotation (role spoofing is also forced to guest)
    const replyRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations/${ann.id}/comments`,
      headers: { host: reviewHost, cookie: guestCookie },
      payload: {
        content: '补充：移动端主按钮建议用品牌红',
        authorName: '业务方-王总',
        authorRole: 'pm'
      }
    });
    assert.equal(replyRes.statusCode, 201);
    assert.equal(replyRes.json().comment.authorRole, 'guest');
    assert.equal(replyRes.json().annotation.comments.length, 1);

    // 3. Guest cannot resolve/edit or delete annotations
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/annotations/${ann.id}`,
      headers: { host: reviewHost, cookie: guestCookie },
      payload: { status: 'resolved' }
    });
    assert.equal(patchRes.statusCode, 401);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/annotations/${ann.id}`,
      headers: { host: reviewHost, cookie: guestCookie }
    });
    assert.equal(delRes.statusCode, 401);
  });
});
