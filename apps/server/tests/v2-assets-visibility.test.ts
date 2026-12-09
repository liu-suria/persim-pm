import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';

const NOW = '2026-12-08T00:00:00.000Z';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>';

function pageHtml(title: string) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${title}</title></head>
<body>
  <div data-view-outlet></div>
  <template data-view="main" data-view-title="Main" data-default>
    <main><h1>${title}</h1><img src="./assets/logo.svg" alt="logo"></main>
  </template>
</body>
</html>`;
}

// Audit 2026-12-08 (P0 #5): package-local assets of a v2 page follow the page render rules —
// requirement scope from the review identity, and guests/customers only see confirmed packages.
it('v2 package assets respect review scope and only serve confirmed packages to guests', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());
  const db = app.db;
  db.exec(`
    INSERT INTO projects (id, slug, name, prototype_mode, prototype_epoch, created_at, updated_at)
    VALUES ('prj_a', 'assets-a', 'Assets', 'atomic', 1, '${NOW}', '${NOW}');
    INSERT INTO endpoints (id, project_id, code, name, kind, created_at) VALUES ('ep_m', 'prj_a', 'APP', 'App', 'mobile', '${NOW}');
    INSERT INTO requirements (id, project_id, endpoint_id, code, title, created_at, updated_at) VALUES
      ('req_1', 'prj_a', 'ep_m', 'R-001', 'One', '${NOW}', '${NOW}'),
      ('req_2', 'prj_a', 'ep_m', 'R-002', 'Two', '${NOW}', '${NOW}');
    INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at) VALUES
      ('pg_1', 'prj_a', 'req_1', 'ep_m', 'C-001', 'One', '${NOW}', '${NOW}'),
      ('pg_2', 'prj_a', 'req_2', 'ep_m', 'C-002', 'Two', '${NOW}', '${NOW}');
  `);
  const packages: Record<string, string> = {};
  for (const pageId of ['pg_1', 'pg_2']) {
    const prepared = prepareAtomicPage(db, {
      projectId: 'prj_a', pageId, html: pageHtml(pageId), endpointKind: 'mobile',
      assets: { 'assets/logo.svg': new TextEncoder().encode(SVG) },
    });
    assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
    packages[pageId] = commitAtomicPage(db, prepared, { projectId: 'prj_a', pageId, actor: 't', origin: 'editor' }).packageId;
  }
  const assetUrl = (pageId: string, pkg?: string) =>
    `/api/projects/prj_a/review-pages/${pageId}/v2/assets/logo.svg${pkg ? '?pkg=' + pkg : ''}`;

  // Internal viewer (auth off, no guest cookie) sees the working draft.
  assert.equal((await app.inject({ url: assetUrl('pg_1') })).statusCode, 200);

  // A guest link scoped to requirement 1.
  const link = await app.inject({
    method: 'POST', url: '/api/projects/prj_a/guest-links',
    payload: { scopeType: 'requirement', scopeIds: ['req_1'], label: 'client' },
  });
  assert.equal(link.statusCode, 201, link.body);
  const opened = await app.inject({ url: link.json().sharePath });
  const guest = ([] as string[]).concat(opened.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_guest='))!.split(';')[0]!;
  assert.ok(guest, 'guest cookie issued');
  const asGuest = (url: string) => app.inject({ url, headers: { cookie: guest } });

  // Unconfirmed draft: not served to the guest, neither implicitly nor by naming the package.
  assert.equal((await asGuest(assetUrl('pg_1'))).statusCode, 404);
  assert.equal((await asGuest(assetUrl('pg_1', packages.pg_1))).statusCode, 404);
  // Outside the link's requirement scope.
  assert.equal((await asGuest(assetUrl('pg_2'))).statusCode, 403);

  // Once confirmed as a milestone the guest gets the confirmed package's asset.
  db.prepare(`INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, package_id, confirmed_at)
    VALUES ('ms_1', 'prj_a', 'page_html', 'pg_1', 1, 'v1', '', 'h', ?, ?)`).run(packages.pg_1!, new Date().toISOString()); // finalized after its package exists
  const confirmed = await asGuest(assetUrl('pg_1'));
  assert.equal(confirmed.statusCode, 200);
  assert.match(confirmed.body, /<svg/);
  // Access depends on who asks, so no shared cache may keep it; only a package-pinned URL is immutable.
  assert.equal(confirmed.headers['cache-control'], 'private, no-cache');
  assert.match(String(confirmed.headers.vary), /Cookie/);
  const pinned = await asGuest(assetUrl('pg_1', packages.pg_1));
  assert.equal(pinned.statusCode, 200);
  assert.equal(pinned.headers['cache-control'], 'private, max-age=31536000, immutable');

  // A formal review serves only the pages its active snapshot publishes: a page added to the guest's
  // requirement after the release stays hidden, even once it has a confirmed package.
  // (The snapshot route cannot yet release v2 pages, so the release is written as data.)
  const item = (id: string, requirementId: string, code: string) =>
    ({ id, requirementId, endpointId: 'ep_m', code, title: code, confirmedVersion: 1, reviewStatus: 'ready', updatedAt: NOW });
  db.prepare(`INSERT INTO review_snapshots (id, project_id, version_label, status, manifest_json, created_at, activated_at)
    VALUES ('snap_1', 'prj_a', 'R1', 'active', ?, ?, ?)`).run(JSON.stringify({
    requirements: [item('req_1', 'req_1', 'R-001'), item('req_2', 'req_2', 'R-002')],
    pages: [item('pg_1', 'req_1', 'C-001'), item('pg_2', 'req_2', 'C-002')],
  }), NOW, NOW);
  db.prepare(`INSERT INTO pages (id, project_id, requirement_id, endpoint_id, code, title, created_at, updated_at)
    VALUES ('pg_3', 'prj_a', 'req_1', 'ep_m', 'C-003', 'Three', ?, ?)`).run(NOW, NOW);
  const later = prepareAtomicPage(db, { projectId: 'prj_a', pageId: 'pg_3', html: pageHtml('pg_3'), endpointKind: 'mobile',
    assets: { 'assets/logo.svg': new TextEncoder().encode(SVG) } });
  const laterPkg = commitAtomicPage(db, later, { projectId: 'prj_a', pageId: 'pg_3', actor: 't', origin: 'editor' }).packageId;
  db.prepare(`INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, package_id, confirmed_at)
    VALUES ('ms_3', 'prj_a', 'page_html', 'pg_3', 1, 'v1', '', 'h', ?, ?)`).run(laterPkg, NOW);
  assert.equal((await asGuest(assetUrl('pg_3'))).statusCode, 404);
  assert.equal((await asGuest(assetUrl('pg_1'))).statusCode, 200);

  // The standalone v2 render route was removed; pages render through the review render route.
  assert.equal((await app.inject({ url: '/api/projects/prj_a/review-pages/pg_1/v2/render' })).statusCode, 404);
});
