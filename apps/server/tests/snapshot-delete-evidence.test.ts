import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

const NOW = '2026-12-08T00:00:00.000Z';

test('a non-active snapshot is deleted only when no verdict or annotation cites it', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  const db = app.db;
  db.exec(`
    INSERT INTO projects (id, slug, name, created_at, updated_at) VALUES ('prj_s', 'snap-evidence', 'S', '${NOW}', '${NOW}');
    INSERT INTO review_snapshots (id, project_id, version_label, status, manifest_json, created_at) VALUES
      ('snap_active', 'prj_s', 'R1', 'active', '{}', '${NOW}'),
      ('snap_verdict', 'prj_s', 'R2', 'archived', '{}', '${NOW}'),
      ('snap_annotated', 'prj_s', 'R3', 'archived', '{}', '${NOW}'),
      ('snap_free', 'prj_s', 'R4', 'candidate', '{}', '${NOW}');
    INSERT INTO review_verdicts (id, project_id, snapshot_id, verdict, created_at)
      VALUES ('rv_1', 'prj_s', 'snap_verdict', 'approved', '${NOW}');
    INSERT INTO annotations (id, project_id, content, snapshot_id, created_at, updated_at)
      VALUES ('an_1', 'prj_s', '按钮颜色不对', 'snap_annotated', '${NOW}', '${NOW}');
  `);
  const del = (id: string) => app.inject({ method: 'DELETE', url: '/api/projects/prj_s/snapshots/' + id });
  const exists = (id: string) => !!db.prepare('SELECT 1 FROM review_snapshots WHERE id=?').get(id);

  const active = await del('snap_active');
  assert.equal(active.statusCode, 400, active.body);
  assert.ok(exists('snap_active'));

  for (const id of ['snap_verdict', 'snap_annotated']) {
    const res = await del(id);
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(res.json().code, 'SNAPSHOT_HAS_EVIDENCE');
    assert.match(res.json().error, /验收结论或批注/);
    assert.match(res.json().error, /只能隐藏/);
    assert.ok(exists(id), id + ' is kept');
  }
  assert.ok(db.prepare("SELECT 1 FROM review_verdicts WHERE id='rv_1' AND snapshot_id='snap_verdict'").get());
  assert.ok(db.prepare("SELECT 1 FROM annotations WHERE id='an_1' AND snapshot_id='snap_annotated'").get());

  const free = await del('snap_free');
  assert.equal(free.statusCode, 200, free.body);
  assert.equal(exists('snap_free'), false);
  assert.ok(db.prepare("SELECT 1 FROM audit_logs WHERE action='review_snapshot.deleted' AND entity_id='snap_free'").get());
  assert.equal(
    db.prepare("SELECT 1 FROM audit_logs WHERE action='review_snapshot.deleted' AND entity_id IN ('snap_verdict','snap_annotated')").get(),
    undefined
  );
});
