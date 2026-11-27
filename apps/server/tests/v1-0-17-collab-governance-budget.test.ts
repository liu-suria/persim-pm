import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';

function createTempDir(): string {
  return mkdtempSync(join(tmpdir(), 'persim-v1017-'));
}

test('v1.0.17 collab, doc import, template export, digest, readonly archive, audit logs & ai budget', async () => {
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
      payload: { name: 'Governance Test', slug: 'gov-test' }
    });
    assert.equal(pRes.statusCode, 201);
    const projectId = pRes.json().project?.id ?? pRes.json().id;

    // 1. External document bulk import
    const importRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements/import-document`,
      payload: {
        filename: 'specs.md',
        content: '# 订单结算模块\n支持按月对账与发票开具。\n\n## 退款审核流\n大额退款需二级审批。'
      }
    });
    assert.equal(importRes.statusCode, 201, importRes.body);
    const imported = importRes.json();
    assert.equal(imported.importedCount, 2);
    const reqId = imported.requirements[0].id;

    // 2. Portable export in template mode strips requirements
    const tplRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/export/portable?mode=template`
    });
    assert.equal(tplRes.statusCode, 200);
    const tplBundle = tplRes.json();
    assert.equal(tplBundle.bundleMode, 'template');
    assert.equal(tplBundle.requirements.length, 0);

    // 3. Annotation clustering & batch-to-work-order
    const ts = new Date().toISOString();
    app.db
      .prepare(
        `INSERT INTO annotations (id, project_id, requirement_id, target_type, category, content, author_name, status, created_at, updated_at)
         VALUES ('ann_1', ?, ?, 'requirement', 'logic', '缺少退款上限校验', '王产品', 'open', ?, ?),
                ('ann_2', ?, ?, 'requirement', 'logic', '财务对账字段不完整', '李研发', 'open', ?, ?)`
      )
      .run(projectId, reqId, ts, ts, projectId, reqId, ts, ts);

    const clusterRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations/summarize-and-cluster`,
      payload: {}
    });
    assert.equal(clusterRes.statusCode, 200);
    assert.equal(clusterRes.json().totalAnnotations, 2);
    assert.equal(clusterRes.json().clusterCount, 1);

    const batchRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/annotations/batch-to-work-order`,
      payload: { annotationIds: ['ann_1', 'ann_2'], priority: 'p0' }
    });
    assert.equal(batchRes.statusCode, 201, batchRes.body);
    assert.equal(batchRes.json().linkedAnnotationCount, 2);

    // 4. Digest config & run
    const digestCfgRes = await app.inject({
      method: 'PUT',
      url: '/api/system/digest-config',
      payload: { enabled: true, frequency: 'weekly', staleDays: 5, dispatchWebhooks: false }
    });
    assert.equal(digestCfgRes.statusCode, 200);
    assert.equal(digestCfgRes.json().frequency, 'weekly');

    const digestRunRes = await app.inject({
      method: 'POST',
      url: '/api/system/digest/run',
      payload: { dispatchWebhooks: false }
    });
    assert.equal(digestRunRes.statusCode, 200);
    assert.ok(digestRunRes.json().markdown.includes('项目健康巡检日报'));

    // 5. AI Budget config & spend calculation
    const budgetPutRes = await app.inject({
      method: 'PUT',
      url: '/api/system/ai-budget',
      payload: { monthlyBudgetUsd: 100, warnThresholdPct: 75 }
    });
    assert.equal(budgetPutRes.statusCode, 200);
    assert.equal(budgetPutRes.json().config.monthlyBudgetUsd, 100);
    assert.equal(budgetPutRes.json().spend.status, 'ok');

    // 6. Readonly archive guard + unarchive
    const archRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/archive-readonly`,
      payload: { archived: true }
    });
    assert.equal(archRes.statusCode, 200);
    assert.equal(archRes.json().archived, true);

    const blockedRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements/import-document`,
      payload: { content: '# Should Be Blocked\nBody' }
    });
    assert.equal(blockedRes.statusCode, 423);

    const unarchRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/archive-readonly`,
      payload: { archived: false }
    });
    assert.equal(unarchRes.statusCode, 200);
    assert.equal(unarchRes.json().archived, false);

    // 7. Admin audit logs filter + CSV export
    const auditRes = await app.inject({
      method: 'GET',
      url: `/api/system/audit-logs?projectId=${projectId}&action=archive`
    });
    assert.equal(auditRes.statusCode, 200);
    assert.ok(auditRes.json().count >= 2);

    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/system/audit-logs?projectId=${projectId}&format=csv`
    });
    assert.equal(csvRes.statusCode, 200);
    assert.ok(csvRes.body.includes('created_at,actor,project_id'));
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
