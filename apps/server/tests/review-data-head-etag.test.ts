import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

const page = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

// Page content lives in v2 heads now. A draft save that only moves a head must change the review-data
// ETag for viewers who see drafts, or an internal reviewer keeps getting the old draft (or a 304).
test('saving a v2 page draft changes the review-data ETag', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  const call = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json().id as string;
  };
  const project = await call('/api/projects', { name: '缓存', slug: 'head-etag' });
  const req = await call('/api/projects/' + project + '/requirements', { title: '需求' });
  const pageId = await call('/api/requirements/' + req + '/pages', { title: 'P', code: 'C-001-v1' });
  saveAtomicPage(app.db, pageId, page('<h1>一</h1>'));
  const etag = async () => {
    const r = await app.inject({ url: '/api/projects/' + project + '/review-data' });
    assert.equal(r.statusCode, 200, r.body);
    return String(r.headers.etag);
  };
  const before = await etag();
  saveAtomicPage(app.db, pageId, page('<h1>二</h1>'));
  const after = await etag();
  assert.notEqual(after, before);
  const stale = await app.inject({ url: '/api/projects/' + project + '/review-data', headers: { 'if-none-match': before } });
  assert.equal(stale.statusCode, 200);
});
