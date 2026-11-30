import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { outbound } from '../src/utils/outbound.js';
import { getJsonSystemSetting, setJsonSystemSetting } from '../src/utils/system-settings.js';
import { callBuiltinLlmText, callBuiltinLlmJson } from '../src/modules/builtin-ai/core.js';
import { loadActiveLlmConfig } from '../src/modules/builtin-ai/model-config.js';
import { readAiBudgetConfig } from '../src/modules/system/ai-budget.js';
import { processPendingWebhookDeliveries } from '../src/modules/system/webhooks-and-updates.js';
import { buildProjectHealthDigest, readDigestConfig, registerDigestRoutes, runHealthDigest, writeDigestConfig } from '../src/modules/system/digest-routes.js';

function fixture() {
  const app = Fastify();
  const db = new DatabaseSync(':memory:');
  initSchema(db);
  app.decorate('db', db);
  db.exec("INSERT INTO outbound_webhooks(id,name,url,created_at,updated_at) VALUES('hook','test','https://example.com','now','now')");
  return { app, db };
}

test('budget switches cached text and JSON calls, records real model and queues one alert per UTC month', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-31T23:59:00Z') });
  const { db, app } = fixture();
  t.after(async () => { await app.close(); db.close(); });
  for (const [model, isFallback] of [['primary', false], ['economy', true]] as const) {
    db.prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES(?,'llm',?,?,?)")
      .run(model + '-id', model, JSON.stringify({ baseUrl: 'https://example.com/v1', apiKey: 'test', model, isFallback }), new Date().toISOString());
  }
  setJsonSystemSetting(db, 'ai_cost_budget_config', { ...readAiBudgetConfig(db), monthlyBudgetUsd: 1,
    autoDegradeModelId: 'economy-id', pricingPer1MTokens: { default: { inputUsdPer1M: 1, outputUsdPer1M: 0 } } });
  const cached = loadActiveLlmConfig(app, null)!;
  const models: string[] = [];
  let tokens = 799999;
  t.mock.method(outbound, 'fetch', async (_url: string, init: RequestInit) => {
    models.push(JSON.parse(String(init.body)).model);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: { prompt_tokens: tokens } });
  });
  const text = () => callBuiltinLlmText(cached, { systemPrompt: '', userContent: 'test' });
  const warnings = () => db.prepare("SELECT id FROM outbound_webhook_deliveries WHERE event='ai.budget_warning'").all().length;
  assert.equal((await text()).ok, true);
  assert.equal(warnings(), 0);
  tokens = 200001;
  assert.equal((await text()).ok, true);
  assert.equal(warnings(), 1);
  assert.equal((await text()).ok, true);
  assert.equal((await callBuiltinLlmJson(cached, { systemPrompt: '', userPrompt: 'test' })).ok, true);
  assert.deepEqual(models, ['primary', 'primary', 'economy', 'economy']);
  assert.equal(warnings(), 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM ai_usage_logs WHERE model='economy'").get()?.n, 2);
  const month = getJsonSystemSetting(db, 'ai_budget_warned_month', '');
  assert.equal(month.slice(0,7), new Date().toISOString().slice(0,7));
  t.mock.timers.tick(60_000);
  assert.equal(loadActiveLlmConfig(app, null)?.model, 'primary');
  tokens = 1_000_000;
  assert.equal((await text()).ok, true);
  assert.equal(warnings(), 2);
  assert.equal(models.at(-1), 'primary');
  db.exec("UPDATE integrations SET enabled=0 WHERE id='economy-id'");
  assert.equal((await text()).ok, false);
  assert.equal(models.length, 5);
});

test('digest startup, daily/weekly cadence, durable webhook and shutdown', async t => {
  const { db, app } = fixture();
  t.mock.timers.enable({ apis: ['Date','setInterval'], now: Date.parse('2026-02-01T12:00:00Z') });
  const minute = 60000;
  const day = 1440 * minute;
  assert.equal(runHealthDigest(db), null);
  writeDigestConfig(db, { ...readDigestConfig(db), enabled: true });
  await registerDigestRoutes(app);
  await app.ready();
  const count = () => db.prepare("SELECT id FROM outbound_webhook_deliveries WHERE event='digest.project_health'").all().length;
  assert.equal(count(), 1);
  let delivered = '';
  t.mock.method(outbound, 'fetch', async (_url: string, init: RequestInit) => {
    const message = JSON.parse(String(init.body));
    delivered = message.event;
    assert.match(message.data.markdown, /项目健康巡检日报/);
    return new Response(null, { status: 204 });
  });
  assert.equal(await processPendingWebhookDeliveries(db), 1);
  assert.equal(delivered, 'digest.project_health');
  assert.equal(db.prepare("SELECT status FROM outbound_webhook_deliveries").get()?.status, 'delivered');
  const first = readDigestConfig(db).lastRunAt;
  assert.equal(runHealthDigest(db), null);
  t.mock.timers.tick(day - minute);
  assert.equal(count(), 1);
  t.mock.timers.tick(minute);
  assert.equal(count(), 2);
  assert.notEqual(readDigestConfig(db).lastRunAt, first);
  writeDigestConfig(db, { ...readDigestConfig(db), frequency: 'weekly' });
  t.mock.timers.tick(6 * day);
  assert.equal(count(), 2);
  t.mock.timers.tick(day);
  assert.equal(count(), 3);
  await app.close();
  t.mock.timers.tick(7 * day);
  assert.equal(count(), 3);
  db.close();
});


test('digest removes confirmed requirements while their project is in the trash', async t => {
  const { db, app } = fixture();
  t.after(async () => { await app.close(); db.close(); });
  const now = new Date().toISOString();
  db.prepare("INSERT INTO projects(id, slug, name, created_at, updated_at) VALUES ('p','p','Project',?,?)").run(now, now);
  db.prepare(`INSERT INTO requirements(id, project_id, code, title, confirmed_at, created_at, updated_at)
              VALUES ('r','p','R1','Renewal',?,?,?)`).run(now, now, now);
  const count = () => buildProjectHealthDigest(db, 7).metrics.recentConfirmedReqs;
  assert.equal(count(), 1);
  db.prepare("UPDATE projects SET deleted_at=? WHERE id='p'").run(now);
  assert.equal(count(), 0);
  db.exec("UPDATE projects SET deleted_at=NULL WHERE id='p'");
  assert.equal(count(), 1);
});
