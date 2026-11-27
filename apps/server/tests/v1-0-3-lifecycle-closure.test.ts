import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createId, nowIso } from '../src/utils/ids.js';

test('v1.0.3: Charter/KPIs/Competitors CRUD and strict review-site & search isolation', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const now = nowIso();
    const projectId = createId('proj');
    app.db
      .prepare(
        `INSERT INTO projects (id, slug, name, status, public_domain, normalized_hostname, created_at, updated_at)
         VALUES (?, 'charter-iso', 'Charter Iso', 'active', 'review.charter.test', 'review.charter.test', ?, ?)`
      )
      .run(projectId, now, now);

    const secretMarker = 'TOP_SECRET_COMPETITOR_MARGIN_9911';

    // 1. Save Charter + KPI + Competitor on workbench
    const putRes = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/charter`,
      payload: {
        vision: `内部战略愿景 ${secretMarker}`,
        problemStatement: '解决需求与原型割裂',
        targetUsers: '中大型研发团队',
        nonGoals: '不做重型甘特图',
      },
    });
    assert.equal(putRes.statusCode, 200);

    const kpiRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/kpis`,
      payload: { name: `留存率 ${secretMarker}`, targetValue: '50%', status: 'on_track' },
    });
    assert.equal(kpiRes.statusCode, 201);

    const compRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/competitors`,
      payload: { name: `竞品X ${secretMarker}`, strengths: '生态大', weaknesses: '太重' },
    });
    assert.equal(compRes.statusCode, 201);

    // 2. Verify workbench GET returns all three
    const getRes = await app.inject({ method: 'GET', url: `/api/projects/${projectId}/charter` });
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.json().kpis.length, 1);
    assert.equal(getRes.json().competitors.length, 1);

    // 3. Negative isolation test: global search must NEVER return charter/KPI/competitor secrets in any result list
    const searchRes = await app.inject({
      method: 'GET',
      url: `/api/search?q=${encodeURIComponent(secretMarker)}`,
    });
    assert.equal(searchRes.statusCode, 200);
    const searchBody = searchRes.json() as Record<string, unknown>;
    const { query: _ignoredQuery, ...searchHits } = searchBody;
    assert.ok(!JSON.stringify(searchHits).includes(secretMarker), 'Charter secret leaked into global search hits!');

    // 4. Negative isolation test: review-site host must get 404 on /charter
    const reviewRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/charter`,
      headers: { host: 'review.charter.test' },
    });
    assert.equal(reviewRes.statusCode, 404);
  } finally {
    await app.close();
  }
});

test('v1.0.3: Idempotent Backlog promotion, Acceptance Criteria CRUD & Version Retrospective loop', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const now = nowIso();
    const projectId = createId('proj');
    const verId = createId('ver');

    app.db
      .prepare(`INSERT INTO projects (id, slug, name, status, created_at, updated_at) VALUES (?, 'lc-test', 'Lifecycle Test', 'active', ?, ?)`)
      .run(projectId, now, now);
    app.db
      .prepare(`INSERT INTO project_versions (id, project_id, code, title, status, created_at, updated_at) VALUES (?, ?, 'v1.0', '首版', 'published', ?, ?)`)
      .run(verId, projectId, now, now);

    // 1. Save retrospective
    const retroPut = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective`,
      payload: {
        summary: '上线平稳，需优化移动端加载速度',
        whatWentWell: '异步发布不卡顿',
        whatToImprove: '首屏骨架屏加载',
        followUpItems: [{ key: 'fu-1', title: '优化移动端首屏加载' }],
      },
    });
    assert.equal(retroPut.statusCode, 200);

    // 2. Idempotent promote to backlog (first call creates, second call deduplicates!)
    const p1 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/backlog/promote`,
      payload: {
        title: '优化移动端首屏加载',
        sourceType: 'retrospective',
        sourceRefId: `${verId}:fu-1`,
        riceReach: 100,
        riceImpact: 2,
        riceConfidence: 0.9,
        riceEffort: 2,
      },
    });
    assert.equal(p1.statusCode, 201);
    assert.equal(p1.json().deduplicated, false);
    const reqId = p1.json().requirement.id;
    assert.equal(p1.json().requirement.rice_score, 90);

    const p2 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/backlog/promote`,
      payload: {
        title: '优化移动端首屏加载',
        sourceType: 'retrospective',
        sourceRefId: `${verId}:fu-1`,
      },
    });
    assert.equal(p2.statusCode, 200);
    assert.equal(p2.json().deduplicated, true);
    assert.equal(p2.json().requirement.id, reqId);

    // 3. Acceptance Criteria CRUD on the promoted requirement
    const acCreate = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements/${reqId}/acceptance-items`,
      payload: {
        title: '弱网下首屏 1.5s 内渲染骨架',
        givenText: '用户处于 3G 网络',
        whenText: '打开首页',
        thenText: '1.5s 内看到内容骨架屏',
      },
    });
    assert.equal(acCreate.statusCode, 201);
    const acId = acCreate.json().id;

    const acPatch = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/requirements/${reqId}/acceptance-items/${acId}`,
      payload: { status: 'passed' },
    });
    assert.equal(acPatch.statusCode, 200);
    assert.equal(acPatch.json().status, 'passed');

    const acList = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/requirements/${reqId}/acceptance-items`,
    });
    assert.equal(acList.statusCode, 200);
    assert.equal(acList.json().items.length, 1);
    assert.equal(acList.json().items[0].status, 'passed');

    // 4. Atomic retro follow-up promotion + read-back verification
    const atomicPromote = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective/promote-followup`,
      payload: { key: 'fu-atomic', title: '补充弱网降级提示' },
    });
    assert.equal(atomicPromote.statusCode, 201);
    const atomicReqId = atomicPromote.json().requirement.id;
    const retroAfter = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective`,
    });
    assert.equal(retroAfter.statusCode, 200);
    const linked = (retroAfter.json().retrospective.followUpItems as Array<{ key: string; promotedRequirementId?: string }>).find(
      (i) => i.key === 'fu-atomic'
    );
    assert.equal(linked?.promotedRequirementId, atomicReqId);

    // 5. Soft-deleted requirement: AC PATCH/DELETE must return 404, and re-promoting same source returns 409 (not 500)
    app.db.prepare('UPDATE requirements SET deleted_at = ? WHERE id = ?').run(now, reqId);
    const trashedAcPatch = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/requirements/${reqId}/acceptance-items/${acId}`,
      payload: { status: 'failed' },
    });
    assert.equal(trashedAcPatch.statusCode, 404);
    const trashedPromote = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/backlog/promote`,
      payload: { title: '重提', sourceType: 'retrospective', sourceRefId: `${verId}:fu-1` },
    });
    assert.equal(trashedPromote.statusCode, 409);

    // 6. P1-4: Modifying content of a passed AC item resets status to pending & clears verifiedBy
    app.db.prepare('UPDATE requirements SET deleted_at = NULL WHERE id = ?').run(reqId);
    const editPassedAc = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/requirements/${reqId}/acceptance-items/${acId}`,
      payload: { thenText: '1.0s 内看到内容骨架屏（收紧标准）' },
    });
    assert.equal(editPassedAc.statusCode, 200);
    assert.equal(editPassedAc.json().status, 'pending');
    assert.equal(editPassedAc.json().verifiedBy, '');

    // 7. P1-9: Stale retro PUT preserves server-managed promotedRequirementId
    const stalePut = await app.inject({
      method: 'PUT',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective`,
      payload: { followUpItems: [{ key: 'fu-atomic', title: '补充弱网降级提示（文案微调）' }] },
    });
    assert.equal(stalePut.statusCode, 200);
    const retroCheck = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/versions/${verId}/retrospective`,
    });
    const stillLinked = (retroCheck.json().retrospective.followUpItems as Array<{ key: string; promotedRequirementId?: string }>).find(
      (i) => i.key === 'fu-atomic'
    );
    assert.equal(stillLinked?.promotedRequirementId, atomicReqId);
  } finally {
    await app.close();
  }
});
