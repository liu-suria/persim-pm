import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

let root: string,
  dbPath: string,
  app: FastifyInstance,
  project: string,
  req: string,
  token: string,
  id: string;
async function mcp(name: string, args: Record<string, unknown>) {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { authorization: 'Bearer ' + token },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args }
    }
  });
  return res.json();
}
const head = () => app.db.prepare('SELECT draft_package_id,revision FROM page_heads WHERE page_id=?').get(id);
const pageHtml = '<main>Live package content</main>';
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'suria-page-bundle-'));
  dbPath = join(root, 'data.sqlite');
  app = await createApp({ dbPath, seedDemo: false, requireAuth: false });
  project = (
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '测试', slug: 'bundle' } })
  ).json().id;
  req = (
    await app.inject({
      method: 'POST',
      url: '/api/projects/' + project + '/requirements',
      payload: { title: '范围' }
    })
  ).json().id;
  token = (
    await app.inject({
      method: 'POST',
      url: '/api/projects/' + project + '/dev-tokens',
      payload: { track: 'product', label: 'fixture' }
    })
  ).json().token;
  const res = await app.inject({method: 'POST', url: '/api/requirements/' + req + '/pages', payload: {title: '测试页'}});
  assert.equal(res.statusCode, 201, res.body);
  id = res.json().id;
  saveAtomicPage(app.db, id, pageHtml, {assets: {'assets/state.json': Buffer.from('{"state":"A"}')}});
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

it('rejects an unknown view key on the live render route', async () => {
  for (const source of ['', '&source=draft']) {
    const url = '/api/projects/' + project + '/review-pages/' + id + '/render?entry=missing' + source;
    const res = await app.inject({ url });
    assert.equal(res.statusCode, 404);
    assert.doesNotMatch(res.body, /Live package content/);
  }
  const current = await app.inject({ url: '/api/projects/' + project + '/review-pages/' + id + '/render' });
  assert.equal(current.statusCode, 200);
  assert.match(current.body, /Live package content/);
});

it('product tools refuse unsupported page writes and preserve the page list and head', async () => {
  const pageIds = () => app.db.prepare('SELECT id FROM pages WHERE requirement_id=? ORDER BY id').all(req);
  const before = pageIds(), originalHead = head();
  for (const extra of [{ htmlContent: 'new index' }, { entries: [{ file: 'x.html', html: 'x' }] }, { entryFile: 'new.html' }]) {
    const fail = await mcp('create_or_update_page', { requirementId: req, code: 'NEW', title: 'new', ...extra });
    assert.equal(fail.result.isError, true, JSON.stringify(fail));
    assert.match(fail.result.content[0].text, /USE_SAVE_PAGE_DRAFT/);
  }
  const entries = await mcp('save_page_draft', { pageId: id, content: 'B', entries: [{file: 'b.html', html: 'B'}] });
  assert.match(entries.result.content[0].text, /ATOMIC_ENTRY_REQUIRED/);
  assert.deepEqual(pageIds(), before);
  assert.deepEqual(head(), originalHead);
});

it('detects a changed package between checklist preview and batch confirmation', async () => {
  const url = '/api/requirements/' + req + '/confirm-all';
  const preview = await app.inject({url: url + '/preview'});
  assert.equal(preview.statusCode, 200, preview.body);
  saveAtomicPage(app.db, id, pageHtml, {assets: {'assets/state.json': Buffer.from('{"state":"B"}')}});
  const stale = await app.inject({method: 'POST', url, payload: preview.json()});
  assert.equal(stale.statusCode, 409, stale.body);
});

it('requires fresh authorization for each live review asset read', async () => {
  const res = await app.inject({ url:'/api/projects/'+project+'/review-pages/'+id+'/v2/assets/state.json' });
  assert.equal(res.statusCode,200,res.body);
  // Every use revalidates with the server, which re-runs the authorization above; an unchanged
  // asset costs a 304. A max-age would let a revoked reader keep using the cached copy.
  assert.match(String(res.headers['cache-control']),/no-store|no-cache/);
  assert.doesNotMatch(String(res.headers['cache-control']),/max-age/);
  const etag = String(res.headers.etag);
  const again = await app.inject({ url:'/api/projects/'+project+'/review-pages/'+id+'/v2/assets/state.json', headers:{'if-none-match':etag} });
  assert.equal(again.statusCode,304);
});
