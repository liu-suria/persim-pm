import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';
import { headMatchesFrozenVersion, resolveFrozenPackage } from '../src/modules/prototype-v2/frozen-identity.js';
import { createSharedAsset, publishSharedAsset } from '../src/modules/prototype-v2/shared-assets.js';
import { readCurrentDraft } from '../src/modules/drafts/service.js';
import { inspectMilestone } from '../src/modules/drafts/milestone-preview.js';
import { createHash } from 'node:crypto';
import { resolveSnapshotPackage, snapshotPageMissingFiles } from '../src/modules/review/snapshot-package.js';
import { buildGuestCookieValue, GUEST_COOKIE_NAME, type GuestLinkRow } from '../src/modules/review-access/guest-session.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, headers: Record<string, string> = { cookie }) =>
  app.inject({ method, url, payload, headers });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body.slice(0, 400));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const REVIEW_HOST = 'review.compat5.example.com';
const assets = () => join(root, 'assets');
const pageFolder = () => join(assets(), 'compat5', 'pages', page);
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', { entityType, entityId });
const latestVersion = () =>
  app.db.prepare("SELECT id, version, package_id FROM milestones WHERE entity_type='page_html' AND entity_id=? ORDER BY version DESC LIMIT 1")
    .get(page) as { id: string; version: number; package_id: string | null } | undefined;
const frozenPaths = (milestoneId: string) =>
  (app.db.prepare('SELECT path FROM milestone_asset_files WHERE milestone_id=?').all(milestoneId) as Array<{ path: string }>).map(f => f.path);
const render = (query = '', headers: Record<string, string> = { cookie }) =>
  app.inject({ method: 'GET', url: base + '/review-pages/' + page + '/render' + query, headers });
async function guestCookie() {
  const link = await ok('POST', base + '/guest-links', { scopeType: 'requirement', scopeIds: [req], label: 'client' });
  const row = app.db.prepare('SELECT * FROM guest_links WHERE id=?').get(link.link.id) as unknown as GuestLinkRow;
  return { cookie: GUEST_COOKIE_NAME + '=' + encodeURIComponent(buildGuestCookieValue(row)), host: REVIEW_HOST };
}
const doc = (body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
const bodyOf = (html: string) => /<main>[\s\S]*?<\/main>/.exec(html)?.[0] ?? html.slice(-300);

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'compat5-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password: 'Test-compat-round5' } });
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', { name: 'Compat5', slug: 'compat5', publicDomain: 'https://' + REVIEW_HOST })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  await ok('PUT', '/api/drafts/requirement_prd/' + req, {
    content: 'PRD', expectedRevision: (await ok('GET', '/api/drafts/requirement_prd/' + req)).revision,
  });
  await confirm('requirement_prd', req);
});
afterEach(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

/** A legacy page whose entry is home.html, finalized before packages were recorded. */
async function legacyHomeEntry(entries: Array<{ file: string; html?: string }> | undefined) {
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  app.db.prepare("UPDATE pages SET entry_file='home.html' WHERE id=?").run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, {
    content: doc('<main>HOME-SCREEN</main>'), entryFile: 'home.html', entries,
  });
  await confirm('page_html', page);
  const version = latestVersion()!;
  assert.equal(version.package_id, null);
  return version;
}

// #2 — the main entry of a finalized version is decided by that version's frozen entry and manifest.
it('a frozen index.html screen of a home.html version is served as that screen, whatever the disk says now', async () => {
  const version = await legacyHomeEntry([{ file: 'home.html' }, { file: 'index.html', html: doc('<main>INDEX-SCREEN</main>') }]);
  const frozen = frozenPaths(version.id);
  assert.ok(frozen.includes(`pages/${page}/entries.json`), frozen.join(','));
  assert.ok(frozen.includes(`pages/${page}/index.html`), frozen.join(','));
  const guest = await guestCookie();
  const indexScreen = async (label: string) => {
    const res = await render('?entry=index.html', guest);
    assert.equal(res.statusCode, 200, label + ': ' + res.body.slice(0, 200));
    assert.match(bodyOf(res.body), /INDEX-SCREEN/, label);
    assert.doesNotMatch(bodyOf(res.body), /HOME-SCREEN/, label);
    const main = await render('', guest);
    assert.match(bodyOf(main.body), /HOME-SCREEN/, label);
  };
  await indexScreen('as frozen');
  // The disk's manifest no longer lists index.html (a later edit or cleanup): the frozen manifest still does.
  unlinkSync(join(pageFolder(), 'entries.json'));
  await indexScreen('disk manifest removed');
  // The page's entry moved back to index.html since: the version still froze home.html as its entry.
  app.db.prepare("UPDATE pages SET entry_file='index.html' WHERE id=?").run(page);
  await indexScreen('page entry changed');
});

it('the index.html mirror of a home.html version stays its main document even if the disk now lists index.html', async () => {
  await legacyHomeEntry(undefined);
  const guest = await guestCookie();
  writeFileSync(join(pageFolder(), 'entries.json'), JSON.stringify([{ code: 'S1', title: 'S1', file: 'home.html' }, { code: 'S2', title: 'S2', file: 'index.html' }]));
  writeFileSync(join(pageFolder(), 'index.html'), doc('<main>INDEX-NEWER</main>'));
  const res = await render('?entry=index.html', guest);
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  assert.match(bodyOf(res.body), /HOME-SCREEN/);
  assert.doesNotMatch(res.body, /INDEX-NEWER/);
});

// #3 — a head whose local references are not all in its package is never finalized.
it('refreeze refuses an existing head that references a local file its package lacks', async () => {
  saveAtomicPage(app.db, page, doc('<main>V1</main>'));
  await confirm('page_html', page);
  const before = latestVersion()!;
  saveAtomicPage(app.db, page, doc('<main>MANUAL<a href="./assets/manual.pdf" download>manual</a></main>'));
  const preflight = (await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string }>;
  assert.deepEqual(preflight.filter(i => i.id === page).map(i => i.reason), ['draft_changed']);

  const refreeze = await send('POST', base + '/review-snapshots/refreeze-changed');
  assert.ok(refreeze.statusCode >= 400, refreeze.body.slice(0, 300));
  assert.match(refreeze.body, /assets\/manual\.pdf/);
  assert.equal(latestVersion()!.version, before.version, 'no milestone was written');

  const pending = await ok('POST', base + '/review-snapshots/confirm-pending', { scope: 'changed' });
  assert.equal(pending.confirmedCount, 0);
  assert.equal(pending.skippedCount, 1);
  assert.equal(latestVersion()!.version, before.version);

  const direct = await send('POST', '/api/milestones', { entityType: 'page_html', entityId: page });
  assert.ok(direct.statusCode >= 400, direct.body.slice(0, 300));
  assert.match(direct.body, /assets\/manual\.pdf/);
  assert.equal(latestVersion()!.version, before.version);

  // A head whose local references are all in its package finalizes (a PDF cannot be a v2 package file at all).
  saveAtomicPage(app.db, page, doc('<main>PIC<img src="./assets/pic.png#x" alt=""></main>'), {
    assets: { 'assets/pic.png': Buffer.from('89504e470d0a1a0a', 'hex') },
  });
  await ok('POST', base + '/review-snapshots/refreeze-changed');
  assert.equal(latestVersion()!.version, before.version + 1);
});

// #1 — which sealed package stands in for a version that did not record one (or recorded one only afterwards).
const VIEWS_HTML = doc(
  '<div data-view-outlet></div><template data-view="home"><main>HOME</main></template><template data-view="receipt"><main>RECEIPT</main></template>'
);
const headPackage = () =>
  (app.db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id=?').get(page) as { draft_package_id: string }).draft_package_id;
const initialView = (html: string) => /"initialView":"([a-z0-9-]+)"/.exec(html)?.[1];
const frozenRef = (id: string) => ({
  ...(app.db.prepare('SELECT content_hash FROM milestones WHERE id=?').get(id) as { content_hash: string }),
  package_id: null,
  confirmed_at: null,
});
/** The same index.html as a new package whose default view is receipt (a view-attribute change only). */
function receiptDefault() {
  const prepared = prepareAtomicPage(app.db, {
    projectId: project, pageId: page, html: VIEWS_HTML, endpointKind: 'desktop',
    viewAttributes: new Map([['receipt', { isDefault: true }]]),
  });
  assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
  commitAtomicPage(app.db, prepared, { projectId: project, pageId: page, actor: 'test', origin: 'editor' });
  return headPackage();
}
/** A version of VIEWS_HTML finalized before packages were recorded, published in an active snapshot. */
async function unrecordedVersionInSnapshot() {
  const first = saveAtomicPage(app.db, page, VIEWS_HTML).packageId;
  await confirm('page_html', page);
  const version = latestVersion()!;
  app.db.prepare("UPDATE milestones SET package_id = NULL, confirmed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(version.id);
  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  const published = await render();
  assert.equal(published.statusCode, 200, published.body.slice(0, 200));
  assert.equal(initialView(published.body), 'home');
  return { first, version };
}

it('a same-HTML package with other view attributes never changes an unrecorded version\'s snapshot or finalized render', async () => {
  const { first, version } = await unrecordedVersionInSnapshot();
  const second = receiptDefault();
  assert.notEqual(second, first);
  assert.equal(initialView((await render()).body), 'home', 'the snapshot keeps its first screen');
  assert.equal(resolveFrozenPackage(app.db, frozenRef(version.id), page), first);
  // The head renders differently from what the version froze, so it is a change to finalize, not the version.
  assert.equal(headMatchesFrozenVersion(app.db, frozenRef(version.id), second), false);
  const reasons = ((await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string }>)
    .filter(item => item.id === page).map(item => item.reason);
  assert.deepEqual(reasons, ['draft_changed']);
});

it('a package recorded on a version after it was finalized is not trusted as what it froze', async () => {
  const { first, version } = await unrecordedVersionInSnapshot();
  const second = receiptDefault();
  // An older build recorded the head on a reused version afterwards.
  app.db.prepare('UPDATE milestones SET package_id = ? WHERE id = ?').run(second, version.id);
  assert.equal(initialView((await render()).body), 'home');
  const guest = await guestCookie();
  assert.equal(initialView((await render('', guest)).body), 'home');
  void first;
});

// #4 — `<use>` cannot load a data: URL, so an inlined sprite reference becomes an in-document symbol.
it('a sprite <use> reference renders from a symbol inlined into the document', async () => {
  const sprite = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg">'
    + '<defs><linearGradient id="grad"><stop offset="0" stop-color="#f00"/></linearGradient></defs>'
    + '<symbol id="approve" viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="url(#grad)" onclick="alert(1)"/><script>alert(2)</script></symbol>'
    + '<symbol id="unused" viewBox="0 0 10 10"><path d="M1 1"/></symbol></svg>';
  saveAtomicPage(app.db, page, doc('<main>ICON<svg width="10" height="10"><use href="./assets/icons.svg#approve"></use></svg>'
    + '<svg><use xlink:href="./assets/icons.svg#approve"/></svg><img src="./assets/icons.svg" alt=""></main>'), {
    assets: { 'assets/icons.svg': Buffer.from(sprite) },
  });
  const res = await render();
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  const uses = [...res.body.matchAll(/<use\b[^>]*>/g)].map(m => m[0]);
  assert.equal(uses.length, 2, uses.join('\n'));
  for (const use of uses) {
    assert.doesNotMatch(use, /data:/, use);
    assert.match(use, /href="#approve"/, use);
  }
  assert.equal(res.body.match(/<symbol\b[^>]*id="approve"/g)?.length, 1, 'the symbol is inlined once');
  assert.match(res.body, /<linearGradient\b[^>]*id="grad"/, 'what the symbol references comes with it');
  assert.doesNotMatch(res.body, /id="unused"/);
  assert.doesNotMatch(res.body, /alert\(1\)|alert\(2\)/, 'no script or handler is inlined');
  // A plain image of the same file still loads it whole.
  assert.match(res.body, /<img src="data:image\/svg\+xml;base64,/);
});

it('an inlined symbol whose id the page already uses is renamed, and the page keeps its own element', async () => {
  const sprite = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="approve" viewBox="0 0 10 10"><path d="M0 0h10"/></symbol></svg>';
  saveAtomicPage(app.db, page, doc('<main><p id="approve">PAGE-OWN</p><svg><use href="./assets/icons.svg#approve"></use></svg></main>'), {
    assets: { 'assets/icons.svg': Buffer.from(sprite) },
  });
  const res = await render();
  const use = /<use\b[^>]*>/.exec(res.body)![0];
  const target = /href="#([^"]+)"/.exec(use)?.[1];
  assert.ok(target && target !== 'approve', use);
  assert.match(res.body, new RegExp('<symbol\\b[^>]*id="' + target + '"'));
  assert.equal(res.body.match(/id="approve"/g)?.length, 1);
});

// #5 — exporting a headless legacy page never silently drops a file it uses.
const exportBundle = () => send('GET', base + '/export/portable');
/** A headless legacy page (no v2 head) whose content is `html` with `files` in its folder. */
function headlessPage(html: string, files: Record<string, string> = {}) {
  app.db.prepare('DELETE FROM page_heads WHERE page_id=?').run(page);
  app.db.prepare("UPDATE pages SET code='P-001' WHERE id=?").run(page);
  writeLegacyBundle(app.db, assets(), { projectId: project, pageId: page }, { content: html, assets: files });
}

it('a headless page that links a download file a v2 package cannot hold fails the export naming the page and file', async () => {
  headlessPage(doc('<main>DL<a href="manual.pdf" download>manual</a></main>'), { 'manual.pdf': '%PDF-1.4 manual' });
  const res = await exportBundle();
  assert.equal(res.statusCode, 409, res.body.slice(0, 300));
  assert.match(res.json().error, /P-001 Page/);
  assert.match(res.json().error, /manual\.pdf/);
});

it('a headless page that links a download file a v2 package can hold exports it with the page', async () => {
  headlessPage(doc('<main>DL<a href="sheet.png" download>sheet</a><a href="#top">top</a></main>'), { 'sheet.png': 'PNG' });
  const res = await exportBundle();
  assert.equal(res.statusCode, 200, res.body.slice(0, 300));
  const content = res.json().pageContents.find((c: { pageId: string }) => c.pageId === page);
  assert.deepEqual(content.files.map((f: { path: string }) => f.path).sort(), ['assets/sheet.png', 'index.html']);
  const index = Buffer.from(content.files.find((f: { path: string }) => f.path === 'index.html').base64, 'base64').toString('utf8');
  assert.match(index, /href="\.\/assets\/sheet\.png"/);
  assert.match(index, /href="#top"/);
});

it('shared CSS used only by headless pages travels with the bundle and the imported page passes the gate', async () => {
  const tokens = createSharedAsset(app.db, {
    projectId: project, logicalPath: 'base/tokens.css', kind: 'css', title: 'Tokens', content: ':root { --brand: #1677ff; }',
  });
  publishSharedAsset(app.db, tokens.id, 'tester');
  headlessPage(doc('<main>SHARED-HEADLESS</main>').replace('</head>', '<link rel="stylesheet" href="persim:shared/base/tokens.css"></head>'));
  const res = await exportBundle();
  assert.equal(res.statusCode, 200, res.body.slice(0, 300));
  const bundle = res.json();
  assert.deepEqual(bundle.sharedAssets.map((a: { logicalPath: string }) => a.logicalPath), ['base/tokens.css']);
  const imported = await send('POST', '/api/projects/import-portable', { bundle });
  assert.equal(imported.statusCode, 201, imported.body.slice(0, 400));
  const copy = imported.json().projectId as string;
  const copied = app.db.prepare("SELECT p.id FROM pages p JOIN page_heads h ON h.page_id = p.id WHERE p.project_id = ? AND p.title = 'Page'").get(copy);
  assert.ok(copied, 'the imported page has a v2 head');
});

// Review follow-ups.
it('an unrecorded version\'s snapshot shows exactly the package the release precheck accepted', async () => {
  saveAtomicPage(app.db, page, VIEWS_HTML);
  await confirm('page_html', page);
  const version = latestVersion()!;
  app.db.prepare("UPDATE milestones SET package_id = NULL, confirmed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(version.id);
  const reasons = async () => ((await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string }>)
    .filter(item => item.id === page).map(item => item.reason);
  // The head opens on receipt: the precheck flags it, so publishing without it shows the version (home).
  receiptDefault();
  assert.deepEqual(await reasons(), ['draft_changed']);
  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  assert.equal(initialView((await render()).body), 'home');
  // Head moved back to the home-default package before publishing: the precheck passes and the snapshot agrees.
  saveAtomicPage(app.db, page, VIEWS_HTML);
  assert.deepEqual(await reasons(), []);
  await ok('POST', base + '/snapshots', { activate: true });
  assert.equal(initialView((await render()).body), 'home');
  saveAtomicPage(app.db, page, doc('<main>LATER</main>'));
  assert.equal(initialView((await render()).body), 'home', 'a later head never changes it');
});

it('a package written onto a version after it was finalized grants no asset and still lets a snapshot activate', async () => {
  const html = doc('<main>BACKFILL</main>');
  saveAtomicPage(app.db, page, html);
  await confirm('page_html', page);
  const version = latestVersion()!;
  app.db.prepare("UPDATE milestones SET package_id = NULL, confirmed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(version.id);
  const later = saveAtomicPage(app.db, page, html, { assets: { 'assets/secret.png': Buffer.from('89504e470d0a1a0a', 'hex') } }).packageId;
  app.db.prepare('UPDATE milestones SET package_id = ? WHERE id = ?').run(later, version.id);
  const guest = await guestCookie();
  const asset = await render('', guest).then(() => send('GET', base + '/review-pages/' + page + '/v2/assets/secret.png', undefined, guest));
  assert.equal(asset.statusCode, 404, asset.body.slice(0, 200));
  const pinned = await send('GET', base + '/review-pages/' + page + '/v2/assets/secret.png?pkg=' + later, undefined, guest);
  assert.equal(pinned.statusCode, 404, pinned.body.slice(0, 200));
  saveAtomicPage(app.db, page, html); // the index-only head again, so the release has nothing to refreeze
  const created = await send('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  assert.ok(created.statusCode < 300, created.body.slice(0, 400));
  const item = (app.db.prepare("SELECT manifest_json FROM review_snapshots WHERE project_id=? ORDER BY created_at DESC LIMIT 1").get(project) as { manifest_json: string });
  const pageItem = (JSON.parse(item.manifest_json).pages as Array<{ id: string; packageId?: string | null }>).find(p => p.id === page)!;
  assert.notEqual(pageItem.packageId, later);
  assert.equal((await render()).statusCode, 200);
});

it('a percent-encoded local reference to a file the package holds finalizes', async () => {
  saveAtomicPage(app.db, page, doc('<main><img src="./assets/logo%2Ddark.png?theme=dark#icon" alt=""></main>'), {
    assets: { 'assets/logo-dark.png': Buffer.from('89504e470d0a1a0a', 'hex') },
  });
  await confirm('page_html', page);
  assert.ok(latestVersion()!.package_id);
});

it('confirming a version that already froze a head with a dangling local reference is refused, not reused', async () => {
  saveAtomicPage(app.db, page, doc('<main>V1</main>'));
  await confirm('page_html', page);
  const version = latestVersion()!;
  const broken = saveAtomicPage(app.db, page, doc('<main>MANUAL<a href="./assets/manual.pdf">m</a></main>')).packageId;
  // A version an earlier build froze from that head: same content, package and package hash.
  const draft = readCurrentDraft(app.db, 'page_html', page, assets())!;
  const { basis } = inspectMilestone(app.db, 'page_html', page, 0, draft, assets());
  app.db.prepare("UPDATE milestones SET package_id = ?, content = ?, content_hash = ?, summary_json = json_set(summary_json, '$.packageHash', ?), confirmed_at = ? WHERE id = ?")
    .run(broken, draft.content, draft.content_hash, basis.packageHash, new Date(Date.now() + 1000).toISOString(), version.id);
  const check = inspectMilestone(app.db, 'page_html', page, 0, draft, assets());
  assert.equal(check.decision.action, 'reuse', JSON.stringify({ latest: check.latest, basis: check.basis, draft: draft.content_hash, broken }));
  const res = await send('POST', '/api/milestones', { entityType: 'page_html', entityId: page });
  assert.equal(res.statusCode, 422, res.body.slice(0, 300));
  assert.match(res.body, /assets\/manual\.pdf/);
});

it('a sprite reference to an active element is not inlined, and a copied child never takes a page id', async () => {
  const sprite = '<svg xmlns="http://www.w3.org/2000/svg"><script id="run">alert(3)</script>'
    + '<foreignObject id="fo"><div>x</div></foreignObject>'
    + '<symbol id="sum" viewBox="0 0 10 10"><style>.a{fill:url(#total)}</style><rect id="total" class="a"/></symbol></svg>';
  saveAtomicPage(app.db, page, doc('<main><input id="total"><svg><use href="./assets/s.svg#run"></use></svg>'
    + '<svg><use href="./assets/s.svg#fo"></use></svg><svg><use href="./assets/s.svg#sum"></use></svg></main>'), {
    assets: { 'assets/s.svg': Buffer.from(sprite) },
  });
  const res = await render();
  const spriteHtml = /<svg[^>]*data-persim-sprite[\s\S]*?<\/svg>/.exec(res.body)?.[0] ?? '';
  assert.match(spriteHtml, /<symbol/);
  assert.doesNotMatch(res.body, /alert\(3\)/);
  assert.doesNotMatch(spriteHtml, /<foreignObject|<script/i);
  assert.doesNotMatch(res.body, /href="#run"|href="#fo"/);
  assert.equal(res.body.match(/id="total"/g)?.length, 1, 'only the page input keeps id="total"');
  const renamed = /<rect id="([^"]+)"/.exec(res.body)?.[1];
  assert.ok(renamed && renamed !== 'total');
  assert.match(res.body, new RegExp('url\\(#' + renamed + '\\)'), 'the copy\'s own style follows the rename');
});

it('shared CSS a headless page only @imports travels with the bundle', async () => {
  const tokens = createSharedAsset(app.db, {
    projectId: project, logicalPath: 'base/tokens.css', kind: 'css', title: 'Tokens', content: ':root { --brand: #1677ff; }',
  });
  publishSharedAsset(app.db, tokens.id, 'tester');
  headlessPage(doc('<main>IMPORTED</main>').replace('</head>', '<style>@import "persim:shared/base/tokens.css";</style></head>'));
  const res = await exportBundle();
  assert.equal(res.statusCode, 200, res.body.slice(0, 300));
  assert.deepEqual(res.json().sharedAssets.map((a: { logicalPath: string }) => a.logicalPath), ['base/tokens.css']);
});

it('a headless page linking a file over the v2 size limit fails the export naming the page and file', async () => {
  headlessPage(doc('<main>BIG<a href="big.png" download>big</a></main>'), { 'big.png': 'x'.repeat(3 * 1024 * 1024) });
  const res = await exportBundle();
  assert.equal(res.statusCode, 409, res.body.slice(0, 300));
  assert.match(res.json().error, /P-001 Page/);
  assert.match(res.json().error, /big\.png/);
});

// Review round 2 follow-ups.
it('the release precheck holds back a frozen package that links a local file it lacks', async () => {
  saveAtomicPage(app.db, page, doc('<main>V1</main>'));
  await confirm('page_html', page);
  const version = latestVersion()!;
  const broken = saveAtomicPage(app.db, page, doc('<main>MANUAL<a href="./assets/manual.pdf">m</a></main>')).packageId;
  // A version an earlier build froze from that head (finalized after the package existed).
  app.db.prepare('UPDATE milestones SET package_id = ?, confirmed_at = ? WHERE id = ?').run(broken, new Date(Date.now() + 1000).toISOString(), version.id);
  const items = ((await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string; detail?: string }>)
    .filter(item => item.id === page);
  assert.deepEqual(items.map(i => i.reason), ['package_unavailable']);
  assert.match(String(items[0]!.detail), /assets\/manual\.pdf/);
  // The head moved on: the release would still publish the broken frozen package, so it is still held back.
  saveAtomicPage(app.db, page, doc('<main>LATER</main>'));
  const later = ((await ok('GET', base + '/snapshots/preflight')).unconfirmed as Array<{ id: string; reason: string }>)
    .filter(item => item.id === page);
  assert.deepEqual(later.map(i => i.reason), ['package_unavailable']);
  const published = await send('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  assert.equal(published.statusCode, 409, published.body.slice(0, 300));
});

it('a snapshot item an earlier build wrote naming a back-filled package is not a rejection', async () => {
  const html = doc('<main>BACKFILL</main>');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  // Every package of the page carries a file besides index.html, so none can stand in for the version.
  saveAtomicPage(app.db, page, html, { assets: { 'assets/a.png': png } });
  await confirm('page_html', page);
  const version = latestVersion()!;
  app.db.prepare("UPDATE milestones SET package_id = NULL, confirmed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(version.id);
  await ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  const later = saveAtomicPage(app.db, page, html, { assets: { 'assets/extra.png': png } }).packageId;
  app.db.prepare('UPDATE milestones SET package_id = ? WHERE id = ?').run(later, version.id);
  const snapshot = app.db.prepare('SELECT id FROM review_snapshots WHERE project_id = ? ORDER BY created_at DESC LIMIT 1').get(project) as { id: string };
  const resolved = resolveSnapshotPackage(app.db, {
    projectId: project, snapshotId: snapshot.id, page: { id: page, packageId: later, confirmedVersion: version.version }, mainHtml: html,
  });
  assert.deepEqual(resolved, { packageId: null, recordedRejected: false });
  assert.deepEqual(snapshotPageMissingFiles(app.db, { snapshotId: snapshot.id, page: { id: page, packageId: later }, mainHtml: html, resolved }), []);
});

it('a snapshot falling back to its frozen document is checked only on files the named package holds, as the asset route reads them', async () => {
  saveAtomicPage(app.db, page, doc('<main>V1</main>'));
  await confirm('page_html', page);
  const snapshot = (await ok('POST', base + '/snapshots', { activate: false })).snapshot as { id: string };
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const digest = createHash('sha256').update(png).digest('hex');
  const named = saveAtomicPage(app.db, page, doc('<main>B</main>'), {
    assets: { 'assets/price-chart.png': png, ['assets/' + digest + '.png']: png },
  }).packageId;
  const missing = (body: string) => snapshotPageMissingFiles(app.db, {
    snapshotId: snapshot.id, page: { id: page, packageId: named }, mainHtml: doc(body), resolved: { packageId: null, recordedRejected: false },
  });
  // A file only the named package holds, however the link spells it, is missing from the frozen files.
  assert.deepEqual(missing('<img src="./assets/price-chart.png">'), ['assets/price-chart.png']);
  assert.deepEqual(missing('<img src="./assets/./price%2Dchart.png">'), ['assets/price-chart.png']);
  // A script's directory string or a file the package does not hold is not judged.
  assert.deepEqual(missing('<script>const dir="./assets/images/";</script><img src="./assets/other.png">'), []);
  // A content-addressed file frozen at its verified content address is readable.
  app.db.prepare('INSERT OR IGNORE INTO review_content_blobs(hash, bytes) VALUES (?, ?)').run(digest, png);
  app.db.prepare('INSERT INTO review_snapshot_files(snapshot_id, path, hash) VALUES (?, ?, ?)')
    .run(snapshot.id, 'assets/project-assets/content/' + digest + '.png', digest);
  assert.deepEqual(missing(`<img src="./assets/${digest}.png">`), []);
});

it('a candidate snapshot whose own frozen package lacks a linked file is not activated, even acknowledged', async () => {
  saveAtomicPage(app.db, page, doc('<main>V1</main>'));
  await confirm('page_html', page);
  const version = latestVersion()!;
  const snap = (await ok('POST', base + '/snapshots', { activate: false })).snapshot;
  // The version records a package that links a file it lacks (frozen by an earlier build).
  const broken = saveAtomicPage(app.db, page, doc('<main>MANUAL<a href="./assets/manual.pdf">m</a></main>')).packageId;
  app.db.prepare('UPDATE milestones SET package_id = ?, confirmed_at = ? WHERE id = ?').run(broken, new Date(Date.now() + 1000).toISOString(), version.id);
  const refused = await send('POST', base + '/snapshots/' + snap.id + '/activate', { acknowledgeUnconfirmed: true });
  assert.equal(refused.statusCode, 409, refused.body.slice(0, 300));
  assert.equal((app.db.prepare('SELECT status FROM review_snapshots WHERE id=?').get(snap.id) as { status: string }).status, 'candidate');
  // An older manifest that names no package renders the version's package all the same, so it is refused too.
  const manifest = JSON.parse((app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(snap.id) as { manifest_json: string }).manifest_json);
  for (const item of manifest.pages) delete item.packageId;
  app.db.prepare('UPDATE review_snapshots SET manifest_json = ? WHERE id = ?').run(JSON.stringify(manifest), snap.id);
  const unnamed = await send('POST', base + '/snapshots/' + snap.id + '/activate', { acknowledgeUnconfirmed: true });
  assert.equal(unnamed.statusCode, 409, unnamed.body.slice(0, 300));
});

it('a percent-encoded package asset is inlined in the review render', async () => {
  saveAtomicPage(app.db, page, doc('<main><img src="./assets/logo%2Ddark.png" alt="">'
    + '<svg><use href="./assets/ic%2Dons.svg#a"></use></svg></main>'), {
    assets: {
      'assets/logo-dark.png': Buffer.from('89504e470d0a1a0a', 'hex'),
      'assets/ic-ons.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><symbol id="a"><path d="M0 0"/></symbol></svg>'),
    },
  });
  const res = await render();
  assert.match(res.body, /<img src="data:image\/png;base64,/);
  assert.match(res.body, /<use href="#a">/);
  assert.doesNotMatch(res.body, /logo%2Ddark|ic%2Dons/);
});

it('a copied symbol\'s id selectors follow its renames, and a generated id never repeats one in use', async () => {
  const sprite = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="sum" viewBox="0 0 10 10">'
    + '<style>#total{display:none}</style><rect id="total"/></symbol></svg>';
  const suffix = '--' + createHash('sha256').update('s.svg').digest('hex').slice(0, 8);
  saveAtomicPage(app.db, page, doc(`<main><input id="total"><i id="total${suffix}"></i><svg><use href="./assets/s.svg#sum"></use></svg></main>`), {
    assets: { 'assets/s.svg': Buffer.from(sprite) },
  });
  const res = await render();
  const renamed = /<rect id="([^"]+)"/.exec(res.body)?.[1];
  assert.ok(renamed && renamed !== 'total' && renamed !== 'total' + suffix, String(renamed));
  assert.match(res.body, new RegExp('#' + renamed + '\\{display:none\\}'));
  assert.doesNotMatch(res.body, /#total\{display:none\}/);
  for (const id of ['total', 'total' + suffix, renamed]) assert.equal(res.body.split('id="' + id + '"').length - 1, 1, id);
});

it('a headless page linking its own file by an absolute path a package cannot hold fails the export', async () => {
  headlessPage(doc(`<main>DL<a href="/project-assets/compat5/pages/${page}/manual.pdf" download>manual</a></main>`), { 'manual.pdf': '%PDF-1.4 manual' });
  const res = await exportBundle();
  assert.equal(res.statusCode, 409, res.body.slice(0, 300));
  assert.match(res.json().error, /P-001 Page/);
  assert.match(res.json().error, /manual\.pdf/);
});

it('a headless page linking its own file through a path that normalizes into its folder fails the export', async () => {
  headlessPage(doc('<main>DL<a href="sub/../manual.pdf" download>manual</a></main>'), { 'manual.pdf': '%PDF-1.4 manual' });
  const res = await exportBundle();
  assert.equal(res.statusCode, 409, res.body.slice(0, 300));
  assert.match(res.json().error, /P-001 Page/);
  assert.match(res.json().error, /manual\.pdf/);
});

it('a headless page linking its own file whose name starts with two dots fails the export', async () => {
  headlessPage(doc('<main>DL<a href="./..manual.pdf" download>manual</a></main>'), { '..manual.pdf': '%PDF-1.4 manual' });
  const res = await exportBundle();
  assert.equal(res.statusCode, 409, res.body.slice(0, 300));
  assert.match(res.json().error, /\.\.manual\.pdf/);
});
