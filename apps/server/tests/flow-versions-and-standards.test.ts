import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { flowVersionIndex, latestFlowVersionId } from '../src/modules/flows/service.js';
import type { RequirementFlowView } from '@persim/shared';
import { projectReviewFlows } from '../src/modules/flows/review-projection.js';
import { DEFAULT_WORKBENCH_STANDARDS, upgradeShippedStandards } from '../src/modules/workbench-standards/standards.js';
import { sha256 } from '../src/utils/ids.js';
import { ensureFlowVersionNumbers, MAX_FLOW_VERSION_NO } from '../src/db/flow-version-numbers.js';

test('main-flow version numbers are assigned once and never shift', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: true, logger: false });
  try {
    const db = app.db;
    const project = db.prepare('SELECT id FROM projects WHERE deleted_at IS NULL LIMIT 1').get() as { id: string };
    const ts = '2026-12-02T00:00:00.000Z';
    const requirement = (id: string, code: string) => db.prepare(`INSERT INTO requirements (id, project_id, code, title, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'draft', ?, ?)`).run(id, project.id, code, code, ts, ts);
    const bind = (id: string, req: string, order = 0) => db.prepare(`INSERT INTO requirement_flows (id, project_id, requirement_id, project_flow_id, title, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, 'pf_v', '下单', ?, ?, ?)`).run(id, project.id, req, order, ts, ts);
    db.prepare(`INSERT INTO project_flows (id, project_id, code, title, sort_order, created_at, updated_at) VALUES ('pf_v', ?, 'F-C-01', '下单', 0, ?, ?)`)
      .run(project.id, ts, ts);
    const codes = () => Object.fromEntries([...flowVersionIndex(db, project.id)].filter(([, m]) => m.projectFlowId === 'pf_v').map(([id, m]) => [id, m.code]));

    // Rows that predate stored numbers are numbered once by requirement code.
    db.exec('DROP TRIGGER requirement_flows_version_no');
    ['GM-023', 'GM-007', 'GM-008'].forEach((code, i) => { requirement('req_v' + i, code); bind('flw_' + i, 'req_v' + i, 10 - i); });
    ensureFlowVersionNumbers(db);
    const expected: Record<string, string> = { flw_1: 'F-C-01-v1', flw_2: 'F-C-01-v2', flw_0: 'F-C-01-v3' };
    assert.deepEqual(codes(), expected);

    db.prepare("UPDATE requirement_flows SET sort_order = 99 WHERE id = 'flw_1'").run();
    assert.deepEqual(codes(), expected, 'display order does not renumber');
    assert.equal(latestFlowVersionId(db, project.id, 'pf_v'), 'flw_0');
    db.prepare("UPDATE requirements SET deleted_at = ? WHERE id = 'req_v0'").run(ts);
    assert.deepEqual(codes(), expected, 'a trashed requirement keeps its number');
    assert.equal(latestFlowVersionId(db, project.id, 'pf_v'), 'flw_2');
    assert.equal(latestFlowVersionId(db, project.id, 'pf_v', 'req_v2'), 'flw_1');

    // Binding an older requirement later appends; a hard delete leaves the others alone.
    requirement('req_v3', 'GM-001');
    bind('flw_3', 'req_v3');
    db.prepare("DELETE FROM requirement_flows WHERE id = 'flw_1'").run();
    delete expected.flw_1;
    assert.deepEqual(codes(), { ...expected, flw_3: 'F-C-01-v4' });

    // A row an earlier definition missed is filled on the next run, and numbering stops at the bound.
    db.prepare("UPDATE requirement_flows SET version_no = NULL WHERE id = 'flw_3'").run();
    ensureFlowVersionNumbers(db);
    assert.equal(codes().flw_3, 'F-C-01-v4');
    db.prepare("UPDATE requirement_flows SET version_no = ? WHERE id = 'flw_3'").run(MAX_FLOW_VERSION_NO);
    requirement('req_v4', 'GM-002');
    assert.throws(() => bind('flw_4', 'req_v4'), /上限/);
  } finally {
    await app.close();
  }
});

test('built-in standards upgrade only while they still hold a shipped text', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  try {
    const db = app.db;
    const [first, second, third] = DEFAULT_WORKBENCH_STANDARDS;
    db.prepare('UPDATE workbench_standards SET markdown = ? WHERE dimension = ?').run('出厂旧版', first.dimension);
    db.prepare('UPDATE workbench_standards SET markdown = ? WHERE dimension = ?').run('团队改写过的规范', second.dimension);
    // Only the title was edited through the settings page; the body is still a shipped text.
    db.prepare(`UPDATE workbench_standards SET title = '团队标题', markdown = ?, updated_by = 'pm' WHERE dimension = ?`).run('出厂旧版', third.dimension);
    upgradeShippedStandards(db, { [first.dimension]: [sha256('出厂旧版')], [second.dimension]: [sha256('另一版出厂文本')], [third.dimension]: [sha256('出厂旧版')] });
    const read = (d: string) => (db.prepare('SELECT markdown FROM workbench_standards WHERE dimension = ?').get(d) as { markdown: string }).markdown;
    assert.equal(read(first.dimension), first.markdown);
    assert.equal(read(second.dimension), '团队改写过的规范');
    assert.equal(read(third.dimension), '出厂旧版');
  } finally {
    await app.close();
  }
});

test('a restricted reader only counts the flow versions they can open', () => {
  const flow = (id: string, requirementId: string) => ({
    id, requirementId, projectFlowId: 'pf1', flowVersionCount: 3, nodes: []
  }) as unknown as RequirementFlowView;
  const catalog = { requirementFlows: [flow('f1', 'r1'), flow('f2', 'r2'), flow('f3', 'r3')], projectFlows: [] };
  const seen = projectReviewFlows(catalog, new Set(['r1', 'r3']));
  assert.deepEqual(seen.requirementFlows.map(f => [f.id, f.flowVersionCount]), [['f1', 2], ['f3', 2]]);
});
