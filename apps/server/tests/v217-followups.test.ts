import { writeLegacyBundle } from './fixtures/legacy-bundle.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { snapshotRows } from '../src/modules/review-access/snapshot-store.js';
import { pageSourceCacheSize, pageSourceReader } from '../src/modules/page-graph/page-scripts.js';
import { activeReviewSnapshot } from '../src/modules/review-access/snapshot-store.js';
import { buildProjectPageGraph, getPageLineageAndImpact } from '../src/modules/page-graph/graph-queries.js';

// v2.17: the follow-ups left by v2.15 — endpoint validation on page create, single-requirement spec packs,
// cached page-source scans, legacy pages without saved links, and version-true graph filters.
describe('v2.17 follow-ups', () => {
  let dir: string;
  let app: FastifyInstance;
  let project: { id: string; slug: string };
  let endpoints: Array<{ id: string }>;
  let requirements: Array<{ id: string; code: string }>;

  type Edge = { id: string; sourcePageId: string; targetPageId: string | null; targetCode: string };
  type Graph = {
    nodes: Array<{ id: string }>;
    edges: Edge[];
    view: string;
    versionEndpoints: Array<{ id: string; name: string }>;
    versionRequirements: Array<{ id: string; code: string }>;
  };
  const graph = async (source = 'live') => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/page-graph?source=${source}` });
    assert.equal(res.statusCode, 200, res.body);
    return res.json() as Graph;
  };
  // These cases scan link markup of old legacy pages: initial HTML is seeded as an older version's draft row.
  const createPage = async (code: string, { initialHtml, ...payload }: Record<string, unknown> = {}, reqId = requirements[0].id) => {
    const res = await app.inject({
      method: 'POST', url: `/api/requirements/${reqId}/pages`,
      payload: { title: code, code, endpointId: endpoints[0].id, ...payload }
    });
    assert.equal(res.statusCode, 201, res.body);
    const body = res.json();
    if (typeof initialHtml === 'string') {
      writeLegacyBundle(app.db, join(dir, 'assets'), { projectId: project.id, pageId: String(body.id ?? body.page?.id) }, { content: initialHtml });
    }
    return { id: String(body.id ?? body.page?.id), code, entryFile: String(body.entryFile ?? body.entry_file ?? `${code.toLowerCase()}.html`) };
  };

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-v217-'));
    app = await createApp({ dbPath: join(dir, 'g.db'), seedDemo: true, logger: false });
    project = (await app.inject({ method: 'GET', url: '/api/projects' })).json().projects[0];
    endpoints = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}` })).json().endpoints;
    requirements = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/requirements` })).json().requirements;
  });

  after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an unknown or other-project endpoint with 400 instead of a server error', async () => {
    for (const url of [`/api/requirements/${requirements[0].id}/pages`, `/api/projects/${project.id}/requirements/${requirements[0].id}/pages`]) {
      const res = await app.inject({ method: 'POST', url, payload: { title: 'Bad endpoint', endpointId: 'ep_missing' } });
      assert.equal(res.statusCode, 400, res.body);
      assert.match(res.json().error, /端不存在或不属于当前项目/);
    }
    // An endpoint of another project is refused the same way.
    const other = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Other v217', slug: 'other-v217' } });
    assert.ok(other.statusCode === 200 || other.statusCode === 201, other.body);
    const otherId = String(other.json().id ?? other.json().project?.id);
    const ep = await app.inject({ method: 'POST', url: `/api/projects/${otherId}/endpoints`, payload: { code: 'x', name: 'X', kind: 'mobile' } });
    assert.ok(ep.statusCode === 200 || ep.statusCode === 201, ep.body);
    const epId = String(ep.json().id ?? ep.json().endpoint?.id);
    const res = await app.inject({ method: 'POST', url: `/api/requirements/${requirements[0].id}/pages`, payload: { title: 'Foreign', endpointId: epId } });
    assert.equal(res.statusCode, 400, res.body);
  });

  it('scans pages whose markup lives only on disk or in a milestone, and caches the scan', async () => {
    const target = await createPage('V217-TARGET', { initialHtml: '<div>target</div>' });
    const diskOnly = await createPage('V217-DISK');
    const milestoneOnly = await createPage('V217-MS');

    const diskDir = join(dir, 'assets', project.slug, 'pages', diskOnly.id);
    mkdirSync(diskDir, { recursive: true });
    writeFileSync(join(diskDir, diskOnly.entryFile), `<a href="#page=${target.code}">去目标页</a>`);
    app.db.prepare(
      `INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, confirmed_at)
       VALUES ('ms_v217', ?, 'page_html', ?, 1, 'v1', ?, 'hash-v217', '2026-11-26T00:00:00.000Z')`
    ).run(project.id, milestoneOnly.id, `<button data-page-code="${target.code}">去目标页</button>`);

    const live = await graph();
    assert.ok(live.edges.some(e => e.sourcePageId === diskOnly.id && e.targetPageId === target.id), 'disk entry HTML jump is in the graph');
    assert.ok(live.edges.some(e => e.sourcePageId === milestoneOnly.id && e.targetPageId === target.id), 'milestone jump is in the graph');

    // Cached: a second read does not grow the cache; an edited file is re-read.
    const size = pageSourceCacheSize();
    await graph();
    assert.equal(pageSourceCacheSize(), size);
    writeFileSync(join(diskDir, diskOnly.entryFile), '<div>no more links here, longer text</div>');
    const edited = await graph();
    assert.ok(!edited.edges.some(e => e.sourcePageId === diskOnly.id && e.targetPageId === target.id), 'an edited entry file is re-read');
    writeFileSync(join(diskDir, diskOnly.entryFile), `<a href="#page=${target.code}">去目标页</a>`);

    // Published view: only the frozen documents count — later edits on disk do not leak in.
    confirmReleaseFixture(app, project.id);
    const snap = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/snapshots`, payload: { versionLabel: 'V217', activate: true } });
    assert.equal(snap.statusCode, 201, snap.body);
    const published = await graph('published');
    assert.equal(published.view, 'published');
    assert.ok(published.edges.some(e => e.sourcePageId === diskOnly.id && e.targetPageId === target.id), 'frozen document jump is in the published graph');
    writeFileSync(join(diskDir, diskOnly.entryFile), '<div>edited after publishing, no links</div>');
    const publishedAgain = await graph('published');
    assert.ok(publishedAgain.edges.some(e => e.sourcePageId === diskOnly.id && e.targetPageId === target.id), 'published graph ignores later disk edits');
  });

  it('never shows unconfirmed or post-publish markup to readers who may not see it (review fixes)', async () => {
    const target = await createPage('V217-T2', { initialHtml: '<div>target</div>' });
    const src = await createPage('V217-SRC');
    const srcDir = join(dir, 'assets', project.slug, 'pages', src.id);
    mkdirSync(srcDir, { recursive: true });
    writeFileSync(join(srcDir, src.entryFile), `<a href="#page=${target.code}">未定稿的跳转</a>`);
    const assets = join(dir, 'assets');
    const has = (g: ReturnType<typeof buildProjectPageGraph>) => g.edges.some(e => e.sourcePageId === src.id && e.targetPageId === target.id);

    // Drafts view for the workbench: the disk entry is scanned. For a customer (confirmed content only) it is not,
    // and the latest milestone is used instead — the same rule as the page body.
    assert.ok(has(buildProjectPageGraph(app.db, project.id, { readSources: pageSourceReader(app.db, assets, project) })));
    const customer = () => buildProjectPageGraph(app.db, project.id, { readSources: pageSourceReader(app.db, assets, project, undefined, { confirmedOnly: true }) });
    assert.ok(!has(customer()), 'unconfirmed disk markup is hidden from customers');
    app.db.prepare(
      `INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, confirmed_at)
       VALUES ('ms_v217_b', ?, 'page_html', ?, 1, 'v1', ?, 'hash-v217-b', '2026-11-26T00:00:00.000Z')`
    ).run(project.id, src.id, `<a href="#page=${target.code}">已定稿的跳转</a>`);
    assert.ok(has(customer()), 'confirmed milestone markup is shown to customers');

    // A published version without frozen fallback links must not pick up working drafts written after publishing.
    const snapshot = activeReviewSnapshot(app.db, project.id);
    assert.ok(snapshot?.manifest.catalog);
    const { fallbackLinks: _dropped, ...catalog } = snapshot.manifest.catalog;
    const older = { ...snapshot, manifest: { ...snapshot.manifest, catalog } } as typeof snapshot;
    // V217-TARGET was published with a draft that has no links; after publishing its draft gains a jump.
    const idOf = (code: string) => String((app.db.prepare('SELECT id FROM pages WHERE project_id = ? AND code = ?').get(project.id, code) as { id: string }).id);
    const published = idOf('V217-TARGET');
    const linked = idOf('V217-MS');
    assert.ok(snapshot.manifest.catalog.pages?.some(p => String(p.id) === published));
    app.db.prepare("UPDATE working_drafts SET content = ? WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? AND slot = 'current'")
      .run(`<a href="#page=V217-MS">发布后才加</a>`, project.id, published);
    app.db.prepare('DELETE FROM page_links WHERE source_page_id = ?').run(published);
    const live = buildProjectPageGraph(app.db, project.id, { readSources: pageSourceReader(app.db, assets, project) });
    assert.ok(live.edges.some(e => e.sourcePageId === published && e.targetPageId === linked), 'the drafts view sees the new jump');
    const publishedGraph = buildProjectPageGraph(app.db, project.id, { snapshot: older, readSources: pageSourceReader(app.db, assets, project, older) });
    assert.ok(!publishedGraph.edges.some(e => e.sourcePageId === published && e.targetPageId === linked), 'post-publish drafts stay out of the published graph');
  });

  it('keeps draft-saved jumps from customers when nothing is published (review round 2)', async () => {
    const a = await createPage('V217-RA');
    const b = await createPage('V217-RB', { initialHtml: '<div>b</div>' });
    const c = await createPage('V217-RC', { initialHtml: '<div>c</div>' });
    app.db.prepare(
      `INSERT INTO milestones (id, project_id, entity_type, entity_id, version, label, content, content_hash, confirmed_at)
       VALUES ('ms_v217_ra', ?, 'page_html', ?, 1, 'v1', ?, 'hash-v217-ra', '2026-11-26T00:00:00.000Z')`
    ).run(project.id, a.id, `<a href="#page=${b.code}">已定稿去 B</a>`);
    // An unconfirmed legacy draft (old data) holds a jump the confirmed milestone does not.
    writeLegacyBundle(app.db, join(dir, 'assets'), { projectId: project.id, pageId: a.id }, { content: `<a href="#page=${c.code}">草稿里去 C</a>` });

    const assets = join(dir, 'assets');
    const read = (confirmedOnly: boolean) =>
      buildProjectPageGraph(app.db, project.id, { readSources: pageSourceReader(app.db, assets, project, undefined, { confirmedOnly }) });
    const targets = (g: ReturnType<typeof buildProjectPageGraph>) =>
      g.edges.filter(e => e.sourcePageId === a.id).map(e => ({ to: e.targetPageId, label: e.triggerLabel }));
    const team = targets(read(false));
    assert.ok(team.some(e => e.to === c.id), 'the team sees the draft jump');
    const customer = targets(read(true));
    assert.ok(customer.some(e => e.to === b.id && e.label === '已定稿去 B'), 'customers see the confirmed jump');
    assert.ok(!customer.some(e => e.to === c.id || e.label.includes('草稿')), 'customers do not see the draft jump or its label');
    const lineage = getPageLineageAndImpact(app.db, project.id, a.id, null, undefined, pageSourceReader(app.db, assets, project, undefined, { confirmedOnly: true }));
    assert.ok(lineage && !JSON.stringify(lineage).includes('草稿里去 C'), 'the page\'s upstream/downstream view hides it too');
  });

  it('lists the endpoints and requirements of the version being shown', async () => {
    const published = await graph('published');
    const before = published.versionRequirements.map(r => r.id);
    assert.ok(before.length > 0);
    assert.ok(published.versionEndpoints.length > 0);

    const created = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/requirements`, payload: { title: '发布后新增的需求' } });
    assert.ok(created.statusCode === 200 || created.statusCode === 201, created.body);
    const newReqId = String(created.json().id ?? created.json().requirement?.id);
    // Without workbench sign-in the route serves the published version, so read the drafts directly.
    const live = buildProjectPageGraph(app.db, project.id);
    assert.ok(live.versionRequirements.some(r => r.id === newReqId), 'drafts list the new requirement');
    const stillPublished = await graph('published');
    assert.ok(!stillPublished.versionRequirements.some(r => r.id === newReqId), 'published version does not');
    assert.deepEqual(stillPublished.versionRequirements.map(r => r.id), before);
  });

  it('reads only the target requirement when filtering snapshot pages', () => {
    const manifest = {
      pages: [
        { id: 'p1', code: 'A', title: 'A', requirementId: 'r1' },
        { id: 'p2', code: 'B', title: 'B', requirementId: 'r2' }
      ],
      requirements: [],
      catalog: { pages: [{ id: 'p1', requirement_id: 'r1', code: 'A' }, { id: 'p2', requirement_id: 'r2', code: 'B' }, { id: 'p3', code: 'C' }] }
    };
    const snap = { manifest } as unknown as Parameters<typeof snapshotRows>[0];
    assert.deepEqual(snapshotRows(snap, 'pages', 'r2').map(r => r.id), ['p2']);
    assert.deepEqual(snapshotRows(snap, 'pages').map(r => r.id), ['p1', 'p2', 'p3']);
    const legacy = { manifest: { ...manifest, catalog: undefined } } as unknown as Parameters<typeof snapshotRows>[0];
    assert.deepEqual(snapshotRows(legacy, 'pages', 'r1').map(r => r.id), ['p1']);
  });

  it('exports a single-requirement spec pack from the published version', async () => {
    const req = requirements[0];
    const res = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/export/spec-pack?requirementId=${req.code}` });
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.includes('V217-TARGET'), 'the requirement\'s pages are in the pack');
    assert.ok(res.body.includes('评审快照：V217'));
  });
});
