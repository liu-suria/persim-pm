import { saveAtomicPage } from './fixtures/atomic-page.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import { createApp } from '../src/app.js';

test('普通便携包恢复蓝图、绑定画板和跨需求页面分支，模板与旧包保持兼容', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const at = new Date().toISOString();
  app.db
    .prepare("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','portable','Portable',?,?)")
    .run(at, at);
  app.db
    .prepare(
      "INSERT INTO endpoints(id,project_id,code,name,kind,created_at) VALUES('ep','p','WEB','Web','web_admin',?)",
    )
    .run(at);
  for (const id of ['a', 'b']) {
    app.db
      .prepare(
        "INSERT INTO requirements(id,project_id,code,title,created_at,updated_at) VALUES(?,'p',?,?,?,?)",
      )
      .run(id, id, id, at, at);
    app.db
      .prepare(
        "INSERT INTO pages(id,project_id,requirement_id,endpoint_id,code,title,canonical_key,created_at,updated_at) VALUES(?,'p',?,'ep',?,?,?,?,?)",
      )
      .run('pg' + id, id, id, id, 'ep::' + id, at, at);
    saveAtomicPage(app.db, 'pg' + id, '<main>页面</main>');
  }
  const request = async (method: 'POST' | 'PUT' | 'GET', url: string, payload?: object, status = 200) => {
    const res = await app.inject({ method, url, payload });
    assert.equal(res.statusCode, status, res.body);
    return res.json();
  };
  const base = '/api/projects/p';
  const { projectFlow } = await request(
    'POST',
    base + '/project-flows',
    { title: '结账', endpointId: 'ep' },
    201,
  );
  const { flow } = await request(
    'POST',
    base + '/requirements/a/flows/bind',
    { projectFlowId: projectFlow.id },
    201,
  );
  await request('PUT', base + '/requirements/a/flows/' + flow.id, {
    expectedUpdatedAt: flow.updatedAt,
    nodes: [
      {
        pageId: 'pga',
        nodeRole: 'new',
        branches: [{ pageId: 'pgb', nodeRole: 'modified', triggerLabel: '支付失败' }],
      },
    ],
  });
  await request('POST', base + '/project-flows', { title: '未绑定蓝图' }, 201);
  // Audit 2026-12-08: an archived blueprint and a step's v2 view survive the copy.
  app.db.prepare("UPDATE project_flows SET status = 'archived' WHERE project_id = 'p' AND title = '未绑定蓝图'").run();
  const { flow: standalone } = await request('POST', base + '/requirements/b/flows', { title: '独立画板' }, 201);
  // A step of the standalone board that jumps into the checkout board.
  app.db.prepare(`INSERT INTO requirement_flow_nodes(id,flow_id,page_id,node_role,target_flow_id,sort_order,created_at,updated_at)
    VALUES('jump',?,'pgb','reused',?,0,?,?)`).run(standalone.id, flow.id, at, at);
  // Flow Canvas 2.0: an entry node without a page, a vertical layout and an edge into the first step.
  const firstStep = (app.db.prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id = ? AND parent_node_id IS NULL ORDER BY sort_order LIMIT 1').get(flow.id) as { id: string }).id;
  app.db.prepare(`INSERT INTO requirement_flow_nodes(id,flow_id,page_id,node_kind,node_label,node_role,lane_id,lane_label,pos_x,pos_y,is_terminal,sort_order,created_at,updated_at)
    VALUES('entry1',?,NULL,'entry','扫码进入','reused','lane-c','顾客',12.5,40,0,-1,?,?)`).run(flow.id, at, at);
  app.db.prepare(`INSERT INTO requirement_flow_edges(id,flow_id,source_node_id,target_node_id,edge_type,condition_label,trigger_label,sort_order,created_at,updated_at)
    VALUES('edge1',?,'entry1',?,'main','已登录','扫码',0,?,?)`).run(flow.id, firstStep, at, at);
  app.db.prepare("UPDATE requirement_flows SET layout_direction = 'vertical' WHERE id = ?").run(flow.id);
  app.db.prepare("UPDATE requirement_flow_nodes SET view_key = 'paid' WHERE id = ?").run(firstStep);
  // As if earlier versions had been deleted: the copy keeps the stored number.
  app.db.prepare('UPDATE requirement_flows SET version_no = 5 WHERE id = ?').run(flow.id);
  app.db.prepare(`UPDATE pages SET change_role = 'modified', change_note = '改为国美红', change_items_json = '[{"tag":"视觉","text":"按钮换色"}]' WHERE id = 'pga'`).run();
  app.db.prepare(`UPDATE requirements SET risk_flags_json = '["financial","unknown_flag"]' WHERE id = 'a'`).run();
  const bundle = await request('GET', base + '/export/portable');
  // Every flow column travels with a copy unless it is listed here with a reason.
  const notCopied: Record<string, string[]> = {
    project_flows: ['project_id', 'review_status'], // review_status is unused on main flows
    requirement_flows: ['project_id'],
    requirement_flow_nodes: [],
    requirement_flow_edges: [],
  };
  const copyIsNew = ['project_id', 'created_at', 'updated_at'];
  const liveOnly = ['deleted_at', 'deletion_batch'];
  Object.assign(notCopied, {
    // Confirmations belong to milestones, which a copy does not carry; the PRD score is re-graded.
    requirements: [...copyIsNew, ...liveOnly, 'confirmed_version', 'confirmed_at', 'prd_score'],
    // UI libraries are not part of the bundle, so their bindings cannot travel either.
    pages: [...copyIsNew, ...liveOnly, 'legacy_code', 'confirmed_version', 'confirmed_at', 'ui_library_version', 'ui_components_json', 'ui_library_usage_json'],
  });
  for (const [table, key] of [['project_flows', 'projectFlows'], ['requirement_flows', 'requirementFlows'], ['requirement_flow_nodes', 'flowNodes'], ['requirement_flow_edges', 'flowEdges'], ['requirements', 'requirements'], ['pages', 'pages']] as const) {
    const columns = (app.db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as Array<{ name: string }>).map(c => c.name);
    const exported = Object.keys(bundle[key][0]);
    assert.deepEqual(columns.filter(c => !exported.includes(c) && !notCopied[table].includes(c)), [], table + ' columns missing from the portable bundle');
  }
  const importUrl = '/api/projects/import-portable';
  bundle.flowNodes.reverse();
  const copy = await request('POST', importUrl, { bundle }, 201);
  const imported = '/api/projects/' + copy.projectId;
  const { projectFlows } = await request('GET', imported + '/project-flows');
  const { flows } = await request('GET', imported + '/flows');
  const bp = projectFlows.find((r: { title: string }) => r.title === '结账');
  const board = flows.find((r: { projectFlowId: string }) => r.projectFlowId === bp.id);
  assert.deepEqual(projectFlows.find((r: { title: string }) => r.title === '未绑定蓝图').bindings, []);
  assert.equal(app.db.prepare("SELECT status FROM project_flows WHERE project_id = ? AND title = '未绑定蓝图'").get(copy.projectId)?.status, 'archived');
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM requirement_flow_nodes n JOIN requirement_flows f ON f.id = n.flow_id WHERE f.project_id = ? AND n.view_key = 'paid'").get(copy.projectId)?.n, 1);
  assert.equal(flows.find((r: { title: string }) => r.title === '独立画板').projectFlowId, null);
  assert.notEqual(bp.id, projectFlow.id);
  assert.notEqual(board.id, flow.id);
  assert.equal(bp.bindings[0].requirementFlowId, board.id);
  assert.equal(board.projectFlowId, bp.id);
  const pageNode = board.nodes.find((n: { page: unknown }) => n.page);
  assert.equal(pageNode.page.canonicalKey, bp.endpointId + '::a');
  const branch = pageNode.branches[0];
  assert.equal(branch.parentNodeId, pageNode.id);
  assert.notEqual(branch.pageId, 'pgb');
  assert.equal(branch.page.requirementCode, 'b');
  assert.equal(branch.nodeRole, 'modified');
  assert.equal(branch.triggerLabel, '支付失败');
  assert.equal(copy.counts.flowBindings, 1);
  assert.equal(copy.counts.flowBranches, 1);
  assert.equal(
    bundle.manifest.included.find((r: { label: string }) => r.label === '画板与蓝图绑定').count,
    1,
  );
  const reqB = branch.page.requirementId;
  const inherited = await request(
    'POST',
    imported + '/requirements/' + reqB + '/flows/bind',
    { projectFlowId: bp.id },
    201,
  );
  assert.equal(inherited.inheritedFromFlowId, board.id);
  assert.equal(board.flowVersionNum, 5);
  const copiedEntry = app.db.prepare(`SELECT n.id, n.page_id, n.node_label, n.lane_label, n.pos_x, f.layout_direction FROM requirement_flow_nodes n
    JOIN requirement_flows f ON f.id = n.flow_id WHERE f.project_id = ? AND n.node_kind = 'entry'`).get(copy.projectId) as Record<string, unknown> | undefined;
  assert.deepEqual({ ...copiedEntry, id: undefined }, { id: undefined, page_id: null, node_label: '扫码进入', lane_label: '顾客', pos_x: 12.5, layout_direction: 'vertical' });
  const copiedEdge = app.db.prepare(`SELECT e.source_node_id, e.condition_label FROM requirement_flow_edges e JOIN requirement_flows f ON f.id = e.flow_id
    WHERE f.project_id = ?`).get(copy.projectId) as { source_node_id: string; condition_label: string } | undefined;
  assert.deepEqual({ ...copiedEdge }, { source_node_id: copiedEntry!.id, condition_label: '已登录' });
  assert.deepEqual({ ...app.db.prepare(`SELECT p.change_role, p.change_note, p.change_items_json, r.risk_flags_json FROM pages p JOIN requirements r ON r.id = p.requirement_id
    WHERE p.project_id = ? AND p.code = 'a'`).get(copy.projectId) }, { change_role: 'modified', change_note: '改为国美红', change_items_json: '[{"tag":"视觉","text":"按钮换色"}]', risk_flags_json: '["financial"]' });
  const copiedJump = app.db.prepare(`SELECT n.target_flow_id FROM requirement_flow_nodes n JOIN requirement_flows f ON f.id = n.flow_id
    WHERE f.project_id = ? AND n.target_flow_id IS NOT NULL`).get(copy.projectId) as { target_flow_id: string } | undefined;
  assert.equal(copiedJump?.target_flow_id, board.id, 'a jump into another flow points at the copied flow');
  assert.equal(inherited.flow.flowVersionNum, 6, 'a new binding gets the next number after the copied one');
  assert.equal(inherited.flow.nodes[0].nodeRole, 'reused');
  assert.equal(inherited.flow.nodes[0].branches[0].pageId, branch.pageId);
  assert.equal(inherited.flow.nodes[0].branches[0].nodeRole, 'reused');
  const cloned = await request(
    'POST',
    imported + '/requirements/' + reqB + '/flows/clone',
    { sourceFlowId: board.id },
    201,
  );
  assert.equal(cloned.flow.projectFlowId, null);
  assert.equal(cloned.flow.nodes[0].branches[0].pageId, branch.pageId);
  const damaged = structuredClone(bundle);
  damaged.flowNodes[0].page_id = branch.pageId;
  const before = app.db.prepare('SELECT COUNT(*) n FROM projects').get()!.n;
  await request('POST', importUrl, { bundle: damaged }, 400);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM projects').get()!.n, before);
  const clash = structuredClone(bundle);
  const numbered = clash.requirementFlows.find((r: { project_flow_id: string | null }) => r.project_flow_id);
  clash.requirementFlows.push({ ...numbered, id: 'dup', requirement_id: clash.requirements.find((r: { id: string }) => r.id !== numbered.requirement_id).id });
  await request('POST', importUrl, { bundle: clash }, 400);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM projects').get()!.n, before);
  // An older bundle without numbers: versions follow requirement codes, not bundle order.
  const legacy = structuredClone(bundle);
  const bound = legacy.requirementFlows.find((r: { project_flow_id: string | null }) => r.project_flow_id);
  legacy.requirementFlows.unshift({ ...bound, id: 'older', requirement_id: legacy.requirements.find((r: { id: string }) => r.id !== bound.requirement_id).id });
  for (const r of legacy.requirementFlows) delete r.version_no;
  const legacyCopy = await request('POST', importUrl, { bundle: legacy }, 201);
  assert.deepEqual(app.db.prepare(`SELECT r.code, f.version_no FROM requirement_flows f JOIN requirements r ON r.id = f.requirement_id
    WHERE f.project_id = ? AND f.project_flow_id IS NOT NULL ORDER BY f.version_no`).all(legacyCopy.projectId).map(r => ({ ...r })),
    [{ code: 'a', version_no: 1 }, { code: 'b', version_no: 2 }]);
  const huge = structuredClone(bundle);
  huge.requirementFlows.find((r: { project_flow_id: string | null }) => r.project_flow_id).version_no = Number.MAX_SAFE_INTEGER;
  await request('POST', importUrl, { bundle: huge }, 400);
  const badItems = structuredClone(bundle);
  badItems.pages[0].change_items_json = '[null]';
  await request('POST', importUrl, { bundle: badItems }, 400);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM projects').get()!.n, before + 1);
  const invalidParent = structuredClone(bundle);
  const child = invalidParent.flowNodes.find(
    (r: { parent_node_id: string | null }) => r.parent_node_id !== null,
  );
  child.parent_node_id = child.id;
  await request('POST', importUrl, { bundle: invalidParent }, 400);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM projects').get()!.n, before + 1);
  const template = await request('GET', base + '/export/portable?mode=template');
  assert.deepEqual(template.projectFlows, []);
  assert.deepEqual(template.requirementFlows, []);
  assert.deepEqual(template.flowNodes, []);
  assert.equal(
    template.manifest.excluded.find((r: { label: string }) => r.label === '流程节点（含分支）').count,
    4,
  );
  for (const key of ['projectFlows', 'requirementFlows', 'flowNodes', 'flowEdges']) delete bundle[key];
  const old = await request('POST', importUrl, { bundle }, 201);
  assert.deepEqual((await request('GET', '/api/projects/' + old.projectId + '/flows')).flows, []);
});

for (const version of ['1.2.2', '1.2.3']) {
  test(version + ' 画板库连续启动两次，原节点和蓝图绑定保持不变', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'portable-upgrade-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'db.sqlite');
    const initial = openDatabase(file);
    try {
      initSchema(initial);
      if (version === '1.2.2') {
        // v1.2.2 introduced this table without the project_flow_id FK or the blueprint table.
        initial.exec(`DROP INDEX idx_req_flows_pf;
          DROP TRIGGER requirement_flows_version_no;
          DELETE FROM schema_migrations WHERE version='202612_v1_2_13_flow_version_numbers';
          ALTER TABLE requirement_flows DROP COLUMN project_flow_id;
          DROP TABLE project_flows;
          DELETE FROM schema_migrations WHERE version='202612_v1_2_3_project_flows';`);
      }
      initial.exec(`INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','src','Source','t','t');
        INSERT INTO requirements(id,project_id,code,title,created_at,updated_at) VALUES('r','p','R','Req','t','t');
        INSERT INTO pages(id,project_id,requirement_id,code,title,created_at,updated_at) VALUES('pg','p','r','PG','Page','t','t');
        INSERT INTO requirement_flows(id,project_id,requirement_id,title,created_at,updated_at) VALUES('f','p','r','Board','t','t');
        INSERT INTO requirement_flow_nodes(id,flow_id,page_id,created_at,updated_at) VALUES('n','f','pg','t','t');`);
      if (version === '1.2.3')
        initial.exec(`INSERT INTO project_flows(id,project_id,title,created_at,updated_at) VALUES('b','p','Blueprint','t','t');
        UPDATE requirement_flows SET project_flow_id='b' WHERE id='f';`);
    } finally {
      initial.close();
    }
    for (let i = 0; i < 2; i++) {
      const migrated = openDatabase(file);
      try {
        initSchema(migrated);
        assert.equal(
          migrated.prepare("SELECT project_flow_id FROM requirement_flows WHERE id='f'").get()!
            .project_flow_id,
          version === '1.2.3' ? 'b' : null,
        );
        assert.equal(
          migrated.prepare("SELECT page_id FROM requirement_flow_nodes WHERE flow_id='f'").get()!.page_id,
          'pg',
        );
        assert.ok(migrated.prepare("SELECT 1 FROM sqlite_schema WHERE name='idx_req_flows_pf'").get());
        assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
      } finally {
        migrated.close();
      }
    }
  });
}
