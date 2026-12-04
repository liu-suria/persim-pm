import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

// Owner decision 2026-12-04: new and changed endpoints use one of the listed kinds. An endpoint stored
// earlier with another kind keeps it and stays editable.
it('endpoint kinds are limited to the fixed list, and older kinds are kept until changed', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  const project = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Kinds' } });
  const base = '/api/projects/' + project.json().id + '/endpoints';
  const create = (kind?: string) => app.inject({ method: 'POST', url: base, payload: { name: 'EP ' + kind, ...(kind === undefined ? {} : { kind }) } });

  for (const kind of ['car_hmi', ' H5 ']) {
    const res = await create(kind);
    assert.equal(res.statusCode < 300, true, res.body);
  }
  const defaulted = await create();
  assert.equal(defaulted.statusCode < 300, true, defaulted.body);
  for (const kind of ['watch', 'web']) {
    const res = await create(kind);
    assert.equal(res.statusCode, 400, kind);
    assert.match(res.json().error, /不支持的产品端类型/);
  }
  const kinds = (await app.inject({ url: base })).json();
  const list = (Array.isArray(kinds) ? kinds : kinds.endpoints ?? kinds.items) as Array<{ kind: string }>;
  assert.deepEqual(list.map(e => e.kind).sort(), ['car_hmi', 'h5', 'mobile']);

  // A row stored before the fixed list.
  const legacy = (await create('desktop')).json();
  const legacyId = String(legacy.id ?? legacy.endpoint?.id);
  app.db.prepare("UPDATE endpoints SET kind='watch' WHERE id=?").run(legacyId);
  const patch = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: base + '/' + legacyId, payload });
  const keep = await patch({ name: 'Renamed', kind: 'watch' });
  assert.equal(keep.statusCode < 300, true, keep.body);
  assert.equal((await patch({ kind: 'other-custom' })).statusCode, 400);
  const change = await patch({ kind: 'tablet' });
  assert.equal(change.statusCode < 300, true, change.body);
  assert.equal(app.db.prepare('SELECT kind, name FROM endpoints WHERE id=?').get(legacyId)!.kind, 'tablet');
});

it('a kind that is not text is refused, and a stored kind sent back exactly as stored is kept', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  const project = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Kinds 2' } });
  const base = '/api/projects/' + project.json().id + '/endpoints';
  assert.equal((await app.inject({ method: 'POST', url: base, payload: { name: 'N', kind: 42 } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: base, payload: { name: 'N', kind: null } })).statusCode, 400);
  const created = (await app.inject({ method: 'POST', url: base, payload: { name: 'Odd' } })).json();
  const id = String(created.id ?? created.endpoint?.id);
  app.db.prepare("UPDATE endpoints SET kind=' Watch ' WHERE id=?").run(id);
  const rename = await app.inject({ method: 'PATCH', url: base + '/' + id, payload: { name: 'Odd renamed', kind: ' Watch ' } });
  assert.equal(rename.statusCode < 300, true, rename.body);
  assert.equal(app.db.prepare('SELECT kind FROM endpoints WHERE id=?').get(id)!.kind, ' Watch ');
  const bad = await app.inject({ method: 'PATCH', url: base + '/' + id, payload: { name: 'Should not stick', kind: 7 } });
  assert.equal(bad.statusCode, 400);
  assert.equal(app.db.prepare('SELECT name FROM endpoints WHERE id=?').get(id)!.name, 'Odd renamed');
});

it('a project bundle cannot add kinds outside the list: each becomes the listed kind of its device form', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  const pid = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Source', slug: 'kind-src' } })).json().id;
  await app.inject({ method: 'POST', url: `/api/projects/${pid}/endpoints`, payload: { name: 'Seed', code: 'E0', kind: 'desktop' } });
  const bundle = (await app.inject({ url: `/api/projects/${pid}/export/portable` })).json();
  const template = bundle.endpoints[0];
  const sent: Array<[unknown, string]> = [['h5', 'h5'], ['WeB', 'desktop'], ['web_admin', 'desktop'], ['pad', 'tablet'], ['watch', 'mobile'], [undefined, 'desktop'], [7, 'desktop']];
  bundle.endpoints = sent.map(([kind], i) => {
    const row = { ...template, id: `ep_kind_${i}`, code: `K${i}`, name: `K${i}` };
    if (kind === undefined) delete row.kind; else row.kind = kind;
    return row;
  });
  const imported = await app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle, newSlug: 'kind-dst', newName: 'Dest' } });
  assert.equal(imported.statusCode, 201, imported.body);
  const rows = app.db.prepare('SELECT code, kind FROM endpoints WHERE project_id=? ORDER BY code').all(imported.json().projectId) as Array<{ code: string; kind: string }>;
  assert.deepEqual(rows.map(r => r.kind), sent.map(([, expected]) => expected));
});
