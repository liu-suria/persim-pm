import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { STEPS_2026_12_LEGACY_A } from '../src/db/migrations/steps-2026-12-legacy-a.js';
import { callBuiltinLlmText } from '../src/modules/builtin-ai/core.js';
import { computeMonthlyAiSpend, readAiBudgetConfig } from '../src/modules/system/ai-budget.js';
import { outbound } from '../src/utils/outbound.js';

test('a side the provider omits is the total minus the other; total-only usage is charged as output, on dispatch and backfill', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false });
  t.after(() => app.close());
  const db = app.db;
  const usages = [{ total_tokens: 1_000_000 }, { prompt_tokens: 100, total_tokens: 250 },
    { prompt_tokens: 50, completion_tokens: 75 }, { completion_tokens: 200_000, total_tokens: 1_000_000 }];
  t.mock.method(outbound, 'fetch', () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: 'ok' } }], usage: usages.shift()
  }));
  const model = { db, baseUrl: 'https://example.test', model: 'test', apiKey: 'test' };
  for (let i = 0; i < 4; i++) {
    assert.equal((await callBuiltinLlmText(model, { systemPrompt: '', userContent: 'test' })).ok, true);
  }
  const counts = () => db.prepare('SELECT prompt_tokens,completion_tokens,total_tokens FROM ai_usage_logs ORDER BY rowid')
    .all().map(row => Object.values(row));
  const expected = [[0, 1_000_000, 1_000_000], [100, 150, 250], [50, 75, 125], [800_000, 200_000, 1_000_000]];
  assert.deepEqual(counts(), expected);
  const config = { ...readAiBudgetConfig(db), monthlyBudgetUsd: 1 };
  assert.equal(computeMonthlyAiSpend(db, config).status, 'exceeded');
  db.exec('UPDATE ai_usage_logs SET completion_tokens=0 WHERE prompt_tokens IN (0,100)');
  db.exec('UPDATE ai_usage_logs SET prompt_tokens=0 WHERE completion_tokens=200000');
  const step = STEPS_2026_12_LEGACY_A.find(s => s.version.endsWith('_ai_usage'))!;
  step.apply(db);
  step.apply(db);
  assert.deepEqual(counts(), expected);
});

test('a failed spend query propagates and a failed budget update rolls back', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false });
  t.after(() => app.close());
  const config = readAiBudgetConfig(app.db);
  assert.equal(computeMonthlyAiSpend(app.db, config).status, 'ok');
  app.db.exec('DROP TABLE ai_usage_logs');
  assert.throws(() => computeMonthlyAiSpend(app.db, config), /ai_usage_logs/);
  for (const method of ['GET', 'PUT'] as const) {
    const res = await app.inject({ method, url: '/api/system/ai-budget',
      ...(method === 'PUT' ? { payload: { monthlyBudgetUsd: 12345 } } : {}) });
    assert.equal(res.statusCode, 500, res.body);
    assert.equal(res.json().spend, undefined);
  }
  assert.deepEqual(readAiBudgetConfig(app.db), config);
});
