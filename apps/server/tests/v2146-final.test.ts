import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { outbound } from '../src/utils/outbound.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { isPersonalReviewWrite } from '../src/modules/isolation/host-guard.js';

const password = 'Only-for-local-tests-2146';
const host = 'final.review.test';
type Body = Record<string, unknown>;

describe('v2.14 final server review', () => {
  let app: FastifyInstance, dir: string, admin: string, project: string, base: string;
  let req: string, page: string;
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
    const result = await request(method, url, payload, cookie, domain);
    assert.ok(result.statusCode < 300, method + ' ' + url + ' ' + result.body);
    return result.json();
  }
  async function login(url: string, username: string, domain = 'localhost') {
    const res = await request('POST', url, { username, password }, '', domain);
    assert.ok(res.statusCode < 300, res.body);
    const prefix = url.endsWith('review-login') ? 'suria_v2_member=' : 'suria_v2_session=';
    return [res.headers['set-cookie']].flat().find(c => c?.startsWith(prefix))!.split(';')[0];
  }
  async function member(username: string, fields: Body = {}) {
    const { member } = await ok('POST', base + '/members', { scopeType: 'project', username, password, role: 'frontend', ...fields });
    return { id: member.id as string, cookie: await login(base + '/review-login', username, host) };
  }
  function bearer(token: string, url: string, payload: Body) {
    return app.inject({ method: 'POST', url, payload, headers: { authorization: 'Bearer ' + token } });
  }
  async function rotate(cookie: string, domain = 'localhost') {
    return (await ok('POST', base + '/review-agent-token/rotate', {}, cookie, domain)).rawToken as string;
  }
  function rerun(...versions: string[]) {
    for (const version of versions) app.db.prepare('DELETE FROM schema_migrations WHERE version=?').run('202611_v2_' + version);
    runSchemaMigrations(app.db);
  }
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-final-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false });
    admin = await login('/api/auth/setup', 'admin');
    project = (await ok('POST', '/api/projects', { name: 'Fixture', slug: 'fixture', publicDomain: host })).id;
    base = '/api/projects/' + project;
    req = (await ok('POST', base + '/requirements', { title: 'First' })).id;
    page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page', initialHtml: '<main>Page</main>' })).id;
  });
  afterEach(async () => { await app.close(); rmSync(dir, { force: true, recursive: true }); });

  it('F1 verifies issuer ID and issuance time before attributing a legacy token', async () => {
    const db = app.db;
    const same = await member('namesake');
    const { user } = await ok('POST', '/api/workbench-users', { username: 'namesake', password, role: 'pm' });
    const wbCookie = await login('/api/auth/login', 'namesake');
    await rotate(wbCookie);
    const lost = db.prepare('SELECT id FROM dev_tokens WHERE review_owner=?').get('user:' + user.id)!.id;
    db.prepare("UPDATE audit_logs SET payload_json=json_remove(payload_json,'$.reviewOwner') WHERE entity_id=?").run(lost);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id);
    await rotate(same.cookie, host);
    const future = await member('later');
    await rotate(future.cookie, host);
    db.prepare("UPDATE project_members SET created_at='2099-01-01' WHERE id=?").run(future.id);
    db.exec('DROP INDEX idx_dev_token_review_owner; ALTER TABLE dev_tokens DROP COLUMN review_owner; ALTER TABLE dev_tokens DROP COLUMN review_token_kind');
    const versions = ['19_review_target_ownership', '21_review_token_access', '23_verify_review_issuers'];
    rerun(...versions); rerun(...versions);
    const rows = db.prepare('SELECT id,review_owner,revoked_at FROM dev_tokens').all();
    assert.equal(rows.length, 3);
    assert.equal(rows.find(r => r.id === lost)?.review_owner, null);
    assert.equal(rows.filter(r => !r.revoked_at).length, 1);
    assert.equal(rows.find(r => !r.revoked_at)?.review_owner, 'member:' + same.id);
    for (const row of rows.filter(r => r.revoked_at)) {
      assert.equal(row.review_owner, null);
      const reasons = db.prepare("SELECT payload_json FROM audit_logs WHERE entity_id=? AND action='review_token.reissue_required'").all(row.id);
      assert.equal(reasons.length, 1);
      assert.match(String(reasons[0].payload_json), /重新签发/);
    }
  });

  it('F2 leaves a recycled assignee unbound and suppresses the reopen notification', async () => {
    const db = app.db;
    const old = await member('owner');
    const kept = await member('stable');
    const make = async (assignee: string) => (await ok('POST', base + '/work-orders', { title: 'Order', assignee })).workOrder.id;
    const order = await make('owner'), stable = await make('stable');
    await ok('DELETE', base + '/members/' + old.id);
    const replacement = await member('owner');
    db.prepare("UPDATE project_members SET created_at='2099-01-01' WHERE id=?").run(replacement.id);
    db.exec('DROP TRIGGER bind_new_work_order_assignee; DROP TRIGGER rebind_work_order_assignee; ALTER TABLE work_orders DROP COLUMN assignee_member_id');
    rerun('29_stable_work_order_assignee'); rerun('29_stable_work_order_assignee');
    const assignee = db.prepare('SELECT assignee_member_id FROM work_orders WHERE id=?');
    assert.equal(assignee.get(order)!.assignee_member_id, null);
    assert.equal(assignee.get(stable)!.assignee_member_id, kept.id);
    const skipped = db.prepare("SELECT payload_json FROM audit_logs WHERE entity_id=? AND action='work_order.assignee_backfill_skipped'").all(order);
    assert.equal(skipped.length, 1);
    assert.equal(JSON.parse(String(skipped[0].payload_json)).reason, 'membership_at_assignment_unverified');
    db.prepare("UPDATE work_orders SET status='closed' WHERE id=?").run(order);
    await ok('POST', '/api/work-orders/' + order + '/reopen', { reason: 'reopen old order' });
    assert.equal(db.prepare("SELECT 1 FROM notifications WHERE target_id=? AND type='work_order.reopened'").get(order), undefined);
  });

  it('F3 never reuses the slug of a purged project whose directory is still on disk', async () => {
    const oldRoot = join(dir, 'assets/fixture');
    mkdirSync(oldRoot, { recursive: true });
    writeFileSync(join(oldRoot, 'abandoned.txt'), 'previous project');
    await ok('DELETE', base); await ok('DELETE', base + '/purge');
    const create = () => ok('POST', '/api/projects', { name: 'Replacement', slug: 'fixture' });
    assert.match((await create()).slug, /^fixture-[a-f\d]{4}$/);
    const pending = (await ok('GET', '/api/system/manual-cleanup')).items.filter((i: {relativePath: string}) => i.relativePath === 'fixture');
    assert.ok(pending.length > 0);
    for (const item of pending) {
      await ok('POST', '/api/system/manual-cleanup/' + item.id + '/resolve', { disposition: 'retained', note: 'checked fixture' });
    }
    // Retained on disk: still reserved.
    assert.notEqual((await create()).slug, 'fixture');
    rmSync(oldRoot, { recursive: true, force: true });
    assert.equal((await create()).slug, 'fixture');
  });

  it('F4 enforces member target statuses on status writes and progress reports', async () => {
    const frontend = await member('dev');
    const token = await rotate(frontend.cookie, host);
    const wb = await rotate(admin);
    for (const [url, target] of [['/api/dev/status', { kind: 'page', id: page }],
      ['/api/dev/progress', { entityType: 'requirement', entityId: req }]] as const) {
      const ownerConfirmation = '负责人：同意';
      assert.equal((await bearer(token, url, { ...target, status: 'done', ownerConfirmation })).statusCode, 403);
      // A status change needs the responsible person's explicit approval (audit 2026-12-08).
      const unconfirmed = await bearer(token, url, { ...target, status: 'in_progress' });
      assert.equal(unconfirmed.statusCode, 400, unconfirmed.body);
      assert.match(unconfirmed.json().error, /ownerConfirmation/);
      assert.equal((await bearer(token, url, { ...target, status: 'in_progress', ownerConfirmation })).statusCode, 200);
      // Re-reporting the current status is a plain progress report and needs no confirmation.
      assert.equal((await bearer(token, url, { ...target, status: 'in_progress' })).statusCode, 200);
      assert.equal((await bearer(wb, url, { ...target, status: 'done', ownerConfirmation })).statusCode, 200);
    }
  });

  it('F5 checks every saved release target for inbox and push delivery', async t => {
    const hidden = (await ok('POST', base + '/requirements', { title: 'Second' })).id;
    const hiddenPage = (await ok('POST', '/api/requirements/' + hidden + '/pages', { title: 'Second page' })).id;
    const partial = await member('partial', { scopeType: 'requirement', scopeIds: [req] });
    const full = await member('both', { scopeType: 'requirement', scopeIds: [req, hidden] });
    const deliveries: string[] = [];
    t.mock.method(outbound, 'fetch', async (url: string, init: RequestInit) => {
      deliveries.push(new URL(url).pathname + ':' + JSON.parse(String(init.body)).body);
      return new Response('', { status: 200 });
    });
    for (const [name, reader] of [['partial', partial], ['both', full]] as const) {
      await ok('PUT', base + '/review-push-channel', { enabled: true, channelType: 'webhook',
        endpoint: 'https://192.0.2.1/' + name }, reader.cookie, host);
    }
    for (const [key, targets] of [['requirements', { requirementIds: [req, hidden] }],
      ['pages', { requirementIds: [req], pageIds: [hiddenPage] }]] as const) {
      const content = 'private-' + key;
      const { spec } = await ok('POST', base + '/specs', { kind: 'release_log', key, label: key,
        value: { title: key, content, ...targets } });
      const { notification, notifiedCount } = await ok('POST', base + '/release-notify', { title: '发版更新：' + key, body: content,
        entityType: 'requirement', entityId: req, ...(key === 'pages' ? { releaseLogId: spec.id } : {}) });
      assert.equal(notification.entityId, spec.id);
      assert.equal(notifiedCount, 1);
      for (const reader of [partial, full]) {
        const list = await ok('GET', base + '/review-notifications', undefined, reader.cookie, host);
        assert.equal(list.items.some((row: {body: string}) => row.body === content), reader === full);
      }
      assert.ok(deliveries.includes('/both:' + content));
      assert.ok(!deliveries.includes('/partial:' + content));
    }
  });

  it('F6 hides both snapshot notes and changelog prose from PRD-restricted readers', async () => {
    const restricted = await member('no-prd', { scopeType: 'project', canViewPrd: false });
    const scoped = await member('scoped', { scopeType: 'requirement', scopeIds: [req], canViewPrd: true });
    const guestLink = await ok('POST', base + '/guest-links', { scopeType: 'project', label: 'Guest' });
    const entry = await request('GET', guestLink.sharePath, undefined, '', host);
    const guest = [entry.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_guest='))!.split(';')[0];
    const note = 'snapshot-only-private', notes = 'changelog-only-private';
    confirmReleaseFixture(app, project);
    await ok('POST', base + '/snapshots', { note, activate: true, publishChangelog: { notes, notifyMembers: true } });
    for (const cookie of [restricted.cookie, scoped.cookie, guest]) {
      for (const query of ['', '?lite=1']) {
        const data = await ok('GET', base + '/review-data' + query, undefined, cookie, host);
        assert.equal(data.activeSnapshot.note, '');
        assert.ok(!JSON.stringify(data).includes(notes));
      }
    }
    const data = await ok('GET', base + '/review-data');
    assert.equal(data.activeSnapshot.note, note);
    assert.ok(JSON.stringify(data).includes(notes));
  });

  it('F7 preserves generated audience fields when editing release prose', async () => {
    confirmReleaseFixture(app, project);
    await ok('POST', base + '/snapshots', { activate: true, publishChangelog: { notes: 'generated' } });
    const [log] = (await ok('GET', base + '/specs?kind=release_log')).specs;
    assert.equal(log.value.projectWide, true);
    assert.deepEqual(log.value.pageIds, [page]);
    const url = base + '/specs/' + log.id;
    for (const [method, payload] of [['PUT', { value: { content: 'edited' } }],
      ['PATCH', { valueJson: JSON.stringify({ content: 'edited again', requirementIds: [], pageIds: [] }) }]] as const) {
      const { spec } = await ok(method, url, payload);
      assert.deepEqual(spec.value, { ...log.value, content: method === 'PUT' ? 'edited' : 'edited again' });
    }
    // v2.19.7: lifting projectWide/dropping links shows the text to more people, so it is confirmed.
    assert.equal((await request('PUT', url, { value: { projectWide: false, requirementIds: [req] } })).statusCode, 409);
    const explicit = await ok('PUT', url, { value: { projectWide: false, requirementIds: [req] }, acknowledgeScopeNarrowing: true });
    assert.equal(explicit.spec.value.projectWide, false);
    assert.deepEqual(explicit.spec.value.pageIds, [page]);
  });

  it('F8 filters inbox recipients before limits, counts and read operations', async () => {
    const reader = await member('reader', { role: 'pm' });
    const other = await member('other', { role: 'pm' });
    const inbox = base + '/review-notifications';
    const order = (await ok('POST', base + '/work-orders', { title: 'Assigned', requirementId: req })).workOrder.id;
    app.db.exec('DELETE FROM notifications');
    const insert = app.db.prepare(`INSERT INTO notifications(id, project_id,type,title,body,target_id,target_member_ids_json,created_at)
      VALUES(?,?,'work_order.reopened','Message','body',?,?,?)`);
    insert.run('all', project, order, '[]', '2020');
    insert.run('mine', project, order, JSON.stringify([reader.id]), '2021');
    for (let i = 0; i < 205; i++) insert.run('other-' + i, project, order, JSON.stringify([other.id]), '2022');
    const wb = await ok('GET', inbox + '?limit=1&unreadOnly=1', undefined, admin);
    assert.deepEqual(wb.items.map((x: {id: string}) => x.id), ['all']);
    assert.equal(wb.unreadCount, 1);
    assert.equal((await request('POST', inbox + '/mine/read', {}, admin)).statusCode, 404);
    assert.equal((await ok('POST', inbox + '/read-all', {}, admin)).count, 1);
    const own = await ok('GET', inbox + '?limit=1&unreadOnly=1', undefined, reader.cookie, host);
    assert.deepEqual(own.items.map((x: {id: string}) => x.id), ['mine']);
    assert.equal(own.unreadCount, 2);
    assert.equal((await request('POST', inbox + '/other-0/read', {}, reader.cookie, host)).statusCode, 404);
    await ok('POST', inbox + '/mine/read', {}, reader.cookie, host);
    assert.equal((await ok('POST', inbox + '/read-all', {}, reader.cookie, host)).count, 1);
    assert.equal(app.db.prepare("SELECT 1 FROM notification_reads WHERE notification_id LIKE 'other-%'").get(), undefined);
  });

  it('F9 counts only acknowledgments matching the current contract text', async () => {
    const frontend = await member('dev');
    const token = await rotate(frontend.cookie, host);
    const createSpec = (title: string) => JSON.stringify({ openapi: '3.0.3', info: { title }, paths: {} });
    const { contract } = await ok('POST', base + '/contracts', { title: 'Contract', status: 'published',
      version: 'v1', specText: createSpec('initial') });
    const url = '/api/contracts/' + contract.id;
    const db = app.db;
    db.prepare("UPDATE api_contracts SET paths_summary_json=json_set(paths_summary_json,'$.acks',json(?)) WHERE id=?")
      .run(JSON.stringify([{ actor: 'legacy', track: 'dev', version: 'v1', createdAt: 'old' }]), contract.id);
    const ack = { expectedVersion: 'v1', specHash: contract.specHash };
    const wb = (await ok('POST', url + '/ack', ack)).contract;
    assert.equal(wb.staleAcks[0].actor, 'legacy');
    await ok('POST', base + '/review-contracts/' + contract.id + '/ack', ack, frontend.cookie, host);
    const dev = await bearer(token, '/api/dev/contracts/' + contract.id + '/ack', ack);
    assert.equal(dev.statusCode, 200, dev.body);
    assert.equal(dev.json().contract.acks.length, 3);
    assert.ok(dev.json().contract.acks.every((a: {specHash: string}) => a.specHash === contract.specHash));
    const edit = (await ok('PATCH', url, { specText: createSpec('edited') })).contract;
    assert.equal(edit.version, 'v1');
    assert.deepEqual(edit.acks, []);
    assert.equal(edit.staleAcks.length, 4);
    assert.equal((await request('POST', url + '/ack', ack)).statusCode, 409);
    const latest = (await ok('POST', url + '/ack', { ...ack, specHash: edit.specHash })).contract;
    assert.deepEqual(latest.acks.map((a: {specHash: string}) => a.specHash), [edit.specHash]);
    assert.equal(latest.staleAcks.length, 4);
    const listed = (await ok('GET', base + '/contracts')).contracts[0];
    assert.deepEqual(listed.acks, latest.acks);
  });
});
