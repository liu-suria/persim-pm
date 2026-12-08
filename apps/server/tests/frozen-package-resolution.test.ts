import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { headMatchesFrozenVersion, resolveFrozenPackage } from '../src/modules/prototype-v2/frozen-identity.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { buildGuestCookieValue, GUEST_COOKIE_NAME, type GuestLinkRow } from '../src/modules/review-access/guest-session.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, headers = { cookie }) =>
  app.inject({ method, url, payload, headers });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body.slice(0, 400));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const REVIEW_HOST = 'review.frozen.example.com';
const assets = () => join(root, 'assets');
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const head = (id: string) =>
  (app.db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id=?').get(id) as { draft_package_id: string }).draft_package_id;
const indexHtml = (packageId: string) =>
  Buffer.from(app.db.prepare("SELECT b.bytes FROM page_package_files f JOIN content_blobs b ON b.hash=f.blob_hash WHERE f.package_id=? AND f.path='index.html'")
    .get(packageId)!.bytes as Uint8Array).toString('utf8');
const render = (query = '', headers: Record<string, string> = { cookie }) =>
  app.inject({ method: 'GET', url: base + '/review-pages/' + page + '/render' + query, headers });
/** What an earlier build may have written: a page item naming a package other than the one it froze. */
function recordPackage(snapId: string, packageId: string) {
  const row = app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snapId)!;
  const manifest = JSON.parse(String(row.manifest_json));
  manifest.pages.find((p: { id: string }) => p.id === page).packageId = packageId;
  app.db.prepare('UPDATE review_snapshots SET manifest_json=?, manifest_rev=manifest_rev+1 WHERE id=?').run(JSON.stringify(manifest), snapId);
}
async function guestCookie() {
  const link = await ok('POST', base + '/guest-links', { scopeType: 'requirement', scopeIds: [req], label: 'client' });
  const row = app.db.prepare('SELECT * FROM guest_links WHERE id=?').get(link.link.id) as unknown as GuestLinkRow;
  return GUEST_COOKIE_NAME + '=' + encodeURIComponent(buildGuestCookieValue(row));
}

const twoViews = (marker: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<div data-view-outlet></div>
<template data-view="default" data-default><main>${marker}-DEFAULT<button data-nav="view:receipt">go</button></main></template>
<template data-view="receipt"><main>${marker}-RECEIPT</main></template>
</body></html>`;

/** A version finalized before packages were recorded, whose head is the index-only package with the same HTML. */
async function compatibilityVersion(marker: string) {
  saveAtomicPage(app.db, page, twoViews(marker));
  await confirm('page_html', page);
  app.db.prepare("UPDATE milestones SET package_id = NULL WHERE entity_type='page_html' AND entity_id=?").run(page);
  return head(page);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'frozen-package-resolution-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-frozen-package' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', { name: 'Frozen', slug: 'frozen', publicDomain: 'https://' + REVIEW_HOST })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  await ok('PUT', '/api/drafts/requirement_prd/' + req, {
    content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision,
  });
  await confirm('requirement_prd', req);
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it('an old snapshot naming a draft package renders its frozen version, not the draft', async () => {
  saveAtomicPage(app.db, page, twoViews('FROZEN-A'));
  await confirm('page_html', page);
  const draftB = saveAtomicPage(app.db, page, twoViews('DRAFT-B')).packageId;
  const snap = (await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true })).snapshot;
  recordPackage(snap.id, draftB);

  for (const query of ['', '?entry=receipt']) {
    const res = await render(query);
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.match(res.body, /FROZEN-A/);
    assert.doesNotMatch(res.body, /DRAFT-B/);
  }
  assert.match((await render('?entry=receipt')).body, /"initialView":"receipt"/);
});

it('activating an old snapshot whose named package disagrees with its frozen files falls back to the frozen package', async () => {
  saveAtomicPage(app.db, page, twoViews('FROZEN-A'));
  await confirm('page_html', page);
  const draftB = saveAtomicPage(app.db, page, twoViews('DRAFT-B')).packageId;
  const snap = (await ok('POST', base + '/snapshots', { activate: false, acknowledgeUnconfirmed: true })).snapshot;
  recordPackage(snap.id, draftB);
  const before = app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snap.id)!.manifest_json;

  await ok('POST', base + '/snapshots/' + snap.id + '/activate', { acknowledgeUnconfirmed: true });
  const res = await render();
  assert.match(res.body, /FROZEN-A/);
  assert.doesNotMatch(res.body, /DRAFT-B/);
  assert.equal(app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snap.id)!.manifest_json, before,
    'the frozen manifest is not rewritten');
});

it('activating an old snapshot whose named package disagrees and no frozen package exists is refused', async () => {
  // The frozen version is a legacy page with no package; the draft is a v2 package.
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: '<main>FROZEN-A</main>' });
  await confirm('page_html', page);
  const draftB = saveAtomicPage(app.db, page, twoViews('DRAFT-B')).packageId;
  const snap = (await ok('POST', base + '/snapshots', { activate: false, acknowledgeUnconfirmed: true })).snapshot;
  recordPackage(snap.id, draftB);

  const refused = await send('POST', base + '/snapshots/' + snap.id + '/activate', { acknowledgeUnconfirmed: true });
  assert.equal(refused.statusCode, 409, refused.body);
  assert.match(refused.json().error, /页面包与冻结内容不一致/);
  assert.equal(app.db.prepare('SELECT status FROM review_snapshots WHERE id=?').get(snap.id)!.status, 'candidate');
});

it('an active old snapshot whose named package disagrees renders the frozen document when no package matches it', async () => {
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: '<main>FROZEN-A</main>' });
  await confirm('page_html', page);
  const draftB = saveAtomicPage(app.db, page, twoViews('DRAFT-B')).packageId;
  const snap = (await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true })).snapshot;
  recordPackage(snap.id, draftB);
  const res = await render();
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /FROZEN-A/);
  assert.doesNotMatch(res.body, /DRAFT-B/);
});

it('a compatibility version renders every view to finalized-only viewers, even after the head moved on', async () => {
  const frozen = await compatibilityVersion('FROZEN-A');
  const guest = await guestCookie();
  for (const [query, view] of [['', 'default'], ['?entry=receipt', 'receipt']] as const) {
    const res = await render(query, { cookie: guest, host: REVIEW_HOST });
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.match(res.body, /FROZEN-A/);
    assert.match(res.body, new RegExp(`"initialView":"${view}"`));
  }
  // A later unfinalized draft does not change what finalized-only viewers see.
  saveAtomicPage(app.db, page, twoViews('DRAFT-B'));
  assert.notEqual(head(page), frozen);
  const res = await render('?entry=receipt', { cookie: guest, host: REVIEW_HOST });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /FROZEN-A/);
  assert.doesNotMatch(res.body, /DRAFT-B/);
});

it('a compatibility version in an active snapshot renders every view', async () => {
  await compatibilityVersion('FROZEN-A');
  await ok('POST', base + '/snapshots', { activate: true });
  for (const [query, view] of [['', 'default'], ['?entry=receipt', 'receipt']] as const) {
    const res = await render(query);
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.match(res.body, /FROZEN-A/);
    assert.match(res.body, new RegExp(`"initialView":"${view}"`));
  }
});

it('resolveFrozenPackage: a recorded package, or the index-only package a NULL version matches', async () => {
  const frozen = await compatibilityVersion('FROZEN-A');
  const ms = app.db.prepare("SELECT package_id, content_hash FROM milestones WHERE entity_type='page_html' AND entity_id=?")
    .get(page) as { package_id: string | null; content_hash: string };
  assert.equal(resolveFrozenPackage(app.db, ms, page), frozen);
  assert.equal(resolveFrozenPackage(app.db, { package_id: 'pkg_recorded', content_hash: ms.content_hash }, page), 'pkg_recorded');
  assert.equal(resolveFrozenPackage(app.db, { package_id: null, content_hash: 'no-such-hash' }, page), null);
});

it('a NULL version whose frozen file list holds an extra legacy screen still matches the index-only head', async () => {
  saveAtomicPage(app.db, page, '<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body><main>SAME</main></body></html>');
  const html = indexHtml(head(page));
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, {
    content: html,
    entries: [{ file: 'index.html' }, { file: 'receipt.html', html: '<main>LEFTOVER</main>' }],
  });
  await confirm('page_html', page);
  const ms = app.db.prepare("SELECT package_id, content_hash, summary_json FROM milestones WHERE entity_type='page_html' AND entity_id=?")
    .get(page) as { package_id: string | null; content_hash: string; summary_json: string };
  assert.equal(ms.package_id, null);
  const listed = (JSON.parse(ms.summary_json).packageFiles as Array<{ path: string } | string>).map(f => typeof f === 'string' ? f : f.path);
  assert.ok(listed.some(p => p.endsWith('receipt.html')), 'the frozen file list holds the leftover screen: ' + listed.join(','));

  const migrated = saveAtomicPage(app.db, page, html).packageId;
  assert.equal(headMatchesFrozenVersion(app.db, ms, migrated), true);
  assert.equal(resolveFrozenPackage(app.db, ms, page), migrated);

  // The leftover screen is unreachable: finalized-only viewers get the package, never the legacy file.
  const guest = await guestCookie();
  for (const query of ['', '?entry=receipt.html']) {
    const res = await render(query, { cookie: guest, host: REVIEW_HOST });
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.match(res.body, /SAME/);
    assert.doesNotMatch(res.body, /LEFTOVER/);
  }

  // A main document that navigated to a screen file could not have become such a head: the gate refuses it.
  for (const ref of ['<a href="./receipt.html">r</a>', '<a href="receipt.html?x=1">r</a>']) {
    const prepared = prepareAtomicPage(app.db, {
      projectId: project, pageId: page, html: html.replace('<main>SAME</main>', `<main>SAME${ref}</main>`), endpointKind: 'desktop',
    });
    assert.equal(prepared.ok, false, ref + ' passes the gate');
    assert.ok(prepared.report.errors.some(e => e.ruleId === 'P2_NO_FILE_NAV'));
  }
});
