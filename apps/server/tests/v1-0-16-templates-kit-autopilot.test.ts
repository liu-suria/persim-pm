import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { starterItems } from '../src/modules/ui-library/starter-kit.js';

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'persim-v1016-'));
}

test('v1.0.16 starter kit has 18 admin / 14 app components and 4 scenes each, all publishable', async () => {
  const admin = starterItems('admin');
  const appKit = starterItems('app');
  assert.equal(admin.components.length, 18);
  assert.equal(admin.scenes.length, 4);
  assert.equal(appKit.components.length, 14);
  assert.equal(appKit.scenes.length, 4);

  const dir = createTempDir();
  const app = await createApp({
    dbPath: join(dir, 'test.sqlite'),
    requireAuth: false,
    seedDemo: false
  });
  try {
    const pRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Autopilot Test Project', slug: 'autopilot-test' }
    });
    assert.equal(pRes.statusCode, 201);
    const projectId = pRes.json().project?.id ?? pRes.json().id;

    // Create desktop & miniprogram endpoints
    const ep1Res = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints`,
      payload: { name: '运营后台', code: 'admin', kind: 'desktop', brandColor: '#2563EB' }
    });
    assert.equal(ep1Res.statusCode, 201);
    const adminEpId = ep1Res.json().endpoint?.id ?? ep1Res.json().id;

    const ep2Res = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints`,
      payload: { name: '用户小程序', code: 'mini', kind: 'miniprogram', brandColor: '#16A34A' }
    });
    assert.equal(ep2Res.statusCode, 201);
    const appEpId = ep2Res.json().endpoint?.id ?? ep2Res.json().id;

    // Create & publish both UI libraries — validates every new starter component/scene against lint rules
    for (const [epId, expectedCompCount] of [[adminEpId, 18], [appEpId, 14]] as const) {
      const createRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints/${epId}/ui-library`,
        payload: {}
      });
      assert.equal(createRes.statusCode, 201);
      const created = createRes.json();
      assert.equal(created.items.filter((i: { kind: string }) => i.kind === 'component').length, expectedCompCount);
      assert.equal(created.items.filter((i: { kind: string }) => i.kind === 'scene').length, 4);

      const pubRes = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/endpoints/${epId}/ui-library/publish`,
        payload: { note: 'v1 starter release', expectedDraftToken: created.draftToken }
      });
      assert.equal(pubRes.statusCode, 200, `Publish failed: ${pubRes.body}`);
      assert.equal(pubRes.json().version, 1);
    }

    // Delete one component then test non-destructive sync-starter
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/projects/${projectId}/endpoints/${adminEpId}/ui-library/items/admin.modal`
    });
    assert.equal(delRes.statusCode, 200);

    const syncRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints/${adminEpId}/ui-library/sync-starter`,
      payload: {}
    });
    assert.equal(syncRes.statusCode, 200);
    const syncBody = syncRes.json();
    assert.deepEqual(syncBody.addedComponents, ['admin.modal']);
    assert.equal(syncBody.addedScenes.length, 0);
    assert.equal(syncBody.totalAdded, 1);

    // Second sync should be idempotent (0 added)
    const syncRes2 = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/endpoints/${adminEpId}/ui-library/sync-starter`,
      payload: {}
    });
    assert.equal(syncRes2.statusCode, 200);
    assert.equal(syncRes2.json().totalAdded, 0);

    const insertRule = app.db.prepare(`INSERT INTO knowledge_rules
      (id,title,content,category,enabled,task_stage,updated_at) VALUES (?,?,?, ?,?,?,CURRENT_TIMESTAMP)`);
    insertRule.run('prototype-example', '原型核对', '通用正文', 'rule', 1, 'prototype');
    insertRule.run('engineering-example', '工程核对', '工程正文', 'rule', 1, 'engineering');
    insertRule.run('draft-example', '待审规则', '草稿', 'rule', 0, 'prototype');
    insertRule.run('template-example', '模板', '模板内容', 'template', 1, 'prototype');
    insertRule.run('locally-disabled', '不适用', '停用', 'rule', 1, 'prototype');
    app.db.prepare('INSERT INTO project_rule_overrides VALUES (?,?,?,?)')
      .run(projectId, 'prototype-example', 1, '本项目已确认的正文');
    app.db.prepare('INSERT INTO project_rule_overrides VALUES (?,?,?,?)')
      .run(projectId, 'locally-disabled', 0, null);

    // Check autopilot readiness API
    const readyRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/autopilot-readiness`
    });
    assert.equal(readyRes.statusCode, 200);
    const ready = readyRes.json();
    assert.equal(ready.projectId, projectId);
    assert.equal(typeof ready.score, 'number');
    assert.ok(ready.score >= 35, `Expected score >= 35 after publishing 2 libraries, got ${ready.score}`);
    const exampleRules = ready.matchedRulesByStage.prototype.filter((rule: { id: string }) =>
      ['prototype-example', 'engineering-example', 'draft-example', 'template-example', 'locally-disabled'].includes(rule.id));
    assert.deepEqual(exampleRules.map((rule: { id: string; summary: string; overridden: boolean }) =>
      [rule.id, rule.summary, rule.overridden]), [['prototype-example', '本项目已确认的正文', true]]);
    assert.ok(ready.matchedRulesByStage.engineering.some((rule: { id: string }) => rule.id === 'engineering-example'));
    assert.equal(ready.pillars.length, 4);
    assert.equal(ready.pillars[0].score, 25); // 2/2 published UI libraries
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
