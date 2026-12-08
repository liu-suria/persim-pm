import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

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
