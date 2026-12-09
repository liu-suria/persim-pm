import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { baselineFinalizeLegacyVersions } from '../src/modules/drafts/baseline-finalize.js';
import { isReleasedPagePackage, resolvePagePackage } from '../src/modules/prototype-v2/page-source.js';

/**
 * Pages have one source: a sealed v2 package. Finalize records it, a release freezes it, render and assets
 * serve from it; a version or release without one is a read-only record that is never rendered or activated.
 */
let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, payload, headers: { cookie } });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body.slice(0, 400));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const render = (query = '') => send('GET', base + '/review-pages/' + page + '/render' + query);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>');
const html = (marker: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<div data-view-outlet></div>
<template data-view="default" data-default><main>${marker}-DEFAULT<img src="./assets/t.svg" alt="t"><button data-nav="view:receipt">go</button></main></template>
<template data-view="receipt"><main>${marker}-RECEIPT</main></template>
</body></html>`;
const latestPageMilestone = () =>
  app.db.prepare("SELECT id, version, package_id FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1")
    .get(page) as { id: string; version: number; package_id: string | null };

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'v2-single-source-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-single-source' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', { name: 'Single', slug: 'single' })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  await ok('PUT', '/api/drafts/requirement_prd/' + req, {
    content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision,
  });
  await confirm('requirement_prd', req);
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it('finalizing records the head package; an unchanged head reuses the version, a new package makes a new one', async () => {
  const packageA = saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } }).packageId;
  await confirm('page_html', page);
  const first = latestPageMilestone();
  assert.equal(first.package_id, packageA);

  const again = await confirm('page_html', page);
  assert.equal(again.reused, true);
  assert.equal(latestPageMilestone().id, first.id);

  const packageB = saveAtomicPage(app.db, page, html('B'), { assets: { 'assets/t.svg': svg } }).packageId;
  await confirm('page_html', page);
  assert.deepEqual([latestPageMilestone().version, latestPageMilestone().package_id], [first.version + 1, packageB]);
});

it('a page without a prototype cannot be finalized', async () => {
  const res = await send('POST', '/api/milestones', { entityType: 'page_html', entityId: page });
  assert.equal(res.statusCode, 409, res.body);
});

it('a release freezes each page package and renders its views by view key only', async () => {
  const packageA = saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } }).packageId;
  await confirm('page_html', page);
  const snap = (await ok('POST', base + '/snapshots', { activate: true })).snapshot;
  const manifest = JSON.parse(String(app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snap.id)!.manifest_json));
  const item = manifest.pages.find((p: { id: string }) => p.id === page);
  assert.equal(item.packageId, packageA);
  assert.deepEqual(item.entries.map((e: { file: string }) => e.file).sort(), ['default', 'receipt']);

  saveAtomicPage(app.db, page, html('LATER'), { assets: { 'assets/t.svg': svg } });
  for (const [query, marker] of [['', 'A-DEFAULT'], ['?entry=receipt', 'A-RECEIPT']] as const) {
    const res = await render(query);
    assert.equal(res.statusCode, 200, query + ' ' + res.body.slice(0, 200));
    assert.match(res.body, new RegExp(marker));
  }
  assert.equal((await render('?entry=index.html')).statusCode, 404, 'an old entry file name is not a view');
  assert.equal((await render('?entry=nope')).statusCode, 404);
});

// A page that is only its index.html, as the baseline accepts it.
const plain = (marker: string) => html(marker).replace('<img src="./assets/t.svg" alt="t">', '');

it('a version finalized before packages is never rendered, held back from release, and baselined silently', async () => {
  saveAtomicPage(app.db, page, plain('A'));
  await confirm('page_html', page);
  // What production holds for versions finalized before packages were recorded.
  const legacy = latestPageMilestone();
  app.db.prepare('UPDATE milestones SET package_id = NULL WHERE id = ?').run(legacy.id);
  const before = app.db.prepare('SELECT code, review_status FROM pages WHERE id=?').get(page) as { code: string; review_status: string };
  const logsBefore = Number(app.db.prepare('SELECT COUNT(*) AS n FROM project_release_logs WHERE project_id=?').get(project)!.n);

  const source = resolvePagePackage(app.db, { projectId: project, pageId: page, draftsAllowed: false });
  assert.equal(source.ok, false);
  assert.equal(!source.ok && source.status, 410);

  const publish = await send('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  assert.equal(publish.statusCode, 409, publish.body);
  assert.equal(publish.json().code, 'milestone_unavailable');

  const dry = baselineFinalizeLegacyVersions(app.db, { projectId: project, dryRun: true });
  assert.deepEqual(dry.baselined.map(b => b.pageId), [page]);
  assert.equal(latestPageMilestone().id, legacy.id, 'a dry run writes nothing');

  const report = baselineFinalizeLegacyVersions(app.db, { projectId: project });
  assert.deepEqual(report.baselined, [{ pageId: page, code: before.code, version: legacy.version + 1 }]);
  assert.ok(latestPageMilestone().package_id);
  const after = app.db.prepare('SELECT code, review_status FROM pages WHERE id=?').get(page) as { code: string; review_status: string };
  assert.deepEqual(after, before, 'page code and status are untouched');
  assert.equal(Number(app.db.prepare('SELECT COUNT(*) AS n FROM project_release_logs WHERE project_id=?').get(project)!.n), logsBefore);
  assert.deepEqual(baselineFinalizeLegacyVersions(app.db, { projectId: project }).baselined, [], 'idempotent');

  await ok('POST', base + '/snapshots', { activate: true });
  assert.match((await render()).body, /A-DEFAULT/);
});

it('a baseline skips a page whose head moved on since its last finalized version', async () => {
  saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } });
  await confirm('page_html', page);
  app.db.prepare('UPDATE milestones SET package_id = NULL WHERE id = ?').run(latestPageMilestone().id);
  saveAtomicPage(app.db, page, html('B'), { assets: { 'assets/t.svg': svg } });
  const report = baselineFinalizeLegacyVersions(app.db, { projectId: project });
  assert.deepEqual(report.baselined, []);
  assert.deepEqual(report.skipped.map(s => s.reason), ['draft_changed']);
});

it('a baseline skips a page whose package carries files the old version cannot be compared with', async () => {
  saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } });
  await confirm('page_html', page);
  app.db.prepare('UPDATE milestones SET package_id = NULL WHERE id = ?').run(latestPageMilestone().id);
  for (const dryRun of [true, false]) {
    const report = baselineFinalizeLegacyVersions(app.db, { projectId: project, dryRun });
    assert.deepEqual(report.baselined, []);
    assert.deepEqual(report.skipped.map(s => s.reason), ['has_assets']);
  }
});

it('a release whose pages carry no package is an archive: it cannot be activated again', async () => {
  saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } });
  await confirm('page_html', page);
  const snap = (await ok('POST', base + '/snapshots', { activate: false })).snapshot;
  const row = app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snap.id)!;
  const manifest = JSON.parse(String(row.manifest_json));
  for (const p of manifest.pages) delete p.packageId;
  app.db.prepare('UPDATE review_snapshots SET manifest_json=? WHERE id=?').run(JSON.stringify(manifest), snap.id);

  const res = await send('POST', base + '/snapshots/' + snap.id + '/activate', {});
  assert.equal(res.statusCode, 409, res.body);
});

it('package assets are served from the package the reader sees, or a sealed package of the page they name', async () => {
  const packageA = saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } }).packageId;
  await confirm('page_html', page);
  saveAtomicPage(app.db, page, html('B'));
  const asset = (query = '') => send('GET', base + '/review-pages/' + page + '/v2/assets/t.svg' + query);
  assert.equal((await asset()).statusCode, 404, 'the owner sees the head, which no longer carries the image');
  const pinned = await asset('?pkg=' + packageA);
  assert.equal(pinned.statusCode, 200, pinned.body.slice(0, 200));
  assert.equal(pinned.rawPayload.toString(), svg.toString());
  assert.equal((await asset('?pkg=pkg_unknown')).statusCode, 404);
});

it('deleting an old snapshot keeps a version manual written against it, without the snapshot link', async () => {
  saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': svg } });
  await confirm('page_html', page);
  const first = (await ok('POST', base + '/snapshots', { activate: true })).snapshot;
  await ok('POST', base + '/snapshots', { activate: true });
  app.db.prepare("INSERT INTO project_versions (id, project_id, code, title, created_at, updated_at) VALUES ('ver', ?, 'V1', 'V1', 't', 't')").run(project);
  app.db.prepare(`INSERT INTO version_manuals (id, project_id, version_id, snapshot_id, title, markdown_body, created_at, updated_at)
    VALUES ('man', ?, 'ver', ?, 'Manual', 'body', 't', 't')`).run(project, first.id);
  await ok('DELETE', base + '/snapshots/' + first.id);
  assert.deepEqual({ ...app.db.prepare("SELECT title, markdown_body, snapshot_id FROM version_manuals WHERE id='man'").get() },
    { title: 'Manual', markdown_body: 'body', snapshot_id: null });
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM review_snapshot_files WHERE snapshot_id = ?').get(first.id)?.n, 0);
});

it('a requirement or page a review release still contains cannot be purged', async () => {
  await ok('PUT', '/api/drafts/requirement_prd/' + req, { content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision });
  await confirm('requirement_prd', req);
  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  await ok('DELETE', '/api/requirements/' + req);
  const purge = await send('DELETE', '/api/requirements/' + req + '/purge');
  assert.equal(purge.statusCode, 409, purge.body);
  assert.equal(purge.json().code, 'in_release');
  assert.ok(app.db.prepare("SELECT 1 FROM milestones WHERE entity_type='requirement_prd' AND entity_id=?").get(req));
});

it('a baseline skips a page whose head package was made after that version was finalized', async () => {
  saveAtomicPage(app.db, page, plain('A'));
  await confirm('page_html', page);
  const legacy = latestPageMilestone();
  app.db.prepare("UPDATE milestones SET package_id = NULL, confirmed_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(legacy.id);
  for (const dryRun of [true, false]) {
    const report = baselineFinalizeLegacyVersions(app.db, { projectId: project, dryRun });
    assert.deepEqual(report.baselined, []);
    assert.deepEqual(report.skipped.map(s => s.reason), ['draft_changed']);
  }
  assert.equal(latestPageMilestone().id, legacy.id);
});

it('a release page shows only the package its own finalized version froze, and that link cannot be repointed', async () => {
  const packageA = saveAtomicPage(app.db, page, plain('A')).packageId;
  await confirm('page_html', page);
  const packageB = saveAtomicPage(app.db, page, plain('B')).packageId;
  await confirm('page_html', page);
  const v1 = { id: page, confirmedVersion: 1 };
  assert.equal(isReleasedPagePackage(app.db, project, { ...v1, packageId: packageA }), true);
  assert.equal(isReleasedPagePackage(app.db, project, { ...v1, packageId: packageB }), false, 'a later version is not v1');
  assert.equal(isReleasedPagePackage(app.db, project, { ...v1, packageId: null }), false);
  assert.throws(() => app.db.prepare("UPDATE milestones SET package_id = ? WHERE entity_type='page_html' AND entity_id = ? AND version = 1")
    .run(packageB, page), /milestone package is frozen/);
});

it('publishing refuses a shared asset referenced from a package file that the release does not pin', async () => {
  const sprite = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="persim:shared/brand/logo.png"/></svg>');
  saveAtomicPage(app.db, page, html('A'), { assets: { 'assets/t.svg': sprite } });
  await confirm('page_html', page);
  const publish = await send('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  assert.equal(publish.statusCode, 409, publish.body);
  assert.match(publish.body, /brand\/logo\.png/);
});
