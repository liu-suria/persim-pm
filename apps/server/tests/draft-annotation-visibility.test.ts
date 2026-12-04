import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { createApp as createAuthenticatedApp } from './fixtures/authenticated-setup.js';
import { memberNotificationFilter } from '../src/modules/notifications/visibility.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';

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

it('defaults omitted reviewSource to live for authenticated workbench users on localhost when an active snapshot exists, hiding it from restricted members', async t => {
  const root = mkdtempSync(join(tmpdir(), 'draft-ann-active-snap-'));
  const app = await createAuthenticatedApp({ dbPath: join(root, 'app.sqlite'), requireAuth: true });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'operator', password: 'Test-only-draft-ann-2026' }
  });
  assert.equal(setup.statusCode, 201, setup.body);
  const wbSession = setup.cookies.find(c => c.name === 'suria_v2_session')!;
  const wbCookie = `${wbSession.name}=${wbSession.value}`;

  const project = (await app.inject({
    method: 'POST',
    url: '/api/projects',
    headers: { cookie: wbCookie },
    payload: { name: '预升级预览页批注隔离', slug: 'pre-upgrade-preview', publicDomain: 'review.example.test' }
  })).json();
  const projectId = project.id as string;

  const ep = (await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/endpoints`,
    headers: { cookie: wbCookie },
    payload: { name: '管理后台', code: 'admin', kind: 'desktop' }
  })).json();
  const epId = (ep.endpoint ?? ep).id as string;

  const req = (await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/requirements`,
    headers: { cookie: wbCookie },
    payload: { title: '订单列表', code: 'REQ-01', endpointId: epId }
  })).json();
  const reqId = (req.requirement ?? req).id as string;

  const page = (await app.inject({
    method: 'POST',
    url: `/api/requirements/${reqId}/pages`,
    headers: { cookie: wbCookie },
    payload: { title: '订单页', code: 'P-01', endpointId: epId, initialHtml: '<main>订单页</main>' }
  })).json();
  const pageId = (page.page ?? page).id as string;

  const memberRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/members`,
    headers: { cookie: wbCookie },
    payload: { username: 'scoped_reviewer', displayName: '受限评审', password: 'pw12', role: 'pm', scopeType: 'requirement', scopeIds: [reqId] }
  });
  assert.equal(memberRes.statusCode, 201, memberRes.body);

  // Publish and activate a review snapshot so activeSnapshot is present.
  confirmReleaseFixture(app, projectId);
  const snapRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/snapshots`,
    headers: { cookie: wbCookie },
    payload: { activate: true }
  });
  assert.equal(snapRes.statusCode, 201, snapRes.body);
  const activeSnapId = snapRes.json().snapshot.id as string;

  // Sign in as restricted member on the formal review host.
  const loginRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/review-login`,
    headers: { host: 'review.example.test' },
    payload: { username: 'scoped_reviewer', password: 'pw12' }
  });
  assert.equal(loginRes.statusCode, 200, loginRes.body);
  const scopedCookie = loginRes.headers['set-cookie'] as string;

  // Authenticated workbench user on localhost (no reviewSiteProjectId) posts WITHOUT reviewSource.
  const preUpgradeRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    headers: { cookie: wbCookie },
    payload: {
      targetType: 'page',
      targetId: pageId,
      pageId,
      content: '旧版预览页未携带 reviewSource 的草稿批注'
    }
  });
  assert.equal(preUpgradeRes.statusCode, 201, preUpgradeRes.body);
  const preUpgradeAnn = preUpgradeRes.json().annotation;
  assert.equal(preUpgradeAnn.reviewSource, 'live');
  assert.equal(preUpgradeAnn.snapshotId, null);

  // Restricted member must NOT see the defaulted live annotation.
  const scopedList = await app.inject({
    url: `/api/projects/${projectId}/annotations`,
    headers: { host: 'review.example.test', cookie: scopedCookie }
  });
  assert.equal(scopedList.statusCode, 200, scopedList.body);
  const scopedIds = (scopedList.json().annotations as Array<{ id: string }>).map(a => a.id);
  assert.equal(scopedIds.includes(preUpgradeAnn.id), false, 'restricted member must not see defaulted live-draft annotation');

  // Authenticated workbench user posting from explicit ?mode=formal-review referer with omitted reviewSource
  // records reviewSource='snapshot' (visible to restricted members).
  const formalRefRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    headers: {
      cookie: wbCookie,
      referer: 'http://localhost:4300/?mode=formal-review&project=draft-ann-scope'
    },
    payload: {
      targetType: 'page',
      targetId: pageId,
      pageId,
      content: '正式评审模式未显式传 reviewSource 的批注'
    }
  });
  assert.equal(formalRefRes.statusCode, 201, formalRefRes.body);
  const formalRefAnn = formalRefRes.json().annotation;
  assert.equal(formalRefAnn.reviewSource, 'snapshot');
  assert.equal(formalRefAnn.snapshotId, activeSnapId);

  const scopedAfterFormal = await app.inject({
    url: `/api/projects/${projectId}/annotations`,
    headers: { host: 'review.example.test', cookie: scopedCookie }
  });
  assert.equal(scopedAfterFormal.statusCode, 200, scopedAfterFormal.body);
  const scopedIdsAfterFormal = (scopedAfterFormal.json().annotations as Array<{ id: string }>).map(a => a.id);
  assert.equal(scopedIdsAfterFormal.includes(formalRefAnn.id), true, 'restricted member must see formal-review referer snapshot annotation');

  // Restricted member posting with an invalid snapshotId falls back to activeSnapshot.id.
  const restrictedFallback = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    headers: { host: 'review.example.test', cookie: scopedCookie },
    payload: {
      targetType: 'page',
      targetId: pageId,
      pageId,
      content: '受限成员传入无效快照ID',
      snapshotId: 'snap_nonexistent'
    }
  });
  assert.equal(restrictedFallback.statusCode, 201, restrictedFallback.body);
  assert.equal(restrictedFallback.json().annotation.reviewSource, 'snapshot');
  assert.equal(restrictedFallback.json().annotation.snapshotId, activeSnapId);
});

it('defaults omitted reviewSource to live for /preview/ referer with requireAuth: false both before and after an active snapshot exists', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());

  const project = (await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: '免鉴权预览页草稿隔离', slug: 'draft-ann-scope', publicDomain: 'review.example.test' }
  })).json();
  const projectId = project.id as string;

  const ep = (await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/endpoints`,
    payload: { name: '管理后台', code: 'admin', kind: 'desktop' }
  })).json();
  const epId = (ep.endpoint ?? ep).id as string;

  const req = (await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/requirements`,
    payload: { title: '订单列表', code: 'REQ-01', endpointId: epId }
  })).json();
  const reqId = (req.requirement ?? req).id as string;

  const page = (await app.inject({
    method: 'POST',
    url: `/api/requirements/${reqId}/pages`,
    payload: { title: '订单页', code: 'P-01', endpointId: epId, initialHtml: '<main>订单页</main>' }
  })).json();
  const pageId = (page.page ?? page).id as string;

  const memberRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/members`,
    payload: { username: 'scoped_reviewer', displayName: '受限评审', password: 'pw12', role: 'pm', scopeType: 'requirement', scopeIds: [reqId] }
  });
  assert.equal(memberRes.statusCode, 201, memberRes.body);

  const loginRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/review-login`,
    headers: { host: 'review.example.test' },
    payload: { username: 'scoped_reviewer', password: 'pw12' }
  });
  assert.equal(loginRes.statusCode, 200, loginRes.body);
  const scopedCookie = loginRes.headers['set-cookie'] as string;

  const previewReferer = 'http://localhost:4300/preview/draft-ann-scope';

  // 1. Before any active snapshot exists, posting from /preview/ without reviewSource records live + null snapshotId.
  const beforeSnapRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    headers: { referer: previewReferer },
    payload: {
      targetType: 'page',
      targetId: pageId,
      pageId,
      content: '首次快照前的预览页草稿批注'
    }
  });
  assert.equal(beforeSnapRes.statusCode, 201, beforeSnapRes.body);
  const beforeSnapAnn = beforeSnapRes.json().annotation;
  assert.equal(beforeSnapAnn.reviewSource, 'live');
  assert.equal(beforeSnapAnn.snapshotId, null);

  // Publish and activate a review snapshot.
  confirmReleaseFixture(app, projectId);
  const snapRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/snapshots`,
    payload: { activate: true }
  });
  assert.equal(snapRes.statusCode, 201, snapRes.body);

  // 2. After an active snapshot exists, posting from /preview/ without reviewSource still records live + null snapshotId.
  const afterSnapRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    headers: { referer: previewReferer },
    payload: {
      targetType: 'page',
      targetId: pageId,
      pageId,
      content: '快照后的预览页草稿批注'
    }
  });
  assert.equal(afterSnapRes.statusCode, 201, afterSnapRes.body);
  const afterSnapAnn = afterSnapRes.json().annotation;
  assert.equal(afterSnapAnn.reviewSource, 'live');
  assert.equal(afterSnapAnn.snapshotId, null);

  // Restricted member must see neither live-draft annotation.
  const scopedList = await app.inject({
    url: `/api/projects/${projectId}/annotations`,
    headers: { host: 'review.example.test', cookie: scopedCookie }
  });
  assert.equal(scopedList.statusCode, 200, scopedList.body);
  const scopedIds = (scopedList.json().annotations as Array<{ id: string }>).map(a => a.id);
  assert.equal(scopedIds.includes(beforeSnapAnn.id), false, 'restricted member must not see pre-snapshot /preview/ annotation');
  assert.equal(scopedIds.includes(afterSnapAnn.id), false, 'restricted member must not see post-snapshot /preview/ annotation');

  // Referer whose query string contains /preview/ (pathname is '/') must NOT be misclassified as preview.
  const queryPreviewRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/annotations`,
    headers: { referer: 'http://localhost:4300/?mode=formal-review&next=/preview/draft-ann-scope' },
    payload: {
      targetType: 'page',
      targetId: pageId,
      pageId,
      content: '查询参数含 /preview/ 的正式评审批注'
    }
  });
  assert.equal(queryPreviewRes.statusCode, 201, queryPreviewRes.body);
  const queryPreviewAnn = queryPreviewRes.json().annotation;
  assert.equal(queryPreviewAnn.reviewSource, 'snapshot');
  assert.equal(queryPreviewAnn.snapshotId, snapRes.json().snapshot.id);

  const scopedAfterQuery = await app.inject({
    url: `/api/projects/${projectId}/annotations`,
    headers: { host: 'review.example.test', cookie: scopedCookie }
  });
  assert.equal(scopedAfterQuery.statusCode, 200, scopedAfterQuery.body);
  const scopedIdsAfterQuery = (scopedAfterQuery.json().annotations as Array<{ id: string }>).map(a => a.id);
  assert.equal(scopedIdsAfterQuery.includes(queryPreviewAnn.id), true, 'restricted member must see annotation when /preview/ only appears in query params');
});
