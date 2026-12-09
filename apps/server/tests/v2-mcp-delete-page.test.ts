import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';

// An agent trashes a page only with the owner's own words, and only a page nothing depends on.
it('delete_page needs the owner confirmation and refuses pages others depend on', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await post('/api/projects', { name: 'Del', slug: 'del-page' });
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
  const newPage = async (title: string) => (await call('create_or_update_page', { requirementId: reqId, title })).body.page.id as string;
  const alive = (id: string) => app.db.prepare('SELECT deleted_at FROM pages WHERE id = ?').get(id)?.deleted_at === null;
  const del = (pageId: string, extra: Record<string, unknown> = {}) =>
    call('delete_page', { pageId, reason: '重复页面', ownerConfirmation: '负责人：同意删除这个重复页', ...extra });

  const page = await newPage('Plain');
  const oldFlag = await call('delete_page', { pageId: page, reason: '重复页面', confirm: true });
  assert.match(oldFlag.body.error, /未知参数：confirm/);
  const noWords = await call('delete_page', { pageId: page, reason: '重复页面' });
  assert.equal(noWords.body.code, 'OWNER_CONFIRMATION_REQUIRED');
  assert.ok(alive(page));

  const confirmed = await newPage('Confirmed');
  app.db.prepare('UPDATE pages SET confirmed_version = 1 WHERE id = ?').run(confirmed);
  assert.equal((await del(confirmed)).body.code, 'PAGE_CONFIRMED');

  const linked = await newPage('Linked');
  const source = await newPage('Source');
  app.db.prepare(`INSERT INTO page_links (id, project_id, requirement_id, source_page_id, target_page_id, created_at, updated_at)
    VALUES ('lk_1', ?, ?, ?, ?, datetime('now'), datetime('now'))`).run(projectId, reqId, source, linked);
  assert.equal((await del(linked)).body.code, 'PAGE_LINKED');
  assert.ok(alive(linked));

  const released = await newPage('Released');
  app.db.prepare(`INSERT INTO review_snapshots (id, project_id, version_label, status, manifest_json, created_at, activated_at)
    VALUES ('snap_d', ?, 'R1', 'active', ?, datetime('now'), datetime('now'))`).run(projectId, JSON.stringify({
    requirements: [{ id: reqId, requirementId: reqId, code: 'R', title: 'R', confirmedVersion: 1, reviewStatus: 'ready', updatedAt: '' }],
    pages: [{ id: released, requirementId: reqId, code: 'P', title: 'P', confirmedVersion: 1, reviewStatus: 'ready', updatedAt: '' }],
  }));
  assert.equal((await del(released)).body.code, 'PAGE_IN_ACTIVE_RELEASE');

  // atomic_v2 navigation: a live page's current draft still jumps to this page's family.
  const navTarget = await newPage('Nav target');
  const navSource = await newPage('Nav source');
  const targetKey = (app.db.prepare('SELECT code FROM pages WHERE id = ?').get(navTarget) as { code: string }).code.toLowerCase();
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>S</title></head>
<body><main><button data-nav="page:${targetKey}">Go</button></main></body></html>`;
  const prepared = prepareAtomicPage(app.db, { projectId, pageId: navSource, html, endpointKind: 'mobile' });
  assert.ok(prepared.ok, JSON.stringify(prepared.report.errors));
  commitAtomicPage(app.db, prepared, { projectId, pageId: navSource, actor: 'tester', origin: 'editor' });
  assert.equal((await del(navTarget)).body.code, 'PAGE_LINKED');
  // The review stage matches by code, so a different canonical key does not hide the jump.
  app.db.prepare("UPDATE pages SET canonical_key = 'ep_mobile::other' WHERE id = ?").run(navTarget);
  assert.equal((await del(navTarget)).body.code, 'PAGE_LINKED');
  assert.ok(alive(navTarget));

  // Another requirement reuses the page.
  const reused = await newPage('Reused');
  const { id: otherReq } = await post(project + '/requirements', { title: 'Other' });
  app.db.prepare(`INSERT INTO requirement_page_refs (id, project_id, requirement_id, page_id, created_at)
    VALUES ('rpr_1', ?, ?, ?, datetime('now'))`).run(projectId, otherReq, reused);
  assert.equal((await del(reused)).body.code, 'PAGE_REFERENCED_BY_REQUIREMENT');
  assert.ok(alive(reused));

  const ok = await del(page);
  assert.equal(ok.isError, false, JSON.stringify(ok.body));
  assert.ok(!alive(page));
  const audit = app.db.prepare("SELECT payload_json FROM audit_logs WHERE action = 'mcp.delete_page' AND entity_id = ?").get(page) as { payload_json: string };
  assert.equal(JSON.parse(audit.payload_json).ownerConfirmation, '负责人：同意删除这个重复页');
});
