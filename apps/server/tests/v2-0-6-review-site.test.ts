import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

function extractCookieHeader(setCookieHeader: string | string[] | undefined, cookieName: string): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const matched = list.find(item => item.startsWith(`${cookieName}=`));
  assert.ok(matched, `Expected Set-Cookie header for ${cookieName}`);
  return matched.split(';')[0]!;
}

describe('Suria PM v2.0.6 Formal Review Site Backend', () => {
  let tempDir: string;
  let app: FastifyInstance;
  let adminCookie: string;
  let projectAId: string;
  let projectASlug: string;
  let projectBId: string;
  let requirementAId: string;
  let pageAId: string;
  let devMemberCookie: string;
  let adminMemberCookie: string;
  let customerMemberCookie: string;
  let guestCookie: string;
  const reviewHostA = 'review.alpha-v206.example.com';

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v206-test-'));
    const dbPath = join(tempDir, 'suria-v206.db');
    app = await createApp({ dbPath, seedDemo: false, logger: false, requireAuth: true });

    // Setup workbench admin user
    const setupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { username: 'admin', password: 'Suria-Test-2026', displayName: 'Admin' }
    });
    assert.equal(setupRes.statusCode, 201);
    adminCookie = extractCookieHeader(setupRes.headers['set-cookie'], 'suria_v2_session');

    // Create Project A (with Formal Review Site domain) and Project B
    const projARes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Alpha 正式评审项目',
        company: 'Alpha Corp',
        publicDomain: `https://${reviewHostA}`,
        brandColor: '#D95D39'
      }
    });
    assert.equal(projARes.statusCode, 201);
    projectAId = projARes.json().id;
    projectASlug = projARes.json().slug;

    const projBRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: adminCookie },
      payload: {
        name: 'Beta 隔离项目',
        company: 'Beta Corp',
        publicDomain: 'review.beta-v206.example.com'
      }
    });
    assert.equal(projBRes.statusCode, 201);
    projectBId = projBRes.json().id;

    // Create requirement & page in Project A
    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/requirements`,
      headers: { cookie: adminCookie },
      payload: {
        code: 'REQ-206',
        title: '正式评审站状态与研发协同',
        summary: '验证 v2.0.6 后端能力'
      }
    });
    assert.equal(reqRes.statusCode, 201);
    requirementAId = reqRes.json().id;

    const pageRes = await app.inject({
      method: 'POST',
      url: `/api/requirements/${requirementAId}/pages`,
      headers: { cookie: adminCookie },
      payload: {
        code: 'PG-206',
        title: '评审主页',
        entryFile: 'index.html'
      }
    });
    assert.equal(pageRes.statusCode, 201);
    pageAId = pageRes.json().id;

    // Create published contract & deprecated contract in Project A
    const pubContractRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/contracts`,
      headers: { cookie: adminCookie },
      payload: {
        requirementId: requirementAId,
        title: '订单服务 OpenAPI',
        version: '1.2.0',
        format: 'json',
        status: 'published',
        specText: JSON.stringify({
          openapi: '3.0.3',
          info: { title: 'Order API', version: '1.2.0' },
          paths: {
            '/api/orders': {
              get: { summary: 'List orders' },
              post: { summary: 'Create order' }
            }
          }
        })
      }
    });
    assert.equal(pubContractRes.statusCode, 201);

    const depContractRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/contracts`,
      headers: { cookie: adminCookie },
      payload: {
        title: '废弃旧契约',
        version: '0.1.0',
        format: 'json',
        status: 'deprecated',
        specText: JSON.stringify({
          openapi: '3.0.3',
          paths: { '/api/legacy': { get: { summary: 'Legacy' } } }
        })
      }
    });
    assert.equal(depContractRes.statusCode, 201);

    // The PM receives issue notifications raised by the developer.
    for (const m of [
      { username: 'issue_pm', displayName: 'Issue PM', role: 'pm', password: 'review-password-123' },
      { username: 'dev_alice', displayName: 'Alice Dev', role: 'dev', password: 'secret-dev' },
      { username: 'admin_bob', displayName: 'Bob Admin', role: 'admin', password: 'secret-admin' },
      { username: 'viewer_carl', displayName: 'Carl Viewer', role: 'customer', password: 'secret-viewer' }
    ]) {
      const mRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectAId}/members`,
        headers: { cookie: adminCookie },
        payload: { scopeType: 'project', ...m }
      });
      assert.equal(mRes.statusCode, 201);
    }

    // Login each member on Formal Review Site host
    const devLogin = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectASlug}/review-login`,
      headers: { host: reviewHostA },
      payload: { username: 'dev_alice', password: 'secret-dev' }
    });
    assert.equal(devLogin.statusCode, 200);
    devMemberCookie = extractCookieHeader(devLogin.headers['set-cookie'], 'suria_v2_member');

    const adminMemLogin = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/review-login`,
      headers: { host: reviewHostA },
      payload: { username: 'admin_bob', password: 'secret-admin' }
    });
    assert.equal(adminMemLogin.statusCode, 200);
    adminMemberCookie = extractCookieHeader(adminMemLogin.headers['set-cookie'], 'suria_v2_member');

    const viewerLogin = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/review-login`,
      headers: { host: reviewHostA },
      payload: { username: 'viewer_carl', password: 'secret-viewer' }
    });
    assert.equal(viewerLogin.statusCode, 200);
    customerMemberCookie = extractCookieHeader(viewerLogin.headers['set-cookie'], 'suria_v2_member');

    // Create guest link & acquire guest cookie
    const glRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/guest-links`,
      headers: { cookie: adminCookie },
      payload: { scopeType: 'project', label: '客户临时评审' }
    });
    assert.equal(glRes.statusCode, 201);
    const guestEntry = await app.inject({
      method: 'GET',
      url: glRes.json().sharePath,
      headers: { host: reviewHostA }
    });
    assert.equal(guestEntry.statusCode, 302);
    guestCookie = extractCookieHeader(guestEntry.headers['set-cookie'], 'suria_v2_guest');
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: review-data includes reviewStatus, published contracts, and role-aware canChangeStatus', async () => {
    // Dev member -> canChangeStatus: true
    const devRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectASlug}/review-data`,
      headers: { host: reviewHostA, cookie: devMemberCookie }
    });
    assert.equal(devRes.statusCode, 200);
    const devBody = devRes.json();
    assert.equal(devBody.canChangeStatus, true);
    assert.equal(devBody.requirements.length, 1);
    assert.equal(devBody.requirements[0].reviewStatus, 'organizing');
    assert.equal(devBody.pages.length, 1);
    assert.equal(devBody.pages[0].reviewStatus, 'organizing');
    assert.equal(devBody.contracts.length, 1);
    assert.equal(devBody.contracts[0].title, '订单服务 OpenAPI');
    assert.equal(devBody.contracts[0].version, '1.2.0');
    assert.equal(devBody.contracts[0].format, 'json');
    assert.equal(devBody.contracts[0].status, 'published');
    assert.equal(devBody.contracts[0].pathsSummary.length, 2);
    assert.ok(typeof devBody.contracts[0].specText === 'string' && devBody.contracts[0].specText.includes('/api/orders'));
    assert.ok(devBody.contracts[0].updatedAt);

    // Workbench admin cookie -> canChangeStatus: true
    const wbRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/review-data`,
      headers: { cookie: adminCookie }
    });
    assert.equal(wbRes.statusCode, 200);
    assert.equal(wbRes.json().canChangeStatus, true);

    // Customer (viewer) member -> canChangeStatus: false
    const viewerRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/review-data`,
      headers: { host: reviewHostA, cookie: customerMemberCookie }
    });
    assert.equal(viewerRes.statusCode, 200);
    assert.equal(viewerRes.json().canChangeStatus, false);

    // Guest -> canChangeStatus: false
    const guestRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/review-data`,
      headers: { host: reviewHostA, cookie: guestCookie }
    });
    assert.equal(guestRes.statusCode, 200);
    assert.equal(guestRes.json().canChangeStatus, false);
  });

  it('Test 2: POST /api/projects/:id/review-status works for dev/admin members, updates DB, and rejects viewer & guest', async () => {
    // Dev member updates requirement status via project slug on formal review host
    const reqUpdate = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectASlug}/review-status`,
      headers: { host: reviewHostA, cookie: devMemberCookie },
      payload: { kind: 'requirement', id: requirementAId, status: 'in_progress' }
    });
    assert.equal(reqUpdate.statusCode, 200);
    assert.deepEqual(reqUpdate.json(), {
      ok: true,
      kind: 'requirement',
      id: requirementAId,
      reviewStatus: 'in_progress'
    });

    // Admin member updates page status
    const pageUpdate = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/review-status`,
      headers: { host: reviewHostA, cookie: adminMemberCookie },
      payload: { kind: 'page', id: pageAId, status: 'testing' }
    });
    assert.equal(pageUpdate.statusCode, 200);
    assert.deepEqual(pageUpdate.json(), {
      ok: true,
      kind: 'page',
      id: pageAId,
      reviewStatus: 'testing'
    });

    // Verify DB & review-data reflect the updated statuses
    const verifyRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectAId}/review-data`,
      headers: { host: reviewHostA, cookie: devMemberCookie }
    });
    assert.equal(verifyRes.statusCode, 200);
    assert.equal(verifyRes.json().requirements[0].reviewStatus, 'in_progress');
    assert.equal(verifyRes.json().pages[0].reviewStatus, 'testing');

    // Verify audit log recorded review.status_changed
    const auditRow = app.db
      .prepare(
        `SELECT action, actor, entity_type, entity_id FROM audit_logs WHERE project_id = ? AND action = 'review.status_changed' ORDER BY created_at DESC LIMIT 1`
      )
      .get(projectAId) as { action: string; actor: string; entity_type: string; entity_id: string } | undefined;
    assert.ok(auditRow);
    assert.equal(auditRow.action, 'review.status_changed');
    assert.equal(auditRow.entity_type, 'page');
    assert.equal(auditRow.entity_id, pageAId);

    // Viewer (customer) member -> 403
    const viewerAttempt = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/review-status`,
      headers: { host: reviewHostA, cookie: customerMemberCookie },
      payload: { kind: 'requirement', id: requirementAId, status: 'done' }
    });
    assert.equal(viewerAttempt.statusCode, 403);

    // Guest on requireAuth: true -> 401 from auth guard; also verify route handler returns 403 when requireAuth is false
    const guestAttemptStrict = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/review-status`,
      headers: { host: reviewHostA, cookie: guestCookie },
      payload: { kind: 'requirement', id: requirementAId, status: 'done' }
    });
    assert.equal(guestAttemptStrict.statusCode, 401);

    // Invalid status -> 400
    const badStatus = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectAId}/review-status`,
      headers: { host: reviewHostA, cookie: devMemberCookie },
      payload: { kind: 'requirement', id: requirementAId, status: 'nonexistent_status' }
    });
    assert.equal(badStatus.statusCode, 400);

    // Cross-project status update on Project A formal review host -> 404 stealth isolation
    const crossHostAttempt = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectBId}/review-status`,
      headers: { host: reviewHostA, cookie: adminCookie },
      payload: { kind: 'requirement', id: requirementAId, status: 'done' }
    });
    assert.equal(crossHostAttempt.statusCode, 404);
  });

  it('Test 3: GET/POST/PATCH /api/projects/:id/review-dev-issues works on formal review host, notifies workbench, and stays 404-isolated for other projects', async () => {
    // Create dev issue via formal review host using slug + dev member cookie
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectASlug}/review-dev-issues`,
      headers: { host: reviewHostA, cookie: devMemberCookie },
      payload: {
        title: '订单列表分页字段缺失',
        description: 'OpenAPI 契约中缺少 totalCount 字段',
        category: 'contract_gap',
        requirementId: requirementAId,
        pageId: pageAId,
        fromTrack: 'frontend'
      }
    });
    assert.equal(createRes.statusCode, 201);
    const createdIssue = createRes.json().issue;
    assert.equal(createdIssue.title, '订单列表分页字段缺失');
    assert.equal(createdIssue.status, 'open');
    assert.equal(createdIssue.requirementId, requirementAId);
    assert.equal(createdIssue.pageId, pageAId);

    // Verify workbench notification was created
    const notifRes = await app.inject({
      method: 'GET',
      url: `/api/notifications?projectId=${projectAId}`,
      headers: { cookie: adminCookie }
    });
    assert.equal(notifRes.statusCode, 200);
    const notifItems = notifRes.json().items as Array<{ type: string; targetId: string }>;
    assert.ok(notifItems.some(n => n.type === 'dev_issue.created' && n.targetId === createdIssue.id));

    // List dev issues on formal review host (guest/customer isolated -> 0; member allowed -> 1)
    const guestListRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectASlug}/review-dev-issues?requirementId=${requirementAId}&status=open`,
      headers: { host: reviewHostA, cookie: guestCookie }
    });
    assert.equal(guestListRes.statusCode, 200);
    assert.equal(guestListRes.json().issues.length, 0);

    const memberListRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectASlug}/review-dev-issues?requirementId=${requirementAId}&status=open`,
      headers: { host: reviewHostA, cookie: adminMemberCookie }
    });
    assert.equal(memberListRes.statusCode, 200);
    assert.equal(memberListRes.json().issues.length, 1);
    assert.equal(memberListRes.json().issues[0].id, createdIssue.id);

    // Patch dev issue status & reply on formal review host
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectASlug}/review-dev-issues/${createdIssue.id}`,
      headers: { host: reviewHostA, cookie: adminMemberCookie },
      payload: {
        status: 'resolved',
        reply: '已在 v1.2.1 契约补齐 totalCount 字段'
      }
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().issue.status, 'resolved');
    assert.equal(patchRes.json().issue.reply, '已在 v1.2.1 契约补齐 totalCount 字段');

    // Cross-project dev issues routes on Project A formal review host -> 404 stealth isolation
    const crossGet = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectBId}/review-dev-issues`,
      headers: { host: reviewHostA, cookie: adminCookie }
    });
    assert.equal(crossGet.statusCode, 404);

    const crossPost = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectBId}/review-dev-issues`,
      headers: { host: reviewHostA, cookie: adminCookie },
      payload: { title: 'Cross project attempt' }
    });
    assert.equal(crossPost.statusCode, 404);

    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectBId}/review-dev-issues/${createdIssue.id}`,
      headers: { host: reviewHostA, cookie: adminCookie },
      payload: { status: 'closed' }
    });
    assert.equal(crossPatch.statusCode, 404);
  });

  it('Test 4: Guest receives 403 on POST /review-status even when requireAuth is false', async () => {
    const openDir = mkdtempSync(join(tmpdir(), 'suria-v206-open-'));
    const openApp = await createApp({
      dbPath: join(openDir, 'open.db'),
      seedDemo: false,
      logger: false,
      requireAuth: false
    });
    try {
      const pRes = await openApp.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Open Project' }
      });
      const pid = pRes.json().id;
      const rRes = await openApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/requirements`,
        payload: { code: 'REQ-1', title: 'Test Req' }
      });
      const rid = rRes.json().id;

      const glRes = await openApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/guest-links`,
        payload: { scopeType: 'project', label: 'Guest' }
      });
      const entryRes = await openApp.inject({ method: 'GET', url: glRes.json().sharePath });
      const gCookie = extractCookieHeader(entryRes.headers['set-cookie'], 'suria_v2_guest');

      const attempt = await openApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/review-status`,
        headers: { cookie: gCookie },
        payload: { kind: 'requirement', id: rid, status: 'done' }
      });
      assert.equal(attempt.statusCode, 403);
    } finally {
      await openApp.close();
      rmSync(openDir, { recursive: true, force: true });
    }
  });

  it('Test 5: POST /review-status with syncMatchingPages syncs only child pages matching old requirement status', async () => {
    const syncDir = mkdtempSync(join(tmpdir(), 'suria-v206-sync-'));
    const syncApp = await createApp({
      dbPath: join(syncDir, 'sync.db'),
      seedDemo: false,
      logger: false,
      requireAuth: false
    });
    try {
      const pRes = await syncApp.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Sync Status Project' }
      });
      const pid = pRes.json().id;

      const rRes = await syncApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/requirements`,
        payload: { code: 'REQ-SYNC', title: 'Sync Test Req' }
      });
      const rid = rRes.json().id;

      const pg1 = (
        await syncApp.inject({
          method: 'POST',
          url: `/api/projects/${pid}/requirements/${rid}/pages`,
          payload: { code: 'PG-1', title: 'Matching Page 1' }
        })
      ).json().id;
      const pg2 = (
        await syncApp.inject({
          method: 'POST',
          url: `/api/projects/${pid}/requirements/${rid}/pages`,
          payload: { code: 'PG-2', title: 'Matching Page 2' }
        })
      ).json().id;
      const pg3 = (
        await syncApp.inject({
          method: 'POST',
          url: `/api/projects/${pid}/requirements/${rid}/pages`,
          payload: { code: 'PG-3', title: 'Different Status Page' }
        })
      ).json().id;

      // Create admin review member and log in
      const createMemberRes = await syncApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/members`,
        payload: {
          scopeType: 'project',
          username: 'sync_admin',
          displayName: 'Sync Admin',
          password: 'SyncPassword123!',
          role: 'admin'
        }
      });
      assert.equal(createMemberRes.statusCode, 201);
      const memberLoginRes = await syncApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/review-login`,
        payload: { username: 'sync_admin', password: 'SyncPassword123!' }
      });
      assert.equal(memberLoginRes.statusCode, 200);
      const syncMemberCookie = extractCookieHeader(memberLoginRes.headers['set-cookie'], 'suria_v2_member');

      // Put requirement + pg1 + pg2 in 'ready', and pg3 in 'done'
      syncApp.db.prepare('UPDATE requirements SET review_status = ? WHERE id = ?').run('ready', rid);
      syncApp.db.prepare('UPDATE pages SET review_status = ? WHERE id IN (?, ?)').run('ready', pg1, pg2);
      syncApp.db.prepare('UPDATE pages SET review_status = ? WHERE id = ?').run('done', pg3);

      // 1. syncMatchingPages: true -> updates req + pg1 + pg2, leaves pg3 untouched
      const syncTrueRes = await syncApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/review-status`,
        headers: { cookie: syncMemberCookie },
        payload: { kind: 'requirement', id: rid, status: 'in_progress', syncMatchingPages: true }
      });
      assert.equal(syncTrueRes.statusCode, 200);
      const syncTrueBody = syncTrueRes.json();
      assert.equal(syncTrueBody.ok, true);
      assert.equal(syncTrueBody.reviewStatus, 'in_progress');
      assert.equal(syncTrueBody.syncedPageCount, 2);
      assert.deepEqual([...syncTrueBody.syncedPageIds].sort(), [pg1, pg2].sort());

      const statusesAfterTrue = syncApp.db
        .prepare('SELECT id, review_status FROM pages WHERE requirement_id = ?')
        .all(rid) as Array<{ id: string; review_status: string }>;
      const statusMapTrue = new Map(statusesAfterTrue.map((r) => [r.id, r.review_status]));
      assert.equal(statusMapTrue.get(pg1), 'in_progress');
      assert.equal(statusMapTrue.get(pg2), 'in_progress');
      assert.equal(statusMapTrue.get(pg3), 'done');

      // 2. syncMatchingPages: false -> updates only requirement, leaves pg1 & pg2 at 'in_progress'
      const syncFalseRes = await syncApp.inject({
        method: 'POST',
        url: `/api/projects/${pid}/review-status`,
        headers: { cookie: syncMemberCookie },
        payload: { kind: 'requirement', id: rid, status: 'testing', syncMatchingPages: false }
      });
      assert.equal(syncFalseRes.statusCode, 200);
      const syncFalseBody = syncFalseRes.json();
      assert.equal(syncFalseBody.reviewStatus, 'testing');
      assert.equal(syncFalseBody.syncedPageCount, 0);
      assert.deepEqual(syncFalseBody.syncedPageIds, []);

      const statusesAfterFalse = syncApp.db
        .prepare('SELECT id, review_status FROM pages WHERE requirement_id = ?')
        .all(rid) as Array<{ id: string; review_status: string }>;
      const statusMapFalse = new Map(statusesAfterFalse.map((r) => [r.id, r.review_status]));
      assert.equal(statusMapFalse.get(pg1), 'in_progress');
      assert.equal(statusMapFalse.get(pg2), 'in_progress');
      assert.equal(statusMapFalse.get(pg3), 'done');
    } finally {
      await syncApp.close();
      rmSync(syncDir, { recursive: true, force: true });
    }
  });
});
