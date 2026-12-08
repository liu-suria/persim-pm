import assert from 'node:assert/strict';
import { it } from 'node:test';
import { DESKTOP_ADMIN_SHARED_ASSETS, desktopAdminAssetTags, PROTABLE_CONTRACT_VERSION } from '@persim/shared';
import { createApp } from '../src/app.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { readDesktopAdminAsset } from '../src/modules/prototype-v2/desktop-admin-kit.js';
import { starterItems } from '../src/modules/ui-library/starter-kit.js';
import { DEFAULT_WORKBENCH_STANDARDS } from '../src/modules/workbench-standards/standards.js';

// Audit 2026-12-08: the ProTable v3.1 kit has one source (the shared list + the repo files) that the
// starter template, the workbench standards and the project seeder all follow.

it('the kit files are generic pure-v2 code', () => {
  for (const asset of DESKTOP_ADMIN_SHARED_ASSETS) {
    const text = readDesktopAdminAsset(asset.logicalPath);
    assert.ok(text.length > 1000, asset.logicalPath);
    assert.doesNotMatch(text, /[?&]entry=|\.\s*(?:get|set|has)\s*\(\s*["']entry["']/, asset.logicalPath);
    assert.doesNotMatch(text, /\blocation\s*(?:\.\s*(?:href\s*=(?!=)|assign\s*\(|replace\s*\()|=(?!=))/, asset.logicalPath);
    assert.doesNotMatch(text, /CROSS_PAGE_MAP|#page=|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, asset.logicalPath);
    assert.doesNotMatch(text, /!important/, asset.logicalPath);
  }
});

it('starter template and standards follow the one kit list', () => {
  const list = starterItems('admin').scenes.find(scene => scene.code === 'admin.list');
  assert.ok(list, 'admin.list scene');
  assert.ok(list.html.includes(desktopAdminAssetTags()), 'starter template loads the kit in order');
  const refs = [...list.html.matchAll(/persim:shared\/([^"']+)/g)].map(m => m[1]);
  assert.deepEqual(refs, DESKTOP_ADMIN_SHARED_ASSETS.map(asset => asset.logicalPath));
  const standards = JSON.stringify(DEFAULT_WORKBENCH_STANDARDS);
  for (const asset of DESKTOP_ADMIN_SHARED_ASSETS) assert.ok(standards.includes(asset.logicalPath), asset.logicalPath);
  assert.ok(standards.includes('ProTable ' + PROTABLE_CONTRACT_VERSION));
  assert.doesNotMatch(standards, /entries\.json/);
});

it('a new atomic project gets the published kit with its desktop endpoint, and the starter page passes the gate', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await post('/api/projects', { name: 'Admin', slug: 'admin-kit' });
  const project = '/api/projects/' + projectId;
  const published = () => (app.db.prepare(
    'SELECT logical_path, latest_version FROM shared_assets WHERE project_id = ? ORDER BY logical_path'
  ).all(projectId) as Array<{ logical_path: string; latest_version: number }>)
    .map(row => ({ logical_path: row.logical_path, latest_version: row.latest_version }));

  await post(project + '/endpoints', { name: 'App', code: 'app', kind: 'mobile', codePrefix: 'A' });
  assert.deepEqual(published(), []);
  await post(project + '/endpoints', { name: '运营后台', code: 'op', kind: 'desktop', codePrefix: 'OP' });
  assert.deepEqual(
    published(),
    DESKTOP_ADMIN_SHARED_ASSETS.map(asset => ({ logical_path: asset.logicalPath, latest_version: 1 }))
      .sort((a, b) => a.logical_path.localeCompare(b.logical_path))
  );
  // A second desktop endpoint leaves the published kit as it is.
  await post(project + '/endpoints', { name: '服务商后台', code: 'sp', kind: 'desktop', codePrefix: 'SP' });
  assert.equal(published().every(row => row.latest_version === 1), true);
  assert.equal(published().length, DESKTOP_ADMIN_SHARED_ASSETS.length);

  const list = starterItems('admin').scenes.find(scene => scene.code === 'admin.list')!;
  const prepared = prepareAtomicPage(app.db, { projectId, pageId: 'pg_kit', html: list.html, endpointKind: 'desktop' });
  const missing = prepared.report.errors.filter(issue => issue.ruleId === 'P2_SHARED_REF_EXISTS');
  assert.deepEqual(missing, []);
});

it('a page saved under an endpoint switched to desktop gets the kit before the gate checks it', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await post('/api/projects', { name: 'Switch', slug: 'switch-kit' });
  const project = '/api/projects/' + projectId;
  const endpoint = await post(project + '/endpoints', { name: 'App', code: 'app', kind: 'mobile', codePrefix: 'A' });
  const { id: reqId } = await post(project + '/requirements', { title: 'R' });
  const { token } = await post(project + '/dev-tokens', { label: 'Agent', track: 'product' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await app.inject({
      method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    const result = res.json().result as { isError?: boolean; content: Array<{ text: string }> };
    return { isError: result.isError === true, body: JSON.parse(result.content[0]!.text) };
  };
  const pageId = (await call('create_or_update_page', { requirementId: reqId, title: 'List' })).body.page.id as string;
  // The endpoint becomes a PC admin after its creation, so no endpoint-creation hook seeded the kit.
  app.db.prepare("UPDATE endpoints SET kind = 'desktop' WHERE id = ?").run(endpoint.id ?? endpoint.endpoint?.id);
  assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM shared_assets WHERE project_id = ?').get(projectId) as { n: number }).n, 0);
  const kitCount = () => (app.db.prepare('SELECT COUNT(*) AS n FROM shared_assets WHERE project_id = ?').get(projectId) as { n: number }).n;
  const list = starterItems('admin').scenes.find(scene => scene.code === 'admin.list')!;
  // A refused save leaves nothing behind, not even the kit it seeded on the way to the gate.
  const refused = await call('save_page_draft', { pageId, content: list.html.replace('<template', '<a href="detail.html">x</a><template') });
  assert.equal(refused.isError, true);
  assert.equal(kitCount(), 0);
  // A project migrated page by page can hold v2 heads while still marked legacy; its saves get the kit too.
  app.db.prepare("UPDATE projects SET prototype_mode = 'legacy' WHERE id = ?").run(projectId);
  app.db.prepare("UPDATE endpoints SET kind = 'mobile' WHERE id = ?").run(endpoint.id ?? endpoint.endpoint?.id);
  app.db.prepare("UPDATE projects SET prototype_mode = 'atomic' WHERE id = ?").run(projectId);
  const mobilePage = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>m</title></head><body>
<div data-view-outlet></div><template data-view="main" data-view-title="Main" data-default><main><h1>m</h1></main></template></body></html>`;
  const first = await call('save_page_draft', { pageId, content: mobilePage });
  assert.equal(first.isError, false, JSON.stringify(first.body));
  app.db.prepare("UPDATE projects SET prototype_mode = 'legacy' WHERE id = ?").run(projectId);
  app.db.prepare("UPDATE endpoints SET kind = 'desktop' WHERE id = ?").run(endpoint.id ?? endpoint.endpoint?.id);
  const saved = await call('save_page_draft', { pageId, content: list.html, expectedRevision: first.body.revision });
  assert.equal(saved.isError, false, JSON.stringify(saved.body));
  assert.equal(kitCount(), DESKTOP_ADMIN_SHARED_ASSETS.length);
});

it('the gate refuses query-string views and location jumps, and keeps data-nav', () => {
  const page = (body: string) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>t</title></head><body>
<div data-view-outlet></div>
<template data-view="list" data-view-title="List" data-default><main>${body}</main></template>
<template data-view="detail" data-view-title="Detail"><main>detail</main></template>
</body></html>`;
  const fileNav = (body: string) => prepareAtomicPage(null, { projectId: 'p', pageId: 'g', html: page(body), endpointKind: 'desktop' })
    .report.errors.filter(issue => issue.ruleId === 'P2_NO_FILE_NAV');
  assert.equal(fileNav('<a href="?entry=detail&id=1">详情</a>').length, 1);
  assert.equal(fileNav('<button type="button" onclick="location.href=\'?x=1\'">去</button>').length, 1);
  assert.equal(fileNav('<script>function go(){ window.location.assign("/x"); }</script>').length, 1);
  assert.equal(fileNav('<script>var v = new URLSearchParams(location.search).get("entry");</script>').length, 1);
  assert.equal(fileNav('<a href="https://example.com/help.html">帮助</a>').length, 1);
  assert.equal(fileNav('<script>parent.postMessage({ type: "suria:navigate-page", pageCode: "C1" }, "*");</script>').length, 1);
  assert.equal(fileNav('<script>window.__SURIA_NAVIGATE__({ pageCode: "C1" });</script>').length, 1);
  assert.equal(fileNav('<button type="button" onclick="parent.postMessage({type:\'suria:navigate-page\',pageCode:\'C1\'},\'*\')">去</button>').length, 1);
  assert.equal(fileNav('<a href="https://persim.example/api/projects/p/review-pages/g/render?entry=detail">详情</a>').length, 1);
  // Mentions in comments and .html inside a query value are not navigation.
  assert.deepEqual(fileNav('<script>// 已移除 suria:navigate-page，改用 persim.nav\n/* __SURIA_NAVIGATE__ */ var x = 1;</script>'), []);
  assert.deepEqual(fileNav('<a href="/search?q=/guide.html">搜索</a>'), []);
  assert.deepEqual(fileNav('<a data-nav="view:detail">详情</a><a href="https://example.com/docs">文档</a><script>if (location.href === "x") {}</script>'), []);
});

it('the production image ships the kit files the seeder reads', async () => {
  const { readFileSync } = await import('node:fs');
  const dockerfile = readFileSync(new URL('../../../Dockerfile', import.meta.url), 'utf8');
  assert.match(dockerfile, /^COPY\b.*\bapps\/server\/assets \.\/apps\/server\/assets$/m);
});
