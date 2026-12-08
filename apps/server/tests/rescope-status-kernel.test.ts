import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

describe('work order rescope moves page status through the status kernel', () => {
  let app: FastifyInstance;
  let dir: string, admin: string, project: string, token: string;
  type Body = Record<string, unknown>;
  const request = (method: HTTPMethods, url: string, payload?: Body, headers: Record<string, string> = { cookie: admin }) =>
    app.inject({ method, url, payload, headers });
  async function call(method: HTTPMethods, url: string, payload?: Body) {
    const r = await request(method, url, payload);
    assert.ok(r.statusCode < 300, `${method} ${url} → ${r.statusCode} ${r.body}`);
    return r.json();
  }
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'persim-rescope-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false, logger: false });
    const r = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'Fixture-Only-Rescope-1' } });
    assert.ok(r.statusCode < 300, r.body);
    admin = String([r.headers['set-cookie']].flat().find(v => v?.startsWith('suria_v2_session='))).split(';')[0];
    project = (await call('POST', '/api/projects', { name: '范围调整' })).id;
    token = (await call('POST', `/api/projects/${project}/dev-tokens`, { label: 'fixture', track: 'product' })).token;
  });
  after(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function scopedOrder() {
    const rid = (await call('POST', `/api/projects/${project}/requirements`, { title: '范围' })).id;
    const keep = (await call('POST', `/api/requirements/${rid}/pages`, { title: '保留' })).id;
    const drop = (await call('POST', `/api/requirements/${rid}/pages`, { title: '移出' })).id;
    const order = (await call('POST', `/api/projects/${project}/work-orders`, { title: '工单', requirementId: rid })).workOrder;
    const { scopeRevision } = (await call('GET', '/api/work-orders/' + order.id)).workOrder;
    return { order, keep, drop, scopeRevision };
  }

  it('a retired page gets the kernel audit trail, updated_at and origin=review', async () => {
    const { order, keep, drop, scopeRevision } = await scopedOrder();
    const before = app.db.prepare('SELECT updated_at FROM pages WHERE id = ?').get(drop) as { updated_at: string };
    app.db.prepare("UPDATE pages SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(drop);
    const res = await call('POST', `/api/work-orders/${order.id}/rescope`, { removePageIds: [drop], scopeRevision, reason: '本期不做' });
    assert.deepEqual(res.deferredPageIds, [drop]);
    const page = app.db.prepare('SELECT review_status, updated_at FROM pages WHERE id = ?').get(drop) as { review_status: string; updated_at: string };
    assert.equal(page.review_status, 'deprecated');
    assert.notEqual(page.updated_at, '2000-01-01T00:00:00.000Z');
    assert.ok(before.updated_at);
    assert.equal((app.db.prepare('SELECT review_status FROM pages WHERE id = ?').get(keep) as { review_status: string }).review_status !== 'deprecated', true);
    const audits = app.db.prepare("SELECT actor, payload_json FROM audit_logs WHERE action = 'review.status_changed' AND entity_type = 'page' AND entity_id = ?")
      .all(drop) as Array<{ actor: string; payload_json: string }>;
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actor, 'admin');
    const payload = JSON.parse(audits[0].payload_json);
    assert.equal(payload.to, 'deprecated');
    assert.equal(payload.origin, 'review');
    assert.match(payload.note, /本期不做/);
  });

  it('a dev/MCP token cannot rescope (and so cannot retire pages)', async () => {
    const { order, drop, scopeRevision } = await scopedOrder();
    const res = await request('POST', `/api/work-orders/${order.id}/rescope`, { removePageIds: [drop], scopeRevision },
      { authorization: 'Bearer ' + token });
    assert.equal(res.statusCode, 401, res.body);
    const page = app.db.prepare('SELECT review_status FROM pages WHERE id = ?').get(drop) as { review_status: string };
    assert.notEqual(page.review_status, 'deprecated');
  });

  it('a refused rescope leaves page status and its audit untouched', async () => {
    const { order, drop, scopeRevision } = await scopedOrder();
    const res = await request('POST', `/api/work-orders/${order.id}/rescope`, { removePageIds: [drop], scopeRevision: 'stale' });
    assert.equal(res.statusCode, 409, res.body);
    assert.notEqual((app.db.prepare('SELECT review_status FROM pages WHERE id = ?').get(drop) as { review_status: string }).review_status, 'deprecated');
    assert.equal(app.db.prepare("SELECT count(*) AS n FROM audit_logs WHERE action = 'review.status_changed' AND entity_id = ?").get(drop)?.n, 0);
  });
});
