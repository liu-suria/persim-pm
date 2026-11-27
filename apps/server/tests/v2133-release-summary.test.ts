import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { diffManifests, type SnapshotManifest } from '../src/modules/review/snapshot-manifest.js';

describe('v2.13.3 release summary counts relation changes', () => {
  let app: FastifyInstance;
  let root: string, page: string, target: string;

  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
    const res = await app.inject({ method, url, payload });
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }
  const suggestions = () => ok('GET', root + '/snapshots/changelog-suggestions');

  beforeEach(async () => {
    app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
    const project = (await ok('POST', '/api/projects', { slug: 'release-summary', name: 'Release summary' })).id;
    root = `/api/projects/${project}`;
    const ep = (await ok('POST', root + '/endpoints', { code: 'H5', name: 'Mobile', kind: 'h5' })).id;
    const req = (await ok('POST', root + '/requirements', { title: 'Checkout', endpointId: ep })).id;
    page = (await ok('POST', `/api/requirements/${req}/pages`, { code: 'H5-001', title: 'Cart', initialHtml: '<main>Cart</main>', endpointId: ep })).id;
    target = (await ok('POST', `/api/requirements/${req}/pages`, { code: 'H5-002', title: 'Pay', initialHtml: '<main>Pay</main>', endpointId: ep })).id;
    confirmReleaseFixture(app, project);
    await ok('POST', root + '/snapshots', { versionLabel: 'R1', activate: true });
  });
  afterEach(async () => {
    await app.close();
  });

  it('nothing changed → no changed pages', async () => {
    const res = await suggestions();
    assert.equal(res.diff.changedPages.length, 0);
  });

  it('a new jump rule marks its page as changed (relations only) and the draft notes say so', async () => {
    await ok('POST', root + '/flow-rules', { pageId: page, triggerLabel: '去支付', actionType: 'forward', targetPageId: target });
    const res = await suggestions();
    const changed = res.diff.changedPages as Array<{ id: string; relationsOnly?: boolean }>;
    assert.deepEqual(changed.map(p => p.id), [page]);
    assert.equal(changed[0].relationsOnly, true);
    assert.match(JSON.stringify(res), /跳转规则 \/ 页面通知调整/);
  });

  it('a new page notification counts too', async () => {
    await ok('POST', `${root}/pages/${page}/notifications`, { title: '下单成功', triggerEvent: 'order_paid' });
    const res = await suggestions();
    assert.deepEqual((res.diff.changedPages as Array<{ id: string }>).map(p => p.id), [page]);
  });

  it('changing only the structured 改版要点 counts as a page change', async () => {
    app.db.prepare('UPDATE pages SET change_items_json=? WHERE id=?').run(JSON.stringify([{ tag: '修改', text: '按钮吸底' }]), page);
    const res = await suggestions();
    const changed = res.diff.changedPages as Array<{ id: string; relationsOnly?: boolean }>;
    assert.deepEqual(changed.map(p => p.id), [page]);
    assert.equal(changed[0].relationsOnly, true);
  });

  it('a release published before fingerprints still catches a 改版要点-only change (from its frozen catalog)', async () => {
    const row = app.db.prepare("SELECT id, manifest_json FROM review_snapshots WHERE status='active'").get() as { id: string; manifest_json: string };
    const manifest = JSON.parse(row.manifest_json);
    for (const pg of manifest.pages) { delete pg.relationsHash; delete pg.changeItemsJson; }
    app.db.prepare('UPDATE review_snapshots SET manifest_json=? WHERE id=?').run(JSON.stringify(manifest), row.id);
    assert.equal((await suggestions()).diff.changedPages.length, 0);
    app.db.prepare('UPDATE pages SET change_items_json=? WHERE id=?').run(JSON.stringify([{ tag: '修改', text: '按钮吸底' }]), page);
    assert.deepEqual(((await suggestions()).diff.changedPages as Array<{ id: string }>).map(p => p.id), [page]);
  });

  it('link ids alone do not count as a change (the HTML scanner re-creates links on save)', async () => {
    await ok('POST', root + '/flow-rules', { pageId: page, triggerLabel: '去支付', actionType: 'forward', targetPageId: target });
    await ok('POST', root + '/snapshots', { versionLabel: 'R2', activate: true });
    app.db.prepare("UPDATE page_links SET id = id || '-rescanned'").run();
    const res = await suggestions();
    assert.equal(res.diff.changedPages.length, 0);
  });

  it('releases published before relation hashes existed are never flagged just for that', () => {
    const page0 = {
      id: 'p1', projectId: 'x', requirementId: 'r1', code: 'H5-001', title: 'Cart', reviewStatus: 'ready',
      confirmedVersion: 1, contentHash: 'h', updatedAt: 't',
    };
    const previous = { capturedAt: 't', requirements: [], pages: [page0] } as unknown as SnapshotManifest;
    const current = { capturedAt: 't', requirements: [], pages: [{ ...page0, relationsHash: 'abc' }] } as unknown as SnapshotManifest;
    assert.equal(diffManifests(current, previous, null).changedPages.length, 0);
  });
});
