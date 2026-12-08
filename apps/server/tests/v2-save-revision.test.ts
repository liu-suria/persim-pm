import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';

const html = (text: string) => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${text}</title></head>
<body>
  <div data-view-outlet></div>
  <template data-view="main" data-view-title="Main" data-default>
    <main><h1>${text}</h1></main>
  </template>
</body>
</html>`;

// Audit 2026-12-08: new projects are pure v2, and once a page has a v2 head every save must name
// the revision it was based on, so an agent never silently overwrites a newer draft.
it('new projects are atomic and v2 saves require the base revision', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await post('/api/projects', { name: 'Rev', slug: 'rev' });
  assert.equal(app.db.prepare('SELECT prototype_mode FROM projects WHERE id = ?').get(projectId)?.prototype_mode, 'atomic');
  const project = '/api/projects/' + projectId;
  await post(project + '/endpoints', { name: 'Mobile', code: 'user', kind: 'mobile', codePrefix: 'C' });
  const { id: reqId } = await post(project + '/requirements', { title: 'R' });
  const { token } = await post(project + '/dev-tokens', { label: 'Agent', track: 'product' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await app.inject({
      method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    assert.equal(res.statusCode, 200, res.body);
    const result = res.json().result as { isError?: boolean; content: Array<{ text: string }> };
    return { isError: result.isError === true, body: JSON.parse(result.content[0]!.text) };
  };
  const pageId = (await call('create_or_update_page', { requirementId: reqId, title: 'P' })).body.page.id as string;
  const head = () => app.db.prepare('SELECT revision, draft_package_id FROM page_heads WHERE page_id = ?').get(pageId) as
    { revision: number; draft_package_id: string } | undefined;

  // The first save creates the head and needs no base.
  const first = await call('save_page_draft', { pageId, content: html('one') });
  assert.equal(first.isError, false, JSON.stringify(first.body));
  const created = head()!;
  assert.equal(first.body.revision, 'v2:' + created.revision);

  // Without a base the save is refused and points at the current revision.
  const blind = await call('save_page_draft', { pageId, content: html('blind') });
  assert.equal(blind.isError, true);
  assert.equal(blind.body.code, 'EXPECTED_REVISION_REQUIRED');
  assert.equal(blind.body.currentRevision, 'v2:' + created.revision);
  assert.deepEqual(head(), created);

  // get_working_draft hands out the token save_page_draft takes back.
  const draft = await call('get_working_draft', { entityType: 'page_html', entityId: pageId });
  assert.equal(draft.body.revision, 'v2:' + created.revision);
  const second = await call('save_page_draft', { pageId, content: html('two'), expectedRevision: draft.body.revision });
  assert.equal(second.isError, false, JSON.stringify(second.body));
  assert.notEqual(head()!.revision, created.revision);

  // A stale base is a conflict; a malformed one is refused outright.
  const stale = await call('save_page_draft', { pageId, content: html('stale'), expectedRevision: draft.body.revision });
  assert.equal(stale.isError, true);
  assert.equal(stale.body.status, 409);
  const malformed = await call('save_page_draft', { pageId, content: html('bad'), expectedRevision: 'abc' });
  assert.equal(malformed.body.code, 'INVALID_REVISION');
});
