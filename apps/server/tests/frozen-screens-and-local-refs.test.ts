import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { headMatchesFrozenVersion, resolveFrozenPackage } from '../src/modules/prototype-v2/frozen-identity.js';
import { localAssetReferences } from '../src/modules/prototype-v2/gate.js';
import { createPackage, sealPackage } from '../src/modules/prototype-v2/package-store.js';
import { createSharedAsset, publishSharedAsset } from '../src/modules/prototype-v2/shared-assets.js';
import { buildGuestCookieValue, GUEST_COOKIE_NAME, type GuestLinkRow } from '../src/modules/review-access/guest-session.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, headers: Record<string, string> = { cookie }) =>
  app.inject({ method, url, payload, headers });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body.slice(0, 400));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const REVIEW_HOST = 'review.screens.example.com';
const assets = () => join(root, 'assets');
const pageFolder = () => join(assets(), 'screens', 'pages', page);
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const head = (id: string) =>
  (app.db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id=?').get(id) as { draft_package_id: string }).draft_package_id;
const latestVersion = () =>
  app.db.prepare("SELECT id, package_id, content_hash FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1")
    .get(page) as { id: string; package_id: string | null; content_hash: string };
const render = (query = '', headers: Record<string, string> = { cookie }) =>
  app.inject({ method: 'GET', url: base + '/review-pages/' + page + '/render' + query, headers });
const pageReasons = async () =>
  ((await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string }>)
    .filter(item => item.id === page).map(item => item.reason);
async function guestCookie() {
  const link = await ok('POST', base + '/guest-links', { scopeType: 'requirement', scopeIds: [req], label: 'client' });
  const row = app.db.prepare('SELECT * FROM guest_links WHERE id=?').get(link.link.id) as unknown as GuestLinkRow;
  return { cookie: GUEST_COOKIE_NAME + '=' + encodeURIComponent(buildGuestCookieValue(row)), host: REVIEW_HOST };
}
const doc = (body: string, head = '') =>
  `<!doctype html><html><head><meta charset="utf-8"><title>t</title>${head}</head><body>${body}</body></html>`;

const entryFile = () => String(app.db.prepare('SELECT entry_file FROM pages WHERE id=?').get(page)!.entry_file || 'index.html');
/** The body of a rendered document, kept short for assertion messages. */
const bodyOf = (html: string) => /<main>[\s\S]*?<\/main>/.exec(html)?.[0] ?? html.slice(-300);
/** A legacy page with a second screen, finalized before packages were recorded. */
async function legacyTwoScreens() {
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  const home = doc('<main>HOME-SCREEN</main>');
  const second = doc('<main>SECOND-FROZEN</main>');
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, {
    content: home,
    entries: [{ file: entryFile() }, { file: 'second.html', html: second }],
  });
  await confirm('page_html', page);
  assert.equal(latestVersion().package_id, null);
  return { home, second };
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'frozen-screens-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-frozen-screens' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', { name: 'Screens', slug: 'screens', publicDomain: 'https://' + REVIEW_HOST })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  await ok('PUT', '/api/drafts/requirement_prd/' + req, {
    content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision,
  });
  await confirm('requirement_prd', req);
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it('a migration archive package never stands in for a frozen version or snapshot screen', async () => {
  const { home, second } = await legacyTwoScreens();
  const archive = (files: Record<string, string>) => {
    const id = createPackage(app.db, {
      projectId: project, pageId: page, formatVersion: 1, defaultView: 'default', manifestJson: '{}',
      compilerVersion: 'test', rulesVersion: 'test', origin: 'legacy_archive', createdBy: 'test',
      files: Object.entries(files).map(([path, html]) => ({ path, bytes: Buffer.from(html) })),
    });
    sealPackage(app.db, id);
    return id;
  };
  archive({ 'index.html': home, 'second.html': second });
  const indexOnlyArchive = archive({ 'index.html': home });
  saveAtomicPage(app.db, page, doc('<main>V2-DRAFT</main>'));

  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  const res = await render('?entry=second.html');
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  assert.match(bodyOf(res.body), /SECOND-FROZEN/);
  assert.doesNotMatch(bodyOf(res.body), /HOME-SCREEN/);
  assert.match((await render()).body, /HOME-SCREEN/);

  const version = latestVersion();
  assert.equal(headMatchesFrozenVersion(app.db, version, indexOnlyArchive), false, 'an archive is not a v2 package');
  assert.equal(resolveFrozenPackage(app.db, version, page), null);
});

it('finalized-only viewers see the frozen bytes of a second screen, never the disk', async () => {
  await legacyTwoScreens();
  saveAtomicPage(app.db, page, doc('<main>V2-DRAFT</main>'));
  const guest = await guestCookie();
  const frozen = async () => {
    const res = await render('?entry=second.html', guest);
    assert.equal(res.statusCode, 200, res.body.slice(0, 200));
    assert.match(bodyOf(res.body), /SECOND-FROZEN/);
    assert.doesNotMatch(bodyOf(res.body), /SECOND-NEWER|V2-DRAFT/);
  };
  await frozen();
  writeFileSync(join(pageFolder(), 'second.html'), doc('<main>SECOND-NEWER</main>'));
  await frozen();
  unlinkSync(join(pageFolder(), 'second.html'));
  await frozen();
  // A screen the version did not freeze is not served from disk either.
  writeFileSync(join(pageFolder(), 'third.html'), doc('<main>THIRD-UNFROZEN</main>'));
  const unfrozen = await render('?entry=third.html', guest);
  assert.equal(unfrozen.statusCode, 404);
  assert.doesNotMatch(unfrozen.body, /THIRD-UNFROZEN/);
});

it('finalized-only viewers of a legacy page without a v2 head see frozen screen bytes too', async () => {
  await legacyTwoScreens();
  const guest = await guestCookie();
  writeFileSync(join(pageFolder(), 'second.html'), doc('<main>SECOND-NEWER</main>'));
  const res = await render('?entry=second.html', guest);
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  assert.match(bodyOf(res.body), /SECOND-FROZEN/);
  assert.doesNotMatch(bodyOf(res.body), /SECOND-NEWER/);
});

it('a NULL version whose main document links a frozen local resource does not match an index-only head', async () => {
  // The frozen main document is exactly what the v2 gate stores, so only the local resource tells them apart.
  saveAtomicPage(app.db, page, doc('<main>MANUAL<a href="./assets/manual.pdf" download>manual</a></main>'));
  const html = Buffer.from(app.db.prepare("SELECT b.bytes FROM page_package_files f JOIN content_blobs b ON b.hash=f.blob_hash WHERE f.package_id=? AND f.path='index.html'")
    .get(head(page))!.bytes as Uint8Array).toString('utf8');
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, {
    content: html, assets: { 'assets/manual.pdf': '%PDF-1.4 frozen manual' },
  });
  await confirm('page_html', page);
  const version = latestVersion();
  assert.equal(version.package_id, null);
  const frozenFiles = (app.db.prepare('SELECT path FROM milestone_asset_files WHERE milestone_id=?').all(version.id) as Array<{ path: string }>)
    .map(f => f.path);
  assert.ok(frozenFiles.includes(`pages/${page}/assets/manual.pdf`), 'the PDF is frozen: ' + frozenFiles.join(','));

  const indexOnly = saveAtomicPage(app.db, page, html).packageId;
  assert.deepEqual(localAssetReferences(html), ['assets/manual.pdf']);
  assert.equal(headMatchesFrozenVersion(app.db, version, indexOnly), false);
  assert.equal(resolveFrozenPackage(app.db, version, page), null);
  assert.deepEqual(await pageReasons(), ['draft_changed']);

  // Rendered from the frozen files: the link is never pointed at the package, which lacks the PDF.
  const guest = await guestCookie();
  const finalizedOnly = await render('', guest);
  assert.equal(finalizedOnly.statusCode, 200);
  assert.match(finalizedOnly.body, /MANUAL/);
  assert.doesNotMatch(finalizedOnly.body, /v2\/assets\/manual\.pdf/);

  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  const snapshot = await render();
  assert.equal(snapshot.statusCode, 200);
  assert.match(snapshot.body, /MANUAL/);
  assert.doesNotMatch(snapshot.body, /v2\/assets\/manual\.pdf/);
  const pdf = await send('GET', base + '/review-pages/' + page + '/assets/manual.pdf');
  assert.equal(pdf.statusCode, 200, pdf.body.slice(0, 200));
  assert.match(pdf.body, /frozen manual/);
});

it('an index-only compatibility page that uses only shared and external resources still matches', async () => {
  const tokens = createSharedAsset(app.db, {
    projectId: project, logicalPath: 'base/tokens.css', kind: 'css', title: 'Tokens', content: ':root { --brand: #1677ff; }',
  });
  publishSharedAsset(app.db, tokens.id, 'tester');
  const html = doc(
    '<main>SHARED-ONLY<img src="https://cdn.example.com/logo.png" alt=""><a href="https://example.com/manual.pdf">m</a></main>',
    '<link rel="stylesheet" href="persim:shared/base/tokens.css">'
  );
  assert.deepEqual(localAssetReferences(html), []);
  saveAtomicPage(app.db, page, html);
  await confirm('page_html', page);
  app.db.prepare("UPDATE milestones SET package_id = NULL WHERE entity_type='page_html' AND entity_id=?").run(page);
  const version = latestVersion();
  assert.equal(headMatchesFrozenVersion(app.db, version, head(page)), true);
  assert.equal(resolveFrozenPackage(app.db, version, page), head(page));
  assert.deepEqual(await pageReasons(), []);
});

it('localAssetReferences finds the local references P2_ASSET_CLOSURE checks, and only those', () => {
  const html = doc(
    `<style data-page>.hero{background:url("./assets/bg.png")}</style>
     <main style="background-image:url(assets/inline.png)">
       <img src="./assets/a.png" srcset="./assets/a@2x.png 2x, https://cdn.example.com/b.png 3x" alt="">
       <video poster="./assets/poster.jpg"></video>
       <a href="./assets/manual.pdf">m</a>
       <img src="persim:shared/base/logo.png" alt=""><img src="https://cdn.example.com/c.png" alt="">
     </main>
     <script>const u = './assets/data.json'; const s = 'persim:shared/base/x.js';</script>`
  );
  assert.deepEqual(localAssetReferences(html).sort(), [
    'assets/a.png', 'assets/a@2x.png', 'assets/bg.png', 'assets/data.json', 'assets/inline.png', 'assets/manual.pdf', 'assets/poster.jpg',
  ]);
});
