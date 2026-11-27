import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';

/** v2.7.14 (P1-7): the review site and the agent/MCP state never return trashed items. */
it('review-data and agent state exclude trashed requirements and pages', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, logger: false });
  try {
    const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: Record<string, unknown>) => {
      const r = await app.inject({ method, url, payload });
      assert.ok(r.statusCode < 300, r.statusCode + ' ' + url + ' ' + r.body.slice(0, 160));
      return r.json();
    };
    const project = (await call('POST', '/api/projects', { slug: 'trash-review', name: '评审回收站' })).id;
    const keep = (await call('POST', `/api/projects/${project}/requirements`, { title: '保留', code: 'K1' })).id;
    const gone = (await call('POST', `/api/projects/${project}/requirements`, { title: '删除', code: 'G1' })).id;
    const keepPage = (await call('POST', `/api/requirements/${keep}/pages`, { title: 'KP', code: 'KP' })).id;
    const gonePage = (await call('POST', `/api/requirements/${keep}/pages`, { title: 'GP', code: 'GP' })).id;
    await call('POST', `/api/requirements/${gone}/pages`, { title: 'GRP', code: 'GRP' });

    await call('DELETE', `/api/requirements/${gone}`);
    await call('DELETE', `/api/pages/${gonePage}`);

    const review = await call('GET', `/api/projects/${project}/review-data`);
    assert.deepEqual(review.requirements.map((r: { id: string }) => r.id), [keep]);
    assert.deepEqual(review.pages.map((p: { id: string }) => p.id), [keepPage]);
    assert.equal((await app.inject({ url: `/api/projects/${project}/review-pages/${gonePage}/content` })).statusCode, 404);

    const state = await call('GET', `/api/agent/projects/${project}/state`);
    const ids = JSON.stringify(state);
    assert.ok(ids.includes(keep) && ids.includes(keepPage));
    assert.ok(!ids.includes(gone) && !ids.includes(gonePage), 'agent state leaks trashed items');
  } finally {
    await app.close();
  }
});
