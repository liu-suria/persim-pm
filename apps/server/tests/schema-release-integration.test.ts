import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import { seedDemoIfEmpty } from '../src/db/seed.js';

test('repeat upgrades retain QA cases and pending deliveries from an outbox without leases', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  initSchema(db);
  seedDemoIfEmpty(db);
  const requirement = db.prepare('SELECT id, project_id FROM requirements LIMIT 1').get()!;
  db.prepare(`INSERT INTO requirement_qa_cases(id, project_id, requirement_id, title, created_at, updated_at)
              VALUES ('old-case', ?, ?, '已有验收条件', 't', 't')`).run(requirement.project_id, requirement.id);
  db.exec(`
    DELETE FROM schema_migrations WHERE version='2026_12_legacy_b_operational_columns';
    ALTER TABLE outbound_webhook_deliveries DROP COLUMN lease_token;
    INSERT INTO outbound_webhooks(id,name,url,created_at,updated_at)
    VALUES ('old-hook','existing hook','https://example.invalid/hook','t','t');
    INSERT INTO outbound_webhook_deliveries(id,webhook_id,event,payload_json,attempts,created_at,updated_at)
    VALUES ('old-delivery','old-hook','release.published','{}',2,'t','t')
  `);

  for (let boot = 0; boot < 2; boot++) {
    initSchema(db);
    assert.equal(db.prepare("SELECT title FROM requirement_qa_cases WHERE id='old-case'").get()?.title, '已有验收条件');
    const row = db.prepare("SELECT attempts, status, lease_token FROM outbound_webhook_deliveries WHERE id='old-delivery'").get();
    assert.deepEqual({ ...row }, { attempts: 2, status: 'pending', lease_token: null });
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  }
});
