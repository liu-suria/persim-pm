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

it('v2 working drafts round-trip the head package: content, assets and spec', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await post('/api/projects', { name: 'Trip', slug: 'trip' });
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
  // First save: no head revision yet, so a spec written meanwhile by someone else is protected by its text.
  const fresh0 = (await call('create_or_update_page', { requirementId: reqId, title: 'Q', specMd: 'A 原说明' })).body.page.id as string;
  app.db.prepare("UPDATE pages SET spec_md = 'B 产品经理改过' WHERE id = ?").run(fresh0);
  const blindFirst = await call('save_page_draft', { pageId: fresh0, content: html('q'), specMd: 'A 原说明' });
  assert.equal(blindFirst.body.code, 'SPEC_CHANGED');
  assert.equal(blindFirst.body.currentSpecMd, 'B 产品经理改过');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM page_heads WHERE page_id = ?').get(fresh0)?.n, 0);
  // Compared as stored: an indented (code block) spec resent without its indentation is a change too.
  const indented = (await call('create_or_update_page', { requirementId: reqId, title: 'I' })).body.page.id as string;
  app.db.prepare("UPDATE pages SET spec_md = '    const total = 1' WHERE id = ?").run(indented);
  const trimmed = await call('save_page_draft', { pageId: indented, content: html('i'), specMd: 'const total = 1' });
  assert.equal(trimmed.body.code, 'SPEC_CHANGED');
  assert.equal(trimmed.body.currentSpecMd, '    const total = 1');
  const merged = await call('save_page_draft', { pageId: fresh0, content: html('q'), specMd: 'B 产品经理改过 + A 补充', baseSpecMd: 'B 产品经理改过' });
  assert.equal(merged.isError, false, JSON.stringify(merged.body));
  const pageId = (await call('create_or_update_page', { requirementId: reqId, title: 'P' })).body.page.id as string;
  const read = async () => (await call('get_working_draft', { entityType: 'page_html', entityId: pageId })).body;
  const file = (path: string) => {
    const head = app.db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id = ?').get(pageId) as { draft_package_id: string };
    const row = app.db.prepare(`SELECT b.bytes FROM page_package_files f JOIN content_blobs b ON b.hash = f.blob_hash
      WHERE f.package_id = ? AND f.path = ?`).get(head.draft_package_id, path) as { bytes: Uint8Array } | undefined;
    return row ? Buffer.from(row.bytes) : undefined;
  };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><g id="logo"/></svg>';
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]);
  const page = html('one').replace('<h1>one</h1>', '<h1>one</h1><img src="assets/logo.svg" alt=""><img src="assets/img/a.png" alt=""><img src="assets/b.svg" alt="">');

  // Text, explicit base64 and data: URL assets are stored as the bytes they describe.
  const first = await call('save_page_draft', { pageId, content: page, assets: {
    'assets/logo.svg': svg,
    'assets/img/a.png': { encoding: 'base64', data: png.toString('base64') },
    'assets/b.svg': 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
  } });
  assert.equal(first.isError, false, JSON.stringify(first.body));
  assert.equal(file('assets/logo.svg')?.toString('utf8'), svg);
  assert.deepEqual(file('assets/img/a.png'), png);
  assert.equal(file('assets/b.svg')?.toString('utf8'), svg);

  // get_working_draft returns the head package itself, and saving it back unchanged is a no-op.
  const draft = await read();
  assert.equal(draft.format, 'v2');
  assert.equal(draft.revision, first.body.revision);
  assert.match(draft.current.content, /<h1>one<\/h1>/);
  assert.deepEqual(draft.assets.map((a: { path: string }) => a.path), ['assets/b.svg', 'assets/img/a.png', 'assets/logo.svg']);
  const same = await call('save_page_draft', { pageId, content: draft.current.content, expectedRevision: draft.revision });
  assert.equal(same.isError, false, JSON.stringify(same.body));
  assert.equal(same.body.unchanged, true);
  // Unsent assets carried over; null removes one.
  assert.deepEqual(file('assets/img/a.png'), png);
  const removed = await call('save_page_draft', { pageId, content: draft.current.content.replace('<img src="assets/b.svg" alt="">', ''),
    assets: { 'assets/b.svg': null }, expectedRevision: draft.revision });
  assert.equal(removed.isError, false, JSON.stringify(removed.body));
  assert.equal(file('assets/b.svg'), undefined);
  assert.equal(file('assets/logo.svg')?.toString('utf8'), svg);

  // An assets-only save is refused instead of blanking the page; bad base64 is refused, not stored.
  let base = (await read()).revision;
  const assetsOnly = await call('save_page_draft', { pageId, assets: { 'assets/logo.svg': svg }, expectedRevision: base });
  assert.equal(assetsOnly.body.code, 'CONTENT_REQUIRED');
  // Plain strings for binary types stay base64 as clients have always sent them; invalid ones are refused.
  const legacyClient = await call('save_page_draft', { pageId, content: (await read()).current.content, assets: { 'assets/img/a.png': png.toString('base64') }, expectedRevision: base });
  assert.equal(legacyClient.isError, false, JSON.stringify(legacyClient.body));
  assert.equal(legacyClient.body.unchanged, true);
  assert.deepEqual(file('assets/img/a.png'), png);
  const textAsPng = await call('save_page_draft', { pageId, content: page, assets: { 'assets/img/a.png': '<svg>not an image</svg>' }, expectedRevision: base });
  assert.equal(textAsPng.body.code, 'INVALID_ASSET');
  const percent = await call('save_page_draft', { pageId, content: page, assets: { 'assets/img/a.png': 'data:image/png,%89PNG%0D%0A%zz' }, expectedRevision: base });
  assert.equal(percent.body.code, 'INVALID_ASSET');
  // data: URL edge cases: emoji between escapes survive as utf-8, and the ;base64 flag is case-insensitive.
  const edge = await call('save_page_draft', { pageId, content: (await read()).current.content, expectedRevision: base, assets: {
    'assets/label.json': 'data:application/json,%22🧾 票据%22',
    'assets/img/a.png': 'data:image/png;BASE64,' + png.toString('base64'),
  } });
  assert.equal(edge.isError, false, JSON.stringify(edge.body));
  assert.equal(file('assets/label.json')?.toString('utf8'), '"🧾 票据"');
  // A large asset sent fully percent-encoded decodes in one buffer (no per-byte objects).
  const big = Buffer.alloc(1024 * 1024, 0xab);
  const heapBefore = process.memoryUsage().heapUsed;
  const bigSave = await call('save_page_draft', { pageId, content: (await read()).current.content, expectedRevision: (await read()).revision,
    assets: { 'assets/big.json': 'data:application/json,' + '%AB'.repeat(big.length) } });
  assert.equal(bigSave.isError, false, JSON.stringify(bigSave.body));
  assert.deepEqual(file('assets/big.json'), big);
  assert.ok(process.memoryUsage().heapUsed - heapBefore < 128 * 1024 * 1024, 'decoding stays near the asset size');
  const dropBig = await call('save_page_draft', { pageId, content: (await read()).current.content, expectedRevision: (await read()).revision,
    assets: { 'assets/big.json': null } });
  assert.equal(dropBig.isError, false, JSON.stringify(dropBig.body));
  assert.deepEqual(file('assets/img/a.png'), png);
  base = (await read()).revision;
  const outside = await call('save_page_draft', { pageId, content: page, assets: { 'logo.svg': svg }, expectedRevision: base });
  assert.equal(outside.body.code, 'INVALID_ASSET');
  const bad = await call('save_page_draft', { pageId, content: page, assets: { 'assets/img/a.png': { encoding: 'base64', data: 'not valid!' } }, expectedRevision: base });
  assert.equal(bad.body.code, 'INVALID_ASSET');
  assert.equal((await read()).revision, base);

  // A spec-only change on an unchanged package still moves the revision, so a second writer on the same base conflicts.
  const content = (await read()).current.content;
  const specA = await call('save_page_draft', { pageId, content, specMd: 'A 的说明', expectedRevision: base });
  assert.equal(specA.isError, false, JSON.stringify(specA.body));
  assert.notEqual(specA.body.revision, base);
  const specB = await call('save_page_draft', { pageId, content, specMd: 'B 的说明', expectedRevision: base });
  assert.equal(specB.isError, true);
  assert.equal(specB.body.status, 409);
  assert.equal((await read()).specMd, 'A 的说明');

  // A spec edited elsewhere (review site, workbench) also moves the revision: an agent saving on the
  // revision it read before gets a conflict instead of writing its older spec back, and the overwritten
  // spec is kept in the spec history.
  const seen = (await read()).revision;
  app.db.prepare("UPDATE pages SET spec_md = '产品经理在评审站改的说明' WHERE id = ?").run(pageId);
  const stale = await call('save_page_draft', { pageId, content, specMd: 'A 的说明', expectedRevision: seen });
  assert.equal(stale.body.status, 409);
  assert.equal((await read()).specMd, '产品经理在评审站改的说明');
  const fresh = await read();
  const rewritten = await call('save_page_draft', { pageId, content, specMd: 'C 的说明', expectedRevision: fresh.revision });
  assert.equal(rewritten.isError, false, JSON.stringify(rewritten.body));
  assert.equal(rewritten.body.revision, (await read()).revision);
  const history = app.db.prepare('SELECT spec_md FROM page_spec_revisions WHERE page_id = ?').all(pageId) as Array<{ spec_md: string }>;
  assert.ok(history.some(row => row.spec_md === '产品经理在评审站改的说明'));
});
