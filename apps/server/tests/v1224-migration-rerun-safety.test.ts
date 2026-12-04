import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';

const at = '2026-12-01T00:00:00.000Z';
function seed() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  initSchema(db);
  db.prepare("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','P',?,?)").run(at, at);
  const snap = db.prepare("INSERT INTO review_snapshots(id,project_id,version_label,status,manifest_json,created_at) VALUES(?,?,?,?,?,?)");
  const log = db.prepare('INSERT INTO project_release_logs(id,project_id,log_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)');
  // A candidate already moved to a draft, plus a log a person later published under the same key.
  snap.run('cand', 'p', 'R2', 'candidate', '{}', at);
  db.prepare("INSERT INTO review_release_drafts(snapshot_id,log_json,notify_members) VALUES('cand','{\"title\":\"draft\"}',0)").run();
  log.run('l1', 'p', 'cand', '发布说明', '{"title":"separate","projectWide":true}', at);
  // A published snapshot whose log an editor restricted to part of the project.
  snap.run('act', 'p', 'R1', 'active', '{}', at);
  log.run('l2', 'p', 'act', '发布说明', '{"title":"scoped","projectWide":false}', at);
  return db;
}
const snapshot = (db: DatabaseSync) => JSON.stringify({
  logs: db.prepare('SELECT log_key, value_json FROM project_release_logs ORDER BY log_key').all(),
  drafts: db.prepare('SELECT * FROM review_release_drafts ORDER BY snapshot_id').all(),
  migrations: db.prepare('SELECT version, applied_at, checksum FROM schema_migrations ORDER BY version').all(),
});

for (const [label, mutate] of [
  ['a different checksum (another build or loader)', "UPDATE schema_migrations SET checksum='0000000000000000'"],
  ['no checksum (a record from before checksums)', 'UPDATE schema_migrations SET checksum=NULL'],
] as const) {
  test(`a recorded step with ${label} is not replayed: published logs, chosen audiences and records stay`, () => {
    const db = seed();
    db.exec(mutate);
    const before = snapshot(db);
    runSchemaMigrations(db);
    assert.equal(snapshot(db), before);
  });
}

test('a step with no record still runs, as on a database from before it shipped', () => {
  const db = seed();
  db.prepare("INSERT INTO review_snapshots(id,project_id,version_label,status,manifest_json,created_at) VALUES('new','p','R3','candidate','{}',?)").run(at);
  db.prepare("INSERT INTO project_release_logs(id,project_id,log_key,label,value_json,updated_at) VALUES('l3','p','new','发布说明','{\"title\":\"pending\"}',?)").run(at);
  db.prepare("DELETE FROM schema_migrations WHERE version='202611_v2_28_candidate_release_drafts'").run();
  runSchemaMigrations(db);
  const draft = db.prepare("SELECT log_json FROM review_release_drafts WHERE snapshot_id='new'").get() as { log_json: string };
  assert.equal(JSON.parse(draft.log_json).title, 'pending');
  assert.ok(db.prepare("SELECT 1 FROM schema_migrations WHERE version='202611_v2_28_candidate_release_drafts'").get());
});

test('a rule version whose note only reached the old reason column gets it in change_note, once', () => {
  const db = new DatabaseSync(':memory:');
  initSchema(db);
  db.prepare("INSERT INTO knowledge_rules(id,title,content,category,updated_at) VALUES('r','规则','内容','rule',?)").run(at);
  const insert = db.prepare("INSERT INTO rule_versions(id,rule_id,version,title,content,category,reason,change_note,changed_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
  insert.run('v1', 'r', 1, '规则', '内容', 'rule', '收紧适用范围', '', 'pm', at);
  insert.run('v2', 'r', 2, '规则', '内容', 'rule', '旧说明', '新说明', 'pm', at);
  db.prepare("DELETE FROM schema_migrations WHERE version='202612_v1_2_26_rule_version_change_note_backfill'").run();
  runSchemaMigrations(db);
  const notes = db.prepare('SELECT id, change_note FROM rule_versions ORDER BY id').all();
  assert.deepEqual(notes.map(r => [r.id, r.change_note]), [['v1', '收紧适用范围'], ['v2', '新说明']]);
});
