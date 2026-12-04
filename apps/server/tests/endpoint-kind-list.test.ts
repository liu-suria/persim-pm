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
