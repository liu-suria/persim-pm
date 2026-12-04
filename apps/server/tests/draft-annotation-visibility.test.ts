import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { memberNotificationFilter } from '../src/modules/notifications/visibility.js';

// Owner decision 2026-12-04: restricted members do not receive notifications for annotations
// created on unpublished workbench live drafts, nor see them in the review-site list.
it('hides workbench live-draft annotations and their notifications from restricted members while keeping formal snapshot and legacy annotations visible', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());

  const project = (await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: '草稿批注隔离', slug: 'draft-ann-scope', publicDomain: 'review.example.test' }
  })).json();
  const projectId = project.id;

  const epRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/endpoints`,
    payload: { name: '管理后台', code: 'admin', kind: 'desktop' }
  });
  assert.equal(epRes.statusCode, 201, epRes.body);
  const ep = epRes.json().endpoint ?? epRes.json();

  const reqRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/requirements`,
    payload: { title: '订单列表', code: 'REQ-01', endpointId: ep.id }
  });
  assert.equal(reqRes.statusCode, 201, reqRes.body);
  const req = reqRes.json().requirement ?? reqRes.json();

  const pageRes = await app.inject({
    method: 'POST',
    url: `/api/requirements/${req.id}/pages`,
    payload: { title: '订单页', code: 'P-01', endpointId: ep.id }
  });
  assert.equal(pageRes.statusCode, 201, pageRes.body);
  const page = pageRes.json().page ?? pageRes.json();

  // Create an unrestricted project-wide member and a restricted requirement-scoped member.
  const fullMember = (await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/members`,
    payload: { username: 'full_reviewer', displayName: '全范围评审', password: 'pw12', role: 'pm', scopeType: 'project' }
  })).json().member;

  const scopedMember = (await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/members`,
    payload: { username: 'scoped_reviewer', displayName: '受限评审', password: 'pw12', role: 'pm', scopeType: 'requirement', scopeIds: [req.id] }
  })).json().member;

  // Sign in as restricted member on the review host.
  const loginRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/review-login`,
    headers: { host: 'review.example.test' },
    payload: { username: 'scoped_reviewer', password: 'pw12' }
  });
  assert.equal(loginRes.statusCode, 200);
  const scopedCookie = loginRes.headers['set-cookie'] as string;

  // 1. Workbench creates an annotation in live preview mode.
  const liveRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    payload: {
      targetType: 'page',
      targetId: page.id,
      pageId: page.id,
      content: '工作台草稿内部讨论',
      reviewSource: 'live'
    }
  });
  assert.equal(liveRes.statusCode, 201);
  const liveAnn = liveRes.json().annotation;
  assert.equal(liveAnn.reviewSource, 'live');

  // Reply to the live-draft annotation (also triggers a routed notification).
  const liveReply = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations/${liveAnn.id}/comments`,
    payload: { content: '草稿批注的内部回复' }
  });
  assert.equal(liveReply.statusCode, 201);

  // 2. Formal snapshot annotation on the same page.
  const snapRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    payload: {
      targetType: 'page',
      targetId: page.id,
      pageId: page.id,
      content: '正式版评审意见',
      reviewSource: 'snapshot'
    }
  });
  assert.equal(snapRes.statusCode, 201);
  const snapAnn = snapRes.json().annotation;
  assert.equal(snapAnn.reviewSource, 'snapshot');

  // 3. Legacy annotation without review_source (empty string default).
  const legacyRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    payload: {
      targetType: 'page',
      targetId: page.id,
      pageId: page.id,
      content: '历史存量批注'
    }
  });
  assert.equal(legacyRes.statusCode, 201);
  const legacyAnn = legacyRes.json().annotation;

  // Restricted member sees only formal snapshot + legacy annotations, never the live-draft one.
  const scopedList = await app.inject({
    url: `/api/projects/${projectId}/annotations`,
    headers: { host: 'review.example.test', cookie: scopedCookie }
  });
  assert.equal(scopedList.statusCode, 200);
  const scopedIds = (scopedList.json().annotations as Array<{ id: string }>).map(a => a.id);
  assert.equal(scopedIds.includes(liveAnn.id), false, 'restricted member must not see live-draft annotation');
  assert.equal(scopedIds.includes(snapAnn.id), true, 'restricted member sees formal snapshot annotation');
  assert.equal(scopedIds.includes(legacyAnn.id), true, 'restricted member sees legacy annotation');

  // Restricted member cannot reply to or modify the live-draft annotation.
  const forbiddenReply = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations/${liveAnn.id}/comments`,
    headers: { host: 'review.example.test', cookie: scopedCookie },
    payload: { content: '越权回复' }
  });
  assert.equal(forbiddenReply.statusCode, 403);

  // Notification visibility filter: restricted member does NOT receive notifications for the live-draft annotation or its reply,
  // while unrestricted member DOES receive them, and restricted member DOES receive the formal snapshot annotation notification.
  const scopedFilter = memberNotificationFilter(app.db, projectId, scopedMember.id);
  const fullFilter = memberNotificationFilter(app.db, projectId, fullMember.id);

  assert.equal(
    scopedFilter({ type: 'review_annotation', entityType: 'page', entityId: page.id, targetId: page.id, annotationId: liveAnn.id, targetMemberIds: [scopedMember.id] }),
    false,
    'restricted member must not receive live-draft annotation notification'
  );
  assert.equal(
    scopedFilter({ type: 'review_annotation_comment', entityType: 'page', entityId: page.id, targetId: page.id, annotationId: liveAnn.id, targetMemberIds: [scopedMember.id] }),
    false,
    'restricted member must not receive live-draft annotation reply notification'
  );
  assert.equal(
    scopedFilter({ type: 'review_annotation', entityType: 'page', entityId: page.id, targetId: page.id, annotationId: snapAnn.id, targetMemberIds: [scopedMember.id] }),
    true,
    'restricted member receives formal snapshot annotation notification'
  );
  assert.equal(
    fullFilter({ type: 'review_annotation', entityType: 'page', entityId: page.id, targetId: page.id, annotationId: liveAnn.id, targetMemberIds: [fullMember.id] }),
    true,
    'unrestricted project-wide member still receives live-draft annotation notification'
  );

  // Review notifications HTTP endpoint also hides live-draft annotation notifications from restricted member.
  const scopedNotifs = await app.inject({
    url: `/api/projects/${projectId}/review-notifications`,
    headers: { host: 'review.example.test', cookie: scopedCookie }
  });
  assert.equal(scopedNotifs.statusCode, 200);
  const bodies = ((scopedNotifs.json().items ?? []) as Array<{ body: string }>).map(n => n.body);
  assert.equal(bodies.some(b => b.includes('工作台草稿内部讨论')), false);
  assert.equal(bodies.some(b => b.includes('草稿批注的内部回复')), false);
  assert.equal(bodies.some(b => b.includes('正式版评审意见')), true);
});
