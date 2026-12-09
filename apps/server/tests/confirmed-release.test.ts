import { createSharedAsset, publishSharedAsset, saveSharedDraft } from '../src/modules/prototype-v2/shared-assets.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
  app.inject({method, url, payload, headers: { cookie }});
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, url + ' ' + res.body.slice(0, 350));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const draft = async (type: string, id: string, content: string) => {
  if (type === 'page_html') return void saveAtomicPage(app.db, id, content);
  const url = '/api/drafts/' + type + '/' + id;
  await ok('PUT', url, {content, expectedRevision: (await ok('GET', url)).revision});
};
const confirm = (entityType: string, entityId: string) => ok('POST', '/api/milestones', {entityType, entityId});
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'confirmed-release-'));
  app = await createApp({ dbPath: join(root, 'db.sqlite'), requireAuth: true, seedDemo: false });
  const setup = await app.inject({method: 'POST', url: '/api/auth/setup', payload: {username: 'owner', password: 'Test-confirmed-release'}});
  cookie = 'suria_v2_session=' + setup.cookies.find(c => c.name === 'suria_v2_session')!.value;
  project = (await ok('POST', '/api/projects', {name: 'Release', slug: 'release'})).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', {title: 'Requirement'})).id;
  page = (await ok('POST', '/api/requirements/' + req + '/pages', {title: 'Page'})).id;
  saveAtomicPage(app.db, page, '<main>HTML-A</main>');
});
afterEach(async () => { await app.close(); rmSync(root, {recursive: true, force: true}); });

it('preflight and publish report the same unconfirmed changes and require explicit acknowledgement', async () => {
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await draft('requirement_prd', req, 'PRD-B');
  const res = await send('POST', base + '/snapshots', {activate: true, acknowledgeUnconfirmed: 'true'});
  assert.equal(res.statusCode, 409);
  const changes = (await ok('GET', base + '/snapshots/preflight')).unconfirmed;
  assert.deepEqual(res.json().unconfirmed, changes);
  assert.deepEqual(changes.map((c: {id: string; type: string; reason: string}) => [c.id,c.type,c.reason]),
    [[req,'requirement','draft_changed'], [page,'page','never_confirmed']]);
  assert.ok(changes.every((c: {code: string; title: string}) => c.code && c.title));
  assert.deepEqual((await ok('GET', base + '/snapshots')).snapshots, []);
  const released = await ok('POST', base + '/snapshots', {activate: true, acknowledgeUnconfirmed: true});
  assert.deepEqual(released.snapshot.excludedUnconfirmed, changes);
  assert.deepEqual((await ok('GET', base + '/snapshots')).snapshots[0].excludedUnconfirmed, changes);
});

it('review, delivery and developer handoff stay on confirmed A across later drafts and milestones', async () => {
  const logo = createSharedAsset(app.db, { projectId: project, logicalPath: 'brand/logo.svg', kind: 'svg', content: '<svg><title>A</title></svg>' });
  publishSharedAsset(app.db, logo.id, 'test');
  const files = (v: string) => saveAtomicPage(app.db, page,
    `<div data-view-outlet></div><template data-view="home" data-default><main>HTML-${v}</main></template>
     <template data-view="second"><img src="./assets/logo.png">SCREEN-${v}</template>`,
    { assets: { 'assets/logo.png': Buffer.from('IMAGE-' + v) } });
  const packageA = files('A').packageId;
  const { flow } = await ok('POST', base + '/requirements/' + req + '/flows', { title: 'Customer journey', nodes: [{ pageId: page }] });
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  await draft('requirement_prd', req, 'PRD-B');
  await draft('page_html', page, '<main>HTML-B</main>');
  files('B');
  saveSharedDraft(app.db, logo.id, '<svg><title>B</title></svg>');
  publishSharedAsset(app.db, logo.id, 'test');
  const omitted = (await ok('POST', '/api/requirements/' + req + '/pages', {title:'NEVER-CONFIRMED', initialHtml:'<main>Unpublished</main>'})).id;
  const snap = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot;
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  assert.equal((await ok('GET', base + '/review-requirements/' + req + '/content')).previewMarkdown, 'PRD-A');
  assert.match(await ok('GET', base + '/review-pages/' + page + '/render'), /HTML-A/);
  assert.match(await ok('GET', base + '/review-pages/' + page + '/render?entry=second'), /SCREEN-A/);
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/v2/assets/logo.png?pkg=' + packageA), 'IMAGE-A');
  const pack = await ok('GET', base + '/export/spec-pack');
  assert.match(pack, /PRD-A/);
  assert.doesNotMatch(pack, /PRD-B|NEVER-CONFIRMED/);
  assert.deepEqual((await ok('GET', base + '/review-data')).pages.map((p: {id:string}) => p.id), [page]);
  assert.equal((await send('GET', base + '/review-pages/' + omitted + '/render')).statusCode, 404);
  const {token} = await ok('POST', base + '/dev-tokens', {label:'Release reader', track:'product'});
  const headers = {authorization:'Bearer ' + token};
  const response = await app.inject({method:'GET', url:'/api/dev/handoff?requirementId=' + req, headers});
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().snapshot.id, snap.id);
  const mcp = await app.inject({method:'POST', url:'/dev-mcp', headers, payload:{
    jsonrpc:'2.0', id:1, method:'tools/call', params:{name:'get_dev_handoff',arguments:{requirementId:req}}
  }});
  assert.equal(mcp.statusCode, 200, mcp.body);
  assert.deepEqual(JSON.parse(mcp.json().result.content[0].text), response.json());
  const handoff = response.json().confirmedRequirements[0];
  const bundle = handoff.pages[0].files as Array<{path:string; base64:string}>;
  const content = (name: string) => Buffer.from(bundle.find(f => f.path.endsWith(name))!.base64, 'base64').toString();
  assert.match(content('index.html'), /SCREEN-A/);
  assert.equal(content('assets/logo.png'), 'IMAGE-A');
  const shared = response.json().sharedFiles;
  const pinned = shared.find((file: {path:string}) => file.path === 'brand/logo.svg');
  assert.equal(pinned.version, 2);
  assert.equal(Buffer.from(pinned.base64, 'base64').toString(), '<svg><title>B</title></svg>');
  assert.ok(!bundle.some(file => file.path.endsWith('brand/logo.svg')));
  const specResponse = await app.inject({ method: 'POST', url: '/dev-mcp', headers, payload: {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_requirement_spec', arguments: { requirementId: req } }
  } });
  assert.equal(specResponse.statusCode, 200);
  const spec = JSON.parse(specResponse.json().result.content[0].text);
  assert.deepEqual(spec.sharedFiles, shared);
  assert.deepEqual(spec.requirementFlows.map((f: { id: string }) => f.id), [flow.id]);
  assert.deepEqual(spec.requirement, handoff);
  assert.equal(handoff.milestone?.prdMarkdown, 'PRD-A');
  assert.match((handoff.pages[0].milestone as {html:string}).html, /HTML-A/);
});

it('historical change verdicts remain readable and contribute nothing to todos', async () => {
  await ok('POST', base + '/verdicts', {targetType:'project', snapshotId:'none', verdict:'changes_requested', note:'Old feedback'});
  const todos = await ok('GET', '/api/todos?projectId=' + project);
  assert.deepEqual(todos.items, []);
  assert.equal(todos.summary.total, 0);
  assert.equal(todos.summary.openVerdicts, undefined);
  assert.equal((await ok('GET', base + '/verdicts')).verdicts[0].note, 'Old feedback');
});

it('dependency-only edits block candidate activation and the recorded exclusion survives activation', async () => {
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  const saveMarker = (marker: string) => saveAtomicPage(app.db, page, '<main>Same HTML</main>',
    { assets: { 'assets/marker.svg': Buffer.from(marker) } });
  const packageA = saveMarker('confirmed').packageId;
  await confirm('page_html', page);
  const url = base + '/snapshots';
  const candidate = (await ok('POST', url, {})).snapshot;
  saveMarker('draft');
  const changes = (await ok('GET', url + '/preflight')).unconfirmed;
  assert.deepEqual(changes.map((c: {id: string; reason:string}) => [c.id,c.reason]), [[page,'draft_changed']]);
  const activate = url + '/' + candidate.id + '/activate';
  const blocked = await send('POST', activate, {});
  assert.equal(blocked.statusCode, 409);
  assert.deepEqual(blocked.json().unconfirmed, changes);
  assert.deepEqual((await ok('POST', activate, {acknowledgeUnconfirmed:true})).snapshot.excludedUnconfirmed, changes);
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/v2/assets/marker.svg?pkg=' + packageA), 'confirmed');
});

it('freezes the pointed PRD version and keeps a confirmed page whose parent has no PRD', async () => {
  await draft('requirement_prd', req, 'SELECTED-PRD');
  await confirm('requirement_prd', req);
  await draft('requirement_prd', req, 'LATER-MILESTONE');
  await confirm('requirement_prd', req);
  app.db.prepare('UPDATE requirements SET confirmed_version=1 WHERE id=?').run(req);
  const parent = (await ok('POST', base + '/requirements', {title:'Unconfirmed parent'})).id;
  const standalone = (await ok('POST', '/api/requirements/' + parent + '/pages', {title:'Standalone', initialHtml:'<main>Ready</main>'})).id;
  await confirm('page_html', standalone);
  await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true});
  const review = await ok('GET', base + '/review-data');
  assert.deepEqual(review.requirements.map((r:{id:string}) => r.id), [req]);
  assert.equal(review.requirements[0].previewMarkdown, 'SELECTED-PRD');
  assert.deepEqual(review.pages.map((r:{id:string}) => r.id), [standalone]);
  const {token} = await ok('POST', base + '/dev-tokens', {label:'Reader', track:'frontend'});
  const handoff = await app.inject({url:'/api/dev/handoff', headers:{authorization:'Bearer ' + token}});
  assert.equal(handoff.statusCode, 200);
  assert.deepEqual(handoff.json().standalonePages.map((p:{id:string}) => p.id), [standalone]);
  assert.doesNotMatch(handoff.body, /LATER-MILESTONE/);
});

it('a view retired in the active release stays unavailable', async () => {
  saveAtomicPage(app.db, page, '<div data-view-outlet></div><template data-view="home" data-default>Home</template><template data-view="receipt">Receipt</template>');
  await confirm('page_html', page);
  const publish = () => ok('POST', base + '/snapshots', { activate: true, acknowledgeUnconfirmed: true });
  await publish();
  const url = base + '/review-pages/' + page + '/render?entry=receipt';
  assert.match(await ok('GET', url), /Receipt/);
  saveAtomicPage(app.db, page, '<main>Home</main>');
  await confirm('page_html', page);
  await publish();
  assert.equal((await send('GET', url)).statusCode, 404);
});
