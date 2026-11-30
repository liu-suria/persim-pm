import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadActiveLlmConfig } from '../src/modules/builtin-ai/model-config.js';
import { redactLogText, systemLogBuffer } from '../src/modules/observability/log-buffer.js';

test('v1.0.9: AI fallback ordering, usage endpoint, storage endpoint & redacted log buffer', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    // 1. Create fallback model first, then primary model -> primary must be first, fallback in fallbackConfigs
    await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        provider: 'llm',
        name: 'Fallback DeepSeek',
        enabled: true,
        config: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'sk-fb', isFallback: true },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/api/integrations',
      payload: {
        provider: 'llm',
        name: 'Primary GPT',
        enabled: true,
        config: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1', apiKey: 'sk-primary', isFallback: false },
      },
    });

    const cfg = loadActiveLlmConfig(app, 'proj-1');
    assert.ok(cfg);
    assert.equal(cfg.model, 'gpt-4.1');
    assert.equal(cfg.fallbackConfigs?.length, 1);
    assert.equal(cfg.fallbackConfigs?.[0]?.model, 'deepseek-chat');

    // 2. AI usage endpoint returns structured stats
    app.db
      .prepare(
        `INSERT INTO ai_usage_logs (id, project_id, integration_id, model, action, status, prompt_tokens, completion_tokens, total_tokens, latency_ms, error_message, created_at)
         VALUES ('aiu-1', 'proj-1', 'int-1', 'gpt-4.1', 'builtin_llm_json', 'ok', 100, 50, 150, 420, '', datetime('now'))`
      )
      .run();
    const usageRes = await app.inject({ method: 'GET', url: '/api/system/ai-usage' });
    assert.equal(usageRes.statusCode, 200);
    assert.equal(usageRes.json().summary.totalCalls, 1);
    assert.equal(usageRes.json().summary.totalTokens, 150);

    // 3. Storage & orphan cleanup endpoints
    const storageRes = await app.inject({ method: 'GET', url: '/api/system/storage' });
    assert.equal(storageRes.statusCode, 200);
    assert.equal(typeof storageRes.json().disk.freePct, 'number');

    const cleanupRes = await app.inject({ method: 'POST', url: '/api/system/storage/cleanup-orphans', payload: {} });
    assert.equal(cleanupRes.statusCode, 200);
    assert.equal(cleanupRes.json().ok, true);

    // 4. Log buffer redacts secrets cleanly
    const redacted = redactLogText('Authorization: Bearer sk-secret123 token=abc123');
    assert.ok(!redacted.includes('sk-secret123') && !redacted.includes('abc123') && redacted.includes('[REDACTED]'));
    systemLogBuffer.push({ level: 'error', message: 'fail with password=mysecret' });
    const logsRes = await app.inject({ method: 'GET', url: '/api/system/logs?level=error' });
    assert.equal(logsRes.statusCode, 200);
    const entries = logsRes.json().entries as Array<{ message: string }>;
    assert.ok(entries.some((e) => e.message.includes('password=[REDACTED]') && !e.message.includes('mysecret')));
  } finally {
    await app.close();
  }
});
