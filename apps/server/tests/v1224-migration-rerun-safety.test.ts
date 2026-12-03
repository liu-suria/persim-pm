import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initSchema, runSchemaMigrations } from '../src/db/schema.js';

const at = '2026-12-01T00:00:00.000Z';
function seed() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  initSchema(db);
  db.prepare("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','P',?,?)").run(at, at);
  const snap = db.prepare("INSERT INTO review_snapshots(id,project_id,version_label,status,manifest_json,created_at) VALUES(?,?,?,?,?,?)");
  const log = db.prepare('INSERT INTO project_release_logs(id,project_id,log_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)');
  return { db, snap, log };
}
const forceRerun = (db: DatabaseSync) => {
  process.env.SURIA_V2_FORCE_MIGRATIONS = '1';
  try { runSchemaMigrations(db); } finally { delete process.env.SURIA_V2_FORCE_MIGRATIONS; }
};

test('rerunning upgrade steps keeps a log published under a candidate snapshot key and a chosen audience', () => {
  const { db, snap, log } = seed();
  // A candidate already moved to a draft, plus a log a person later published under the same key.
  snap.run('cand', 'p', 'R2', 'candidate', '{}', at);
  db.prepare("INSERT INTO review_release_drafts(snapshot_id,log_json,notify_members) VALUES('cand','{\"title\":\"draft\"}',0)").run();
  log.run('l1', 'p', 'cand', '发布说明', '{"title":"separate","projectWide":true}', at);
  // A published snapshot whose log an editor restricted to part of the project.
  snap.run('act', 'p', 'R1', 'active', '{}', at);
  log.run('l2', 'p', 'act', '发布说明', '{"title":"scoped","projectWide":false}', at);
  // A log created by a path that omits the field when it is false.
  snap.run('act2', 'p', 'R0', 'active', '{}', at);
  log.run('l3', 'p', 'act2', '发布说明', '{"title":"omitted"}', at);

  forceRerun(db);

  const separate = db.prepare("SELECT value_json FROM project_release_logs WHERE log_key='cand'").get() as { value_json: string } | undefined;
  assert.ok(separate, 'the separately published log survives a rerun');
  assert.equal(JSON.parse(separate.value_json).title, 'separate');
  const draft = db.prepare("SELECT log_json FROM review_release_drafts WHERE snapshot_id='cand'").get() as { log_json: string };
  assert.equal(JSON.parse(draft.log_json).title, 'draft', 'the existing draft is untouched');
  const scoped = db.prepare("SELECT value_json FROM project_release_logs WHERE log_key='act'").get() as { value_json: string };
  assert.equal(JSON.parse(scoped.value_json).projectWide, false, 'a chosen audience is not reset');
  const omitted = db.prepare("SELECT value_json FROM project_release_logs WHERE log_key='act2'").get() as { value_json: string };
  assert.equal(JSON.parse(omitted.value_json).projectWide, undefined, 'a log written after the backfill is not widened');
});

test('the first run still moves a candidate log into a draft and marks published logs project-wide', () => {
  const { db, snap, log } = seed();
  // As on a database from before these steps shipped.
  db.prepare("DELETE FROM schema_migrations WHERE version IN ('202611_v2_25_snapshot_release_audience','202611_v2_28_candidate_release_drafts')").run();
  snap.run('cand', 'p', 'R2', 'candidate', '{}', at);
  log.run('l1', 'p', 'cand', '发布说明', '{"title":"pending"}', at);
  snap.run('act', 'p', 'R1', 'active', '{}', at);
  log.run('l2', 'p', 'act', '发布说明', '{"title":"old"}', at);

  forceRerun(db);

  assert.equal(db.prepare("SELECT count(*) n FROM project_release_logs WHERE log_key='cand'").get()!.n, 0, 'moved out of published logs');
  const draft = db.prepare("SELECT log_json FROM review_release_drafts WHERE snapshot_id='cand'").get() as { log_json: string };
  assert.equal(JSON.parse(draft.log_json).title, 'pending');
  const old = db.prepare("SELECT value_json FROM project_release_logs WHERE log_key='act'").get() as { value_json: string };
  assert.equal(JSON.parse(old.value_json).projectWide, true, 'a log without an audience gets the whole project');
});
