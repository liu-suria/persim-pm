import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { initSchema } from '../src/db/schema.js';

for (const [missing, sql, reason] of [
  ['metadata', 'DROP TABLE persim_meta', /persim_meta/],
  ['receipt', "DELETE FROM schema_migrations WHERE version='202601_v2_0_core_incremental'", /202601_v2_0_core_incremental/],
] as const) {
  test('startup and restore reject an existing database missing its ' + missing, async t => {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-b-db-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'old.sqlite');
    const old = new DatabaseSync(file);
    initSchema(old);
    old.exec(sql);
    old.close();
    const original = readFileSync(file);
    await assert.rejects(createApp({ dbPath: file }), reason);
    assert.deepEqual(readFileSync(file), original);
    const live = await createApp({ dbPath: ':memory:', requireAuth: false });
    t.after(() => live.close());
    live.db.exec("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('live','live','Live','t','t')");
    const response = await live.inject({ method: 'POST', url: '/api/system/database-restore',
      payload: { sqliteBase64: original.toString('base64') } });
    assert.equal(response.statusCode, 400);
    assert.match(response.json().error, reason);
    assert.equal(live.db.prepare('SELECT id FROM projects').get()?.id, 'live');
  });
}

test('fresh schema includes the operational tables and can restart with the supported ledger', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-b-fresh-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'new.sqlite');
  for (let boot = 0; boot < 2; boot++) {
    const app = await createApp({ dbPath: file });
    try {
      for (const table of ['async_jobs','ai_usage_logs','outbound_webhooks','outbound_webhook_deliveries','project_rule_overrides'])
        assert.ok(app.db.prepare('SELECT 1 FROM sqlite_schema WHERE type=? AND name=?').get('table', table));
      assert.ok(app.db.prepare("SELECT 1 FROM schema_migrations WHERE version='202601_v2_0_core_incremental'").get());
      assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { await app.close(); }
  }
});

test('archived databases from before persim_meta are rejected without initializing their tables', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-b-archive-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const revision of ['f8858ab', 'a3d2f48', 'e01fc2f', 'f757c3f']) {
    const file = join(dir, revision + '.sqlite');
    const db = new DatabaseSync(file);
    db.exec(gunzipSync(readFileSync(new URL('./fixtures/r1-schema/' + revision + '.sql.gz', import.meta.url))).toString());
    db.close();
    const original = readFileSync(file);
    await assert.rejects(createApp({ dbPath: file }), /缺少 persim_meta/);
    assert.deepEqual(readFileSync(file), original);
  }
});
