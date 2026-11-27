import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';

describe('v2.14.1 data & feature bugs', () => {
  let app: FastifyInstance;
  let project: string;
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
    const res = await app.inject({ method, url, payload });
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }
  beforeEach(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
    project = (await ok('POST', '/api/projects', { slug: 'bugs', name: 'Bugs' })).id;
  });
  afterEach(async () => {
    await app.close();
  });

  it('pinning a requirement is returned and sorts it first', async () => {
    const a = await ok('POST', `/api/projects/${project}/requirements`, { title: 'A' });
    const b = await ok('POST', `/api/projects/${project}/requirements`, { title: 'B' });
    await ok('PATCH', `/api/requirements/${b.id}`, { pinned: true });
    const list = await ok('GET', `/api/projects/${project}/requirements`);
    const items = (list.requirements ?? list) as Array<{ id: string; pinned?: boolean }>;
    assert.equal(items[0].id, b.id);
    assert.equal(items[0].pinned, true);
    assert.equal(items.find(r => r.id === a.id)?.pinned, false);
  });

  it('notification rules keep rules for project-defined status keys', async () => {
    const saved = await ok('PUT', `/api/projects/${project}/notification-rules`, {
      rules: { statusRules: { my_custom_state: ['qa'], 'ready-for-qa': ['qa'], 'BAD KEY': ['qa'] } },
    });
    const rules = (saved.rules ?? saved) as { statusRules: Record<string, string[]> };
    assert.deepEqual(rules.statusRules.my_custom_state, ['qa']);
    assert.deepEqual(rules.statusRules['ready-for-qa'], ['qa']);
    assert.equal(rules.statusRules['BAD KEY'], undefined);
  });
});
