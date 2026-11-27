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

describe('Suria PM v2.0.5 Backend Fixes & Regression Suite', () => {
  let tempDir: string;
  let app: FastifyInstance;
  let projectId: string;
  let projectSlug: string;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v205-test-'));
    const dbPath = join(tempDir, 'suria-v205.db');
    app = await createApp({ dbPath, seedDemo: false, logger: false });

    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: {
        name: 'V205 Regression Project',
        company: 'Suria Labs',
        summary: 'v2.0.5 backend fixes',
        publicDomain: 'https://review-v205.example.com',
        brandColor: '#D95D39'
      }
    });
    assert.equal(projRes.statusCode, 201);
    projectId = projRes.json().id;
    projectSlug = projRes.json().slug;
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('1. system_settings reads legacy snake_case keys and cleans them up on PATCH', async () => {
    const ts = new Date().toISOString();
    app.db
      .prepare('INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run('workbench_url', 'https://legacy-wb.example.com/', ts);
    app.db
      .prepare('INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run('preview_url_template', '{workbenchUrl}/legacy/{slug}', ts);
    app.db
      .prepare('INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run('site_name', 'Legacy Site Name', ts);

    const getRes = await app.inject({ method: 'GET', url: '/api/system/settings' });
    assert.equal(getRes.statusCode, 200);
    assert.deepEqual(getRes.json(), {
      workbenchUrl: 'https://legacy-wb.example.com',
      previewUrlTemplate: '{workbenchUrl}/legacy/{slug}',
      siteName: 'Legacy Site Name',
      proxyUrl: '',
      proxyConfigured: false,
      proxyForGithub: false
    });

    // PATCH writes camelCase and removes legacy snake_case duplicates
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/system/settings',
      payload: {
        workbenchUrl: 'https://pm.example.com/',
        previewUrlTemplate: '{workbenchUrl}/preview/{slug}',
        siteName: '柿柿 AI · v2.0.5'
      }
    });
    assert.equal(patchRes.statusCode, 200);
    assert.deepEqual(patchRes.json(), {
      workbenchUrl: 'https://pm.example.com',
      previewUrlTemplate: '{workbenchUrl}/preview/{slug}',
      siteName: '柿柿 AI · v2.0.5',
      proxyUrl: '',
      proxyConfigured: false,
      proxyForGithub: false
    });

    const legacyRows = app.db
      .prepare(
        `SELECT key FROM system_settings WHERE key IN ('workbench_url', 'preview_url_template', 'site_name')`
      )
      .all() as Array<{ key: string }>;
    assert.equal(legacyRows.length, 0);
  });

  it('2. Auto-code generation avoids collisions after deletions (REQ-002 -> REQ-004, PG-002 -> PG-004)', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '需求一' }
    });
    const r2 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '需求二' }
    });
    const r3 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '需求三' }
    });
    assert.equal(r1.json().code, 'REQ-001');
    assert.equal(r2.json().code, 'REQ-002');
    assert.equal(r3.json().code, 'REQ-003');

    // Delete REQ-002
    const delR2 = await app.inject({ method: 'DELETE', url: `/api/requirements/${r2.json().id}` });
    assert.equal(delR2.statusCode, 200);

    // Creating a new requirement must generate REQ-004 (no UNIQUE collision with REQ-003)
    const r4 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '需求四' }
    });
    assert.equal(r4.statusCode, 201);
    assert.equal(r4.json().code, 'REQ-004');

    // Same for pages: create PG-001, PG-002, PG-003 -> delete PG-002 -> create PG-004
    const req1Id = r1.json().id;
    const p1 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements/${req1Id}/pages`,
      payload: { title: '页面一' }
    });
    const p2 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements/${req1Id}/pages`,
      payload: { title: '页面二' }
    });
    const p3 = await app.inject({
      method: 'POST',
      url: `/api/requirements/${req1Id}/pages`,
      payload: { title: '页面三' }
    });
    assert.equal(p1.json().code, 'PG-001-v1');
    assert.equal(p2.json().code, 'PG-002-v1');
    assert.equal(p3.json().code, 'PG-003-v1');

    const delP2 = await app.inject({ method: 'DELETE', url: `/api/pages/${p2.json().id}` });
    assert.equal(delP2.statusCode, 200);

    const p4 = await app.inject({
      method: 'POST',
      url: `/api/requirements/${req1Id}/pages`,
      payload: { title: '页面四' }
    });
    assert.equal(p4.statusCode, 201);
    assert.equal(p4.json().code, 'PG-004-v1');
  });

  it('3. Pages respect sort_order ASC everywhere (requirement detail, pages list, review-data)', async () => {
    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '排序测试需求' }
    });
    const reqId = reqRes.json().id;

    const pA = (
      await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: 'Page A' }
      })
    ).json();
    const pB = (
      await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: 'Page B' }
      })
    ).json();
    const pC = (
      await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqId}/pages`,
        payload: { title: 'Page C' }
      })
    ).json();

    // Reorder: C (1), A (2), B (3)
    await app.inject({ method: 'PATCH', url: `/api/pages/${pC.id}`, payload: { sortOrder: 1 } });
    await app.inject({ method: 'PATCH', url: `/api/pages/${pA.id}`, payload: { sortOrder: 2 } });
    await app.inject({ method: 'PATCH', url: `/api/pages/${pB.id}`, payload: { sortOrder: 3 } });

    const reqDetail = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/requirements/${reqId}`
    });
    assert.deepEqual(
      reqDetail.json().pages.map((p: { id: string }) => p.id),
      [pC.id, pA.id, pB.id]
    );

    const pagesList = await app.inject({
      method: 'GET',
      url: `/api/requirements/${reqId}/pages`
    });
    assert.deepEqual(
      pagesList.json().pages.map((p: { id: string }) => p.id),
      [pC.id, pA.id, pB.id]
    );

    const reviewData = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/review-data`
    });
    const scopedReviewPages = reviewData
      .json()
      .pages.filter((p: { requirementId: string }) => p.requirementId === reqId);
    assert.deepEqual(
      scopedReviewPages.map((p: { id: string }) => p.id),
      [pC.id, pA.id, pB.id]
    );
  });

  it('4. Formal Review Site annotations persist targetType/targetId and support includeUnassigned & requirement filtering', async () => {
    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { title: '批注测试需求' }
    });
    const reqId = reqRes.json().id;
    const pageRes = await app.inject({
      method: 'POST',
      url: `/api/requirements/${reqId}/pages`,
      payload: { title: '批注测试页面' }
    });
    const pageId = pageRes.json().id;

    // Create a work order on this page
    const woRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/work-orders`,
      payload: { title: '页面修订工单', pageId, requirementId: reqId }
    });
    assert.equal(woRes.statusCode, 201);
    const woId = woRes.json().workOrder.id;

    // 1) Page annotation from Formal Review Site (no workOrderId, uses targetType='page' & targetId=pageId)
    const pageAnnRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectSlug}/annotations`,
      payload: {
        targetType: 'page',
        targetId: pageId,
        content: '评审站提交的页面反馈',
        authorName: '客户张总',
        authorRole: 'customer'
      }
    });
    assert.equal(pageAnnRes.statusCode, 201);
    assert.equal(pageAnnRes.json().annotation.pageId, pageId);
    assert.equal(pageAnnRes.json().annotation.workOrderId, null);

    // 2) Work-order bound annotation on same page
    const woAnnRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectSlug}/annotations`,
      payload: {
        pageId,
        workOrderId: woId,
        targetType: 'page',
        content: '工单内批注'
      }
    });
    assert.equal(woAnnRes.statusCode, 201);

    // 3) Requirement annotation using targetType='requirement' & targetId=reqId
    const reqAnnRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectSlug}/annotations`,
      payload: {
        targetType: 'requirement',
        targetId: reqId,
        content: 'PRD 逻辑补充意见'
      }
    });
    assert.equal(reqAnnRes.statusCode, 201);
    assert.equal(reqAnnRes.json().annotation.anchorText, reqId);

    // Query without includeUnassigned: only work-order bound annotation
    const strictList = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/annotations?pageId=${pageId}&workOrderId=${woId}`
    });
    assert.equal(strictList.json().annotations.length, 1);

    // Query with includeUnassigned=1: both work-order bound and unassigned review-site feedback
    const mergedList = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/annotations?pageId=${pageId}&workOrderId=${woId}&includeUnassigned=1`
    });
    assert.equal(mergedList.json().annotations.length, 2);

    // Query requirement annotations by targetType=requirement&targetId=<reqId>
    const reqAnnList = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/annotations?targetType=requirement&targetId=${reqId}`
    });
    assert.equal(reqAnnList.json().annotations.length, 1);
    assert.equal(reqAnnList.json().annotations[0].content, 'PRD 逻辑补充意见');
  });

  it('5. Formal Review Site member permissions (site-context & review-data) and guest requirement scope enforcement', async () => {
    const reqA = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '权限测试需求 A', initialPrdMarkdown: '# Secret PRD A' }
      })
    ).json();
    const reqB = (
      await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/requirements`,
        payload: { title: '权限测试需求 B', initialPrdMarkdown: '# Secret PRD B' }
      })
    ).json();
    const pageA = (
      await app.inject({
        method: 'POST',
        url: `/api/requirements/${reqA.id}/pages`,
        payload: { title: '权限页面 A', initialHtml: '<h1>Page A</h1>' }
      })
    ).json();
    await app.inject({
      method: 'POST',
      url: `/api/requirements/${reqB.id}/pages`,
      payload: { title: '权限页面 B', initialHtml: '<h1>Page B</h1>' }
    });

    // Create member with canViewPrd=false, canDownloadPrd=false
    const memRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/members`,
      payload: {
        scopeType: 'project',
        username: 'restricted_viewer',
        displayName: '受限评审人',
        role: 'customer',
        password: 'secret-password',
        canViewPrd: false,
        canDownloadPrd: false
      }
    });
    assert.equal(memRes.statusCode, 201);

    const loginRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectSlug}/review-login`,
      payload: { username: 'restricted_viewer', password: 'secret-password' }
    });
    assert.equal(loginRes.statusCode, 200);
    const memberCookie = extractCookieHeader(loginRes.headers['set-cookie']);

    // GET /api/site-context returns canViewPrd / canDownloadPrd
    const ctxRes = await app.inject({
      method: 'GET',
      url: `/api/site-context?mode=formal-review&projectId=${projectSlug}`,
      headers: { cookie: memberCookie }
    });
    assert.equal(ctxRes.statusCode, 200);
    assert.equal(ctxRes.json().member.canViewPrd, false);
    assert.equal(ctxRes.json().member.canDownloadPrd, false);

    // GET /api/projects/:id/review-data strips previewMarkdown when !canViewPrd
    const reviewRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectSlug}/review-data`,
      headers: { cookie: memberCookie }
    });
    assert.equal(reviewRes.statusCode, 200);
    const mp = reviewRes.json().memberPermissions;
    assert.equal(mp.canViewPrd, false);
    assert.equal(mp.canDownloadPrd, false);
    assert.equal(mp.canViewStatus, false);
    assert.equal(mp.canViewStatusLogs, false);
    assert.equal(mp.canChangeStatus, false);
    assert.deepEqual(mp.allowedReviewStatuses, []);
    assert.equal(mp.scopeType, 'project');
    for (const r of reviewRes.json().requirements) {
      assert.equal(r.previewMarkdown, null);
    }

    // Create requirement-scoped guest link for reqA
    const glRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/guest-links`,
      payload: {
        label: '仅评审需求 A',
        scopeType: 'requirement',
        scopeIds: [reqA.id]
      }
    });
    assert.equal(glRes.statusCode, 201);
    const guestEntry = await app.inject({
      method: 'GET',
      url: `/guest/${glRes.json().token}`
    });
    assert.equal(guestEntry.statusCode, 302);
    const guestCookie = extractCookieHeader(guestEntry.headers['set-cookie']);

    // Guest review-data is strictly filtered server-side to reqA and its pages
    const guestReviewRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectSlug}/review-data`,
      headers: { cookie: guestCookie }
    });
    assert.equal(guestReviewRes.statusCode, 200);
    assert.deepEqual(
      guestReviewRes.json().requirements.map((r: { id: string }) => r.id),
      [reqA.id]
    );
    assert.deepEqual(
      guestReviewRes.json().pages.map((p: { id: string }) => p.id),
      [pageA.id]
    );
  });

  it('6. DevIssue accepts body field fallback and DELETE /api/projects/:id deletes cleanly', async () => {
    const issueRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/dev-issues`,
      payload: {
        title: '字段兼容问题',
        body: '使用 body 字段传递的问题详情'
      }
    });
    assert.equal(issueRes.statusCode, 201);
    assert.equal(issueRes.json().issue.description, '使用 body 字段传递的问题详情');

    // Create a disposable project with child records and delete by slug
    const tempProj = (
      await app.inject({
        method: 'POST',
        url: '/api/projects',
        payload: { name: 'Disposable Project' }
      })
    ).json();
    await app.inject({
      method: 'POST',
      url: `/api/projects/${tempProj.id}/requirements`,
      payload: { title: '临时需求', initialPrdMarkdown: '# Temp' }
    });

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${tempProj.slug}`
    });
    assert.equal(delRes.statusCode, 200);
    assert.deepEqual(delRes.json(), { deleted: true, id: tempProj.id });

    const checkDeleted = await app.inject({
      method: 'GET',
      url: `/api/projects/${tempProj.id}`
    });
    assert.equal(checkDeleted.statusCode, 404);

    // Audit log recorded
    const auditRow = app.db
      .prepare(`SELECT action, entity_id FROM audit_logs WHERE action = 'project.deleted' AND entity_id = ?`)
      .get(tempProj.id) as { action: string; entity_id: string } | undefined;
    assert.ok(auditRow);
    assert.equal(auditRow.entity_id, tempProj.id);
  });
});
