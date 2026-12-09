import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { resolveSnapshotPackage } from '../src/modules/review/snapshot-package.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, headers = { cookie }) =>
  app.inject({ method, url, payload, headers });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body.slice(0, 400));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const render = (query = '') => send('GET', base + '/review-pages/' + page + '/render' + query);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect fill="red" width="1" height="1"/></svg>');

const withImage = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<div data-view-outlet></div>
<template data-view="default" data-default><main>FROZEN-A-DEFAULT<img src="./assets/t.svg" alt="t"><button data-nav="view:receipt">go</button></main></template>
<template data-view="receipt"><main>FROZEN-A-RECEIPT</main></template>
</body></html>`;

type PageRef = { id: string; packageId?: string | null; confirmedVersion?: number | null };
function manifestPage(snapId: string) {
  const row = app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snapId)!;
  return (JSON.parse(String(row.manifest_json)).pages as PageRef[]).find(p => p.id === page)!;
}
const frozenMain = (snapId: string) =>
  Buffer.from(app.db.prepare('SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash WHERE f.snapshot_id=? AND f.path=?')
    .get(snapId, 'documents/pages/' + page)!.bytes as Uint8Array).toString();

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'snapshot-frozen-package-trust-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-frozen-trust' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', { name: 'Trust', slug: 'trust' })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  await ok('PUT', '/api/drafts/requirement_prd/' + req, {
    content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision,
  });
  await confirm('requirement_prd', req);
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it('a finalized v2 package with an asset activates and renders every view of that package', async () => {
  const packageA = saveAtomicPage(app.db, page, withImage, { assets: { 'assets/t.svg': svg } }).packageId;
  await confirm('page_html', page);
  const snap = (await ok('POST', base + '/snapshots', { activate: false })).snapshot;
  assert.equal(manifestPage(snap.id).packageId, packageA);

  const activated = await send('POST', base + '/snapshots/' + snap.id + '/activate', {});
  assert.ok(activated.statusCode < 300, activated.body);
  for (const [query, marker] of [['', 'FROZEN-A-DEFAULT'], ['?entry=receipt', 'FROZEN-A-RECEIPT']] as const) {
    const res = await render(query);
    assert.equal(res.statusCode, 200, query + ' ' + res.body.slice(0, 200));
    assert.match(res.body, new RegExp(marker));
    assert.match(res.body, /"initialView"/, 'rendered from the v2 package');
  }
});

it('a directly published v2 snapshot with an asset renders every view', async () => {
  saveAtomicPage(app.db, page, withImage, { assets: { 'assets/t.svg': svg } });
  await confirm('page_html', page);
  await ok('POST', base + '/snapshots', { activate: true });
  for (const [query, view] of [['', 'default'], ['?entry=receipt', 'receipt']] as const) {
    const res = await render(query);
    assert.equal(res.statusCode, 200, query + ' ' + res.body.slice(0, 200));
    assert.match(res.body, new RegExp(`"initialView":"${view}"`));
  }
});

it('a later draft with the same HTML and the asset removed is never chosen for the snapshot', async () => {
  const packageA = saveAtomicPage(app.db, page, withImage, { assets: { 'assets/t.svg': svg } }).packageId;
  await confirm('page_html', page);
  const snap = (await ok('POST', base + '/snapshots', { activate: false })).snapshot;
  const draftB = saveAtomicPage(app.db, page, withImage).packageId;
  assert.notEqual(draftB, packageA);
  const mainHtml = frozenMain(snap.id);
  const item = manifestPage(snap.id);
  const resolve = (pageRef: PageRef) =>
    resolveSnapshotPackage(app.db, { projectId: project, snapshotId: snap.id, page: pageRef, mainHtml }).packageId;

  assert.equal(resolve(item), packageA, 'the recorded package of the confirmed version');
  assert.equal(resolve({ ...item, packageId: null }), packageA, "no recorded package: the confirmed version's package");
  assert.equal(resolve({ ...item, packageId: draftB }), packageA, "a draft named by an earlier build: the confirmed version's package");
  assert.equal(resolve({ id: page, packageId: draftB, confirmedVersion: null }), null, 'no version: never a draft');
  assert.equal(resolve({ id: page, packageId: null, confirmedVersion: null }), null, 'no version, no package: never a draft');

  await ok('POST', base + '/snapshots/' + snap.id + '/activate', { acknowledgeUnconfirmed: true });
  const res = await render();
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /FROZEN-A-DEFAULT/);
  assert.doesNotMatch(res.body, new RegExp(draftB));
});
