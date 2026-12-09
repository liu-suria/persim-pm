import { saveAtomicPage, atomicPagePut } from './fixtures/atomic-page.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

/**
 * v2.16.2: three access-isolation gaps that predate the routed-path guards.
 * 1. Scoped accounts: GET and HEAD of cross-project lists share one SQL-filtered result.
 * 2. A guest link only opens on its own project's review host.
 * 3. Without an active snapshot, customers/guests only reach files of confirmed pages.
 */
const PWD = 'Suria-Test-2026';

function cookieOf(raw: string | string[] | undefined, name?: string): string {
  const all = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const hit = name ? all.find(c => c.startsWith(name + '=')) : all[0];
  return String(hit ?? '').split(';')[0];
}

describe('v2.16.2 isolation gaps', () => {
  let app: FastifyInstance;
  let root: string;
  let admin: string;

  async function call(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) {

    // Page HTML is atomic v2 only: a legacy page draft save is committed as a v2 revision instead.

    const atomic = atomicPagePut(app.db, method, url, payload);

    if (atomic) return atomic;
    const res = await app.inject({ method, url, payload, headers: { cookie } });
    assert.ok(res.statusCode < 300, `${res.statusCode} ${method} ${url} ${res.body.slice(0, 200)}`);
    return res.json();
  }

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v2162-'));
    app = await createApp({ dbPath: join(root, 'state.sqlite'), requireAuth: true, logger: false });
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: PWD } });
    assert.equal(setup.statusCode, 201, setup.body);
    admin = cookieOf(setup.headers['set-cookie']);
  });

  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('filters scoped search and lint-guard lists in SQL, identically for GET and HEAD', async () => {
    const pa = (await call('POST', '/api/projects', { name: 'scope-a', slug: 'gap-scope-a' })).id as string;
    const pb = (await call('POST', '/api/projects', { name: 'scope-b', slug: 'gap-scope-b' })).id as string;
    const reqA = (await call('POST', `/api/projects/${pa}/requirements`, { title: 'A 唯一需求' })).id as string;
    for (let i = 0; i < 10; i++) {
      await call('POST', `/api/projects/${pb}/requirements`, { title: `B 机密需求 ${i} ${'x'.repeat(200)}` });
    }
    // A's requirement is the oldest: an unfiltered "latest 8" never reaches it.
    app.db.prepare("UPDATE requirements SET updated_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(reqA);
    await call('POST', '/api/ai-governance/lint-guards', {
      scope: 'project',
      projectId: pb,
      title: 'B 机密守卫 ' + 'y'.repeat(400),
      pattern: 'forbidden-b',
      fixHint: 'remove it'
    });
    // A global guard whose baseline exempts entities of both projects.
    const reqsB = app.db.prepare('SELECT id FROM requirements WHERE project_id = ?').all(pb) as Array<{ id: string }>;
    const globalGuard = await call('POST', '/api/ai-governance/lint-guards', {
      title: '全局守卫',
      targetType: 'requirement_prd',
      pattern: 'forbidden-global',
      fixHint: 'remove it'
    });
    app.db
      .prepare('UPDATE custom_lint_guards SET baseline_exempt_json = ? WHERE id = ?')
      .run(JSON.stringify([reqA, ...reqsB.map(r => r.id)]), globalGuard.guard.id);

    await call('POST', '/api/workbench-users', { username: 'scoped-gap', role: 'pm', password: PWD, projectIds: [pa] });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'scoped-gap', password: PWD } });
    assert.equal(login.statusCode, 200, login.body);
    const scoped = cookieOf(login.headers['set-cookie']);

    const search = await app.inject({ method: 'GET', url: '/api/search', headers: { cookie: scoped } });
    assert.equal(search.statusCode, 200, search.body);
    assert.ok(!search.body.includes('B 机密需求'));
    assert.deepEqual(
      search.json().requirements.map((r: { id: string }) => r.id),
      [reqA],
      'the project condition applies before LIMIT'
    );
    const guards = (await app.inject({ method: 'GET', url: '/api/ai-governance/lint-guards', headers: { cookie: scoped } })).json().guards;
    assert.deepEqual(
      guards.map((g: { id: string; baselineExemptEntityIds: string[] }) => [g.id, g.baselineExemptEntityIds]),
      [[globalGuard.guard.id, [reqA]]],
      'global guards stay visible, with only the own project baseline entities'
    );
    const adminGuards = (await call('GET', '/api/ai-governance/lint-guards')).guards;
    assert.equal(adminGuards.find((g: { id: string }) => g.id === globalGuard.guard.id).baselineExemptEntityIds.length, 11);

    for (const url of ['/api/search', '/api/search?q=B', '/api/ai-governance/lint-guards']) {
      const get = await app.inject({ method: 'GET', url, headers: { cookie: scoped } });
      const head = await app.inject({ method: 'HEAD', url, headers: { cookie: scoped } });
      assert.equal(get.statusCode, 200, get.body);
      assert.ok(!get.body.includes('机密') && !reqsB.some(r => get.body.includes(r.id)), `${url} GET leaks project B`);
      assert.equal(head.statusCode, 200, `${url} HEAD`);
      assert.equal(Number(head.headers['content-length']), Buffer.byteLength(get.body), `${url} HEAD size differs from GET`);
    }
  });

  it('opens a guest link only on its own project review host', async () => {
    const hostA = 'review.gap-alpha.example.com';
    const pa = (await call('POST', '/api/projects', { name: 'Gap Alpha', slug: 'gap-alpha', publicDomain: `https://${hostA}` })).id;
    const pb = (await call('POST', '/api/projects', { name: 'Gap Beta 机密名', slug: 'gap-beta', publicDomain: 'review.gap-beta.example.com' })).id;
    const linkA = await call('POST', `/api/projects/${pa}/guest-links`, { scopeType: 'project', label: 'A 链接' });
    const linkB = await call('POST', `/api/projects/${pb}/guest-links`, { scopeType: 'project', label: 'B 链接标签', watermark: 'B-WATERMARK' });
    const linkBPass = await call('POST', `/api/projects/${pb}/guest-links`, { scopeType: 'project', label: 'B 口令链接', passcode: '1234' });

    const own = await app.inject({ method: 'GET', url: linkA.sharePath, headers: { host: hostA } });
    assert.equal(own.statusCode, 302, own.body);

    for (const link of [linkB, linkBPass]) {
      const entry = await app.inject({ method: 'GET', url: link.sharePath, headers: { host: hostA } });
      assert.equal(entry.statusCode, 404, entry.body.slice(0, 200));
      assert.equal(entry.headers['set-cookie'], undefined);
      assert.ok(!entry.body.includes('Gap Beta') && !entry.body.includes('B 链接') && !entry.body.includes('B-WATERMARK'));

      const verify = await app.inject({
        method: 'POST',
        url: `${link.sharePath}/verify`,
        headers: { host: hostA },
        payload: { passcode: '1234' }
      });
      assert.equal(verify.statusCode, 404, verify.body);
      assert.equal(verify.headers['set-cookie'], undefined);
    }
    const accessed = app.db.prepare('SELECT SUM(access_count) AS n FROM guest_links WHERE project_id = ?').get(pb) as { n: number };
    assert.equal(Number(accessed.n), 0, 'a foreign host does not count as a visit');
  });

  it('without a snapshot, serves page files to customers and guests only for confirmed pages', async () => {
    const slug = 'gap-assets';
    const hostA = 'review.gap-assets.example.com';
    const projectId = (await call('POST', '/api/projects', { name: 'Gap Assets', slug, publicDomain: `https://${hostA}` })).id as string;
    const reqId = (await call('POST', `/api/projects/${projectId}/requirements`, { title: '资产需求' })).id as string;
    const mkPage = async (code: string) =>
      (await call('POST', `/api/requirements/${reqId}/pages`, { title: code, code })).id as string;
    const draftPage = await mkPage('U1');
    const confirmedPage = await mkPage('C1');

    const save = (pid: string, marker: string) => saveAtomicPage(app.db, pid,
      `<div data-view-outlet></div><template data-view="main" data-default data-view-title="${marker}-ENTRY-TITLE"><main>${marker}</main></template>`,
      { assets: { 'assets/marker.svg': Buffer.from(`<svg><title>${marker}</title></svg>`) } });
    save(draftPage, 'UNCONFIRMED-FILE');
    save(confirmedPage, 'CONFIRMED-FILE');
    await call('POST', `/api/drafts/page_html/${confirmedPage}/confirm`, {});
    const next = save(confirmedPage, 'NEXT-ENTRY');
    const asset = (pid: string) => `/api/projects/${projectId}/review-pages/${pid}/v2/assets/marker.svg`;

    const member = async (username: string, role: string) => {
      const created = await call('POST', `/api/projects/${projectId}/members`, { scopeType: 'project', username, displayName: username, role, password: PWD });
      const res = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/review-login`,
        headers: { host: hostA },
        payload: { username, password: PWD }
      });
      assert.equal(res.statusCode, 200, res.body);
      return { id: String(created.member?.id ?? created.id), cookie: cookieOf(res.headers['set-cookie'], 'suria_v2_member') };
    };
    const customer = (await member('gap-cust', 'customer')).cookie;
    const pm = await member('gap-pm', 'pm');
    const link = await call('POST', `/api/projects/${projectId}/guest-links`, { scopeType: 'project', label: '资产评审' });
    const guestEntry = await app.inject({ method: 'GET', url: link.sharePath, headers: { host: hostA } });
    assert.equal(guestEntry.statusCode, 302, guestEntry.body);
    const guest = cookieOf(guestEntry.headers['set-cookie'], 'suria_v2_guest');

    const get = (url: string, cookie?: string, host?: string) =>
      app.inject({ method: 'GET', url, headers: { ...(cookie ? { cookie } : {}), ...(host ? { host } : {}) } });

    for (const [cookie, host] of [[admin, 'localhost'], [pm.cookie, hostA]]) {
      assert.match((await get(asset(draftPage), cookie, host)).body, /UNCONFIRMED-FILE/);
    }
    for (const [who, cookie, host] of [
      ['customer@review-host', customer, hostA],
      ['guest', guest, hostA]
    ] as const) {
      for (const path of [asset(draftPage), asset(confirmedPage) + '?pkg=' + next.packageId,
        asset(draftPage).replace('/assets/marker.svg', '/assets//marker.svg'), asset(draftPage).replace('/assets/marker.svg', '/assets/./marker.svg')]) {
        const blocked = await get(path, cookie, host);
        assert.ok([400, 404].includes(blocked.statusCode), `${who} reads ${path}: ${blocked.statusCode}`);
        assert.doesNotMatch(blocked.body, /UNCONFIRMED-FILE|NEXT-ENTRY/);
      }
      const ok = await get(asset(confirmedPage), cookie, host);
      assert.equal(ok.statusCode, 200, `${who} reads confirmed page asset`);
      assert.ok(ok.body.includes('CONFIRMED-FILE'));
      const entry = await get(`/api/projects/${projectId}/review-pages/${confirmedPage}/index.html`, cookie, host);
      assert.equal(entry.statusCode, 404, `${who} page-local route serves the unconfirmed main entry`);

      const data = await get(`/api/projects/${projectId}/review-data?lite=1`, cookie, host);
      assert.equal(data.statusCode, 200, data.body.slice(0, 200));
      assert.ok(!data.body.includes('UNCONFIRMED-FILE-ENTRY-TITLE'), `${who} review-data lists unconfirmed entries`);
      assert.ok(data.body.includes('CONFIRMED-FILE-ENTRY-TITLE'));

      const local = await get(`/api/projects/${projectId}/review-pages/${draftPage}/v2/assets/marker.svg`, cookie, host);
      assert.equal(local.statusCode, 404, `${who} page-local route`);
    }

    // Preview asset grants issued by the render entry.
    const grantRoot = async (pageId: string, cookie: string, host?: string) => {
      const res = await get(`/api/projects/${projectId}/review-pages/${pageId}/render?bootstrap=1`, cookie, host);
      assert.equal(res.statusCode, 200, res.body);
      return new URL(res.json().assetRoot).pathname;
    };
    for (const [who, cookie, host] of [['customer', customer, hostA], ['guest', guest, hostA]] as const) {
      const draftRoot = await grantRoot(draftPage, cookie, host);
      for (const p of ['page/assets/marker.svg', 'page/index.html', `shared/pages/${draftPage}/marker.svg`]) {
        const res = await get(draftRoot + p, undefined, host);
        assert.equal(res.statusCode, 404, `${who} grant ${p}: ${res.statusCode}`);
        assert.ok(!res.body.includes('UNCONFIRMED-FILE'));
      }
      const confirmedRoot = await grantRoot(confirmedPage, cookie, host);
      const ok = await get(confirmedRoot + 'page/assets/marker.svg', undefined, host);
      assert.equal(ok.statusCode, 200, `${who} grant confirmed asset`);
      assert.ok(ok.body.includes('CONFIRMED-FILE'));
      const doc = await get(confirmedRoot + 'page/index.html', undefined, host);
      assert.match(doc.body, /CONFIRMED-FILE/);
      assert.doesNotMatch(doc.body, /NEXT-ENTRY/);
      assert.equal((await get(confirmedRoot + `shared/pages/${confirmedPage}/index.html`, undefined, host)).statusCode, 404);
    }
    const adminData = await get(`/api/projects/${projectId}/review-data?lite=1`, admin);
    assert.ok(adminData.body.includes('UNCONFIRMED-FILE-ENTRY-TITLE'), 'workbench still lists live entries');
    const adminRoot = await grantRoot(draftPage, admin);
    assert.equal((await get(adminRoot + 'page/assets/marker.svg')).statusCode, 200, 'workbench grant keeps live files');

    // A grant follows the member's current role: demoted to customer, the old grant stops.
    const pmRoot = await grantRoot(draftPage, pm.cookie, hostA);
    assert.equal((await get(pmRoot + 'page/assets/marker.svg', undefined, hostA)).statusCode, 200, 'internal member grant keeps live files');
    await call('PATCH', `/api/projects/${projectId}/members/${pm.id}`, { role: 'customer' });
    assert.equal((await get(pmRoot + 'page/assets/marker.svg', undefined, hostA)).statusCode, 404, 'demoted member keeps reading drafts');

    // With an active snapshot, a customer reads the published files on the review host.
    confirmReleaseFixture(app, projectId);
    const snap = await app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/snapshots`,
      headers: { cookie: admin },
      payload: { versionLabel: 'S1', activate: true }
    });
    assert.equal(snap.statusCode, 201, snap.body);
    save(confirmedPage, 'AFTER-SNAPSHOT');
    for (const [who, cookie, host] of [['customer', customer, hostA], ['guest', guest, hostA]] as const) {
      const res = await get(asset(confirmedPage), cookie, host);
      assert.equal(res.statusCode, 200, `${who} ${res.body.slice(0, 80)}`);
      assert.ok(res.body.includes('NEXT-ENTRY') && !res.body.includes('AFTER-SNAPSHOT'), `${who} reads live files past the snapshot`);
    }
    const live = await get(asset(confirmedPage), admin);
    assert.ok(live.body.includes('AFTER-SNAPSHOT'), 'workbench session keeps the live file');
  });

  it('serves confirmed entry variants to customers and binds asset grants to the issuing host identity', async () => {
    const slug = 'gap-entry';
    const entryHost = 'review.gap-entry.example.com';
    const projectId = (await call('POST', '/api/projects', { name: 'Gap Entry', slug, publicDomain: `https://${entryHost}` })).id as string;
    const reqId = (await call('POST', `/api/projects/${projectId}/requirements`, { title: '入口需求' })).id as string;
    const make = async (code: string) => (await call('POST', `/api/requirements/${reqId}/pages`, {title: code, code})).id as string;
    const custom = await make('E2'), draftOnly = await make('E3');
    const assets = { 'assets/marker.svg': Buffer.from('<svg><title>APP</title></svg>') };
    saveAtomicPage(app.db, custom, '<div data-view-outlet></div><template data-view="main" data-default>CONFIRMED-V1</template><template data-view="detail">CONFIRMED-SUB-SCREEN</template>', {assets});
    await call('POST', `/api/drafts/page_html/${custom}/confirm`, {});
    for (const pid of [custom, draftOnly]) saveAtomicPage(app.db, pid, '<main>NEXT-V2-UNCONFIRMED</main>', {assets});

    await call('POST', `/api/projects/${projectId}/members`, { scopeType: 'project', username: 'entry-cust', displayName: 'c', role: 'customer', password: PWD });
    const login = await app.inject({ method: 'POST', url: `/api/projects/${projectId}/review-login`, headers: { host: entryHost }, payload: { username: 'entry-cust', password: PWD } });
    assert.equal(login.statusCode, 200, login.body);
    const customer = cookieOf(login.headers['set-cookie'], 'suria_v2_member');
    const get = (url: string, cookie: string, host = entryHost) => app.inject({ method: 'GET', url, headers: { cookie, host } });

    const base = `/api/projects/${projectId}/review-pages/${custom}`;
    for (const entry of ['index.html', './main.html', 'MAIN.HTML', 'unknown']) {
      const res = await get(base + '/render?entry=' + encodeURIComponent(entry), customer);
      assert.equal(res.statusCode, 404);
      assert.doesNotMatch(res.body, /NEXT-V2-UNCONFIRMED/);
    }
    for (const [view, text] of [['main', 'CONFIRMED-V1'], ['detail', 'CONFIRMED-SUB-SCREEN']]) {
      const res = await get(base + '/render?entry=' + view, customer);
      assert.equal(res.statusCode, 200);
      assert.ok(res.body.includes(text));
      assert.doesNotMatch(res.body, /NEXT-V2-UNCONFIRMED/);
    }
    const root1 = new URL((await get(base + '/render?bootstrap=1', customer)).json().assetRoot).pathname;
    assert.match((await get(root1 + 'page/index.html', customer)).body, /CONFIRMED-V1/);
    for (const p of ['page/main.html', 'page/MAIN.HTML', `shared/pages/${custom}/index.html`, `shared/Pages/${draftOnly}/marker.svg`]) {
      assert.equal((await get(root1 + p, customer)).statusCode, 404);
    }
    assert.equal((await get(root1 + 'page/assets/marker.svg', customer)).statusCode, 200);

    // Send both browser cookies to each host.
    await call('POST', '/api/workbench-users', { username: 'entry-admin2', role: 'admin', password: PWD });
    const wb = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'entry-admin2', password: PWD } });
    const both = `${cookieOf(wb.headers['set-cookie'])}; ${customer}`;
    const dualGrant = async (host?: string) => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/projects/${projectId}/review-pages/${draftOnly}/render?source=live&bootstrap=1`,
        headers: { cookie: both, ...(host ? { host } : {}) }
      });
      assert.equal(res.statusCode, 200, res.body);
      return new URL(res.json().assetRoot).pathname;
    };
    const read = (root: string, host?: string) =>
      app.inject({ method: 'GET', url: root + 'page/assets/marker.svg', headers: { cookie: both, ...(host ? { host } : {}) } });

    // On the review host the member identity counts (as in site-context): no draft files.
    const onReviewHost = await dualGrant(entryHost);
    assert.equal((await read(onReviewHost, entryHost)).statusCode, 404, 'review-host dual session reads draft files');
    const directScript = await get(`/api/projects/${projectId}/review-pages/${draftOnly}/v2/assets/marker.svg`, both);
    assert.equal(directScript.statusCode, 404, 'review-host dual session reads the draft asset directly');
    const directRender = await get(`/api/projects/${projectId}/review-pages/${draftOnly}/render`, both);
    assert.ok(!directRender.body.includes('NEXT-V2-UNCONFIRMED'), 'review-host dual session renders the draft');
    // Workbench + guest cookie (no member) on the review host: the guest identity decides.
    const link = await call('POST', `/api/projects/${projectId}/guest-links`, { scopeType: 'project', label: '入口访客' });
    const entry = await app.inject({ method: 'GET', url: link.sharePath, headers: { host: entryHost } });
    assert.equal(entry.statusCode, 302, entry.body);
    const wbGuest = `${cookieOf(wb.headers['set-cookie'])}; ${cookieOf(entry.headers['set-cookie'], 'suria_v2_guest')}`;
    const guestRender = await get(`/api/projects/${projectId}/review-pages/${draftOnly}/render?bootstrap=1`, wbGuest);
    assert.equal(guestRender.statusCode, 200, guestRender.body);
    const guestRoot = new URL(guestRender.json().assetRoot).pathname;
    assert.equal((await get(guestRoot + 'page/assets/marker.svg', wbGuest)).statusCode, 404, 'workbench + guest grant reads draft files');
    assert.equal((await get(`/api/projects/${projectId}/review-pages/${draftOnly}/v2/assets/marker.svg`, wbGuest)).statusCode, 404);

    // On the workbench host the workbench session allows the live preview to load its script.
    const g1 = await dualGrant();
    assert.equal((await read(g1)).statusCode, 200, 'workbench preview reads its page asset');
    // Grants follow their issuer when the customer's scope changes.
    const other = (await call('POST', `/api/projects/${projectId}/requirements`, { title: '其它需求' })).id as string;
    const custId = (app.db.prepare("SELECT id FROM project_members WHERE project_id = ? AND username = 'entry-cust'").get(projectId) as { id: string }).id;
    await call('PATCH', `/api/projects/${projectId}/members/${custId}`, { scopeType: 'requirement', scopeIds: [other] });
    assert.equal((await read(g1)).statusCode, 200);
    assert.equal((await read(onReviewHost, entryHost)).statusCode, 403);
    await call('PATCH', `/api/projects/${projectId}/members/${custId}`, { scopeType: 'project', scopeIds: [] });

    // Member logout invalidates the member grant and preserves the workbench grant.
    const g2 = await dualGrant();
    assert.equal((await read(g2)).statusCode, 200);
    await app.inject({ method: 'POST', url: `/api/projects/${projectId}/review-logout`, headers: { cookie: both, host: entryHost }, payload: {} });
    assert.equal((await read(g2)).statusCode, 200);
    assert.equal((await read(onReviewHost, entryHost)).statusCode, 403);

    // Workbench logout ends a grant whose draft rights came from that session.
    const g3 = await dualGrant();
    assert.equal((await read(g3)).statusCode, 200);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: both }, payload: {} });
    const after = await get(g3 + 'page/assets/marker.svg', customer, 'localhost');
    assert.ok([403, 404].includes(after.statusCode), `grant outlives the workbench logout: ${after.statusCode}`);
  });
});
