import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

it('a page specification commits together with its change items, project timestamp and audit records', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const password = 'Fixture-Spec-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'staff', password } });
  assert.equal(setup.statusCode, 201, setup.body);
  const admin = String(setup.headers['set-cookie']).split(';')[0];
  const host = 'spec.example.test';
  const call = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, domain = 'localhost') =>
    app.inject({ method, url, payload, headers: { cookie, host: domain } });
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await call('POST', url, payload);
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const project = await post('/api/projects', { name: 'Page specs', slug: 'screen-spec', publicDomain: host });
  const root = '/api/projects/' + project.id;
  const req = await post(root + '/requirements', { title: 'Visible' });
  const privateReq = await post(root + '/requirements', { title: 'Outside scope' });
  const page = await post('/api/requirements/' + req.id + '/pages', { title: 'Cart' });
  const hiddenPage = await post('/api/requirements/' + privateReq.id + '/pages', { title: 'Hidden' });
  const spec = (id: string) => root + '/review-pages/' + id + '/spec';
  const patch = (body: Record<string, unknown>) => call('PATCH', spec(page.id), body);
  const item = { tag: '修改', text: '按钮', anchor: { xPct: 42, yPct: 63 } };
  const combined = { baseSpecMd: '', baseItems: [], specMd: 'first', changeItems: [item] };
  for (const role of ['pm', 'frontend']) {
    await post(root + '/members', { username: role, displayName: role, password, role, scopeType: 'requirement', scopeIds: [req.id] });
    const login = await call('POST', root + '/review-login', { username: role, password }, '', host);
    const cookie = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
    const denied = await call('PATCH', spec(hiddenPage.id), combined, cookie, host);
    assert.equal(denied.statusCode, 403, denied.body);
    const res = await call('PATCH', spec(page.id), combined, cookie, host);
    assert.equal(res.statusCode, role === 'pm' ? 200 : 403, res.body);
  }
  const list = await call('GET', '/api/requirements/' + req.id + '/pages');
  assert.deepEqual(list.json().pages[0].changeItems, [item]);
  const state = () => ({
    page: app.db.prepare('SELECT spec_md, change_items_json, updated_at FROM pages WHERE id=?').get(page.id),
    project: app.db.prepare('SELECT updated_at FROM projects WHERE id=?').get(project.id),
    audit: app.db.prepare("SELECT id FROM audit_logs WHERE entity_id=? AND action LIKE 'page.%updated' ORDER BY id").all(page.id),
  });
  const before = state();
  const next = { baseSpecMd: 'first', baseItems: [item], specMd: 'second', changeItems: [] };
  for (const [body, status] of [
    [{ ...next, baseSpecMd: 'stale' }, 409], [{ ...next, baseItems: [] }, 409],
    [{ ...next, baseSpecMd: undefined }, 428], [{ ...next, baseItems: undefined }, 428],
    [{ ...next, specMd: undefined }, 400], [{ ...next, specMd: {} }, 400],
    [{ ...next, changeItems: [{ text: '' }] }, 400],
  ] as const) {
    const res = await patch(body);
    assert.equal(res.statusCode, status, res.body);
    assert.ok(!res.body.includes('first'));
    assert.deepEqual(state(), before);
  }
  app.db.exec(`CREATE TRIGGER fail_item_audit BEFORE INSERT ON audit_logs WHEN NEW.action='page.change_items_updated'
    BEGIN SELECT RAISE(ABORT, 'simulated audit write failure'); END;`);
  assert.equal((await patch(next)).statusCode, 500);
  assert.deepEqual(state(), before);
  app.db.exec('DROP TRIGGER fail_item_audit');
  const saved = await patch({ ...next, specMd: '' });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(saved.json().changeItems, []);
  assert.equal(state().page?.spec_md, '');
  assert.equal(state().audit.length, before.audit.length + 2);
});
