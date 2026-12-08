import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, payload, headers: { cookie } });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body.slice(0, 400));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const assets = () => join(root, 'assets');
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const milestones = (id: string) =>
  app.db.prepare("SELECT version, package_id FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version")
    .all(id) as Array<{ version: number; package_id: string | null }>;
const head = (id: string) =>
  app.db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id=?').get(id) as { draft_package_id: string } | undefined;
const pageReasons = async () =>
  ((await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string }>)
    .filter(item => item.id === page).map(item => item.reason);

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'release-frozen-identity-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-frozen-identity' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', { name: 'Frozen', slug: 'frozen' })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  await ok('PUT', '/api/drafts/requirement_prd/' + req, {
    content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision,
  });
  await confirm('requirement_prd', req);
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it('an excluded v2 draft never enters a release whose frozen milestone has no package', async () => {
  // A: an old legacy milestone, frozen before packages were recorded on milestones.
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: '<main>FROZEN-A</main>' });
  await confirm('page_html', page);
  assert.deepEqual(milestones(page).map(m => m.package_id), [null]);
  // B: a later v2 draft that was never finalized.
  saveAtomicPage(app.db, page, '<main>DRAFT-B</main>');
  assert.deepEqual(await pageReasons(), ['draft_changed']);

  const snap = (await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true })).snapshot;
  const manifest = JSON.parse(String(app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snap.id)!.manifest_json));
  const item = manifest.pages.find((p: { id: string }) => p.id === page);
  assert.notEqual(item.packageId, head(page)!.draft_package_id, 'the excluded head package is not the release source');
  const html = await ok('GET', base + '/review-pages/' + page + '/render');
  assert.match(html, /FROZEN-A/);
  assert.doesNotMatch(html, /DRAFT-B/);
});

it('a release without a frozen package does not render a later package that only shares its HTML', async () => {
  const html = '<main><img src="assets/logo.svg" alt="logo">FROZEN-A</main>';
  const svg = (fill: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="${fill}"/></svg>`);
  // A v2 page finalized before milestones recorded their package: the milestone holds the HTML only.
  saveAtomicPage(app.db, page, html, { assets: { 'assets/logo.svg': svg('red') } });
  await confirm('page_html', page);
  app.db.prepare("UPDATE milestones SET package_id = NULL WHERE entity_type='page_html' AND entity_id=?").run(page);
  // A later draft keeps the same index.html and changes only the asset.
  saveAtomicPage(app.db, page, html, { assets: { 'assets/logo.svg': svg('blue') } });
  assert.deepEqual(await pageReasons(), ['draft_changed']);
  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  const rendered = await ok('GET', base + '/review-pages/' + page + '/render');
  // The draft package (blue asset) shares the HTML but was never frozen: the frozen HTML renders instead.
  assert.match(rendered, /FROZEN-A/);
  assert.doesNotMatch(rendered, /data-persim-runtime/, 'not rendered from a v2 package');
});

it('finalizing after only a package asset changed creates a new version', async () => {
  const html = '<main><img src="assets/logo.svg" alt="logo"></main>';
  const svg = (fill: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="${fill}"/></svg>`);
  saveAtomicPage(app.db, page, html, { assets: { 'assets/logo.svg': svg('red') } });
  const first = await confirm('page_html', page);
  assert.equal(first.version, 1);
  const firstPackage = head(page)!.draft_package_id;
  assert.deepEqual(await pageReasons(), []);

  const saved = saveAtomicPage(app.db, page, html, { assets: { 'assets/logo.svg': svg('blue') } });
  assert.equal(saved.unchanged, false);
  assert.deepEqual(await pageReasons(), ['draft_changed']);
  const second = await confirm('page_html', page);
  assert.equal(second.version, 2);
  assert.ok(!second.reused, 'a changed package is not reused');
  assert.deepEqual(milestones(page).map(m => m.package_id), [firstPackage, saved.packageId]);
  assert.deepEqual(await pageReasons(), []);
  // Unchanged package: finalizing again reuses the version.
  const third = await confirm('page_html', page);
  assert.equal(third.version, 2);
  assert.equal(third.reused, true);
});

for (const route of ['refreeze-changed', 'confirm-pending'] as const) {
  it(`${route} turns a legacy page that still has a legacy draft into a v2 head before freezing`, async () => {
    writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: '<main>LEGACY-A</main>' });
    await confirm('page_html', page);
    writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: '<main>LEGACY-C</main>' });
    assert.deepEqual(await pageReasons(), ['draft_changed']);

    await ok('POST', base + '/review-snapshots/' + route, route === 'confirm-pending' ? { scope: 'changed' } : {});
    const h = head(page);
    assert.ok(h, 'the page now has a v2 head');
    const latest = milestones(page).at(-1)!;
    assert.equal(latest.version, 2);
    assert.equal(latest.package_id, h.draft_package_id);
    assert.deepEqual(await pageReasons(), []);
    assert.match(JSON.stringify(await ok('GET', '/api/drafts/page_html/' + page)), /LEGACY-C/);
  });
}

it('confirm-pending rolls back an item whose freeze fails after its head was created', async () => {
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: '<main>LEGACY-A</main>' });
  await confirm('page_html', page);
  // An older milestone without a recorded package, no draft left; a leftover screen on disk cannot be frozen.
  app.db.prepare("DELETE FROM working_drafts WHERE entity_type='page_html' AND entity_id=?").run(page);
  const ms = app.db.prepare("SELECT id FROM milestones WHERE entity_type='page_html' AND entity_id=?").get(page)!;
  app.db.prepare('DELETE FROM milestone_asset_files WHERE milestone_id=?').run(String(ms.id));
  app.db.prepare('DELETE FROM milestone_page_packages WHERE milestone_id=?').run(String(ms.id));
  const folder = join(assets(), 'frozen', 'pages', page);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'broken.html'), '<img src="../../work-order-attachments/x.png">');
  assert.deepEqual(await pageReasons(), ['package_unavailable']);
  const before = milestones(page);

  const result = await ok('POST', base + '/review-snapshots/confirm-pending', { scope: 'all' });
  assert.equal(result.skippedCount, 1);
  assert.equal(head(page), undefined, 'the skipped item leaves no head behind');
  assert.deepEqual(milestones(page), before, 'the skipped item leaves no milestone behind');
});

it('a legacy version without a package still matches a head that is only the same HTML, but not one with assets', async () => {
  // The production migration case: every page was finalized as legacy HTML, then converted to an
  // index-only v2 head with the same bytes. That is not an unfinalized change, and finalizing reuses it.
  // The gate normalizes HTML; migrated production pages already hold the normalized bytes.
  saveAtomicPage(app.db, page, '<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><main>SAME</main></body></html>');
  const html = Buffer.from(app.db.prepare("SELECT b.bytes FROM page_package_files f JOIN content_blobs b ON b.hash=f.blob_hash WHERE f.package_id=? AND f.path='index.html'")
    .get(head(page)!.draft_package_id)!.bytes as Uint8Array).toString('utf8');
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: html });
  await confirm('page_html', page);
  saveAtomicPage(app.db, page, html);
    assert.deepEqual(milestones(page).map(m => m.package_id), [null]);
  assert.deepEqual(await pageReasons(), []);
  const reused = await confirm('page_html', page);
  assert.equal(reused.reused, true);
  assert.deepEqual(milestones(page).map(m => m.package_id), [null], 'the frozen version is never re-pointed');
  // Same HTML plus a package asset is a different package: an unfinalized change, and a new version.
  saveAtomicPage(app.db, page, html.replace('<main>SAME</main>', '<main>SAME</main><img src="./assets/a.png" alt="">'), {
    assets: { 'assets/a.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) },
  });
  assert.deepEqual(await pageReasons(), ['draft_changed']);
  assert.notEqual((await confirm('page_html', page)).reused, true);
  assert.deepEqual(milestones(page).map(m => [m.version, m.package_id]), [[1, null], [2, head(page)!.draft_package_id]]);
});
