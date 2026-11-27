import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

describe('v2.13.4 workbench standards reach AI agents', () => {
  let app: FastifyInstance;
  let projectId: string;

  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>, headers: Record<string, string> = {}) {
    const res = await app.inject({ method, url, payload, headers });
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }
  async function tool(name: string, args: Record<string, unknown>) {
    const issued = await ok('POST', `/api/projects/${projectId}/dev-tokens`, { label: 'product-agent', track: 'product' });
    const bearer = { authorization: `Bearer ${(issued.token ?? issued.devToken?.token) as string}` };
    const resp = await ok('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, bearer);
    assert.ok(!resp.result.isError, resp.result.content[0].text);
    return JSON.parse(resp.result.content[0].text);
  }
  const dims = (list: Array<{ dimension: string }>) => list.map(s => s.dimension).sort();

  beforeEach(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
    projectId = (await ok('POST', '/api/projects', { slug: 'agents', name: 'Agents' })).id;
  });
  afterEach(async () => {
    await app.close();
  });

  it('get_project_specs, the work-order relay and the dev handoff all carry the enabled standards', async () => {
    const specs = await tool('get_project_specs', { projectId });
    assert.deepEqual(dims(specs.workbenchStandards), ['interaction_rules', 'language_fields', 'visual_components', 'workflow_ai']);
    assert.ok(specs.workbenchStandards.every((s: { markdown: string }) => s.markdown.length > 20));

    const wo = await ok('POST', `/api/projects/${projectId}/work-orders`, { title: 'Agent task', goal: 'try' });
    const relay = await tool('get_work_order_relay', { workOrderId: wo.workOrder?.id ?? wo.id });
    assert.equal(relay.projectSpecs.workbenchStandards.length, 4);

    const issued = await ok('POST', `/api/projects/${projectId}/dev-tokens`, { label: 'agent', track: 'frontend' });
    const token = (issued.token ?? issued.devToken?.token) as string;
    const handoff = await ok('GET', '/api/dev/handoff', undefined, { authorization: `Bearer ${token}` });
    // External dev agents get the product standards, not the internal AI work-order process one.
    assert.deepEqual(dims(handoff.workbenchStandards), ['interaction_rules', 'language_fields', 'visual_components']);
  });

  it('full-stack dev tokens on product MCP do not get the internal workflow_ai standard', async () => {
    const issued = await ok('POST', `/api/projects/${projectId}/dev-tokens`, { label: 'fullstack-agent', track: 'fullstack' });
    const bearer = { authorization: `Bearer ${(issued.token ?? issued.devToken?.token) as string}` };
    const resp = await ok('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_project_specs', arguments: { projectId } } }, bearer);
    assert.ok(!resp.result.isError, resp.result.content[0].text);
    assert.deepEqual(dims(JSON.parse(resp.result.content[0].text).workbenchStandards), ['interaction_rules', 'language_fields', 'visual_components']);
  });

  it('a disabled standard is not handed to agents', async () => {
    const list = (await ok('GET', '/api/workbench/standards')).standards as Array<{ dimension: string; title: string; summary: string; markdown: string; updatedAt: string }>;
    const visual = list.find(s => s.dimension === 'visual_components')!;
    await ok('PUT', '/api/workbench/standards/visual_components', {
      title: visual.title, summary: visual.summary, markdown: visual.markdown, enabled: false, expectedUpdatedAt: visual.updatedAt,
    });
    const specs = await tool('get_project_specs', { projectId });
    assert.deepEqual(dims(specs.workbenchStandards), ['interaction_rules', 'language_fields', 'workflow_ai']);
  });

  it('change items: save, normalise, read back via review-data, and reject bad input', async () => {
    // Needs a real workbench session (same gate as the spec edit), so use an auth-on app.
    await app.close();
    app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'Fixture-Only-2026' } });
    assert.equal(setup.statusCode, 201, setup.body);
    const raw = setup.headers['set-cookie'];
    const cookie = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
    const call = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => ok(method, url, payload, { cookie });
    const pid = (await call('POST', '/api/projects', { slug: 'items', name: 'Items' })).id;
    const req = (await call('POST', `/api/projects/${pid}/requirements`, { title: 'Checkout' })).id;
    const page = (await call('POST', `/api/requirements/${req}/pages`, { code: 'C-001', title: 'Cart' })).id;
    const url = `/api/projects/${pid}/review-pages/${page}/change-items`;
    const projectIdForData = pid;
    const saved = await call('PATCH', url, { baseItems: [], changeItems: [
      { tag: '修改', text: '  提交按钮吸底 ' }, { text: '金额实时计算', anchor: { xPct: 40, yPct: 80 } },
    ] });
    assert.deepEqual(saved.changeItems, [
      { tag: '修改', text: '提交按钮吸底' }, { tag: '变更', text: '金额实时计算', anchor: { xPct: 40, yPct: 80 } },
    ]);
    const data = await call('GET', `/api/projects/${projectIdForData}/review-data`);
    const pg = (data.pages as Array<{ id: string; changeItems?: unknown[] }>).find(p => p.id === page)!;
    assert.equal(pg.changeItems?.length, 2);
    const stored = () => JSON.parse(String((app.db.prepare('SELECT change_items_json FROM pages WHERE id=?').get(page) as { change_items_json: string }).change_items_json));
    const patch = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url, payload, headers: { cookie } });
    // One malformed entry rejects the whole save and keeps the data.
    for (const bad of [{ changeItems: 'nope', baseItems: saved.changeItems }, { changeItems: [{}], baseItems: saved.changeItems },
      { changeItems: [{ tag: 'x', text: 'a'.repeat(501) }], baseItems: saved.changeItems }]) {
      assert.equal((await patch(bad)).statusCode, 400);
      assert.equal(stored().length, 2);
    }
    // Saving from an outdated list (another editor / older release) is refused with the live list.
    const stale = await patch({ baseItems: [{ tag: '修改', text: '提交按钮吸底' }], changeItems: [{ text: 'C' }] });
    assert.equal(stale.statusCode, 409);
    // The live list is never handed back (a formal-site editor may not see unpublished text).
    assert.equal(stale.json().currentItems, undefined);
    assert.equal(stored().length, 2);
    // Old clients that don't say what they started from must refresh.
    assert.equal((await patch({ changeItems: [{ text: 'C' }] })).statusCode, 428);
    // An explicit empty list clears.
    assert.deepEqual((await call('PATCH', url, { baseItems: saved.changeItems, changeItems: [] })).changeItems, []);
    const anonymous = await app.inject({ method: 'PATCH', url, payload: { changeItems: [], baseItems: [] } });
    assert.ok(anonymous.statusCode >= 400);
  });
});
