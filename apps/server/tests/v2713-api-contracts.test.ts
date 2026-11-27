import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  PageLinkCreateResponse,
  PageResponse,
  ProjectResponse,
  RequirementResponse,
  SearchResponse
} from '@persim/shared';
import { createApp } from '../src/app.js';

/** v2.7.13: mismatches exposed by typing the API responses against shared envelopes. */
describe('v2.7.13 typed API contracts', () => {
  it('rejects unknown page-link types instead of storing them verbatim', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false });
    try {
      const project = (
        await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Contracts' } })
      ).json() as ProjectResponse;
      const req = (
        await app.inject({
          method: 'POST',
          url: `/api/projects/${project.id}/requirements`,
          payload: { title: '链接类型' }
        })
      ).json() as RequirementResponse;
      const a = (
        await app.inject({ method: 'POST', url: `/api/requirements/${req.id}/pages`, payload: { title: 'A' } })
      ).json() as PageResponse;
      const b = (
        await app.inject({ method: 'POST', url: `/api/requirements/${req.id}/pages`, payload: { title: 'B' } })
      ).json() as PageResponse;

      const bad = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/page-links`,
        payload: { sourcePageId: a.id, targetPageId: b.id, linkType: 'teleport' }
      });
      assert.equal(bad.statusCode, 400);

      const ok = await app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/page-links`,
        payload: { sourcePageId: a.id, targetPageId: b.id, linkType: 'modal_sub' }
      });
      assert.equal(ok.statusCode, 201);
      assert.equal((ok.json() as PageLinkCreateResponse).link.linkType, 'modal_sub');
    } finally {
      await app.close();
    }
  });

  it('search returns prompt `enabled` as a boolean', async () => {
    const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: true });
    try {
      const res = await app.inject({ method: 'GET', url: '/api/search?kind=prompt' });
      assert.equal(res.statusCode, 200);
      const body = res.json() as SearchResponse;
      assert.ok(body.prompts.length > 0, 'seeded prompts expected');
      for (const p of body.prompts) assert.equal(typeof p.enabled, 'boolean');
    } finally {
      await app.close();
    }
  });
});
