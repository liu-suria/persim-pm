import { saveAtomicPage } from './fixtures/atomic-page.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';

// v2.15: 「跨端流转与检查」 merged into the page graph — links that only live in a page's app.js are part of
// the graph, cross-endpoint jumps are not links, and the graph can show the published version.
describe('v2.15 page graph merge', () => {
  let dir: string;
  let app: FastifyInstance;
  let project: { id: string; slug: string };

  let endpoints: Array<{ id: string }>;
  let requirementId: string;

  type Node = { id: string; code: string; endpointId: string | null };
  type Edge = { id: string; sourcePageId: string; targetPageId: string | null; targetCode: string; origin: string };
  const graph = async (source = 'live') => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/page-graph?source=${source}` });
    assert.equal(res.statusCode, 200);
    return res.json() as { nodes: Node[]; edges: Edge[]; view: string; publishedVersionLabel: string | null };
  };

  async function createPage(code: string, endpointId: string) {
    const res = await app.inject({
      method: 'POST', url: `/api/requirements/${requirementId}/pages`,
      payload: { title: code, code, endpointId, initialHtml: '<div>no links</div>' }
    });
    assert.equal(res.statusCode, 201, res.body);
    const body = res.json();
    return { id: String(body.id ?? body.page?.id), code, endpointId } as Node;
  }

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-v215-graph-'));
    app = await createApp({ dbPath: join(dir, 'g.db'), seedDemo: true, logger: false });
    project = (await app.inject({ method: 'GET', url: '/api/projects' })).json().projects[0];
    endpoints = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}` })).json().endpoints as Array<{ id: string }>;
    requirementId = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/requirements` })).json().requirements[0].id;
  });

  after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a published-version export when nothing is published', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/menu-blueprint?format=markdown&source=published` });
    assert.equal(res.statusCode, 409);
  });

  it('reads same-endpoint jumps from package app.js and ignores cross-endpoint jumps', async () => {
    const base = await graph();
    assert.equal(base.view, 'live');
    assert.equal(base.publishedVersionLabel, null);

    // Two pages of one endpoint and one page of another endpoint, none linked yet.
    const from = await createPage('JS-FROM', endpoints[0].id);
    const to = await createPage('JS-TO', endpoints[0].id);
    const other = await createPage('JS-OTHER', endpoints[1].id);

    const saveScript = (script: string) => saveAtomicPage(app.db, from.id, '<main>From</main>',
      { assets: { 'assets/app.js': Buffer.from(script) } });
    saveScript(
      `document.querySelector('#go').onclick = () => { location.hash = '#page=${to.code}'; };\n` +
      `const crossEnd = '#page=${other.code}';\n`);

    const live = await graph();
    const scripted = live.edges.filter(e => e.sourcePageId === from.id && e.id.startsWith('js_'));
    assert.ok(scripted.some(e => e.targetPageId === to.id && e.origin === 'auto_scan'), 'app.js jump appears in the graph');
    assert.ok(!live.edges.some(e => e.sourcePageId === from.id && e.targetPageId === other.id), 'cross-endpoint jump is not a link');

    // Lineage reads the same links.
    const lineage = await app.inject({ method: 'GET', url: `/api/pages/${from.id}/lineage?source=live` });
    assert.equal(lineage.statusCode, 200);
    assert.ok(JSON.stringify(lineage.json()).includes(to.id));

    // A bad percent-escape in a script link must not fail the whole graph.
    saveScript(`location.hash = '#page=${to.code}';\nconst bad = '<a href="#page=%E0%A4%A">x</a>';\n`);
    assert.equal((await app.inject({ method: 'GET', url: `/api/projects/${project.id}/page-graph?source=live` })).statusCode, 200);
  });

  it('reports the published graph version and exports only pages frozen in that version', async () => {
    await createPage('BEFORE-PUBLISH', endpoints[0].id);
    confirmReleaseFixture(app, project.id);
    const snap = await app.inject({
      method: 'POST', url: `/api/projects/${project.id}/snapshots`, payload: { versionLabel: 'V215', activate: true }
    });
    assert.equal(snap.statusCode, 201);

    // Without workbench sign-in (auth off) the read stays on the published version, as before v2.15;
    // either way the response names the version so the workbench can label it.
    const liveAfter = await graph();
    assert.equal(liveAfter.publishedVersionLabel, 'V215');
    const published = await graph('published');
    assert.equal(published.view, 'published');
    assert.equal(published.publishedVersionLabel, 'V215');

    // The menu export follows the version: a page added after publishing is not in the published export.
    await createPage('AFTER-PUBLISH', endpoints[0].id);
    const exported = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/menu-blueprint?format=markdown&source=published` });
    assert.equal(exported.statusCode, 200);
    assert.ok(exported.body.includes('BEFORE-PUBLISH'));
    assert.ok(!exported.body.includes('AFTER-PUBLISH'));

    // An export that names the version on screen is refused once a different version is published.
    const stale = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/menu-blueprint?format=json&source=published&version=V-OLD` });
    assert.equal(stale.statusCode, 409);
    const current = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/menu-blueprint?format=json&source=published&versionId=${snap.json().snapshot.id}` });
    assert.equal(current.statusCode, 200);
  });
});
