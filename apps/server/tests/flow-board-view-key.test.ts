import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { listProjectFlows } from '../src/modules/flows/service.js';

test('saving a board keeps node view keys unless the input sets them', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  async function call(method: 'POST' | 'PUT', url: string, payload: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '视图', slug: 'board-view-key' })).id as string;
  const base = '/api/projects/' + project;
  const req = (await call('POST', base + '/requirements', { title: '需求' })).id as string;
  const pageA = (await call('POST', '/api/requirements/' + req + '/pages', { title: 'A', code: 'C-001-v1' })).id as string;
  const pageB = (await call('POST', '/api/requirements/' + req + '/pages', { title: 'B', code: 'C-002-v1' })).id as string;
  const flow = (
    await call('POST', base + '/requirements/' + req + '/flows', {
      title: '流程',
      nodes: [{ pageId: pageA, branches: [{ pageId: pageB }] }]
    })
  ).flow;
  const nodeOf = (pageId: string) =>
    (app.db.prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id=? AND page_id=?').get(flow.id, pageId) as { id: string }).id;
  const mainId = nodeOf(pageA);
  const branchId = nodeOf(pageB);
  app.db.prepare("UPDATE requirement_flow_nodes SET view_key='receipt' WHERE id=?").run(mainId);
  app.db.prepare("UPDATE requirement_flow_nodes SET view_key='empty' WHERE id=?").run(branchId);
  const viewKey = (id: string) =>
    (app.db.prepare('SELECT view_key FROM requirement_flow_nodes WHERE id=?').get(id) as { view_key: string } | undefined)
      ?.view_key;
  const url = base + '/requirements/' + req + '/flows/' + flow.id;
  const updatedAt = () =>
    (app.db.prepare('SELECT updated_at FROM requirement_flows WHERE id=?').get(flow.id) as { updated_at: string }).updated_at;

  // An ordinary board save (no viewKey in the payload) keeps the stored keys.
  await call('PUT', url, {
    expectedUpdatedAt: updatedAt(),
    nodes: [{ id: mainId, pageId: pageA, triggerLabel: '下单', branches: [{ id: branchId, pageId: pageB }] }]
  });
  assert.equal(viewKey(mainId), 'receipt');
  assert.equal(viewKey(branchId), 'empty');
  const trigger = app.db.prepare('SELECT trigger_label FROM requirement_flow_nodes WHERE id=?').get(mainId) as {
    trigger_label: string;
  };
  assert.equal(trigger.trigger_label, '下单');

  // An explicit viewKey wins; null or '' clears it.
  await call('PUT', url, {
    expectedUpdatedAt: updatedAt(),
    nodes: [{ id: mainId, pageId: pageA, viewKey: 'paid', branches: [{ id: branchId, pageId: pageB, viewKey: null }] }]
  });
  assert.equal(viewKey(mainId), 'paid');
  assert.equal(viewKey(branchId), '');
  // The flow read model hands the bound view to the canvas (null when unbound).
  const listed = listProjectFlows(app.db, project).find((f) => f.id === flow.id)!;
  assert.equal(listed.nodes[0]!.viewKey, 'paid');
  assert.equal(listed.nodes[0]!.branches[0]!.viewKey, null);

  // An invalid key is refused and changes nothing.
  const bad = await app.inject({
    method: 'PUT',
    url,
    payload: { expectedUpdatedAt: updatedAt(), nodes: [{ id: mainId, pageId: pageA, viewKey: 'Bad Key' }] }
  });
  assert.equal(bad.statusCode, 400, bad.body);
  assert.equal(viewKey(mainId), 'paid');
  assert.equal(viewKey(branchId), '');
});

test('saving the flow form keeps canvas-only nodes, edges and positions, and drops only left-out page nodes', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  async function call(method: 'POST' | 'PUT', url: string, payload: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '画布', slug: 'board-keep' })).id as string;
  const base = '/api/projects/' + project;
  const req = (await call('POST', base + '/requirements', { title: '需求' })).id as string;
  const page = async (code: string) => (await call('POST', '/api/requirements/' + req + '/pages', { title: code, code })).id as string;
  const [pageA, pageB, pageC] = [await page('C-001-v1'), await page('C-002-v1'), await page('C-003-v1')];
  const flow = (
    await call('POST', base + '/requirements/' + req + '/flows', {
      title: '流程',
      nodes: [{ pageId: pageA }, { pageId: pageB }, { pageId: pageC }]
    })
  ).flow;
  const updatedAt = () =>
    (app.db.prepare('SELECT updated_at FROM requirement_flows WHERE id=?').get(flow.id) as { updated_at: string }).updated_at;
  const nodeOf = (pageId: string) =>
    (app.db.prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id=? AND page_id=?').get(flow.id, pageId) as { id: string }).id;
  const [a, b, c] = [nodeOf(pageA), nodeOf(pageB), nodeOf(pageC)];
  const canvas = await call('PUT', base + '/requirement-flows/' + flow.id + '/canvas', {
    expectedUpdatedAt: updatedAt(),
    createNodes: [{ tempId: 'd', nodeKind: 'decision', nodeLabel: '已登录？' }],
    nodes: [{ id: a, posX: 10, posY: 20 }],
    edges: [
      { sourceNodeId: a, targetNodeId: 'd', edgeType: 'main' },
      { sourceNodeId: 'd', targetNodeId: b, edgeType: 'main' },
      { sourceNodeId: b, targetNodeId: c, edgeType: 'main' }
    ]
  });
  const decision = canvas.flow.nodes.find((n: { nodeKind?: string }) => n.nodeKind === 'decision').id as string;

  // The flow form only knows page nodes; it renames A's trigger and leaves C out.
  await call('PUT', base + '/requirements/' + req + '/flows/' + flow.id, {
    expectedUpdatedAt: updatedAt(),
    nodes: [{ id: a, pageId: pageA, triggerLabel: '去登录' }, { id: b, pageId: pageB }]
  });
  const ids = (app.db.prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id=?').all(flow.id) as Array<{ id: string }>)
    .map((r) => r.id)
    .sort();
  assert.deepEqual(ids, [a, b, decision].sort());
  const edges = app.db
    .prepare('SELECT source_node_id AS s, target_node_id AS t FROM requirement_flow_edges WHERE flow_id=? ORDER BY sort_order')
    .all(flow.id) as Array<{ s: string; t: string }>;
  assert.deepEqual(edges.map((e) => [e.s, e.t]), [[a, decision], [decision, b]]);
  const kept = app.db.prepare('SELECT pos_x, pos_y, trigger_label FROM requirement_flow_nodes WHERE id=?').get(a) as {
    pos_x: number; pos_y: number; trigger_label: string;
  };
  assert.deepEqual([kept.pos_x, kept.pos_y, kept.trigger_label], [10, 20, '去登录']);

  // A third-level branch (A → B → C) is not part of the two-level form; saving the form keeps it.
  app.db.prepare('UPDATE requirement_flow_nodes SET parent_node_id = ? WHERE id = ?').run(a, b);
  app.db
    .prepare(
      `INSERT INTO requirement_flow_nodes (id, flow_id, page_id, parent_node_id, node_role, trigger_label, sort_order, created_at, updated_at)
       VALUES ('fln_deep', ?, ?, ?, 'new', '', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    )
    .run(flow.id, pageC, b);
  await call('PUT', base + '/requirements/' + req + '/flows/' + flow.id, {
    expectedUpdatedAt: updatedAt(),
    nodes: [{ id: a, pageId: pageA, triggerLabel: '改文案', branches: [{ id: b, pageId: pageB }] }]
  });
  assert.ok(app.db.prepare("SELECT 1 FROM requirement_flow_nodes WHERE id='fln_deep'").get(), 'deep branch kept');

  // A form save cannot turn a canvas-only node into a page node.
  const hijack = await app.inject({
    method: 'PUT',
    url: base + '/requirements/' + req + '/flows/' + flow.id,
    payload: { expectedUpdatedAt: updatedAt(), nodes: [{ id: decision, pageId: pageC }] }
  });
  assert.equal(hijack.statusCode, 400, hijack.body);
});

test('a form save links steps it adds when the route was drawn by hand, and leaves derived routes alone', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  async function call(method: 'POST' | 'PUT', url: string, payload: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '连线', slug: 'board-link' })).id as string;
  const base = '/api/projects/' + project;
  const req = (await call('POST', base + '/requirements', { title: '需求' })).id as string;
  const page = async (code: string) => (await call('POST', '/api/requirements/' + req + '/pages', { title: code, code })).id as string;
  const [pA, pB, pC, pD, pE] = [await page('C-001-v1'), await page('C-002-v1'), await page('C-003-v1'), await page('C-004-v1'), await page('C-005-v1')];
  const newFlow = async (title: string) =>
    (await call('POST', base + '/requirements/' + req + '/flows', { title, nodes: [{ pageId: pA }, { pageId: pB }] })).flow;
  const updatedAt = (id: string) =>
    (app.db.prepare('SELECT updated_at FROM requirement_flows WHERE id=?').get(id) as { updated_at: string }).updated_at;
  const nodeOf = (flowId: string, pageId: string) =>
    (app.db.prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id=? AND page_id=?').get(flowId, pageId) as { id: string }).id;
  const edges = (flowId: string) =>
    (app.db
      .prepare('SELECT source_node_id AS s, target_node_id AS t, edge_type AS k FROM requirement_flow_edges WHERE flow_id=? ORDER BY sort_order')
      .all(flowId) as Array<{ s: string; t: string; k: string }>).map((e) => [e.s, e.t, e.k]);

  // Hand-drawn route A → B: the form reorders to B, A and adds C (with a branch D), and a new first step E.
  const drawn = await newFlow('手画');
  const [a, b] = [nodeOf(drawn.id, pA), nodeOf(drawn.id, pB)];
  await call('PUT', base + '/requirement-flows/' + drawn.id + '/canvas', {
    expectedUpdatedAt: updatedAt(drawn.id),
    edges: [{ sourceNodeId: a, targetNodeId: b, edgeType: 'main' }]
  });
  await call('PUT', base + '/requirements/' + req + '/flows/' + drawn.id, {
    expectedUpdatedAt: updatedAt(drawn.id),
    nodes: [{ pageId: pE }, { id: b, pageId: pB }, { id: a, pageId: pA }, { pageId: pC, triggerLabel: '下一步', branches: [{ pageId: pD }] }]
  });
  const [c, d, e] = [nodeOf(drawn.id, pC), nodeOf(drawn.id, pD), nodeOf(drawn.id, pE)];
  assert.deepEqual(edges(drawn.id), [
    [a, b, 'main'],
    [e, b, 'main'],
    [a, c, 'main'],
    [c, d, 'branch']
  ]);

  // A board with no stored edges keeps deriving its route from the step order: nothing is stored.
  const derived = await newFlow('自动');
  await call('PUT', base + '/requirements/' + req + '/flows/' + derived.id, {
    expectedUpdatedAt: updatedAt(derived.id),
    nodes: [{ id: nodeOf(derived.id, pA), pageId: pA }, { id: nodeOf(derived.id, pB), pageId: pB }, { pageId: pC }]
  });
  assert.deepEqual(edges(derived.id), []);
});
