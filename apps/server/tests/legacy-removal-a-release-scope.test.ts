import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { STEPS_2026_12_LEGACY_A } from '../src/db/migrations/steps-2026-12-legacy-a.js';
import { releaseLogInScope, specInScope , withReleaseScope } from '../src/modules/auth/content-scope.js';

test('release scope migration retains prose, all its references and existing explicit restrictions', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE project_release_logs(id TEXT PRIMARY KEY,value_json TEXT)');
  const insert = db.prepare('INSERT INTO project_release_logs VALUES(?,?)');
  const contents = {
    project: { title: 'project', pageIds: [] },
    references: { content: 'indivisible', requirementId: 'r', pageIds: ['p'] },
    wide: { projectWide: true, requirementIds: ['r'] },
    brokenRefs: { requirementIds: 'r' },
    blank: { requirementId: ' ' },
    unknown: { visibilityScope: 'unknown', requirementId: 'r' },
    version: { visibilityScope: 'version_scoped', versionId: 'v', requirementId: 'r' }
  };
  for (const [id, value] of Object.entries(contents)) insert.run(id, JSON.stringify(value));
  insert.run('invalid', '{');
  const step = STEPS_2026_12_LEGACY_A.find(s => s.version.endsWith('_release_log_scope'))!;
  step.apply(db);
  const snapshot = () => db.prepare('SELECT * FROM project_release_logs ORDER BY id').all();
  const after = snapshot();
  step.apply(db);
  assert.deepEqual(snapshot(), after);
  const value = (id: string) => JSON.parse(String(db.prepare('SELECT value_json FROM project_release_logs WHERE id=?').get(id)!.value_json));
  assert.deepEqual(value('project'), { ...contents.project, visibilityScope: 'project_all' });
  assert.deepEqual(value('references'), { ...contents.references, visibilityScope: 'referenced' });
  assert.deepEqual(value('version'), contents.version);
  const canSee = (id: string, wide: boolean, seesPage = true) =>
    releaseLogInScope(value(id), wide, r => r === 'r', p => p === 'p' && seesPage);
  assert.equal(canSee('project', true), true);
  assert.equal(canSee('project', false), false);
  assert.equal(canSee('references', false), true);
  assert.equal(canSee('references', false, false), false);
  assert.equal(canSee('wide', false), false);
  for (const id of ['brokenRefs', 'blank', 'unknown', 'version']) assert.equal(canSee(id, true), false);
  for (const raw of ['{', 'null', '{"requirementId":"r"}']) {
    assert.equal(specInScope(db, { canViewPrd: true }, { kind: 'release_log', value_json: raw }), false);
  }
  // Writers store the scope through withReleaseScope; a raw row without one stays invisible (no inference).
  assert.equal(withReleaseScope({ pageId: 'p' }).visibilityScope, 'referenced');
  assert.equal(withReleaseScope({ content: 'new' }).visibilityScope, 'project_all');
  assert.equal(withReleaseScope({ visibilityScope: 'version_scoped' }).visibilityScope, 'version_scoped');
  insert.run('new', '{"pageId":"p"}');
  assert.equal(value('new').visibilityScope, undefined);
  assert.equal(canSee('new', true), false);
});

test('old notifications without a stable log ID are removed, leaving stable logs and snapshot publications', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE notifications(id TEXT PRIMARY KEY, project_id, type, entity_type, entity_id, title);
    CREATE TABLE review_snapshots(id TEXT PRIMARY KEY, project_id);
    INSERT INTO review_snapshots VALUES ('snap','p');
    INSERT INTO notifications VALUES
      ('first-target','p','release_published','requirement','r','title'),
      ('prefixed','p','release_published','','','发版更新：log'),
      ('foreign-snap','other','release_published','release','snap','发版更新：log'),
      ('stable','p','release_published','release_log','id','发版更新：log'),
      ('snapshot','p','release_published','release','snap','发版更新：snapshot'),
      ('other','p','other','requirement','r','发版更新：log')`);
  const step = STEPS_2026_12_LEGACY_A.find(s => s.version.endsWith('_release_notifications'))!;
  step.apply(db);
  step.apply(db);
  assert.deepEqual(db.prepare('SELECT id FROM notifications ORDER BY id').all().map(r => r.id), ['other', 'snapshot', 'stable']);
});
