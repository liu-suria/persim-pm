import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';

/**
 * View attributes a package records but its HTML does not spell out (title, review-only, default) belong to the
 * page, not to one package: a copy edit and a revised copy rebuilt from that package keep them. And a bundle
 * view title is accepted exactly when a normal save would accept it.
 */
const html = (heading: string, longTitle = '') => `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>收银</title></head>
<body>
  <p class="notice">${heading}</p>
  <div data-view-outlet></div>
  <template data-view="home"${longTitle ? ` data-view-title="${longTitle}"` : ''}><main><h1>首页</h1></main></template>
  <template data-view="receipt"><main><p>小票</p></main></template>
</body>
</html>`;

async function fixture(t: TestContext) {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false, logger: false });
  t.after(() => app.close());
  async function post(url: string, payload: Record<string, unknown>) {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await post('/api/projects', { name: '视图属性', slug: 'view-attrs' })).id as string;
  await post('/api/projects/' + project + '/endpoints', { name: 'Web', code: 'admin', kind: 'desktop', codePrefix: 'A' });
  const req = (await post('/api/projects/' + project + '/requirements', { title: '需求' })).id as string;
  const page = (await post('/api/requirements/' + req + '/pages', { title: '收银页' })).id as string;
  function commit(content: string) {
    const prepared = prepareAtomicPage(app.db, { projectId: project, pageId: page, html: content, endpointKind: 'desktop' });
    assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
    commitAtomicPage(app.db, prepared, { projectId: project, pageId: page, actor: 'test', origin: 'editor' });
  }
  async function exportBundle() {
    const r = await app.inject({ method: 'GET', url: `/api/projects/${project}/export/portable` });
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  }
  const importBundle = (bundle: unknown) => app.inject({ method: 'POST', url: '/api/projects/import-portable', payload: { bundle } });
  function views(pageId: string) {
    const head = readHead(app.db, pageId)!;
    return Object.fromEntries(
      (
        app.db
          .prepare('SELECT view_key, title, is_default, review_only FROM page_views WHERE package_id = ? ORDER BY sort_order')
          .all(head.draft_package_id) as Array<{ view_key: string; title: string; is_default: number; review_only: number }>
      ).map((v) => [v.view_key, { title: v.title, isDefault: v.is_default, reviewOnly: v.review_only }])
    );
  }
  const pageIn = (projectId: string) =>
    app.db.prepare("SELECT id, requirement_id FROM pages WHERE project_id = ? AND title = '收银页'").get(projectId) as {
      id: string;
      requirement_id: string;
    };
  return { app, project, page, commit, exportBundle, importBundle, views, pageIn };
}

test('6: an imported page keeps default and review-only views through a copy edit and a revised copy', async (t) => {
  const f = await fixture(t);
  f.commit(html('旧标题'));
  const bundle = await f.exportBundle();
  const content = bundle.pageContents.find((c: { pageId: string }) => c.pageId === f.page);
  for (const v of content.views) {
    if (v.viewKey === 'home') Object.assign(v, { title: '首页（评审）', reviewOnly: true, isDefault: false });
    if (v.viewKey === 'receipt') Object.assign(v, { title: '小票', reviewOnly: false, isDefault: true });
  }
  const res = await f.importBundle(bundle);
  assert.equal(res.statusCode, 201, res.body);
  const imported = f.pageIn(res.json().projectId);
  const expected = {
    home: { title: '首页（评审）', isDefault: 0, reviewOnly: 1 },
    receipt: { title: '小票', isDefault: 1, reviewOnly: 0 },
  };
  assert.deepEqual(f.views(imported.id), expected, 'import keeps the bundle attributes');

  // A copy edit replaces the page's HTML and rebuilds its package from the current one.
  const route = '/api/ai-governance/pages/' + imported.id;
  const copyBundle = (await f.app.inject({ url: route + '/copy-bundle' })).json();
  const edited = await f.app.inject({
    method: 'POST',
    url: route + '/apply-copy',
    payload: { expectedRevision: copyBundle.revision, replacements: [{ from: '旧标题', to: '新标题' }] },
  });
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal(readHead(f.app.db, imported.id)!.revision, 2, 'the edit made a new revision');
  assert.deepEqual(f.views(imported.id), expected, 'a copy edit keeps the attributes');

  // A revised copy of that page starts from its package.
  const cloned = await f.app.inject({
    method: 'POST',
    url: '/api/requirements/' + imported.requirement_id + '/pages/clone',
    payload: { sourcePageId: imported.id },
  });
  assert.equal(cloned.statusCode, 201, cloned.body);
  assert.deepEqual(f.views(cloned.json().page.id), expected, 'a revised copy keeps the attributes');
});

test('6: import accepts every view title a normal save accepts', async (t) => {
  const f = await fixture(t);
  const longTitle = '很长的视图标题'.repeat(60); // 420 characters
  f.commit(html('标题', longTitle));
  const saved = f.views(f.page).home.title;
  const bundle = await f.exportBundle();
  const res = await f.importBundle(bundle);
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(f.views(f.pageIn(res.json().projectId).id).home.title, saved, 'the saved title round-trips');

  // A blank title is what a save turns into the view key; import treats it the same way.
  const content = bundle.pageContents.find((c: { pageId: string }) => c.pageId === f.page);
  content.views.find((v: { viewKey: string }) => v.viewKey === 'home').title = '   ';
  const blank = await f.importBundle(bundle);
  assert.equal(blank.statusCode, 201, blank.body);
  assert.equal(f.views(f.pageIn(blank.json().projectId).id).home.title, 'home');
});
