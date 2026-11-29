import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('object history filters before paging and handles equal timestamps and newer inserts', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  try {
    const at = '2026-02-10T01:00:00.000Z';
    const add = app.db.prepare('INSERT INTO audit_logs(id,entity_type,entity_id,action,created_at) VALUES (?,?,?,?,?)');
    for (const id of ['a', 'b', 'c']) add.run(id, 'work_order', 'wo-a', 'update', at);
    add.run('d', 'requirement', 'wo-a', 'update', at);
    add.run('e', 'work_order', 'other', 'update', at);
    add.run('f', 'requirement_prd', 'wo-a', 'milestone.confirm', at);
    const requirement = (await app.inject({ url: '/api/audit-logs?entityType=requirement&entityId=wo-a' })).json();
    assert.deepEqual(
      requirement.logs.map((r: { id: string }) => r.id),
      ['f', 'd'],
    );
    const base = '/api/audit-logs?limit=2&entityType=work_order&entityId=wo-a';
    const first = (await app.inject({ url: base })).json();
    assert.deepEqual(
      first.logs.map((r: { id: string }) => r.id),
      ['c', 'b'],
    );
    add.run('z', 'work_order', 'wo-a', 'update', '2026-03-01T01:00:00.000Z');
    const next = (await app.inject({ url: base + '&cursor=' + first.nextCursor })).json();
    assert.deepEqual(
      next.logs.map((r: { id: string }) => r.id),
      ['a'],
    );
    assert.equal(next.nextCursor, null);
    assert.equal(
      (await app.inject({ url: base.replace('wo-a', 'other') + '&cursor=' + first.nextCursor })).statusCode,
      400,
    );
  } finally {
    await app.close();
  }
});
