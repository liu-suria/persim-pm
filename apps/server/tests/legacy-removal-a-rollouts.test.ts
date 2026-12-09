import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hasColumn } from '../src/db/migrations/helpers.js';
import { STEPS_2026_12_LEGACY_A } from '../src/db/migrations/steps-2026-12-legacy-a.js';
import { listProjectVersionsWithBindings } from '../src/modules/versions/version-query.js';

const migrate = STEPS_2026_12_LEGACY_A.find(s => s.version.endsWith('_version_rollouts'))!.apply;
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE project_versions(id TEXT PRIMARY KEY,project_id,code,title,status,notes,planned_date,
      launched_date TEXT,unverified_launch_date TEXT,sort_order,created_at,updated_at);
    CREATE TABLE project_version_requirements(version_id,requirement_id);
    CREATE TABLE requirements(id,project_id);
    CREATE TABLE version_rollouts(id TEXT PRIMARY KEY,project_id,version_id,fingerprint,released_at,local_date,
      coverage,evidence,requirements_json,recorded_by,recorded_at,UNIQUE(version_id,fingerprint));
    INSERT INTO project_versions(id,project_id,updated_at,launched_date,unverified_launch_date) VALUES
      ('manual','p','ts','2022-02-25',NULL),('empty','p','ts',NULL,NULL),
      ('actual','p','ts','2022-03-02','2022-02-01'),('unparseable','p','ts','TBD',NULL);
    INSERT INTO version_rollouts VALUES('batch','p','actual','receipt','2022-03-01T20:00:00.000Z','2022-03-02',
      'pilot','evidence','[]','owner','ts')`);
  return db;
}

test('migration preserves calendar dates, unverified reports and confirmed receipts without inventing evidence', t => {
  const db = fixture();
  t.after(() => db.close());
  migrate(db);
  assert.equal(hasColumn(db, 'project_versions', 'launched_date'), false);
  assert.equal(hasColumn(db, 'project_versions', 'unverified_launch_date'), false);
  const rows = () => db.prepare('SELECT * FROM version_rollouts ORDER BY version_id,kind').all();
  const migrated = rows();
  migrate(db);
  assert.deepEqual(rows(), migrated);
  const dates = listProjectVersionsWithBindings(db, 'p').map(v => [v.id, v.launchedDate]);
  assert.deepEqual(Object.fromEntries(dates), { manual: '2022-02-25', actual: '2022-03-02', empty: null, unparseable: 'TBD' });
  assert.deepEqual(migrated.filter(r => r.kind === 'reported').map(r => [r.local_date,r.evidence,r.released_at,r.requirements_json]),
    [['2022-02-01','','','[]'], ['2022-02-25','','','[]'], ['TBD','','','[]']]);
  assert.equal(migrated.find(r => r.id === 'batch')?.evidence, 'evidence');
});

test('conflicting reports survive migration with the previously visible manual date first', t => {
  const db = fixture();
  t.after(() => db.close());
  db.exec("UPDATE project_versions SET unverified_launch_date='secondary' WHERE id='manual'");
  db.exec("UPDATE project_versions SET launched_date='older copy' WHERE id='actual'");
  migrate(db);
  const reports = db.prepare("SELECT local_date FROM version_rollouts WHERE version_id=? AND kind='reported' ORDER BY rowid");
  assert.deepEqual(reports.all('manual').map(r => r.local_date), ['2022-02-25', 'secondary']);
  assert.deepEqual(reports.all('actual').map(r => r.local_date), ['2022-02-01', 'older copy']);
  assert.equal(listProjectVersionsWithBindings(db, 'p').find(v => v.id === 'manual')!.launchedDate, '2022-02-25');
});

test('a dependent trigger, view or index is preserved and retained columns cannot affect runtime dates', t => {
  for (const dependency of [
    'ALTER TABLE project_versions ADD COLUMN display_date TEXT GENERATED ALWAYS AS (launched_date) VIRTUAL',
    'CREATE INDEX reported_date_index ON project_versions(launched_date)',
    'CREATE VIEW reported_dates AS SELECT launched_date FROM project_versions',
    'CREATE TRIGGER date_change AFTER UPDATE OF launched_date ON project_versions BEGIN SELECT 1; END'
  ]) {
    const db = fixture();
    t.after(() => db.close());
    db.exec(dependency);
    migrate(db);
    assert.equal(hasColumn(db, 'project_versions', 'launched_date'), true);
    assert.equal(hasColumn(db, 'project_versions', 'unverified_launch_date'), false);
    db.exec("UPDATE project_versions SET launched_date='obsolete' WHERE id='manual'");
    migrate(db);
    assert.equal(listProjectVersionsWithBindings(db, 'p').find(v => v.id === 'manual')!.launchedDate, '2022-02-25');
  }
});
