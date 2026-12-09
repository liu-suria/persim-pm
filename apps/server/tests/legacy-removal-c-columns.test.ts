import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { initSchema } from '../src/db/schema.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { hasColumn } from '../src/db/migrations/helpers.js';

test('retired legacy columns are dropped; a release log keeps its text and version link, not its snapshot link', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initSchema(db);
  for (const [table, column] of [['projects', 'prototype_mode'], ['pages', 'entry_file'], ['pages', 'legacy_code'],
    ['project_release_logs', 'visibility_scope'], ['project_release_logs', 'snapshot_id'], ['project_release_logs', 'version_id']]) {
    assert.equal(hasColumn(db, table!, column!), false, `${table}.${column} is not in a new database`);
  }

  // A database written before the step: the columns exist and hold old data.
  db.exec(`ALTER TABLE projects ADD COLUMN prototype_mode TEXT NOT NULL DEFAULT 'legacy';
    ALTER TABLE pages ADD COLUMN entry_file TEXT NOT NULL DEFAULT 'index.html';
    ALTER TABLE pages ADD COLUMN legacy_code TEXT NOT NULL DEFAULT '';
    ALTER TABLE project_release_logs ADD COLUMN visibility_scope TEXT NOT NULL DEFAULT 'project_all';
    ALTER TABLE project_release_logs ADD COLUMN snapshot_id TEXT;
    ALTER TABLE project_release_logs ADD COLUMN version_id TEXT;
    INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES ('p','p','P','t','t');`);
  const log = db.prepare(`INSERT INTO project_release_logs (id,project_id,log_key,label,value_json,updated_at,snapshot_id,version_id)
    VALUES (?,'p',?,'L',?,'t',?,?)`);
  log.run('a', 'a', JSON.stringify({ title: 'A', content: 'text A', visibilityScope: 'project_all' }), 'snap_old', 'ver_1');
  log.run('b', 'b', JSON.stringify({ title: 'B', content: 'text B', versionId: 'ver_own' }), null, 'ver_2');
  log.run('c', 'c', JSON.stringify({ title: 'C', content: 'text C' }), null, null);
  db.prepare("DELETE FROM schema_migrations WHERE version='2026_12_legacy_c_retired_columns'").run();
  runSchemaMigrations(db);

  assert.equal(hasColumn(db, 'projects', 'prototype_mode'), false);
  assert.equal(hasColumn(db, 'pages', 'entry_file'), false);
  assert.equal(hasColumn(db, 'project_release_logs', 'snapshot_id'), false);
  const values = Object.fromEntries((db.prepare('SELECT id, value_json FROM project_release_logs ORDER BY id').all() as Array<{ id: string; value_json: string }>)
    .map(row => [row.id, JSON.parse(row.value_json)]));
  assert.deepEqual(values.a, { title: 'A', content: 'text A', visibilityScope: 'project_all', versionId: 'ver_1' });
  assert.deepEqual(values.b, { title: 'B', content: 'text B', versionId: 'ver_own' }, 'an existing versionId is kept');
  assert.deepEqual(values.c, { title: 'C', content: 'text C' });
  assert.ok(!JSON.stringify(values).includes('snap_old'));
});
