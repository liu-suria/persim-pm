import assert from 'node:assert/strict';
import test from 'node:test';
import { computeLineDiff } from '@persim/shared';
import { createApp } from '../src/app.js';

test('v1.0.14: computeLineDiff produces accurate line-level additions/removals', () => {
  const diff = computeLineDiff('line1\nold2\nline3', 'line1\nnew2a\nnew2b\nline3');
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);
  assert.equal(diff.unchanged, 2);
  assert.equal(diff.truncated, false);
});

test('v1.0.14: QA checklist generation/CRUD & cross-project Cmd+K command search', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const pRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { slug: 'qa-demo', name: 'QA 演示项目' },
    });
    assert.equal(pRes.statusCode, 201);
    const projectId = (pRes.json().project?.id ?? pRes.json().id) as string;

    const rRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements`,
      payload: { code: 'REQ-101', title: '订单导出中心' },
    });
    assert.equal(rRes.statusCode, 201);
    const reqId = (rRes.json().requirement?.id ?? rRes.json().id) as string;

    // Generate QA cases via deterministic fallback when no LLM configured
    const genRes = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/requirements/${reqId}/generate-qa-cases`,
      payload: {},
    });
    assert.equal(genRes.statusCode, 200);
    assert.equal(genRes.json().ok, true);
    assert.equal(genRes.json().source, 'rule_based');
    assert.ok(genRes.json().generatedCount >= 4);

    const firstCaseId = genRes.json().cases[0].id as string;
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}/requirements/${reqId}/qa-cases/${firstCaseId}`,
      payload: { status: 'passed' },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().qaCase.status, 'passed');

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/requirements/${reqId}/qa-cases`,
    });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.json().summary.passed, 1);

    // Cross-project Cmd+K command search
    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/system/command-search?q=REQ-101',
    });
    assert.equal(searchRes.statusCode, 200);
    assert.ok(
      (searchRes.json().items as Array<{ kind: string; code?: string }>).some(
        (it) => it.kind === 'requirement' && it.code === 'REQ-101'
      )
    );
  } finally {
    await app.close();
  }
});
