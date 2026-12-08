import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';

let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string, page: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
  app.inject({method, url, payload, headers: { cookie }});
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, url + ' ' + res.body.slice(0, 350));
  return res.headers['content-type']?.includes('application/json') ? res.json() : res.body;
}
const draft = async (type: string, id: string, content: string) => {
  // These cases are about release behaviour of old legacy pages; nothing writes legacy page content any
  // more, so a later "edit" of one is modelled as changed old data on disk and in its draft row.
  if (type === 'page_html') return void writeLegacyBundle(app.db, join(root, 'assets'), {projectId: project, pageId: id}, {content});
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
  // A page an older version left as legacy content (a draft row, no v2 head).
  page = (await ok('POST', '/api/requirements/' + req + '/pages', {title: 'Page'})).id;
  writeLegacyBundle(app.db, join(root, 'assets'), {projectId: project, pageId: page}, {content: '<main>HTML-A</main>'});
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
  const folder = join(root, 'assets/release/pages', page);
  mkdirSync(folder, { recursive: true });
  const files = (v: string) => {
    writeFileSync(join(folder, 'entries.json'), JSON.stringify([{code:'s',title:'Screen',file:'second.html'}]));
    writeFileSync(join(folder, 'second.html'), '<img src="../../logo.png">SCREEN-' + v);
    writeFileSync(join(folder, '../../logo.png'), 'IMAGE-' + v);
  };
  files('A');
  const { flow } = await ok('POST', base + '/requirements/' + req + '/flows', { title: 'Customer journey', nodes: [{ pageId: page }] });
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  await draft('requirement_prd', req, 'PRD-B');
  await draft('page_html', page, '<main>HTML-B</main>');
  files('B');
  const omitted = (await ok('POST', '/api/requirements/' + req + '/pages', {title:'NEVER-CONFIRMED', initialHtml:'<main>Unpublished</main>'})).id;
  const snap = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot;
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  assert.equal((await ok('GET', base + '/review-requirements/' + req + '/content')).previewMarkdown, 'PRD-A');
  assert.match(await ok('GET', base + '/review-pages/' + page + '/render'), /HTML-A/);
  assert.match(await ok('GET', base + '/review-pages/' + page + '/render?entry=second.html'), /SCREEN-A/);
  // Project-level files are taken from disk at publish time; the page's own screens stay confirmed.
  assert.equal(await ok('GET', '/project-assets/release/__review/' + snap.id + '/logo.png'), 'IMAGE-B');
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
  assert.match(Buffer.from(bundle.find(f => f.path.endsWith('/second.html'))!.base64,'base64').toString(), /SCREEN-A/);
  assert.ok(!bundle.some(f => f.path === 'logo.png'), 'shared files are not repeated per page');
  const shared = response.json().sharedFiles as Array<{path:string; base64:string}>;
  assert.equal(Buffer.from(shared.find(f => f.path === 'logo.png')!.base64,'base64').toString(),'IMAGE-B');
  const specResponse = await app.inject({ method: 'POST', url: '/dev-mcp', headers, payload: {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_requirement_spec', arguments: { requirementId: req } }
  } });
  assert.equal(specResponse.statusCode, 200);
  const spec = JSON.parse(specResponse.json().result.content[0].text);
  assert.deepEqual(spec.sharedFiles, shared);
  assert.deepEqual(spec.requirementFlows.map((f: { id: string }) => f.id), [flow.id]);
  assert.deepEqual(spec.requirement, handoff);
  assert.equal(handoff.milestone?.prdMarkdown, 'PRD-A');
  assert.equal((handoff.pages[0].milestone as {html:string}).html, '<main>HTML-A</main>');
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
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(directory, 'app.js'), '/* confirmed */');
  await confirm('page_html', page);
  const url = base + '/snapshots';
  const candidate = (await ok('POST', url, {})).snapshot;
  writeFileSync(join(directory, 'app.js'), '/* draft */');
  const changes = (await ok('GET', url + '/preflight')).unconfirmed;
  assert.deepEqual(changes.map((c: {id: string; reason:string}) => [c.id,c.reason]), [[page,'draft_changed']]);
  const activate = url + '/' + candidate.id + '/activate';
  const blocked = await send('POST', activate, {});
  assert.equal(blocked.statusCode, 409);
  assert.deepEqual(blocked.json().unconfirmed, changes);
  assert.deepEqual((await ok('POST', activate, {acknowledgeUnconfirmed:true})).snapshot.excludedUnconfirmed, changes);
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/__review/' + candidate.id + '/app.js'), '/* confirmed */');
});

it('upgrade archives verifiable legacy dependencies once and preserves already published bytes', async () => {
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(directory, 'app.js'), '/* legacy A */');
  await confirm('page_html', page);
  const released = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  const original = app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(released)!.manifest_json;
  // Model the old storage layout, where only packageHash and packageFiles existed.
  app.db.exec('DROP TABLE milestone_asset_files; DROP TABLE milestone_asset_blobs; DROP TABLE milestone_page_packages;');
  for (let restart = 0; restart < 2; restart++) {
    await app.close();
    app = await createApp({dbPath:join(root, 'db.sqlite'), requireAuth:true, seedDemo:false});
    assert.equal(app.db.prepare('SELECT count(*) AS n FROM milestone_page_packages').get()!.n, 1);
  }
  assert.equal(app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(released)!.manifest_json, original);
  writeFileSync(join(directory, 'app.js'), '/* legacy B */');
  const next = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/__review/' + next + '/app.js'), '/* legacy A */');
});

it('does not substitute changed files for an unverifiable legacy milestone', async () => {
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(directory, 'app.js'), '/* legacy A */');
  await confirm('page_html', page);
  app.db.exec('DELETE FROM milestone_page_packages');
  writeFileSync(join(directory, 'app.js'), '/* later B */');
  await app.close();
  app = await createApp({dbPath:join(root, 'db.sqlite'), requireAuth:true, seedDemo:false});
  const response = await send('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true});
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().unconfirmed.find((item:{id:string}) => item.id === page).reason, 'package_unavailable');
  assert.deepEqual((await ok('GET', base + '/snapshots')).snapshots, []);
  await confirm('page_html', page);
  await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true});
});

it('recovers a legacy package from frozen files when its working directory has moved on', async () => {
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(directory, 'app.js'), '/* legacy A */');
  await confirm('page_html', page);
  const first = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  app.db.prepare("UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,'$.confirmedOnly') WHERE id=?").run(first);
  app.db.exec('DELETE FROM milestone_page_packages');
  writeFileSync(join(directory, 'app.js'), '/* later B */');
  await app.close();
  app = await createApp({dbPath:join(root, 'db.sqlite'), requireAuth:true, seedDemo:false});
  const next = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/__review/' + next + '/app.js'), '/* legacy A */');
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

// v2.19.0: production milestones were confirmed before packages were recorded (no packageHash at all).
for (const fromRelease of [true, false]) {
  it('upgrade recovers a page confirmed before packages were recorded ' + (fromRelease ? 'from its release' : 'from disk'), async () => {
    const directory = join(root, 'assets/release/pages', page);
    mkdirSync(directory, {recursive:true});
    writeFileSync(join(directory, 'app.js'), '/* released A */');
    await draft('requirement_prd', req, 'PRD-A');
    await confirm('requirement_prd', req);
    await confirm('page_html', page);
    if (fromRelease) await ok('POST', base + '/snapshots', {activate:true});
    // Model the oldest layout: no package tables, no package fields, releases not confirmed-only.
    app.db.exec('DROP TABLE milestone_asset_files; DROP TABLE milestone_asset_blobs; DROP TABLE milestone_page_packages;');
    app.db.prepare(`UPDATE milestones SET summary_json=json_remove(summary_json,'$.packageHash','$.packageFiles') WHERE entity_type='page_html'`).run();
    app.db.exec(`UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,'$.confirmedOnly')`);
    if (fromRelease) writeFileSync(join(directory, 'app.js'), '/* later B */');
    await app.close();
    app = await createApp({dbPath:join(root, 'db.sqlite'), requireAuth:true, seedDemo:false});
    const reasons = (await ok('GET', base + '/snapshots/preflight')).unconfirmed.map((u: {reason: string}) => u.reason);
    assert.ok(!reasons.includes('package_unavailable') && !reasons.includes('milestone_missing'), JSON.stringify(reasons));
    const next = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
    assert.equal(await ok('GET', base + '/review-pages/' + page + '/__review/' + next + '/app.js'), '/* released A */');
  });
}

const toOldestLayout = () => {
  app.db.exec('DROP TABLE milestone_asset_files; DROP TABLE milestone_asset_blobs; DROP TABLE milestone_page_packages;');
  app.db.prepare(`UPDATE milestones SET summary_json=json_remove(summary_json,'$.packageHash','$.packageFiles') WHERE entity_type='page_html'`).run();
  app.db.exec(`UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,'$.confirmedOnly')`);
};
const restart = async () => {
  await app.close();
  app = await createApp({dbPath:join(root, 'db.sqlite'), requireAuth:true, seedDemo:false});
};

it('an unrecorded page recovers from what customers saw, not from a newer candidate', async () => {
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(directory, 'app.js'), 'APPROVED');
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  await ok('POST', base + '/snapshots', {activate:true});
  const candidate = (await ok('POST', base + '/snapshots', {acknowledgeUnconfirmed:true})).snapshot.id;
  toOldestLayout();
  // Before confirmed-only releases a candidate captured whatever was on disk at the time.
  app.db.prepare("INSERT OR IGNORE INTO review_content_blobs(hash,bytes) VALUES('candidate-bytes',?)").run(Buffer.from('CANDIDATE'));
  app.db.prepare("UPDATE review_snapshot_files SET hash='candidate-bytes' WHERE snapshot_id=? AND path=?").run(candidate, 'assets/pages/' + page + '/app.js');
  await restart();
  const next = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/__review/' + next + '/app.js'), 'APPROVED');
});

it('a release that kept no files falls back to disk, and an unreadable folder does not stop startup', async () => {
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(join(directory, 'locked'), {recursive:true});
  writeFileSync(join(directory, 'app.js'), 'DISK');
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  const snap = (await ok('POST', base + '/snapshots', {activate:true})).snapshot.id;
  toOldestLayout();
  app.db.prepare("DELETE FROM review_snapshot_files WHERE snapshot_id=? AND path LIKE 'assets/pages/%'").run(snap);
  // First start: one page folder cannot be read. The service still starts; the page stays unrecovered.
  chmodSync(join(directory, 'locked'), 0o000);
  try { await restart(); } finally { chmodSync(join(directory, 'locked'), 0o700); }
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM milestone_page_packages').get()!.n, 0);
  await restart();
  const next = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  assert.equal(await ok('GET', base + '/review-pages/' + page + '/__review/' + next + '/app.js'), 'DISK');
});

it('a database-only page in a project without an asset folder is recovered as an empty package', async () => {
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  toOldestLayout();
  mkdirSync(join(root, 'assets'), {recursive:true});
  await restart();
  const reasons = (await ok('GET', base + '/snapshots/preflight')).unconfirmed.map((u: {reason: string}) => u.reason);
  assert.ok(!reasons.includes('package_unavailable'), JSON.stringify(reasons));
  await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true});
});

it('a screen retired in the active release does not come back from an older one', async () => {
  const directory = join(root, 'assets/release/pages', page);
  mkdirSync(directory, {recursive:true});
  writeFileSync(join(directory, 'retired.html'), 'OLD');
  await draft('requirement_prd', req, 'PRD-A');
  await confirm('requirement_prd', req);
  await confirm('page_html', page);
  const old = (await ok('POST', base + '/snapshots', {activate:true})).snapshot.id;
  rmSync(join(directory, 'retired.html'));
  await confirm('page_html', page);
  const current = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  assert.notEqual(old, current);
  toOldestLayout();
  app.db.prepare("DELETE FROM review_snapshot_files WHERE snapshot_id=? AND path LIKE 'assets/pages/%'").run(current);
  await restart();
  const next = (await ok('POST', base + '/snapshots', {activate:true, acknowledgeUnconfirmed:true})).snapshot.id;
  assert.equal((await send('GET', base + '/review-pages/' + page + '/__review/' + next + '/retired.html')).statusCode, 404);
});
