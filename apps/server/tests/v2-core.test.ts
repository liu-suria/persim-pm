import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { getForeignKeysEnabled, getJournalMode, listTables } from '../src/db/connection.js';
import { CORE_TABLES } from '../src/db/schema.js';

describe('Suria PM v2.0.0 Core Backend', () => {
  let tempDir: string;
  let app: FastifyInstance;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'suria-v2-test-'));
    const dbPath = join(tempDir, 'suria-test.db');
    app = await createApp({ dbPath, seedDemo: true, logger: false });
  });

  after(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('Test 1: All 18+ core tables exist, WAL mode active, and foreign keys enforced', async () => {
    const tables = listTables(app.db);
    assert.ok(tables.length >= 18, `Expected at least 18 tables, got ${tables.length}`);
    for (const expectedTable of CORE_TABLES) {
      assert.ok(tables.includes(expectedTable), `Missing table: ${expectedTable}`);
    }

    assert.equal(getJournalMode(app.db), 'wal', 'SQLite WAL mode must be active');
    assert.equal(getForeignKeysEnabled(app.db), true, 'SQLite foreign_keys pragma must be ON');

    // Verify FK enforcement rejects orphan endpoint insert
    assert.throws(() => {
      app.db
        .prepare(
          `INSERT INTO endpoints (id, project_id, code, name, kind, brand_color, tech_stack, status, created_at)
           VALUES ('ep_orphan', 'nonexistent_project', 'bad', 'Orphan', 'mobile', '#000000', '', 'active', '2026-01-01T00:00:00Z')`
        )
        .run();
    }, /FOREIGN KEY constraint failed/);

    const healthRes = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(healthRes.statusCode, 200);
    const health = healthRes.json();
    assert.equal(health.ok, true);
    assert.match(String(health.version), /^\d+\.\d+\.\d+$/);
    assert.equal(health.mode, 'single-process-multi-tenant');
    assert.equal(health.wal, true);
    assert.ok(health.tables >= 18);
  });

  it('Test 2: 2-Slot Working Draft Invariant across 30 saves, restore, and immutable v1/v2 milestones', async () => {
    // Create a fresh project & requirement
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: '两槽草稿测试项目', company: 'Suria QA', brandColor: '#0EA5E9' }
    });
    assert.equal(projRes.statusCode, 201);
    const project = projRes.json();

    const reqRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${project.id}/requirements`,
      payload: { title: '高频草稿保存稳定性测试需求', priority: 'p0' }
    });
    assert.equal(reqRes.statusCode, 201);
    const req = reqRes.json();

    let revision: string | null = null;
    // Save 30 distinct revisions
    for (let i = 1; i <= 30; i += 1) {
      const putRes = await app.inject({
        method: 'PUT',
        url: `/api/drafts/requirement_prd/${req.id}`,
        payload: {
          content: `# Revision #${i}\n\n## 背景与目标\n第 ${i} 次修改草稿内容，覆盖流程、空态、加载态、报错重试与验收标准。`,
          expectedRevision: revision,
          note: `rev-${i}`,
          updatedBy: 'tester'
        }
      });
      assert.equal(putRes.statusCode, 200);
      revision = putRes.json().revision;
    }

    // Verify strictly 2 rows in working_drafts for this entity
    const rowCount = app.db
      .prepare(
        `SELECT COUNT(*) AS c FROM working_drafts WHERE entity_type = 'requirement_prd' AND entity_id = ?`
      )
      .get(req.id) as { c: number };
    assert.equal(Number(rowCount.c), 2, 'working_drafts must strictly hold at most 2 rows (current + previous)');

    const pairRes = await app.inject({
      method: 'GET',
      url: `/api/drafts/requirement_prd/${req.id}`
    });
    assert.equal(pairRes.statusCode, 200);
    const pair = pairRes.json();
    assert.ok(pair.current.content.includes('Revision #30'));
    assert.ok(pair.previous.content.includes('Revision #29'));

    // Restore previous draft -> current becomes #29, previous becomes #30 (undoable)
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/drafts/requirement_prd/${req.id}/restore`,
      payload: { expectedRevision: revision, updatedBy: 'tester' }
    });
    assert.equal(restoreRes.statusCode, 200);
    const restored = restoreRes.json();
    assert.ok(restored.current.content.includes('Revision #29'));
    assert.ok(restored.previous.content.includes('Revision #30'));

    // Confirm milestone v1 (from #29)
    const ms1Res = await app.inject({
      method: 'POST',
      url: `/api/drafts/requirement_prd/${req.id}/confirm`,
      payload: { label: 'v1.0 初审定稿', note: '锁定第29稿', confirmedBy: 'cpo' }
    });
    assert.equal(ms1Res.statusCode, 201);
    const ms1 = ms1Res.json();
    assert.equal(ms1.version, 1);
    assert.ok(ms1.content.includes('Revision #29'));

    // Save #31 and confirm milestone v2
    const put31 = await app.inject({
      method: 'PUT',
      url: `/api/drafts/requirement_prd/${req.id}`,
      payload: { expectedRevision: (await app.inject({url: `/api/drafts/requirement_prd/${req.id}`})).json().revision, content: '# Revision #31\n\n最终交付稿', note: 'rev-31' }
    });
    assert.equal(put31.statusCode, 200);

    const ms2Res = await app.inject({
      method: 'POST',
      url: `/api/drafts/requirement_prd/${req.id}/confirm`,
      payload: { label: 'v2.0 终审定稿', note: '锁定第31稿', confirmedBy: 'cpo' }
    });
    assert.equal(ms2Res.statusCode, 201);
    const ms2 = ms2Res.json();
    assert.equal(ms2.version, 2);
    assert.ok(ms2.content.includes('Revision #31'));

    // Verify drafts are untouched (still 2 rows: current=#31, previous=#29) and milestones are immutable
    const afterPairRes = await app.inject({
      method: 'GET',
      url: `/api/drafts/requirement_prd/${req.id}`
    });
    const afterPair = afterPairRes.json();
    assert.ok(afterPair.current.content.includes('Revision #31'));
    assert.ok(afterPair.previous.content.includes('Revision #29'));

    const msListRes = await app.inject({
      method: 'GET',
      url: `/api/milestones?entityType=requirement_prd&entityId=${req.id}`
    });
    assert.equal(msListRes.statusCode, 200);
    const { milestones } = msListRes.json();
    assert.equal(milestones.length, 2);
    assert.equal(milestones[0].version, 2);
    assert.equal(milestones[1].version, 1);
    assert.ok(milestones[1].content.includes('Revision #29'));
  });

  it('Test 3: Tri-Site Favicon returns 3 visually distinct SVGs for workbench, internal-preview, and formal-review', async () => {
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: '星辰严选', brandColor: '#DC2626' }
    });
    const project = projRes.json();

    const wbRes = await app.inject({ method: 'GET', url: '/api/favicon?mode=workbench' });
    const preRes = await app.inject({ method: 'GET', url: '/api/favicon?mode=internal-preview' });
    const revRes = await app.inject({
      method: 'GET',
      url: `/api/favicon?mode=formal-review&projectId=${project.id}`
    });

    assert.equal(wbRes.statusCode, 200);
    assert.equal(preRes.statusCode, 200);
    assert.equal(revRes.statusCode, 200);

    assert.match(String(wbRes.headers['content-type']), /image\/svg\+xml/);
    assert.match(String(preRes.headers['content-type']), /image\/svg\+xml/);
    assert.match(String(revRes.headers['content-type']), /image\/svg\+xml/);

    const wbSvg = wbRes.body;
    const preSvg = preRes.body;
    const revSvg = revRes.body;

    assert.ok(wbSvg.includes('#D95D39'), 'workbench favicon should contain #D95D39');
    assert.ok(preSvg.includes('#D97706') && preSvg.includes('预'), 'internal-preview favicon should contain #D97706 and 预');
    assert.ok(revSvg.includes('#DC2626') && revSvg.includes('星'), 'formal-review favicon should contain project brand color and monogram');

    assert.notEqual(wbSvg, preSvg);
    assert.notEqual(preSvg, revSvg);
    assert.notEqual(wbSvg, revSvg);
  });

  it('Test 5: Cross-project /api/search finds projects, requirements, and pages cleanly', async () => {
    const searchProj = await app.inject({
      method: 'GET',
      url: `/api/search?q=${encodeURIComponent('星河服务管家')}`
    });
    assert.equal(searchProj.statusCode, 200);
    const projData = searchProj.json();
    assert.ok(projData.projects.length >= 1, 'Should find seeded 星河服务管家 project');

    const searchReqAndPage = await app.inject({
      method: 'GET',
      url: `/api/search?q=${encodeURIComponent('清洗')}`
    });
    assert.equal(searchReqAndPage.statusCode, 200);
    const reqPageData = searchReqAndPage.json();
    assert.ok(reqPageData.requirements.length >= 1, 'Should find requirement matching 清洗');
    assert.ok(reqPageData.pages.length >= 1, 'Should find page matching 清洗');
  });
});
