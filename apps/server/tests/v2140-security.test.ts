import { legacyPagePut } from './fixtures/legacy-bundle.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { outbound } from '../src/utils/outbound.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { savePersonalPushConfig } from '../src/modules/notifications/push-channels.js';
import { createNotification } from '../src/modules/notifications/delivery.js';
import { isPersonalReviewWrite } from '../src/modules/isolation/host-guard.js';

const password = 'Fixture-Only-2026';
const host = 'review.security.test';
type Body = Record<string, unknown>;

describe('v2.14.0 security boundaries with authentication enabled', () => {
  let app: FastifyInstance;
  let dir: string, admin: string, project: string, other: string, base: string;
  let visible: string, hidden: string, page: string, hiddenPage: string;

  // Personal review writes name the viewer the page was loaded for, as the 1.2.31 review page does.
  async function request(method: HTTPMethods, url: string, payload?: Body, cookie = admin, domain = 'localhost') {
    const headers: Record<string, string> = { cookie, host: domain };
    if (isPersonalReviewWrite(method, url.split('?')[0])) {
      const data = await app.inject({ url: url.replace(/^(\/api\/projects\/[^/]+).*/, '$1/review-data?lite=1'), headers });
      const viewer = data.headers['x-review-viewer'];
      if (viewer) headers['x-expected-viewer'] = String(viewer);
    }
    return app.inject({ method, url, payload, headers });
  }
  async function ok(method: HTTPMethods, url: string, payload?: Body, cookie = admin, domain = 'localhost') {
    // This file is about old legacy pages: a legacy page draft "save" seeds old data (nothing writes it any more).
    const legacy = legacyPagePut(app.db, join(dir, 'assets'), method, url, payload as Record<string, unknown> | undefined);
    if (legacy) return legacy;
    const res = await request(method, url, payload, cookie, domain);
    assert.ok(res.statusCode < 300, `${method} ${url} ${res.statusCode} ${res.body}`);
    return res.json();
  }
  async function login(url: string, username: string, domain = 'localhost') {
    const result = await request('POST', url, { username, password }, '', domain);
    assert.ok(result.statusCode < 300, result.body);
    const cookies = [result.headers['set-cookie']].flat();
    const cookie = cookies.find(c => c?.startsWith(url.endsWith('review-login') ? 'suria_v2_member=' : 'suria_v2_session='));
    assert.ok(cookie);
    return cookie.split(';')[0];
  }
  async function account(username: string, ids?: string[]) {
    const { user } = await ok('POST', '/api/workbench-users', { username, password, role: 'pm', projectIds: ids });
    return { id: user.id as string, cookie: await login('/api/auth/login', username) };
  }
  async function member(username = 'scoped', role = 'pm') {
    await ok('POST', base + '/members', { username, role, password, scopeType: 'requirement', scopeIds: [visible] });
    return login(base + '/review-login', username, host);
  }
  const review = (method: HTTPMethods, path: string, cookie: string, payload?: Body) =>
    request(method, base + path, payload, cookie, host);
  function upload(fileName: string, mimeType: string, workOrderId?: string) {
    return request('POST', base + '/work-orders/attachments', { fileName, mimeType, workOrderId,
      dataBase64: Buffer.from('fixture bytes').toString('base64') });
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-v2140-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true });
    admin = await login('/api/auth/setup', 'admin');
    project = (await ok('POST', '/api/projects', { name: 'A', slug: 'site-a', publicDomain: host })).id;
    other = (await ok('POST', '/api/projects', { name: 'B', slug: 'site-b' })).id;
    base = '/api/projects/' + project;
    visible = (await ok('POST', base + '/requirements', { title: 'Visible', code: 'R1' })).id;
    hidden = (await ok('POST', base + '/requirements', { title: 'Hidden', code: 'R2' })).id;
    page = (await ok('POST', `/api/requirements/${visible}/pages`, { title: 'Page A', code: 'P1', initialHtml: '<main>A</main>' })).id;
    hiddenPage = (await ok('POST', `/api/requirements/${hidden}/pages`, { title: 'Page B', code: 'P2', initialHtml: '<main>B</main>' })).id;
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('clusters only visible annotations and converts them once on the formal review host', async () => {
    const pm = await member('cluster-pm');
    const customer = await member('cluster-customer','customer');
    const annotations = base + '/annotations';
    async function annotate(targetId: string, content: string, category='feedback') {
      return (await ok('POST', annotations, {targetType:'requirement', targetId, content, category})).annotation.id;
    }
    const first = await annotate(visible,'Mandatory fix','bug');
    const second = await annotate(visible,'Related context');
    const denied = await annotate(hidden,'Private annotation');
    const summary = '/annotations/summarize-and-cluster';
    const convert = '/annotations/batch-to-work-order';
    assert.equal((await review('POST',summary,customer,{})).statusCode,403);
    assert.equal((await review('POST',convert,customer,{annotationIds:[first]})).statusCode,403);
    const grouped = await review('POST',summary,pm,{});
    assert.equal(grouped.statusCode,200,grouped.body);
    assert.equal(grouped.json().totalAnnotations,2);
    assert.ok(!grouped.body.includes('Private annotation'));
    assert.equal((await review('POST',convert,pm,{annotationIds:[first,denied]})).statusCode,403);
    assert.equal((await review('POST',convert,pm,{annotationIds:[first,'missing']})).statusCode,404);
    const selection = {annotationIds:[first,second], priority:'p2'};
    const created = await review('POST',convert,pm,selection);
    assert.equal(created.statusCode,201,created.body);
    const id = created.json().workOrderId;
    assert.equal(created.json().linkedAnnotationCount,2);
    const row = app.db.prepare('SELECT priority, created_by FROM work_orders WHERE id=?').get(id)!;
    assert.equal(row.priority,'p0');
    assert.equal(row.created_by,'cluster-pm');
    const reused = await review('POST',convert,pm,selection);
    assert.equal(reused.statusCode,200,reused.body);
    assert.equal(reused.json().workOrderId,id);
    assert.equal(reused.json().created,false);
  });

  it('S1 isolates new uploads, legacy files and already captured snapshot entries', async () => {
    const cookie = await member();
    const result = await upload('notes.txt', 'text/plain');
    assert.equal(result.statusCode, 201, result.body);
    const att = result.json().attachment;
    const stored = String(app.db.prepare('SELECT storage_path FROM work_order_attachments WHERE id = ?').get(att.id)?.storage_path);
    const current = join(dir, 'assets-private', stored);
    const legacy = join(dir, 'assets', stored);
    assert.ok(existsSync(current) && !existsSync(legacy));
    assert.equal((await request('GET', att.url)).body, 'fixture bytes');
    mkdirSync(dirname(legacy), { recursive: true });
    renameSync(current, legacy); // Model a pre-upgrade upload with its original row and file.
    assert.equal((await request('GET', att.url)).body, 'fixture bytes');
    const rel = stored.slice('site-a/'.length);
    const asset = '/project-assets/site-a/';
    writeFileSync(join(dir, 'assets', 'site-a', 'safe.css'), 'p{}');
    assert.equal((await request('GET', asset + rel, undefined, cookie, host)).statusCode, 404);
    const bootstrap = base + '/review-pages/' + page + '/render?bootstrap=1';
    async function assertRuntimeDenied(reader: string, domain: string) {
      const data = await ok('GET', bootstrap, undefined, reader, domain);
      const assetRoot = new URL(data.assetRoot).pathname;
      const response = await app.inject({ url: assetRoot + 'shared/' + rel, headers: { host: domain, origin: 'null' } });
      assert.equal(response.statusCode, 403, response.body);
    }
    await assertRuntimeDenied(admin, 'localhost');
    const draftUrl = '/api/drafts/page_html/' + page;
    await ok('PUT', draftUrl, {expectedRevision:(await ok('GET', draftUrl)).revision, content:'<link rel="stylesheet" href="../../safe.css"><main>Page</main>'});
    confirmReleaseFixture(app, project);
    const { snapshot } = await ok('POST', base + '/snapshots', { activate: true });
    assert.equal(app.db.prepare('SELECT 1 FROM review_snapshot_files WHERE snapshot_id=? AND path=?')
      .get(snapshot.id, 'assets/' + rel), undefined);
    // Seed the shape of an old snapshot using a known fixture blob.
    app.db.prepare(`INSERT INTO review_snapshot_files(snapshot_id,path,hash)
      SELECT snapshot_id,?,hash FROM review_snapshot_files WHERE snapshot_id=? AND path='assets/safe.css'`)
      .run('assets/' + rel, snapshot.id);
    assert.ok(app.db.prepare('SELECT 1 FROM review_snapshot_files WHERE snapshot_id=? AND path=?').get(snapshot.id, 'assets/' + rel));
    for (const prefix of ['', '__review/' + snapshot.id + '/']) {
      assert.equal((await request('GET', asset + prefix + 'safe.css', undefined, cookie, host)).body, 'p{}');
      assert.equal((await request('GET', asset + prefix + rel, undefined, cookie, host)).statusCode, 404);
    }
    await assertRuntimeDenied(cookie, host);
  });

  it('S2 dispatches personal pushes only to active authorized owners in both stores', async t => {
    const { id, cookie } = await account('permitted', [project]);
    const members = await member();
    const urls: string[] = [];
    t.mock.method(outbound, 'fetch', async (url: string) => {
      urls.push(url);
      return new Response('', { status: 200 });
    });
    // Numeric documentation address avoids DNS. All transport is intercepted in-process.
    const config = (suffix: string) => ({ enabled: true, channelType: 'webhook', endpoint: 'https://192.0.2.1/' + suffix });
    await ok('PUT', '/api/notifications/push-channel', config('all'));
    await ok('PUT', '/api/notifications/push-channel', config('selected'), cookie);
    await ok('PUT', base + '/review-push-channel', config('project'), cookie);
    await ok('PUT', base + '/review-push-channel', config('member'), members, host);
    const disabled = await account('inactive');
    await ok('PUT', '/api/notifications/push-channel', config('inactive'), disabled.cookie);
    await ok('PATCH', '/api/workbench-users/' + disabled.id, { disabled: true });
    for (const owner of ['user:deleted', 'unknown']) {
      for (const pid of [project, null]) savePersonalPushConfig(app.db, pid, owner, config(owner));
    }
    async function delivered(pid: string) {
      urls.length = 0;
      await ok('POST', '/api/projects/' + pid + '/release-notify', { title: 'Fixture' });
      return urls.map(url => new URL(url).pathname.slice(1)).sort();
    }
    assert.deepEqual(await delivered(project), ['all', 'member', 'project', 'selected']);
    assert.deepEqual(await delivered(other), ['all']);
    await ok('PATCH', '/api/workbench-users/' + id, { projectScopeMode: 'selected', projectIds: [] });
    assert.deepEqual(await delivered(project), ['all', 'member']);
  });

  it('S3 migrates legacy grants once and preserves selected-empty through purge and restart', async () => {
    const restricted = await account('limited', [other]);
    const unlimited = await account('unlimited');
    app.db.exec('ALTER TABLE users DROP COLUMN project_scope_mode');
    app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_18_workbench_project_scope'");
    runSchemaMigrations(app.db);
    const users = (await ok('GET', '/api/workbench-users')).users;
    assert.equal(users.find((u: { id: string }) => u.id === unlimited.id).projectScopeMode, 'all');
    assert.equal(users.find((u: { id: string }) => u.id === restricted.id).projectScopeMode, 'selected');
    assert.equal((await request('GET', base + '/requirements', undefined, restricted.cookie)).statusCode, 403);
    await ok('DELETE', '/api/projects/' + other);
    await ok('DELETE', '/api/projects/' + other + '/purge');
    await app.close();
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true });
    assert.deepEqual((await ok('GET', '/api/projects', undefined, restricted.cookie)).projects, []);
    assert.equal((await request('GET', base + '/requirements', undefined, unlimited.cookie)).statusCode, 200);
    const patch = (body: Body) => ok('PATCH', '/api/workbench-users/' + restricted.id, body);
    assert.equal((await patch({ projectScopeMode: 'all' })).user.projectScopeMode, 'all');
    assert.equal((await request('GET', base + '/requirements', undefined, restricted.cookie)).statusCode, 200);
    assert.equal((await patch({ projectScopeMode: 'selected', projectIds: [] })).user.projectScopeMode, 'selected');
    assert.equal((await request('GET', base + '/requirements', undefined, restricted.cookie)).statusCode, 403);
  });

  it('S4 filters verdict lists, receipts and counts by requirement and page', async () => {
    const reader = await member();
    const url = base + '/verdicts';
    for (const [targetType, targetId] of [['requirement', hidden], ['page', hiddenPage], ['page', page]]) {
      await ok('POST', url, { snapshotId: 'none', targetType, targetId, verdict: 'changes_requested' });
    }
    const body = { snapshotId: 'none', targetType: 'requirement', targetId: visible, verdict: 'approved' };
    const receipt = await ok('POST', url, body, reader, host);
    assert.equal(receipt.verdict.targetId, visible);
    for (const data of [receipt, await ok('GET', url, undefined, reader, host)]) {
      assert.deepEqual(new Set(data.verdicts.map((v: { targetId: string }) => v.targetId)), new Set([visible, page]));
      assert.deepEqual(data.summary, { approved: 1, changesRequested: 1 });
    }
    assert.equal((await review('POST', '/verdicts', reader, { ...body, targetId: hidden })).statusCode, 403);
    assert.deepEqual((await ok('GET', url + '?targetId=' + hidden, undefined, reader, host)).verdicts, []);
  });

  it('S5 scopes trash, milestone lists and every draft write to the resolved project', async () => {
    const { cookie } = await account('limited', [project]);
    const otherReq = (await ok('POST', '/api/projects/' + other + '/requirements', { title: 'Other' })).id;
    for (const req of [visible, otherReq]) {
      const draft = '/api/drafts/requirement_prd/' + req;
      const saved = await ok('PUT', draft, { content: 'fixture', expectedRevision: null });
      await ok('POST', draft + '/confirm', { expectedRevision: saved.revision });
    }
    // Older routes accepted a caller-supplied owner for these rows. Restore the actual owner
    // before either a project list or a project purge can use the stale foreign key.
    for (const table of ['working_drafts', 'milestones']) {
      app.db.prepare(`UPDATE ${table} SET project_id=? WHERE entity_id=?`).run(project, otherReq);
    }
    app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_20_draft_project_ownership'");
    runSchemaMigrations(app.db);
    for (const table of ['working_drafts', 'milestones']) {
      const row = app.db.prepare(`SELECT project_id, content FROM ${table} WHERE entity_id=?`).get(otherReq);
      assert.equal(row?.project_id, other);
      assert.equal(row?.content, 'fixture');
    }
    const ms = (await ok('GET', '/api/milestones', undefined, cookie)).milestones;
    assert.deepEqual(ms.map((m: { entityId: string }) => m.entityId), [visible]);
    assert.equal((await request('GET', '/api/milestones?projectId=' + other, undefined, cookie)).statusCode, 403);
    const draft = '/api/drafts/requirement_prd/' + visible;
    for (const [method, path] of [['PUT', ''], ['POST', '/confirm'], ['POST', '/restore'], ['POST', '/restore-previous']] as const) {
      const body = { content: 'forged', projectId: other, expectedRevision: null };
      assert.equal((await request(method, draft + path, body, cookie)).statusCode, 403);
      assert.equal((await request(method, draft + path, body)).statusCode, 400);
    }
    const msBody = { entityType: 'requirement_prd', entityId: otherReq, projectId: project };
    assert.equal((await request('POST', '/api/milestones', msBody, cookie)).statusCode, 403);
    assert.equal((await request('POST', '/api/milestones', msBody)).statusCode, 400);
    for (const id of [project, other]) await ok('DELETE', '/api/projects/' + id);
    assert.deepEqual((await ok('GET', '/api/projects/trash', undefined, cookie)).projects.map((p: { id: string }) => p.id), [project]);
  });

  it('S5 scopes annotation reads, writes, references and conversion', async () => {
    const { cookie } = await account('limited', [project]);
    const create = (projectId: string, reader: string) => ok('POST', '/api/annotations', { projectId, content: 'Fixture' }, reader);
    const mine = (await create(project, cookie)).annotation;
    const theirs = (await create(other, admin)).annotation;
    const list = await ok('GET', '/api/annotations', undefined, cookie);
    assert.deepEqual(list.annotations.map((a: { id: string }) => a.id), [mine.id]);
    assert.equal((await request('POST', '/api/annotations', { projectId: other, content: 'Denied' }, cookie)).statusCode, 403);
    assert.equal((await request('POST', '/api/annotations', { projectId: other, pageId: page, content: 'Denied' }, cookie)).statusCode, 403);
    assert.equal((await request('PATCH', '/api/annotations/' + theirs.id, { status: 'resolved' }, cookie)).statusCode, 403);
    const url = '/api/annotations/to-work-order';
    assert.equal((await request('POST', url, { projectId: other, annotationIds: [theirs.id] }, cookie)).statusCode, 403);
    assert.equal((await request('POST', url, { projectId: project, annotationIds: [mine.id, theirs.id] }, cookie)).statusCode, 404);
    assert.equal((await ok('POST', url, { projectId: project, annotationIds: [mine.id] }, cookie)).boundCount, 1);
  });

  it('counts and pages workbench annotations independently of a member cookie', async () => {
    const first = (await ok('POST','/api/annotations',{projectId:project,pageId:page,content:'Visible discussion'})).annotation;
    const second = (await ok('POST','/api/annotations',{projectId:project,pageId:hiddenPage,content:'Restricted discussion'})).annotation;
    const cookie = admin + '; ' + await member('inbox-reader');
    const url = '/api/todos?projectId='+project+'&kind=open_annotation&limit=1';
    const feed = await ok('GET',url,undefined,cookie);
    assert.equal(feed.summary.openAnnotations,2);
    assert.equal(feed.items.length,1);
    assert.ok(feed.nextCursor);
    const next = await ok('GET',url+'&cursor='+encodeURIComponent(feed.nextCursor),undefined,cookie);
    assert.deepEqual([feed.items[0].id,next.items[0].id].sort(),[first.id,second.id].sort());
    assert.equal(next.nextCursor,null);
  });

  it('S5 computes todo totals and notification counts before pagination and marking read', async () => {
    const { cookie } = await account('limited', [project]);
    for (const projectId of [project, other]) await ok('POST', '/api/annotations', { projectId, content: 'Todo' });
    const todo = await ok('GET', '/api/todos', undefined, cookie);
    assert.equal(todo.summary.total, 1);
    assert.equal(todo.summary.openAnnotations, 1);
    assert.deepEqual(todo.items.map((i: { projectId: string }) => i.projectId), [project]);
    const n = (projectId: string) => createNotification(app.db, { projectId, type: 'info', title: 'Inbox' });
    const mine = n(project);
    n(project);
    const theirs = n(other);
    app.db.prepare("UPDATE notifications SET created_at='2999' WHERE id=?").run(theirs.id);
    const inbox = await ok('GET', '/api/notifications?limit=1', undefined, cookie);
    assert.equal(inbox.items.length, 1);
    assert.equal(inbox.items[0].projectId, project);
    assert.equal(inbox.unreadCount, 2);
    assert.equal((await request('POST', '/api/notifications/' + theirs.id + '/read', {}, cookie)).statusCode, 403);
    await ok('POST', '/api/notifications/' + mine.id + '/read', {}, cookie);
    assert.equal((await ok('POST', '/api/notifications/read-all', {}, cookie)).count, 1);
    assert.equal((await ok('GET', '/api/notifications', undefined, cookie)).unreadCount, 0);
    assert.equal(app.db.prepare('SELECT 1 FROM notification_reads WHERE notification_id=?').get(theirs.id), undefined);
  });

  it('S5 checks project references in knowledge, lessons and PM skills, and rechecks issued previews', async () => {
    const limited = await account('limited', [project]);
    const rule = (await ok('POST', '/api/knowledge/rules', { projectId: other, title: 'Private rule', content: 'Fixture', enabled: false })).rule;
    const lesson = (await ok('POST', '/api/lessons', { projectId: other, title: 'Private lesson', summary: 'Fixture' })).lesson;
    assert.equal((await request('GET', '/api/knowledge-rules/' + rule.id + '/versions', undefined, limited.cookie)).statusCode, 403);
    assert.equal((await request('POST', '/api/lessons/' + lesson.id + '/dismiss', {}, limited.cookie)).statusCode, 403);
    assert.equal((await request('POST', '/api/pm-skills/idea/questions', { projectId: other, idea: 'Fixture' }, limited.cookie)).statusCode, 403);
    assert.deepEqual((await ok('GET', '/api/lessons', undefined, limited.cookie)).lessons, []);
    assert.ok(!(await ok('GET', '/api/knowledge/rules', undefined, limited.cookie)).rules.some((r: { id: string }) => r.id === rule.id));
    await ok('POST', '/api/knowledge/purge-disabled', {}, limited.cookie);
    assert.ok(app.db.prepare('SELECT id FROM knowledge_rules WHERE id=?').get(rule.id));

    const assetDir = join(dir, 'assets', 'site-a');
    mkdirSync(assetDir, { recursive: true });
    writeFileSync(join(assetDir, 'sample.css'), 'p{}');
    const grant = await ok('GET', base + '/review-pages/' + page + '/render?bootstrap=1', undefined, limited.cookie);
    const asset = new URL(grant.assetRoot).pathname + 'shared/sample.css';
    assert.equal((await app.inject({ url: asset })).statusCode, 200);
    await ok('PATCH', '/api/workbench-users/' + limited.id, { projectScopeMode: 'selected', projectIds: [] });
    assert.equal((await app.inject({ url: asset })).statusCode, 403);
  });

  it('S6 downloads with safe headers and rejects foreign work orders before storing bytes', async () => {
    const wo = (await ok('POST', base + '/work-orders', { title: 'Local', goal: 'Fixture' })).workOrder;
    const foreign = (await ok('POST', '/api/projects/' + other + '/work-orders', { title: 'Foreign', goal: 'Fixture' })).workOrder;
    assert.equal((await upload('document.txt', 'text/plain', foreign.id)).statusCode, 404);
    assert.equal(existsSync(join(dir, 'assets-private')), false);
    for (const [file, mime, expected] of [
      ['memo.html', 'text/html', 'application/octet-stream'],
      ['graphic.svg', 'image/svg+xml', 'application/octet-stream'],
      ['image.png', 'image/png', 'image/png']
    ]) {
      const res = await upload(file, mime, wo.id);
      assert.equal(res.statusCode, 201, res.body);
      const url = res.json().attachment.url;
      assert.equal((await request('GET', url, undefined, '')).statusCode, 401);
      const data = await request('GET', url);
      assert.equal(data.body, 'fixture bytes');
      assert.equal(data.headers['content-type'], expected);
      assert.match(String(data.headers['content-disposition']), /^attachment;/);
      assert.equal(data.headers['x-content-type-options'], 'nosniff');
      assert.equal(data.headers['content-security-policy'], "default-src 'none'; sandbox");
    }
  });

  it('S7 authorizes annotation targets and comment threads including PRD excerpts', async () => {
    const reader = await member();
    const body = { targetType: 'requirement', targetId: hidden, anchorText: 'Selected paragraph', content: 'Fixture' };
    const { annotation } = await ok('POST', base + '/annotations', body);
    await ok('POST', base + '/annotations/' + annotation.id + '/comments', { content: 'Private reply' });
    assert.equal((await review('GET', '/annotations/' + annotation.id + '/comments', reader)).statusCode, 403);
    assert.equal((await review('POST', '/annotations', reader, body)).statusCode, 403);
    assert.equal((await review('POST', '/annotations', reader, { targetType: 'page', targetId: hiddenPage, content: 'Denied' })).statusCode, 403);
    const current = (await ok('POST', base + '/annotations', { ...body, targetId: visible }, reader, host)).annotation;
    assert.equal(current.anchorText, body.anchorText);
    assert.equal(current.targetId, visible);
    assert.deepEqual((await ok('GET', base + '/annotations?targetType=requirement&targetId=' + visible, undefined, reader, host))
      .annotations.map((a: { id: string }) => a.id), [current.id]);
    assert.equal((await review('GET', '/annotations/' + current.id + '/comments', reader)).statusCode, 200);
  });

  it('S7 enforces issue and contract role permissions and requirement scope before mutations', async () => {
    const reader = await member('engineer', 'frontend');
    const customer = await member('customer', 'customer');
    const issue = { requirementId: visible, pageId: page, title: 'Fixture' };
    for (const [cookie, body] of [[customer, issue], [reader, { ...issue, requirementId: hidden }],
      [reader, { ...issue, pageId: hiddenPage }]] as const) {
      assert.equal((await review('POST', '/review-dev-issues', cookie, body)).statusCode, 403);
    }
    const { issue: denied } = await ok('POST', base + '/review-dev-issues', { title: 'Page only', pageId: hiddenPage });
    const { issue: allowed } = await ok('POST', base + '/review-dev-issues', issue, reader, host);
    assert.deepEqual((await ok('GET', base + '/review-dev-issues', undefined, reader, host)).issues.map((i: { id: string }) => i.id), [allowed.id]);
    const patch = (id: string, cookie: string) => review('PATCH', '/review-dev-issues/' + id, cookie, { reply: 'Update' });
    assert.equal((await patch(denied.id, reader)).statusCode, 403);
    assert.equal((await patch(allowed.id, customer)).statusCode, 403);
    assert.equal((await patch(allowed.id, reader)).statusCode, 200);
    for (const requirementId of [visible, hidden]) {
      const { contract } = await ok('POST', base + '/contracts', { requirementId, title: 'Contract', status: 'published',
        specText: JSON.stringify({ openapi: '3.0.3', paths: {} }) });
      const ack = (cookie: string) => review('POST', '/review-contracts/' + contract.id + '/ack', cookie, { note: 'Ack', expectedVersion: contract.version, specHash: contract.specHash });
      assert.equal((await ack(customer)).statusCode, 403);
      assert.equal((await ack(reader)).statusCode, requirementId === visible ? 200 : 403);
    }
  });

  it('S7 counts and revokes only the issuing account’s requirement tokens', async () => {
    const first = await member('dev_one', 'frontend');
    const second = await member('dev_one_extra', 'frontend');
    const prompt = (cookie: string) => ok('POST', base + '/review-dev-prompt', { requirementId: visible }, cookie, host);
    await prompt(first);
    await prompt(second);
    await ok('POST', base + '/review-agent-token/rotate', {}, first, host);
    // Exercise ownership migration from the old schema and its original issuance audits.
    app.db.exec(`DROP INDEX idx_dev_token_review_owner;
      ALTER TABLE dev_tokens DROP COLUMN review_owner;
      ALTER TABLE dev_tokens DROP COLUMN review_token_kind;
      DELETE FROM schema_migrations WHERE version='202611_v2_19_review_target_ownership'`);
    runSchemaMigrations(app.db);
    const count = async (cookie: string) => (await ok('GET', base + '/review-dev-prompt', undefined, cookie, host)).activeTokenCount;
    assert.equal(await count(first), 1);
    assert.equal((await ok('POST', base + '/review-dev-token/revoke', {}, first, host)).revoked, 1);
    assert.equal(await count(first), 0);
    assert.equal(await count(second), 1);
    assert.equal((await ok('GET', base + '/review-agent-guide', undefined, first, host)).tokenState.hasActiveToken, true);
  });

  it('S8 returns explicit canEditSpec false for a PM member in full and lite review-data', async () => {
    const reader = await member();
    const url = base + '/review-data';
    assert.equal((await ok('GET', url, undefined, reader, host)).memberPermissions.canEditSpec, true);
    const { dictionaries } = await ok('GET', base + '/dictionaries');
    const roles = dictionaries.memberRoles.map((r: { key: string }) => r.key === 'pm' ? { ...r, canEditSpec: false } : r);
    await ok('PUT', base + '/dictionaries', { memberRoles: roles });
    for (const query of ['', '?lite=1']) {
      assert.equal((await ok('GET', url + query, undefined, reader, host)).memberPermissions.canEditSpec, false);
    }
    assert.equal((await review('PATCH', '/review-pages/' + page + '/spec', reader, { specMd: 'No' })).statusCode, 403);
  });

  async function grantTokens(cookie: string) {
    const prompt = await ok('POST', base + '/review-dev-prompt', { requirementId: visible, track: 'fullstack' }, cookie, host);
    const requirement = prompt.rawToken as string;
    assert.ok(!prompt.prompt.includes(requirement));
    assert.ok(requirement);
    const personal = await ok('POST', base + '/review-agent-token/rotate', {}, cookie, host);
    return [personal.rawToken as string, requirement];
  }

  function bearer(token: string, url: string, payload?: Body) {
    return app.inject({ method: payload ? 'POST' : 'GET', url, payload,
      headers: { authorization: 'Bearer ' + token, host: 'localhost' } });
  }

  it('B1 revalidates both token issuers on gateway and product MCP after disable, delete or role loss', async () => {
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    for (const change of ['disable', 'delete', 'role'] as const) {
      const cookie = await member(change, 'fullstack');
      const tokens = await grantTokens(cookie);
      const id = app.db.prepare('SELECT id FROM project_members WHERE project_id=? AND username=?').get(project, change)!.id;
      for (const token of tokens) {
        assert.equal((await bearer(token, '/api/dev/handoff')).statusCode, 200);
        assert.equal((await bearer(token, '/mcp', ping)).statusCode, 200);
      }
      const url = base + '/members/' + id;
      if (change === 'delete') await ok('DELETE', url);
      else await ok('PATCH', url, change === 'disable' ? { enabled: false } : { role: 'customer' });
      // Simulate a previously issued token whose eager revocation did not run.
      app.db.prepare('UPDATE dev_tokens SET revoked_at=NULL WHERE review_owner=?').run('member:' + id);
      for (const token of tokens) {
        for (const path of ['/api/dev/handoff', '/mcp', '/dev-mcp']) {
          assert.equal((await bearer(token, path, path.includes('mcp') ? ping : undefined)).statusCode, 401);
        }
      }
    }
  });

  it('B1 scopes REST and MCP handoffs to live grants and the originating requirement', async () => {
    for (const req of [visible, hidden]) {
      const path = '/api/drafts/requirement_prd/' + req;
      const saved = await ok('PUT', path, { content: 'PRD-' + req, expectedRevision: null });
      await ok('POST', path + '/confirm', { expectedRevision: saved.revision });
    }
    const cookie = await member('handoff', 'fullstack');
    const [personal, requirement] = await grantTokens(cookie);
    const id = app.db.prepare("SELECT id FROM project_members WHERE username='handoff'").get()!.id;
    const url = base + '/members/' + id;
    const rpc = (name: string, args: Body = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    await ok('POST', base + '/review-dev-issues', { pageId: hiddenPage, title: 'hidden page-only issue' });
    for (const token of [personal, requirement]) {
      const res = await bearer(token, '/api/dev/handoff');
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().confirmedRequirements.map((r: { id: string }) => r.id), [visible]);
      assert.ok(!res.body.includes('hidden page-only issue'));
      const handoff = await bearer(token, '/dev-mcp', rpc('get_dev_handoff'));
      assert.ok(!handoff.body.includes('PRD-' + hidden));
      assert.equal((await bearer(token, '/dev-mcp', rpc('get_requirement_spec', { requirementId: hidden }))).json().result.isError, true);
    }
    await ok('PATCH', url, { scopeIds: [visible, hidden] });
    assert.equal((await bearer(personal, '/api/dev/handoff')).json().confirmedRequirements.length, 2);
    assert.equal((await bearer(requirement, '/api/dev/handoff')).json().confirmedRequirements.length, 1);
    await ok('PATCH', url, { scopeIds: [hidden] });
    assert.equal((await bearer(personal, '/api/dev/handoff')).json().confirmedRequirements[0].id, hidden);
    assert.equal((await bearer(requirement, '/api/dev/handoff')).statusCode, 401);
  });

  it('B2 revokes ambiguous legacy review tokens once with a visible reissue audit', async () => {
    const cookie = await member('legacy', 'fullstack');
    const [old] = await grantTokens(cookie);
    const ordinary = (await ok('POST', base + '/dev-tokens', { label: 'review:automation', track: 'product' })).token;
    const id = app.db.prepare("SELECT id FROM dev_tokens WHERE review_token_kind='personal'").get()!.id;
    app.db.prepare('UPDATE dev_tokens SET review_owner=NULL, review_token_kind=NULL WHERE id=?').run(id);
    for (let i = 0; i < 2; i++) {
      app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_21_review_token_access'");
      runSchemaMigrations(app.db);
    }
    assert.ok((await ok('GET', base + '/dev-tokens')).tokens.find((t: { id: string }) => t.id === id).revokedAt);
    assert.equal(app.db.prepare("SELECT count(*) AS n FROM audit_logs WHERE entity_id=? AND action='review_token.reissue_required'").get(id)?.n, 1);
    assert.ok((await request('GET', '/api/audit-logs')).body.includes('review_token.reissue_required'));
    const [fresh] = await grantTokens(cookie);
    assert.equal((await bearer(old, '/api/dev/handoff')).statusCode, 401);
    for (const token of [ordinary, fresh]) assert.equal((await bearer(token, '/api/dev/handoff')).statusCode, 200);
  });

  it('B3 delivers annotation and page notifications only to members who see them in the inbox', async t => {
    const readers = [await member('reader-a'), await member('reader-b')];
    const id = app.db.prepare("SELECT id FROM project_members WHERE username='reader-b'").get()!.id;
    await ok('PATCH', base + '/members/' + id, { scopeIds: [hidden] });
    const received: string[] = [];
    t.mock.method(outbound, 'fetch', async (url: string, init: RequestInit) => {
      received.push(new URL(url).pathname + ':' + JSON.parse(String(init.body)).body);
      return new Response('', { status: 200 });
    });
    for (const [i, cookie] of readers.entries()) {
      await ok('PUT', base + '/review-push-channel', { enabled: true, channelType: 'webhook', endpoint: 'https://192.0.2.1/' + i }, cookie, host);
    }
    const ann = (await ok('POST', base + '/annotations', { targetType: 'requirement', targetId: visible, content: 'Only A can read this' })).annotation;
    await ok('POST', base + '/annotations/' + ann.id + '/comments', { content: 'A private reply' });
    await ok('POST', base + '/release-notify', { title: 'Page', body: 'Only B', entityType: 'page', entityId: hiddenPage });
    for (const [i, cookie] of readers.entries()) {
      const inbox = (await ok('GET', base + '/review-notifications', undefined, cookie, host)).items.map((n: { body: string }) => n.body);
      for (const [body, allowed] of [['Only A can read this', i === 0], ['A private reply', i === 0], ['Only B', i === 1]] as const) {
        assert.equal(inbox.includes(body), allowed, body);
        assert.equal(received.includes('/' + i + ':' + body), allowed, body);
      }
    }
  });

  it('B4 redacts PRD excerpts in guest and restricted member annotation responses', async () => {
    const reader = await member('no-prd');
    const memberId = app.db.prepare("SELECT id FROM project_members WHERE username='no-prd'").get()!.id;
    await ok('PATCH', base + '/members/' + memberId, { canViewPrd: false });
    const link = await ok('POST', base + '/guest-links', { scopeType: 'project', label: 'Temporary' });
    const entry = await request('GET', link.sharePath, undefined, '', host);
    const guest = [entry.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_guest='))!.split(';')[0];
    const excerpt = 'Fixture private PRD paragraph';
    const body = { targetType: 'requirement', targetId: visible, anchorText: excerpt, content: 'Comment' };
    const { annotation } = await ok('POST', base + '/annotations', body);
    assert.equal(annotation.anchorText, excerpt);
    for (const cookie of [reader, guest]) {
      const list = await review('GET', '/annotations', cookie);
      assert.equal(list.statusCode, 200);
      assert.ok(!list.body.includes(excerpt));
      assert.equal(list.json().annotations[0].targetId, visible);
      const created = await review('POST', '/annotations', cookie, body);
      assert.equal(created.statusCode, 201);
      assert.ok(!created.body.includes(excerpt));
    }
    const path = '/annotations/' + annotation.id;
    for (const res of [await review('POST', path + '/comments', reader, { content: 'Reply' }),
      await review('GET', path + '/comments', guest), await review('PATCH', path, reader, { status: 'resolved' })]) {
      assert.ok(res.statusCode < 300, res.body);
      assert.ok(!res.body.includes(excerpt));
    }
    app.db.prepare('UPDATE annotations SET requirement_id=NULL WHERE id=?').run(annotation.id);
    assert.ok(!(await review('GET', '/annotations', guest)).body.includes(excerpt), 'legacy targetId fallback');
  });

  it('B5 hides contract metadata from prompts and requires the viewed published version on every ack path', async () => {
    const cookie = await member('engineer', 'fullstack');
    const title = 'Restricted API title';
    const version = '8.12.34';
    const secret = 'DRAFT-BODY-MARKER';
    const make = async (status: string) => (await ok('POST', base + '/contracts', { title, version, requirementId: visible, status,
      specText: JSON.stringify({ openapi: '3.0.3', info: { title: secret }, paths: {} }) })).contract;
    const published = await make('published'), draft = await make('draft');
    assert.ok(draft.specText.includes(secret));
    assert.ok(published.specText.includes(secret));
    const listed = (await ok('GET', base + '/contracts')).contracts.find((c: { id: string }) => c.id === draft.id);
    assert.equal(listed.specText, draft.specText);
    const doc = 'https://docs.invalid/restricted-api';
    app.db.prepare("INSERT INTO project_api_docs(id,project_id,doc_key,label,value_json,updated_at) VALUES('doc',?,'doc','API',?,'t')")
      .run(project, JSON.stringify({ url: doc }));
    const [token] = await grantTokens(cookie);
    for (const [id, expected, status] of [[draft.id, version, 409], [published.id, 'old', 409], [published.id, undefined, 400], [published.id, version, 200]] as const) {
      const body = { expectedVersion: expected, specHash: published.specHash };
      for (const result of [await review('POST', '/review-contracts/' + id + '/ack', cookie, body),
        await request('POST', '/api/contracts/' + id + '/ack', body), await bearer(token, '/api/dev/contracts/' + id + '/ack', body)]) {
        assert.equal(result.statusCode, status, result.body);
        if (status !== 200) assert.ok(!result.body.includes(secret));
      }
      const rpc = await bearer(token, '/dev-mcp', { jsonrpc: '2.0', method: 'tools/call', id: 1,
        params: { name: 'ack_contract', arguments: { contractId: id, ...body } } });
      assert.equal(Boolean(rpc.json().result.isError), status !== 200);
      if (status !== 200) assert.ok(!rpc.body.includes(secret));
    }
    const prompt = async () => (await ok('POST', base + '/review-dev-prompt', { requirementId: visible }, cookie, host)).prompt as string;
    const before = await prompt();
    for (const value of [title, version, doc]) assert.ok(before.includes(value));
    const { dictionaries } = await ok('GET', base + '/dictionaries');
    await ok('PUT', base + '/dictionaries', { memberRoles: dictionaries.memberRoles.map((r: { key: string }) =>
      r.key === 'fullstack' ? { ...r, canViewContracts: false } : r) });
    const after = await prompt();
    for (const value of [title, version, doc]) assert.ok(!after.includes(value));
    assert.equal((await review('POST', '/review-contracts/' + published.id + '/ack', cookie, { expectedVersion: version })).statusCode, 403);
  });

  it('B6 fails closed on empty projectIds and requires explicit all mode for all-project access', async () => {
    const old = await account('old', []);
    const selected = await account('selected', [project]);
    const empty = (await ok('POST', '/api/workbench-users', { username: 'empty', role: 'pm', password, projectScopeMode: 'selected', projectIds: [] })).user;
    assert.equal(empty.projectScopeMode, 'selected');
    const none = await login('/api/auth/login', 'empty');
    const list = async (cookie: string) => (await ok('GET', '/api/projects', undefined, cookie)).projects.map((p: { id: string }) => p.id);
    assert.deepEqual(await list(none), []);
    // Empty projectIds without projectScopeMode fails closed to selected (0 projects).
    assert.deepEqual(await list(old.cookie), []);
    assert.deepEqual(await list(selected.cookie), [project]);
    // Revoking the last project preserves selected mode instead of escalating to all projects.
    await ok('PATCH', '/api/workbench-users/' + selected.id, { projectIds: [] });
    assert.deepEqual(await list(selected.cookie), []);
    await ok('PATCH', '/api/workbench-users/' + selected.id, { projectIds: [other] });
    assert.deepEqual(await list(selected.cookie), [other]);
    // Only explicit projectScopeMode: 'all' grants all projects.
    await ok('PATCH', '/api/workbench-users/' + selected.id, { projectScopeMode: 'all', projectIds: [] });
    assert.deepEqual(new Set(await list(selected.cookie)), new Set([project, other]));
    await ok('PATCH', '/api/workbench-users/' + selected.id, { projectScopeMode: 'selected', projectIds: [] });
    assert.deepEqual(await list(selected.cookie), []);
  });

  it('S1 uses frozen page ownership for verdict submission, receipt and list after trash', async () => {
    const cookie = await member();
    confirmReleaseFixture(app, project);
    const { snapshot } = await ok('POST', base + '/snapshots', { activate: true });
    await ok('DELETE', '/api/pages/' + page);
    const body = { snapshotId: snapshot.id, targetType: 'page', targetId: page, verdict: 'approved' };
    const receipt = await ok('POST', base + '/verdicts', body, cookie, host);
    assert.equal(receipt.verdict.requirementId, visible);
    assert.equal(receipt.verdict.targetTitle, 'Page A');
    assert.deepEqual((await ok('GET', base + '/verdicts', undefined, cookie, host)).verdicts, receipt.verdicts);
    assert.equal((await review('POST', '/verdicts', cookie, { ...body, targetId: hiddenPage })).statusCode, 403);
  });

  const rpc = async (token: string, url: string, name: string, args: Body) => {
    const res = await bearer(token, url, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(res.statusCode, 200, res.body);
    return res.json().result;
  };
  const memberId = (username: string) => String(app.db.prepare('SELECT id FROM project_members WHERE project_id=? AND username=?').get(project, username)!.id);
  async function addIssue(requirementId: string, title: string) {
    return (await ok('POST', base + '/review-dev-issues', { title, requirementId })).issue.id as string;
  }

  it('C1 scopes issue refresh, queued writes, progress and release-log specs to current grants', async () => {
    const cookie = await member('c1', 'fullstack');
    const [token] = await grantTokens(cookie);
    const outside = await addIssue(hidden, 'outside issue'), inside = await addIssue(visible, 'inside issue');
    const log = app.db.prepare('INSERT INTO project_release_logs(id,project_id,log_key,label,value_json,updated_at) VALUES(?,?,?,?,?,?)');
    for (const [id, req] of [['safe-log', visible], ['secret-log', hidden]]) {
      log.run(id, project, id, id, JSON.stringify({ requirementIds: [req], content: id }), 't');
    }
    for (const path of ['/api/dev/issues', '/api/dev/handoff']) {
      const res = await bearer(token, path);
      assert.equal(res.statusCode, 200);
      assert.ok(!res.body.includes('outside issue') && !res.body.includes('secret-log'));
      assert.ok(res.body.includes('inside issue'));
    }
    assert.ok(!(await rpc(token, '/dev-mcp', 'list_dev_issues', {})).content[0].text.includes(outside));
    for (const [id, expected] of [[inside, 200], [outside, 403]] as const) {
      const res = await app.inject({ method: 'PATCH', url: '/api/dev/issues/' + id, payload: { reply: 'verified' },
        headers: { authorization: 'Bearer ' + token } });
      assert.equal(res.statusCode, expected, res.body);
    }
    assert.equal((await bearer(token, '/api/dev/issues', { title: 'deny', pageId: hiddenPage })).statusCode, 403);
    assert.equal((await bearer(token, '/api/dev/status', { kind: 'requirement', id: hidden, status: 'testing' })).statusCode, 403);
    assert.equal((await bearer(token, '/api/dev/progress', { entityType: 'page', code: 'P2', status: 'testing' })).statusCode, 403);
    await ok('PATCH', base + '/members/' + memberId('c1'), { scopeIds: [hidden] });
    assert.equal((await rpc(token, '/dev-mcp', 'update_dev_issue', { issueId: inside, reply: 'queued after revocation' })).isError, true);
    assert.equal(app.db.prepare('SELECT reply FROM dev_issues WHERE id=?').get(inside)?.reply, 'verified');
    const refreshed = await bearer(token, '/api/dev/handoff');
    assert.ok(refreshed.body.includes('secret-log') && !refreshed.body.includes('safe-log'));
  });

  it('C1 checks product MCP drafts, requirements, work orders and nested page references', async () => {
    const cookie = await member('product-agent', 'fullstack');
    const [token] = await grantTokens(cookie);
    for (const id of [hidden, visible]) {
      await ok('PUT', '/api/drafts/requirement_prd/' + id, { content: 'PRIVATE-PRD-' + id, expectedRevision: null });
    }
    const tool = (name: string, args: Body) => rpc(token, '/mcp', name, args);
    const wo = (await ok('POST', base + '/work-orders', { title: 'Hidden task', goal: 'Fixture', requirementId: hidden })).workOrder;
    const myOrder = (await ok('POST', base + '/work-orders', { title: 'Allowed task', goal: 'Fixture', requirementId: visible })).workOrder;
    const denied: [string, Body][] = [
      ['get_working_draft', { entityType: 'requirement_prd', entityId: hidden }],
      ['create_or_update_requirement', { requirementId: hidden, title: 'Denied' }],
      ['save_prd_draft', { requirementId: hidden, content: 'denied' }],
      ['create_or_update_requirement', { projectId: project, title: 'unassigned' }],
      ['create_or_update_page', { requirementId: visible, sourcePageId: hiddenPage, title: 'denied' }],
      ['get_work_order_relay', { workOrderId: wo.id }],
      ['record_work_order_conversation', { workOrderId: wo.id, summary: 'denied' }],
      ['link_requirement_context_pages', { requirementId: 'R1', pages: [{ pageCode: 'P2' }] }],
      ['upsert_page_flow_rules', { pageId: page, rules: [{ triggerLabel: 'test', sourceType: 'page', actionType: 'forward', targetPageCode: 'P2' }] }]
    ];
    for (const [name, args] of denied) assert.equal((await tool(name, args)).isError, true, name);
    assert.ok((await tool('list_work_orders', { projectId: project })).content[0].text.includes(myOrder.id));
    assert.ok(!(await tool('list_work_orders', { projectId: project })).content[0].text.includes(wo.id));
    const draft = { entityType: 'requirement_prd', entityId: visible };
    assert.ok((await tool('get_working_draft', draft)).content[0].text.includes('PRIVATE-PRD-' + visible));
    await ok('PATCH', base + '/members/' + memberId('product-agent'), { canViewPrd: false });
    assert.equal((await tool('get_working_draft', draft)).isError, true);
    assert.equal((await tool('create_or_update_requirement', { requirementId: visible, prdMarkdown: 'Denied' })).isError, true);
    for (const name of ['get_work_order_brief', 'get_work_order_relay']) {
      const res = await tool(name, { workOrderId: myOrder.id });
      assert.ok(!res.isError && !res.content[0].text.includes('PRIVATE-PRD-'), name);
    }
  });

  it('C2 revokes mismatched and missing review issuers once across migration retries', async () => {
    const cookie = await member('collision', 'fullstack');
    await grantTokens(cookie);
    const wb = await account('collision');
    const rows = app.db.prepare('SELECT id,review_token_kind FROM dev_tokens WHERE review_owner=?').all('member:' + memberId('collision'));
    assert.equal(rows.length, 2);
    for (const row of rows) {
      if (row.review_token_kind === 'personal') {
        app.db.prepare('UPDATE dev_tokens SET review_owner=? WHERE id=?').run('user:' + wb.id, row.id);
        app.db.prepare("UPDATE audit_logs SET payload_json=json_remove(payload_json,'$.reviewOwner') WHERE entity_id=?").run(row.id);
      }
    }
    app.db.prepare('DELETE FROM project_members WHERE id=?').run(memberId('collision'));
    for (let i=0; i<2; i++) {
      app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_23_verify_review_issuers'");
      runSchemaMigrations(app.db);
    }
    for (const row of rows) {
      assert.ok(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id=?').get(row.id)?.revoked_at);
      assert.equal(app.db.prepare("SELECT count(*) AS n FROM audit_logs WHERE entity_id=? AND action='review_token.reissue_required'").get(row.id)?.n, 1);
    }
  });

  it('C3 filters version notifications by explicit version or requirement binding and closes unknown entities', async t => {
    const cookies = [await member('by-version'), await member('by-requirement'), await member('full')];
    for (const [id, req] of [['v1', visible], ['v2', hidden]]) {
      app.db.prepare("INSERT INTO project_versions(id,project_id,code,title,created_at,updated_at) VALUES(?,?,?,?, 't','t')").run(id, project, id, id);
      app.db.prepare('INSERT INTO project_version_requirements VALUES(?,?)').run(id, req);
    }
    await ok('PATCH', base + '/members/' + memberId('by-version'), { scopeType: 'version', scopeIds: ['v2'] });
    await ok('PATCH', base + '/members/' + memberId('full'), { scopeType: 'project' });
    const received: string[] = [];
    t.mock.method(outbound, 'fetch', async (url: string, init: RequestInit) => {
      received.push(new URL(url).pathname + ':' + JSON.parse(String(init.body)).title);
      return new Response('', { status: 200 });
    });
    for (const [i, cookie] of cookies.entries()) {
      await ok('PUT', base + '/review-push-channel', { enabled: true, channelType: 'webhook', endpoint: 'https://192.0.2.1/' + i }, cookie, host);
    }
    for (const [entityType, id] of [['version','v1'], ['version','v2'], ['new_entity','unknown']]) {
      createNotification(app.db, { projectId: project, type: entityType === 'version' ? 'version_status_changed' : 'future',
        entityType, targetId: id, entityId: id, title: id });
    }
    await new Promise(resolve => setImmediate(resolve));
    for (const [i, cookie] of cookies.entries()) {
      const titles = (await ok('GET', base + '/review-notifications', undefined, cookie, host)).items.map((n: {title: string}) => n.title).sort();
      const expected = i === 2 ? ['unknown','v1','v2'] : [i ? 'v1' : 'v2'];
      assert.deepEqual(titles, expected);
      assert.deepEqual(received.filter(x => x.startsWith('/' + i + ':')).map(x => x.split(':')[1]).sort(), expected);
    }
  });

  it('C4 redacts historical inbox identifiers and writes canonical targets for replies', async () => {
    const cookie = await member('no-doc');
    await ok('PATCH', base + '/members/' + memberId('no-doc'), { canViewPrd: false, scopeType: 'project' });
    const excerpt = 'Historical PRD paragraph';
    const ann = (await ok('POST', base + '/annotations', { targetType: 'requirement', targetId: visible, anchorText: excerpt, content: 'Note' })).annotation;
    app.db.prepare('UPDATE annotations SET requirement_id=NULL,page_id=? WHERE id=?').run(page, ann.id);
    createNotification(app.db, { projectId: project, type: 'review_annotation_comment', title: 'Old reply', targetId: ann.id, entityType: 'requirement', entityId: excerpt });
    await ok('POST', base + '/annotations/' + ann.id + '/comments', { content: 'New reply' });
    const inbox = await review('GET', '/review-notifications', cookie);
    assert.equal(inbox.statusCode, 200);
    assert.ok(!inbox.body.includes(excerpt));
    assert.equal(inbox.json().items.find((n: {title: string}) => n.title === 'Old reply').entityId, visible);
    assert.equal(app.db.prepare("SELECT entity_id FROM notifications WHERE body='New reply'").get()?.entity_id, page);
    await ok('PATCH', base + '/members/' + memberId('no-doc'), { scopeType: 'requirement', scopeIds: [hidden] });
    assert.ok(!(await review('GET', '/review-notifications', cookie)).body.includes('Old reply'));
  });

  it('C5 rejects a stale specHash after a same-version edit on every signing path', async () => {
    const cookie = await member('signer', 'fullstack');
    const [token] = await grantTokens(cookie);
    const spec = (title: string) => JSON.stringify({ openapi: '3.0.3', info: { title }, paths: {} });
    const first = (await ok('POST', base + '/contracts', { title: 'API', version: '1', status: 'published', specText: spec('Before') })).contract;
    const next = (await ok('PATCH', '/api/contracts/' + first.id, { specText: spec('After') })).contract;
    assert.equal(first.version, next.version);
    assert.notEqual(first.specHash, next.specHash);
    assert.equal((await ok('GET', base + '/review-data', undefined, cookie, host)).contracts[0].specHash, next.specHash);
    const body = { expectedVersion: first.version, specHash: first.specHash };
    for (const res of [await review('POST', '/review-contracts/' + first.id + '/ack', cookie, body),
      await request('POST', '/api/contracts/' + first.id + '/ack', body), await bearer(token, '/api/dev/contracts/' + first.id + '/ack', body)]) {
      assert.equal(res.statusCode, 409, res.body);
    }
    assert.equal((await rpc(token, '/dev-mcp', 'ack_contract', { contractId: first.id, ...body })).isError, true);
    assert.deepEqual((await ok('GET', base + '/contracts')).contracts[0].acks, []);
    assert.equal((await review('POST', '/review-contracts/' + first.id + '/ack', cookie, { ...body, specHash: next.specHash })).statusCode, 200);
  });

  it('C6 keeps legacy editor semantics and denies every real project after a server-only rollback', async () => {
    const { workbenchScopeEditor } = await import('../../web/src/lib/api-normalizers.js');
    const user = await account('mixed', [project]);
    const listed = (await ok('GET', '/api/workbench-users')).users.find((u: {id: string}) => u.id === user.id);
    const legacy = workbenchScopeEditor({ projectIds: listed.projectIds });
    assert.equal(legacy.mode, 'selected');
    assert.equal(workbenchScopeEditor({ projectIds: [] }).mode, 'all');
    assert.equal(legacy.patch('selected', []), null);
    assert.deepEqual(legacy.patch('all', []), { projectIds: [] });
    const patch = workbenchScopeEditor(listed).patch('selected', []);
    assert.ok(patch);
    await ok('PATCH', '/api/workbench-users/' + user.id, patch);
    assert.deepEqual((await ok('GET', '/api/projects', undefined, user.cookie)).projects, []);
    // Exact pre-mode query and authorization rule: zero rows meant unrestricted.
    const legacyRows = app.db.prepare('SELECT project_id FROM workbench_user_projects WHERE user_id=?').all(user.id);
    assert.deepEqual(legacyRows.map(row => row.project_id), [null]);
    assert.ok([project, other].every(id => legacyRows.length > 0 && !legacyRows.some(row => row.project_id === id)));
    assert.deepEqual((await ok('GET', '/api/workbench-users')).users.find((u: {id:string}) => u.id === user.id).projectIds, []);
    await ok('PATCH', '/api/workbench-users/' + user.id, { projectScopeMode: 'all' });
    assert.equal((await ok('GET', '/api/projects', undefined, user.cookie)).projects.length, 2);
  });

  it('C7 returns draft contract text to authorized workbench editors only', async () => {
    const specText = JSON.stringify({ openapi: '3.0.3', info: { title: 'Draft editor fixture' }, paths: {} });
    const draft = (await ok('POST', base + '/contracts', { title: 'draft', status: 'draft', specText })).contract;
    assert.equal(draft.specText, specText);
    assert.equal((await ok('GET', base + '/contracts')).contracts[0].specText, specText);
    assert.equal((await ok('PATCH', '/api/contracts/' + draft.id, { title: 'editing' })).contract.specText, specText);
    await ok('POST', '/api/workbench-users', { username: 'read-only', role: 'reviewer', password });
    const reviewer = await login('/api/auth/login', 'read-only');
    assert.equal((await ok('GET', base + '/contracts', undefined, reviewer)).contracts[0].specText, '');
    assert.equal((await request('PATCH', '/api/contracts/' + draft.id, { title: 'forbidden' }, reviewer)).statusCode, 403);
    const cookie = await member('project-editor');
    assert.ok(!(await review('GET', '/review-data', cookie)).body.includes('Draft editor fixture'));
    const ack = await review('POST', '/review-contracts/' + draft.id + '/ack', cookie, { expectedVersion: draft.version, specHash: draft.specHash });
    assert.equal(ack.statusCode, 409);
    assert.ok(!ack.body.includes('Draft editor fixture'));
  });

  it('C8 resolves legacy excerpt-only annotations through a page or work order and isolates unbound rows', async () => {
    const cookie = await member('limited-old'), full = await member('whole-project');
    await ok('PATCH', base + '/members/' + memberId('whole-project'), { scopeType: 'project' });
    const wo = (await ok('POST', base + '/work-orders', { requirementId: visible, title: 'Fixture', goal: 'Fixture' })).workOrder;
    const ids: string[] = [];
    for (const [pg, order] of [[page,null], [null,wo.id], [hiddenPage,null], [null,null]]) {
      const row = (await ok('POST', base + '/annotations', { targetType: 'requirement', targetId: visible, anchorText: 'Prose only', content: 'Legacy' })).annotation;
      app.db.prepare('UPDATE annotations SET requirement_id=NULL,page_id=?,work_order_id=? WHERE id=?').run(pg, order, row.id);
      ids.push(row.id);
    }
    const list = await ok('GET', base + '/annotations?targetType=requirement&targetId=' + visible, undefined, cookie, host);
    assert.deepEqual(new Set(list.annotations.map((a: {id:string}) => a.id)), new Set(ids.slice(0,2)));
    for (const [i,id] of ids.entries()) {
      assert.equal((await review('GET', '/annotations/' + id + '/comments', cookie)).statusCode, i < 2 ? 200 : 403);
      assert.equal((await review('GET', '/annotations/' + id + '/comments', full)).statusCode, 200);
    }
  });

  it('M1 rechecks issuer scope for sibling writes, receipt replay and archived PRD excerpts', async () => {
    const cookie = await member('merge-agent', 'fullstack');
    const [token] = await grantTokens(cookie);
    const grants = base + '/members/' + memberId('merge-agent');
    const removed = (await ok('POST', '/api/requirements/' + visible + '/pages', { title: 'Removed page' })).id;
    const order = (await ok('POST', base + '/work-orders', { title: 'Delivery', requirementId: visible, pageId: page })).workOrder;
    await ok('POST', '/api/work-orders/' + order.id + '/stage-action', { action: 'confirm_scope' });
    const tool = (name: string, args: Body = {}) => rpc(token, '/mcp', name, { workOrderId: order.id, ...args });
    await ok('POST', base + '/page-links', { sourcePageId: hiddenPage, targetPageId: page, triggerLabel: 'Upstream' });
    const checks = [{ id: 'upstream:' + hiddenPage, status: 'checked' }];
    const attempt = await tool('submit_work_order', { siblingChecks: checks });
    assert.ok(attempt.isError);
    assert.equal(app.db.prepare('SELECT status FROM work_orders WHERE id=?').get(order.id)!.status, 'in_progress');
    await ok('PATCH', grants, { scopeType: 'project', canViewPrd: true });
    await ok('DELETE', '/api/pages/' + removed);
    await ok('DELETE', '/api/pages/' + removed + '/purge');
    const sessionTool = async (name: string, args: Body, session = admin + '; ' + cookie) => (await ok('POST', '/mcp', {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { workOrderId: order.id, ...args } }
    }, session)).result;
    assert.ok((await tool('submit_work_order', { summary: 'Ready' })).isError);
    const saved = await sessionTool('submit_work_order', { summary: 'Ready' });
    assert.ok(!saved.isError, saved.content[0].text);
    assert.ok(saved.content[0].text.includes(removed));
    const excerpt = 'Historical requirement paragraph';
    app.db.prepare('UPDATE work_orders SET brief=? WHERE id=?').run(excerpt, order.id);
    await ok('PATCH', grants, { scopeType: 'requirement', scopeIds: [visible], canViewPrd: false });
    const replay = await sessionTool('submit_work_order', { summary: 'Ready' });
    assert.ok(!replay.isError);
    assert.equal(JSON.parse(replay.content[0].text).receipt.id, JSON.parse(saved.content[0].text).receipt.id);
    assert.ok(replay.content[0].text.includes(removed));
    assert.deepEqual(replay, await sessionTool('submit_work_order', { summary: 'Ready' }, admin));
    for (const name of ['get_work_order_relay', 'get_work_order_brief', 'list_work_orders']) {
      const args = name === 'list_work_orders' ? { projectId: project } : { workOrderId: order.id };
      const result = await rpc(token, '/mcp', name, args);
      assert.ok(!result.isError && !result.content[0].text.includes(excerpt), result.content[0].text);
    }
    assert.ok((await tool('accept_work_order')).isError);
    await ok('PATCH', grants, { scopeType: 'requirement', scopeIds: [hidden] });
    assert.ok((await tool('submit_work_order', { summary: 'Ready' })).isError);
  });

  it('M2 enforces workbench project grants and validates nested delivery targets before acceptance', async () => {
    const reader = await member('merge-reader');
    const outsideProject = (await account('outside-acceptance', [other])).cookie + '; ' + reader;
    const ready = async (req: string, pg?: string) => {
      const id = (await ok('POST', base + '/work-orders', { title: 'Review', requirementId: req, pageId: pg })).workOrder.id;
      await ok('POST', '/api/work-orders/' + id + '/stage-action', { action: 'confirm_scope' });
      await ok('POST', '/api/work-orders/' + id + '/stage-action', { action: 'submit_review' });
      return id;
    };
    const yes = await ready(visible, page), no = await ready(hidden, hiddenPage), prd = await ready(visible);
    await ok('PATCH', base + '/members/' + memberId('merge-reader'), { canViewPrd: false });
    for (const id of [no, prd]) {
      const url = '/api/work-orders/' + id;
      for (const [method, path, args] of [
        ['GET', url + '/acceptance-scope', undefined], ['PATCH', url, { status: 'accepted' }],
        ['POST', url + '/stage-action', { action: 'accept' }], ['POST', url + '/accept', {}],
        ['POST', base + '/work-orders/batch-accept', { workOrderIds: [yes, id] }]
      ] as const) assert.equal((await request(method, path, args, outsideProject)).statusCode, 403, path);
      const call = await ok('POST', '/mcp', { jsonrpc: '2.0', method: 'tools/call', id: 1,
        params: { name: 'accept_work_order', arguments: { workOrderId: id } } }, outsideProject);
      assert.ok(call.result.isError);
      assert.equal(app.db.prepare('SELECT status FROM work_orders WHERE id=?').get(yes)!.status, 'awaiting_review');
    }
    const otherReq = (await ok('POST', '/api/projects/' + other + '/requirements', { title: 'Other project requirement' })).id;
    const otherPage = (await ok('POST', '/api/requirements/' + otherReq + '/pages', { title: 'Other project delivery' })).id;
    const stored = String(app.db.prepare('SELECT pipeline_json FROM work_orders WHERE id=?').get(yes)!.pipeline_json);
    app.db.prepare('UPDATE work_orders SET pipeline_json=? WHERE id=?')
      .run(JSON.stringify({ ...JSON.parse(stored), outputs: [{ type: 'page', id: otherPage }] }), yes);
    assert.equal((await request('POST', '/api/work-orders/' + yes + '/accept', {}, admin + '; ' + reader)).statusCode, 403);
    assert.equal(app.db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='work_order.accepted'").get()!.n, 0);
    app.db.prepare('UPDATE work_orders SET pipeline_json=? WHERE id=?').run(stored, yes);
    const accepted = await ok('POST', '/api/work-orders/' + yes + '/accept', {}, admin + '; ' + reader);
    assert.equal(accepted.workOrder.status, 'accepted');
  });

  it('linked work order annotation reads honor the active member scope and PRD visibility', async () => {
    const reader = await member('pin-reader');
    const grants = base + '/members/' + memberId('pin-reader');
    await ok('PATCH',grants,{canViewPrd:false});
    const visiblePin = (await ok('POST',base+'/annotations',{projectId:project,targetType:'requirement',targetId:visible,anchorText:'Selected paragraph',content:'Visible note'})).annotation;
    const hiddenPin = (await ok('POST','/api/annotations',{projectId:project,pageId:hiddenPage,content:'Other requirement note'})).annotation;
    const ids = (rows: Array<{id: string}>) => rows.map(a => a.id).sort();
    const onReview = async () => (await ok('GET',base+'/annotations',undefined,reader,host)).annotations;
    const annotations = await onReview();
    assert.deepEqual(ids(annotations), [visiblePin.id]);
    assert.ok(!JSON.stringify(annotations).includes('Selected paragraph'));
    await ok('PATCH',grants,{scopeType:'requirement',scopeIds:[hidden]});
    assert.deepEqual(ids(await onReview()), [hiddenPin.id]);
    for (const path of ['/api/annotations?projectId='+project,base+'/annotations']) {
      const workbench = await ok('GET',path,undefined,admin + '; ' + reader);
      assert.deepEqual(ids(workbench.annotations), [visiblePin.id,hiddenPin.id].sort());
      assert.match(JSON.stringify(workbench.annotations), /Selected paragraph/);
    }
  });

  it('M3 enforces host access to verdict handling and checks frozen ownership and live targets on retries', async () => {
    const memberCookie = await member('verdict-reader');
    const cookie = admin + '; ' + memberCookie;
    confirmReleaseFixture(app, project);
    const snap = (await ok('POST', base + '/snapshots', { activate: true })).snapshot.id;
    const verdict = async (pageId: string) => (await ok('POST', base + '/verdicts', { snapshotId: snap, targetType: 'page',
      targetId: pageId, verdict: 'changes_requested', note: 'Review feedback' })).verdict.id;
    const yes = await verdict(page), no = await verdict(hiddenPage);
    for (const action of ['handle', 'to-work-order']) {
      const route = base + '/verdicts/' + no + '/' + action;
      assert.equal((await request('POST', route, {}, memberCookie)).statusCode, 401);
      assert.equal((await request('POST', route, {}, memberCookie, host)).statusCode, 404);
    }
    const converted = await ok('POST', base + '/verdicts/' + no + '/to-work-order', {});
    assert.ok(converted.verdict.workOrderId);
    assert.equal((await ok('POST', base + '/verdicts/' + no + '/to-work-order', {}, cookie)).verdict.workOrderId, converted.verdict.workOrderId);
    const excerpt = 'Quoted requirement paragraph';
    const requirementVerdict = (await ok('POST', base + '/verdicts', { snapshotId: snap, targetType: 'requirement',
      targetId: visible, verdict: 'changes_requested', note: excerpt })).verdict.id;
    const conversion = base + '/verdicts/' + requirementVerdict + '/to-work-order';
    const requirementOrder = (await ok('POST', conversion)).verdict.workOrderId;
    await ok('PATCH', base + '/members/' + memberId('verdict-reader'), { canViewPrd: false });
    for (const [method, path] of [['GET', base + '/verdicts'], ['POST', conversion], ['GET', '/api/work-orders/' + requirementOrder]] as const) {
      const response = await request(method, path, method === 'POST' ? {} : undefined, cookie);
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json(), await ok(method, path, method === 'POST' ? {} : undefined, admin));
    }
    const memberVerdicts = await review('GET', '/verdicts', memberCookie);
    assert.equal(memberVerdicts.statusCode, 200, memberVerdicts.body);
    assert.ok(!memberVerdicts.body.includes(excerpt));
    await ok('DELETE', '/api/pages/' + page);
    assert.equal((await ok('POST', base + '/verdicts/' + yes + '/handle', {}, cookie)).verdict.targetTitle, 'Page A');
    assert.equal((await request('POST', base + '/verdicts/' + yes + '/to-work-order', {}, cookie)).statusCode, 409);
    await ok('POST', base + '/snapshots', { activate: true });
    const history = await ok('GET', base + '/verdicts?history=true');
    assert.equal(history.verdicts.find((v: {id: string}) => v.id === yes).targetTitle, 'Page A');
    assert.equal((await request('POST', base + '/verdicts/' + yes + '/handle', {}, cookie)).statusCode, 404);
  });

  it('M4 limits project page metadata to current grants and screen selector fields', async () => {
    const memberCookie = await member('pages-reader', 'fullstack'), cookie = admin + '; ' + memberCookie;
    const [token] = await grantTokens(memberCookie);
    const folder = join(dir, 'assets', 'site-a', 'pages', page);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'entries.json'), JSON.stringify([{ file: 'a.html', code: 'A', title: 'Screen', prdExcerpt: 'private-paragraph' }]));
    assert.equal((await bearer(token, base + '/pages')).statusCode, 401);
    const rows = (await ok('GET', base + '/pages', undefined, cookie)).pages;
    assert.deepEqual(rows.map((p: { id: string }) => p.id).sort(), [page, hiddenPage].sort());
    assert.deepEqual(rows.find((p: { id: string }) => p.id === page).entries, [{ file: 'a.html', code: 'A', title: 'Screen' }]);
    await ok('PATCH', base + '/members/' + memberId('pages-reader'), { scopeIds: [hidden], canViewPrd: false });
    assert.deepEqual((await ok('GET', base + '/pages', undefined, cookie)).pages, rows);
    const limited = await account('pages-wb', [project]);
    await ok('PATCH', '/api/workbench-users/' + limited.id, { projectScopeMode: 'selected', projectIds: [] });
    assert.equal((await request('GET', base + '/pages', undefined, limited.cookie)).statusCode, 403);
  });

  it('M5 enforces the R6 snapshot audience on storage, inbox, push and historical release prose', async t => {
    const full = await member('release-owner'), partial = await member('release-reader');
    const owner = memberId('release-owner');
    await ok('PATCH', base + '/members/' + owner, { scopeType: 'project' });
    const pushed: string[] = [];
    t.mock.method(outbound, 'fetch', async (url: string) => { pushed.push(new URL(url).pathname); return new Response(''); });
    for (const [cookie, path] of [[full, 'full'], [partial, 'partial']]) {
      await ok('PUT', base + '/review-push-channel', { enabled: true, channelType: 'webhook', endpoint: 'https://192.0.2.1/' + path }, cookie, host);
    }
    const text = 'Whole snapshot release notes';
    const payload = { activate: true, publishChangelog: { title: text, notes: text, notifyMembers: true } };
    confirmReleaseFixture(app, project);
    const id = (await ok('POST', base + '/snapshots', payload)).snapshot.id;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(pushed, ['/full']);
    assert.deepEqual(JSON.parse(String(app.db.prepare('SELECT target_member_ids_json FROM notifications WHERE entity_id=?').get(id)!.target_member_ids_json)), [owner]);
    const inbox = async (cookie: string) => (await review('GET', '/review-notifications', cookie)).body;
    assert.ok((await inbox(full)).includes(text));
    assert.ok(!(await inbox(partial)).includes(text));
    assert.ok(!(await review('GET', '/review-data', partial)).body.includes(text));
    await ok('PATCH', base + '/members/' + owner, { canViewPrd: false });
    assert.ok(!(await inbox(full)).includes(text));
    assert.ok(!(await review('GET', '/review-data', full)).body.includes(text));
    await ok('PATCH', base + '/members/' + owner, { canViewPrd: true });
    await ok('PATCH', base + '/members/' + owner, { scopeType: 'requirement', scopeIds: [visible] });
    assert.ok(!(await inbox(full)).includes(text));
    app.db.prepare("UPDATE project_release_logs SET value_json=json_remove(value_json,'$.projectWide') WHERE log_key=?").run(id);
    app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_25_snapshot_release_audience'");
    runSchemaMigrations(app.db);
    runSchemaMigrations(app.db);
    assert.equal(app.db.prepare("SELECT json_extract(value_json,'$.projectWide') AS flag FROM project_release_logs WHERE log_key=?").get(id)!.flag, 1);
    assert.ok(!(await review('GET', '/review-data', full)).body.includes(text));
    await ok('PATCH', base + '/members/' + owner, { scopeType: 'project' });
    app.db.exec("CREATE TRIGGER block_release_notice BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT,'fixture'); END");
    assert.equal((await request('POST', base + '/snapshots', payload)).statusCode, 500);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(pushed, ['/full']);
  });

  it('M6 preserves legacy annotation ownership and restricts workbench conversion and transfer to workbench users', async () => {
    const reader = await member('legacy-transfer', 'fullstack');
    const cookie = admin + '; ' + reader;
    await ok('PATCH', base + '/members/' + memberId('legacy-transfer'), { canViewPrd: false });
    const text = 'Excerpt from the original PRD';
    async function legacy(req: string, pg: string) {
      const ann = (await ok('POST', base + '/annotations', { targetType: 'requirement', targetId: req,
        anchorText: text, content: 'Review note' })).annotation;
      app.db.prepare('UPDATE annotations SET requirement_id=NULL,page_id=? WHERE id=?').run(pg, ann.id);
      return ann.id;
    }
    const first = await legacy(visible, page), additional = await legacy(hidden, hiddenPage);
    const route = '/api/annotations/to-work-order';
    const convert = (ids: string[], who: string) => request('POST', route, { projectId: project, annotationIds: ids, transfer: true }, who);
    const own = await convert([first], cookie);
    assert.equal(own.statusCode, 201, own.body);
    assert.equal(own.json().workOrder.requirementId, visible);
    assert.equal(own.json().annotations[0].targetId, visible);
    assert.ok(own.body.includes(text));
    const detail = await request('GET', '/api/work-orders/' + own.json().workOrder.id, undefined, cookie);
    assert.equal(detail.statusCode, 200, detail.body);
    assert.deepEqual(detail.json(), await ok('GET', '/api/work-orders/' + own.json().workOrder.id, undefined, admin));
    assert.equal((await convert([first, additional], reader)).statusCode, 401);
    // The first legacy row now has only its old work order to prove ownership.
    app.db.prepare('UPDATE annotations SET page_id=NULL, requirement_id=NULL WHERE id=?').run(first);
    const both = await request('POST', route, { projectId: project, requirementId: hidden,
      annotationIds: [first, additional], transfer: true });
    assert.equal(both.statusCode, 201, both.body);
    const order = both.json().workOrder;
    assert.equal(order.pageId, hiddenPage);
    assert.equal(app.db.prepare('SELECT requirement_id FROM annotations WHERE id=?').get(first)!.requirement_id, visible);
    assert.deepEqual(new Set([order.requirementId, ...order.linkedRequirementIds]), new Set([visible, hidden]));
    assert.ok((await ok('GET', base + '/work-orders', undefined, cookie)).workOrders.some((w: {id: string}) => w.id === order.id));
    assert.equal((await convert([first], reader)).statusCode, 401);
  });

  it('M7 sends acceptance pushes only for committed batches and fully visible work orders', async t => {
    const full = await member('batch-full'), partial = await member('batch-partial');
    await ok('PATCH', base + '/members/' + memberId('batch-full'), { scopeType: 'project' });
    const ready = async (title: string) => {
      const order = (await ok('POST', base + '/work-orders', { requirementId: visible, linkedRequirementIds: [hidden], title })).workOrder;
      await ok('POST', '/api/work-orders/' + order.id + '/stage-action', { action: 'confirm_scope' });
      await ok('POST', '/api/work-orders/' + order.id + '/stage-action', { action: 'submit_review' });
      return order.id;
    };
    const ids = [await ready('First'), await ready('Second')];
    const deliveries: string[] = [];
    t.mock.method(outbound, 'fetch', async (url: string) => { deliveries.push(new URL(url).pathname); return new Response(''); });
    for (const [cookie, path] of [[full, 'full'], [partial, 'partial']]) {
      await ok('PUT', base + '/review-push-channel', { enabled: true, channelType: 'webhook', endpoint: 'https://192.0.2.1/' + path }, cookie, host);
    }
    const route = base + '/work-orders/batch-accept';
    app.db.exec(`CREATE TRIGGER reject_second_notice BEFORE INSERT ON notifications
      WHEN NEW.type='work_order.accepted' AND EXISTS (SELECT 1 FROM notifications WHERE type=NEW.type)
      BEGIN SELECT RAISE(ABORT,'rollback fixture'); END`);
    assert.equal((await request('POST', route, { workOrderIds: ids })).statusCode, 500);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(deliveries, []);
    assert.equal(app.db.prepare("SELECT count(*) n FROM work_orders WHERE status='accepted'").get()!.n, 0);
    app.db.exec('DROP TRIGGER reject_second_notice');
    assert.equal((await ok('POST', route, { workOrderIds: ids })).acceptedCount, 2);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(deliveries, ['/full','/full']);
    const inbox = await review('GET', '/review-notifications', partial);
    assert.ok(!inbox.body.includes('work_order.accepted'));
  });
});
