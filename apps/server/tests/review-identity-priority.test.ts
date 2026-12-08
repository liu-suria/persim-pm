import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { sha256 } from '../src/utils/ids.js';
import { outbound } from '../src/utils/outbound.js';
import { getPersonalPushConfig, savePersonalPushConfig, triggerExternalPushesAsync } from '../src/modules/notifications/push-channels.js';
import { loadProjectDictionaries, saveProjectDictionaries } from '../src/modules/project-config/dictionaries.js';
import { loadProjectStatusConfigs, saveProjectStatusConfigs } from '../src/modules/project-config/status-config.js';
import { resolveDevToken } from '../src/modules/review-access/token-access.js';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { setUserProjectIds } from '../src/modules/auth/project-scope.js';
import { resolveReviewActor, tokenOwner } from '../src/modules/review-access/review-actor.js';
import { reviewViewerKey } from '../src/modules/review/review-viewer.js';
import { hashPassword } from '../src/utils/crypto.js';
import { createApp } from './fixtures/authenticated-setup.js';
import { isPersonalReviewWrite } from '../src/modules/isolation/host-guard.js';

async function browserCookies(t: TestContext) {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const password = 'Fixture-Priority-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'staff', password } });
  assert.equal(setup.statusCode, 201, setup.body);
  const admin = String(setup.headers['set-cookie']).split(';')[0];
  const reviewHost = 'priority.example.test';
  const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: admin }, payload: { name: 'Priority', slug: 'priority', publicDomain: reviewHost } });
  const project = created.json() as { id: string };
  const root = '/api/projects/' + project.id;
  const add = await app.inject({ method: 'POST', url: root + '/members', headers: { cookie: admin }, payload: { username: 'pmb', displayName: 'PM B', password, role: 'pm' } });
  assert.ok(add.statusCode < 300, add.body);
  const login = await app.inject({ method: 'POST', url: root + '/review-login', headers: { host: reviewHost }, payload: { username: 'pmb', password } });
  assert.equal(login.statusCode, 200, login.body);
  const member = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
  const both = `${admin}; ${member}`;

  const memberId = String(app.db.prepare('SELECT id FROM project_members WHERE project_id=? AND username=?').get(project.id, 'pmb')!.id);
  return { app, root, project, reviewHost, admin, member, memberId, both };
}

// Owner decision 2026-12-04: on the workbench host a signed-in workbench account is who is recorded as
// acting, as the page shows it, even if the browser also holds a member cookie for the same project.
it('a workbench account is recorded as the actor over a member cookie on the workbench host', async t => {
  const { app, root, project, reviewHost, both } = await browserCookies(t);
  const context = await app.inject({ method: 'GET', url: `/api/site-context?mode=formal-review&projectId=${project.id}`, headers: { cookie: both } });
  assert.equal(context.statusCode, 200, context.body);
  assert.equal(context.json().member.username, 'staff', 'the page shows the workbench account');

  const ann = await app.inject({
    method: 'POST', url: root + '/annotations', headers: { cookie: both },
    payload: { targetType: 'project', targetId: null, pageId: null, content: 'priority', authorName: 'staff', authorRole: 'admin', category: 'other' },
  });
  assert.equal(ann.statusCode, 201, ann.body);
  const converted = await app.inject({
    method: 'POST', url: root + '/annotations/batch-to-work-order', headers: { cookie: both },
    payload: { annotationIds: [ann.json().annotation.id] },
  });
  assert.equal(converted.statusCode < 300, true, converted.body);
  const order = app.db.prepare('SELECT created_by FROM work_orders WHERE id = ?').get(converted.json().workOrderId) as { created_by: string };
  assert.equal(order.created_by, 'staff', 'the work order is the workbench account\'s, not the member\'s');

  // On the project's own review host the workbench session is dropped and the member acts.
  const onReviewHost = await app.inject({ method: 'GET', url: '/api/site-context', headers: { cookie: both, host: reviewHost } });
  assert.equal(onReviewHost.json().member.username, 'pmb');
});

async function tokenFixture(t: TestContext) {
  const { app, root, reviewHost, admin, both, memberId } = await browserCookies(t);
  // Like the 1.2.31 review page, name the viewer the page was loaded for on every write.
  const viewerOf = async (cookie: string, host: string) =>
    String((await app.inject({ url: root + '/review-data?lite=1', headers: { cookie, host } })).headers['x-review-viewer'] ?? '');
  const post = async (path: string, cookie: string, payload: Record<string, unknown>, host = 'localhost') => {
    const viewer = await viewerOf(cookie, host);
    const res = await app.inject({ method: 'POST', url: root + path, headers: { cookie, host, ...(viewer ? { 'x-expected-viewer': viewer } : {}) }, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const req = await post('/requirements', admin, { title: 'Requirement' });
  const issue = async (cookie: string, host = 'localhost', track = 'fullstack', requirementId = req.id) => {
    const res = await post('/review-dev-prompt', cookie, { requirementId, track }, host);
    assert.ok(resolveDevToken(app.db, res.rawToken), 'the issued bearer resolves before rotation');
    return res.rawToken as string;
  };
  return { app, root, reviewHost, admin, both, memberId, req, issue, post, viewerOf };
}

it('rotation follows the member and requirement across label changes', async t => {
  const { app, reviewHost, admin, both, issue, post } = await tokenFixture(t);
  const other = await post('/requirements', admin, { title: 'Another requirement' });
  const workbench = await issue(admin);
  const otherRequirement = await issue(both, reviewHost, 'fullstack', other.id);
  const oldMember = await issue(both, reviewHost);
  const previousIds = [oldMember, workbench, otherRequirement].map(raw => resolveDevToken(app.db, raw)!.id);
  app.db.prepare('UPDATE dev_tokens SET label=? WHERE id=?').run('old member label', previousIds[0]);
  const newMember = await issue(both, reviewHost);
  assert.deepEqual([oldMember, newMember, workbench, otherRequirement].map(raw => !!resolveDevToken(app.db, raw)),
    [false, true, true, true]);
  const ids = [...previousIds, resolveDevToken(app.db, newMember)!.id];
  assert.deepEqual(ids.map(id => !!app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id=?').get(id)!.revoked_at),
    [true, false, false, false]);
});

it('track fallback uses the member’s token on the review host and the admin default on the workbench', async t => {
  const { app, root, reviewHost, admin, both, issue } = await tokenFixture(t);
  await issue(both, reviewHost, 'backend');
  await issue(admin, 'localhost', 'frontend');
  for (const [host, track] of [[reviewHost, 'backend'], ['localhost', 'fullstack']]) {
    const result = await app.inject({ url: root + '/review-dev-prompt', headers: { host, cookie: both } });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().track, track);
  }
});

for (const [state, owner] of [['archived', 'member'], ['trashed', 'workbench']] as const) {
  it(owner + ' self-revocation affects only its own bearer when ' + state, async t => {
    const { app, root, reviewHost, admin, both, issue, memberId } = await tokenFixture(t);
    const workbench = await issue(admin);
    const member = await issue(both, reviewHost);
    const tokenIds = [member, workbench].map(raw => resolveDevToken(app.db, raw)!.id);
    const tokenRow = (id: string) => app.db.prepare('SELECT review_owner, revoked_at FROM dev_tokens WHERE id=?').get(id)!;
    assert.equal(tokenRow(tokenIds[0]).review_owner, 'member:' + memberId);
    assert.match(String(tokenRow(tokenIds[1]).review_owner), /^user:/);
    const host = owner === 'member' ? reviewHost : 'localhost';
    const context = await app.inject({ url: root + '/review-data?lite=1', headers: { host, cookie: both } });
    assert.equal(context.statusCode, 200);
    const expected = String(context.headers['x-review-viewer']);
    const changed = await app.inject(state === 'archived'
      ? { method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } }
      : { method: 'DELETE', url: root, headers: { cookie: admin } });
    assert.equal(changed.statusCode, 200, changed.body);
    const revoked = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke',
      headers: { host, cookie: both, 'x-expected-viewer': expected } });
    assert.equal(revoked.statusCode, 200, revoked.body);
    const result = revoked.json();
    assert.equal(result.revoked, 1);
    assert.deepEqual(tokenIds.map(id => !!tokenRow(id).revoked_at), [owner === 'member', owner === 'workbench']);
    assert.equal(result.activeTokenCount, 0);
  });
}

it('a page loaded before the upgrade with a member cookie must refresh before revoking on an archived project', async t => {
  const { app, root, reviewHost, admin, both, issue, viewerOf } = await tokenFixture(t);
  const workbenchToken = await issue(admin);
  const memberToken = await issue(both, reviewHost);
  const archived = await app.inject({ method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } });
  assert.equal(archived.statusCode, 200, archived.body);
  // No X-Expected-Viewer and a member cookie: the old page may have counted the member's tokens.
  const res = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { cookie: both } });
  assert.equal(res.statusCode, 409, res.body);
  assert.ok(resolveDevToken(app.db, workbenchToken));
  assert.ok(resolveDevToken(app.db, memberToken));
  // An old page of the workbench account alone (its member cookie may have expired) is asked to refresh
  // too; once refreshed it names its viewer and revokes what 1.2.30 revoked.
  const stale = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { cookie: admin } });
  assert.equal(stale.statusCode, 409, stale.body);
  assert.ok(resolveDevToken(app.db, workbenchToken));
  const own = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { cookie: admin, 'x-expected-viewer': await viewerOf(admin, 'localhost') } });
  assert.equal(own.statusCode, 200, own.body);
  assert.equal(own.json().revoked, 1);
  assert.equal(resolveDevToken(app.db, workbenchToken), null);
  assert.ok(resolveDevToken(app.db, memberToken));
});

it('a page loaded before the upgrade is refused on an archived project once the workbench signed out', async t => {
  const { app, root, reviewHost, admin, both, issue } = await tokenFixture(t);
  const memberToken = await issue(both, reviewHost);
  const archived = await app.inject({ method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } });
  assert.equal(archived.statusCode, 200, archived.body);
  const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: admin } });
  assert.equal(out.statusCode, 200, out.body);
  const res = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { cookie: both } });
  assert.equal(res.statusCode, 409, res.body);
  assert.ok(resolveDevToken(app.db, memberToken));
});

it('a reopened archived preview revokes the token of the identity it shows', async t => {
  const { app, root, req, reviewHost, admin, both, issue } = await tokenFixture(t);
  const workbenchToken = await issue(admin);
  const memberToken = await issue(both, reviewHost);
  const archive = (archived: boolean) => app.inject({ method: 'POST', url: root + '/archive-readonly', headers: { cookie: admin }, payload: { archived } });
  assert.equal((await archive(true)).statusCode, 200);
  const page = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + req.projectId, headers: { cookie: both } });
  assert.equal(page.json().authType, 'workbench');
  assert.ok(page.json().viewer);
  const revoke = (viewer: string) => app.inject({ method: 'POST', url: root + '/review-dev-token/revoke',
    headers: { cookie: both, 'x-expected-viewer': viewer } });
  const stale = await revoke('unrelated-viewer');
  assert.equal(stale.statusCode, 409, stale.body);
  const res = await revoke(page.json().viewer);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().revoked, 1);
  // The reopened page shows the workbench account and counted its token: that is the one revoked.
  assert.equal((await archive(false)).statusCode, 200);
  assert.equal(resolveDevToken(app.db, workbenchToken), null);
  assert.ok(resolveDevToken(app.db, memberToken));
});

it('version notifications sign and exclude the same actor on both hosts', async t => {
  const { app, root, admin, memberId, both, reviewHost } = await browserCookies(t);
  const created = await app.inject({ method: 'POST', url: root + '/versions', headers: { cookie: admin },
    payload: { code: 'V1', title: 'First release', status: 'planning' } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().version.id;
  for (const [host, status, signer, targets] of [
    ['localhost', 'published', 'staff', [memberId]],
    [reviewHost, 'planning', 'pmb', ['__none__']],
  ] as const) {
    const res = await app.inject({ method: 'POST', url: root + '/review-status', headers: { host, cookie: both },
      payload: { kind: 'version', id, status } });
    assert.equal(res.statusCode, 200, res.body);
    const row = app.db.prepare("SELECT body, target_member_ids_json FROM notifications WHERE type='version_status_changed' AND entity_id=? ORDER BY rowid DESC LIMIT 1").get(id)!;
    assert.ok(String(row.body).startsWith(signer + ' 将版本状态'));
    assert.deepEqual(JSON.parse(String(row.target_member_ids_json)), targets);
  }
});

it('requirement, issue and comment notifications keep the non-acting PM as recipient', async t => {
  const { app, root, reviewHost, memberId, both, post, req } = await tokenFixture(t);
  const authorName = 'custom comment alias';
  const created = await post('/annotations', both, { targetType: 'project', content: 'question', authorName });
  await post('/annotations/' + created.annotation.id + '/comments', both, { content: 'reply', authorName });
  await post('/review-dev-issues', both, { title: 'issue', requirementId: req.id });
  await post('/review-status', both, { kind: 'requirement', id: req.id, status: 'in_progress' });
  const notes = await app.inject({ url: root + '/review-notifications', headers: { cookie: both, host: reviewHost } });
  assert.equal(notes.statusCode, 200, notes.body);
  for (const type of ['review_annotation', 'review_annotation_comment', 'dev_issue.created', 'status_changed']) {
    const row = notes.json().items.find((n: { type: string }) => n.type === type);
    assert.ok(row, type);
    assert.deepEqual(row.targetMemberIds, [memberId], type);
    if (type.startsWith('review_annotation')) assert.match(row.title, /（staff）/);
    if (type === 'status_changed') assert.match(row.body, /^staff /);
  }
});

function disablePmRole(db: DatabaseSync, projectId: string) {
  const dict = loadProjectDictionaries(db, projectId);
  saveProjectDictionaries(db, projectId, {
    ...dict, memberRoles: dict.memberRoles.map(r => r.key === 'pm' ? { ...r, enabled: false } : r)
  });
}

it('logout clears and revokes the sent sessions after the page viewer changes', async t => {
  const { app, root, project, reviewHost, admin, both } = await browserCookies(t);
  const memberPage = await app.inject({ url: '/api/site-context', headers: { host: reviewHost, cookie: both } });
  const preview = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + project.id, headers: { cookie: admin } });
  assert.ok(memberPage.json().viewer && preview.json().viewer);
  disablePmRole(app.db, project.id);
  const member = await app.inject({ method: 'POST', url: root + '/review-logout',
    headers: { host: reviewHost, cookie: both, 'x-expected-viewer': memberPage.json().viewer } });
  const trashed = await app.inject({ method: 'DELETE', url: root, headers: { cookie: admin } });
  assert.equal(trashed.statusCode, 200, trashed.body);
  const workbench = await app.inject({ method: 'POST', url: '/api/auth/logout',
    headers: { cookie: admin, 'x-review-project': project.id, 'x-expected-viewer': preview.json().viewer } });
  assert.deepEqual([member.statusCode, workbench.statusCode], [200, 200]);
  for (const [response, name] of [[member, 'suria_v2_member'], [workbench, 'suria_v2_session']] as const) {
    const cleared = response.cookies.find(cookie => cookie.name === name);
    assert.equal(cleared?.value, '');
    assert.equal(cleared?.expires?.getTime(), 0);
  }
  const memberCookie = both.split('suria_v2_member=')[1];
  assert.ok(app.db.prepare('SELECT 1 FROM revoked_review_sessions WHERE digest=?').get(sha256(memberCookie)));
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 0);
});

it('workbench issuance and revocation leave a suspended member’s tokens untouched', async t => {
  const { app, req, root, reviewHost, admin, both, issue, post } = await tokenFixture(t);
  const oldMemberId = resolveDevToken(app.db, await issue(both, reviewHost))!.id;
  disablePmRole(app.db, req.projectId);
  // The workbench host ignores member cookies; a leftover one is covered by the pre-1.2.31 test below.
  const issued = await issue(admin);
  const result = await post('/review-dev-token/revoke', admin, {});
  assert.equal(result.revoked, 1);
  assert.equal(result.activeTokenCount, 0);
  assert.deepEqual([
    Boolean(resolveDevToken(app.db, issued)),
    app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id=?').get(oldMemberId)?.revoked_at
  ], [false, null]);
  const archived = await app.inject({ method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } });
  assert.equal(archived.statusCode, 200);
  const fallback = await post('/review-dev-token/revoke', admin, {});
  assert.equal(fallback.revoked, 0, 'the raw cookie for the suspended role is also ineligible in the archive');
  assert.equal(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id=?').get(oldMemberId)?.revoked_at, null);
});

it('an earlier viewer cannot issue or revoke the current viewer’s tokens', async t => {
  const { app, root, reviewHost, req, both, admin, issue, post } = await tokenFixture(t);
  const password = 'Fixture-Priority-2026';
  await post('/members', admin, { username: 'bob', displayName: 'Bob', role: 'pm', password });
  const login = await app.inject({ method: 'POST', url: root + '/review-login', headers: { host: reviewHost }, payload: { username: 'bob', password } });
  assert.equal(login.statusCode, 200);
  const bob = login.cookies[0].name + '=' + login.cookies[0].value;
  const viewer = async (cookie: string) => {
    const res = await app.inject({ url: root + '/review-data?lite=1', headers: { cookie, host: reviewHost } });
    assert.equal(res.statusCode, 200);
    return String(res.headers['x-review-viewer']);
  };
  const before = await viewer(both);
  const current = await viewer(bob);
  assert.notEqual(before, current);
  const original = await issue(bob, reviewHost);
  const paths = ['/review-dev-prompt', '/review-dev-token/revoke', '/review-agent-token/rotate',
    '/review-notifications/read-all', '/review-status', '/review-dev-issues', '/review-password'];
  const outcomes = [];
  for (const path of paths) {
    const stale = await app.inject({ method: 'POST', url: root + path,
      headers: { cookie: bob, host: reviewHost, 'x-expected-viewer': before }, payload: { requirementId: req.id } });
    outcomes.push([path, stale.statusCode, stale.json().code, stale.headers['x-review-viewer']]);
  }
  assert.deepEqual(outcomes, paths.map(path => [path, 409, 'VIEWER_CHANGED', current]));
  assert.ok(resolveDevToken(app.db, original));
  const currentRevoke = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke',
    headers: { cookie: bob, host: reviewHost, 'x-expected-viewer': current } });
  assert.equal(currentRevoke.json().revoked, 1);
});

it('a custom status without recipient roles never broadcasts to members', async t => {
  const { app, req, root, reviewHost, both, post, admin } = await tokenFixture(t);
  const config = loadProjectStatusConfigs(app.db, req.projectId);
  const custom = { ...config.requirement[0], key: 'signoff', label: '签核', isDefault: false };
  saveProjectStatusConfigs(app.db, req.projectId, { requirement: [...config.requirement, custom] });
  await post('/members', admin, { username: 'qa1', displayName: 'QA', password: 'Fixture-Priority-2026', role: 'qa' });
  const qa = await app.inject({ method: 'POST', url: root + '/review-login', headers: { host: reviewHost },
    payload: { username: 'qa1', password: 'Fixture-Priority-2026' } });
  assert.equal(qa.statusCode, 200, qa.body);
  const qaCookie = qa.cookies[0].name + '=' + qa.cookies[0].value;
  const changed = await post('/review-status', both, { kind: 'requirement', id: req.id, status: custom.key }, reviewHost);
  assert.equal(changed.reviewStatus, custom.key);
  for (const cookie of [both, qaCookie]) {
    const inbox = await app.inject({ url: root + '/review-notifications', headers: { host: reviewHost, cookie } });
    assert.equal(inbox.statusCode, 200);
    assert.equal(inbox.json().items.some((n: { type: string }) => n.type === 'status_changed'), false);
  }
});

it('a suspended role receives neither annotation notices nor personal pushes', async t => {
  const { app, project, root, memberId, admin } = await browserCookies(t);
  const addressed = { type: 'review_annotation', targetMemberIds: [memberId] };
  const delivery = { ...addressed, projectId: project.id, title: 'prior annotation', body: 'fixture' };
  savePersonalPushConfig(app.db, project.id, 'member:' + memberId, {
    channelType: 'webhook', enabled: true, endpoint: 'https://fixture.example.test/push'
  });
  const transport = t.mock.method(outbound, 'fetch', async () => new Response(null, { status: 204 }));
  triggerExternalPushesAsync(app.db, delivery);
  assert.equal(transport.mock.callCount(), 1);
  disablePmRole(app.db, project.id);
  const res = await app.inject({ method: 'POST', url: root + '/annotations', headers: { cookie: admin },
    payload: { targetType: 'project', content: 'release review' } });
  assert.equal(res.statusCode, 201, res.body);
  const notice = app.db.prepare("SELECT target_member_ids_json FROM notifications WHERE type='review_annotation'").get()!;
  triggerExternalPushesAsync(app.db, delivery);
  assert.deepEqual({
    recipients: JSON.parse(String(notice.target_member_ids_json)),
    totalPushes: transport.mock.callCount()
  }, { recipients: ['__none__'], totalPushes: 1 });
});

it('preview inbox read and read-all belong to the displayed workbench user', async t => {
  const { app, project, root, reviewHost, both, admin } = await browserCookies(t);
  const preview = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + project.id, headers: { cookie: both } });
  const displayed = preview.json().member;
  assert.equal(displayed.username, 'staff');
  const ids: string[] = [];
  for (const title of ['first', 'second']) {
    const note = await app.inject({ method: 'POST', url: root + '/release-notify', headers: { cookie: admin }, payload: { title } });
    assert.equal(note.statusCode, 201);
    ids.push(note.json().notification.id);
  }
  for (const path of [ids[0] + '/read', 'read-all']) {
    // The 1.2.31 review page names the viewer it shows on every write.
    const res = await app.inject({ method: 'POST', url: root + '/review-notifications/' + path, headers: { cookie: both, 'x-expected-viewer': preview.json().viewer } });
    assert.equal(res.statusCode, 200, res.body);
  }
  const readBy = app.db.prepare('SELECT reader_key FROM notification_reads WHERE notification_id IN (?,?)').all(...ids);
  assert.deepEqual(readBy.map(r => r.reader_key), ids.map(() => 'user:' + displayed.id));
  const inbox = await app.inject({ url: root + '/review-notifications', headers: { host: reviewHost, cookie: both } });
  assert.equal(inbox.json().unreadCount, 2);
  // Each inbox answer names whom it was read for, so a page bound to someone else discards it.
  const own = await app.inject({ url: root + '/review-notifications', headers: { cookie: both } });
  assert.equal(own.headers['x-review-viewer'], preview.json().viewer);
  const site = await app.inject({ url: '/api/site-context', headers: { host: reviewHost, cookie: both } });
  assert.equal(inbox.headers['x-review-viewer'], site.json().viewer);
  assert.notEqual(inbox.headers['x-review-viewer'], own.headers['x-review-viewer']);
});

it('the review member’s inbox applies requirement scope to listing, reading one and reading all', async t => {
  const { app, root, req, reviewHost, admin, both, memberId, post } = await tokenFixture(t);
  const other = await post('/requirements', admin, { title: 'Outside member scope' });
  app.db.prepare("UPDATE project_members SET scope_type='requirement', scope_ids_json=? WHERE id=?")
    .run(JSON.stringify([req.id]), memberId);
  const notice = async (id: string) => (await post('/release-notify', admin, {
    type: 'status_changed', title: 'Status', body: id, entityType: 'requirement', entityId: id
  })).notification.id;
  const inside = await notice(req.id);
  const outside = await notice(other.id);
  const page = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + req.projectId, headers: { host: reviewHost, cookie: both } });
  const inbox = root + '/review-notifications';
  const headers = { host: reviewHost, cookie: both, 'x-expected-viewer': page.json().viewer };
  const list = await app.inject({ url: inbox, headers });
  assert.equal(list.statusCode, 200, list.body);
  const hidden = await app.inject({ method: 'POST', url: inbox + '/' + outside + '/read', headers });
  const all = await app.inject({ method: 'POST', url: inbox + '/read-all', headers });
  assert.deepEqual([list.json().items.map((n: { id: string }) => n.id), list.json().unreadCount, hidden.statusCode, all.json().count],
    [[inside], 1, 404, 1]);
  const receipts = app.db.prepare('SELECT notification_id, reader_key FROM notification_reads').all();
  assert.deepEqual(receipts.map(r => [r.notification_id, r.reader_key]), [[inside, 'member:' + memberId]]);
});

it('sessions, self-revocation and notification delivery share member availability', () => {
  const source = (path: string) => readFileSync(new URL('../src/modules/' + path + '.ts', import.meta.url), 'utf8');
  const credentials = source('review-access/review-credentials');
  for (const fn of ['activeMemberSession', 'memberForOwnRevocation']) {
    assert.match(credentials, new RegExp('function ' + fn + '[^{]+\\{[^}]+verifiedMemberSession\\('));
  }
  assert.match(credentials, /function verifiedMemberSession[^}]+memberSessionCurrent\(/);
  assert.match(credentials, /function memberSessionCurrent[^}]+availableProjectMembers\(/);
  for (const path of ['notifications/rules', 'notifications/visibility', 'notifications/routes',
    'review/snapshots-routes', 'work-orders/assignee-notification']) {
    assert.match(source(path), /availableProjectMembers\(/, path);
    assert.doesNotMatch(source(path), /FROM project_members[^'"`]*enabled\s*=/i, path);
  }
  assert.match(source('notifications/push-channels'), /memberNotificationFilter\(db, input.projectId, memberId\)\(input\)/);
});

it('workbench personal push settings belong to the workbench account even with a member cookie', async t => {
  const { app, project, root, admin, both, memberId } = await browserCookies(t);
  const viewer = (await app.inject({ url: root + '/review-data?lite=1', headers: { cookie: admin } })).headers['x-review-viewer'] as string;
  const res = await app.inject({ method: 'PUT', url: root + '/review-push-channel', headers: { cookie: both, 'x-expected-viewer': viewer },
    payload: { channelType: 'webhook', enabled: true, endpoint: 'https://fixture.example.test/member' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(getPersonalPushConfig(app.db, project.id, 'member:' + memberId).enabled, false);
  const userId = String(app.db.prepare('SELECT id FROM users LIMIT 1').get()!.id);
  assert.equal(getPersonalPushConfig(app.db, project.id, 'user:' + userId).enabled, true);
});

it('a ?guest=1 address on the workbench host shows the identity its actions use', async t => {
  const { app, project, both } = await browserCookies(t);
  const page = await app.inject({ url: '/api/site-context?mode=formal-review&guest=1&projectId=' + project.id, headers: { cookie: both } });
  assert.equal(page.statusCode, 200, page.body);
  assert.equal(page.json().authType, 'workbench');
  // The viewer the page binds to is the one every write is checked and signed against.
  const data = await app.inject({ url: '/api/projects/' + project.id + '/review-data?lite=1', headers: { cookie: both } });
  assert.equal(page.json().viewer, data.headers['x-review-viewer']);
  // With a workbench session, ?guest=1 on the workbench host is the normal preview.
  const plain = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + project.id, headers: { cookie: both } });
  assert.deepEqual(page.json(), plain.json());
});

it('a workbench host rejects member login and uses only the workbench account for review data', async t => {
  const { app, root, admin, member, both } = await browserCookies(t);
  const login = await app.inject({ method: 'POST', url: root + '/review-login',
    payload: { username: 'pmb', password: 'Fixture-Priority-2026' } });
  assert.equal(login.statusCode, 409, login.body);
  assert.equal(login.json().code, 'REVIEW_HOST_REQUIRED');
  assert.equal(login.cookies.some(c => c.name === 'suria_v2_member'), false);

  const url = root + '/review-data?lite=1';
  const anonymous = await app.inject({ url });
  const memberOnly = await app.inject({ url, headers: { cookie: member } });
  assert.equal(anonymous.statusCode, 401);
  assert.equal(memberOnly.statusCode, 401);
  assert.deepEqual(memberOnly.json(), anonymous.json());
  const workbench = await app.inject({ url, headers: { cookie: admin } });
  const withMember = await app.inject({ url, headers: { cookie: both } });
  assert.equal(workbench.statusCode, 200, workbench.body);
  assert.equal(withMember.statusCode, 200, withMember.body);
  assert.ok(workbench.headers['x-review-viewer']);
  assert.equal(withMember.headers['x-review-viewer'], workbench.headers['x-review-viewer']);
  assert.deepEqual(withMember.json(), workbench.json());
});

it('the review host uses member scope ahead of a guest link and issues guest access to a signed-out browser', async t => {
  const { app, root, project, reviewHost: host, admin, member, both, memberId } = await browserCookies(t);
  const requirementIds: string[] = [];
  for (const title of ['Member can read', 'Outside member scope']) {
    const created = await app.inject({ method: 'POST', url: root + '/requirements', headers: { cookie: admin }, payload: { title } });
    assert.equal(created.statusCode, 201, created.body);
    requirementIds.push(created.json().id);
  }
  app.db.prepare("UPDATE project_members SET scope_type='requirement', scope_ids_json=? WHERE id=?")
    .run(JSON.stringify([requirementIds[0]]), memberId);
  const link = await app.inject({ method: 'POST', url: root + '/guest-links', headers: { cookie: admin },
    payload: { label: 'Guest review', scopeType: 'project' } });
  assert.equal(link.statusCode, 201, link.body);
  const url = link.json().sharePath;
  const reviewUrl = '/?mode=formal-review&projectId=' + project.id;
  const signedIn = await app.inject({ url, headers: { host, cookie: both } });
  assert.equal(signedIn.statusCode, 302);
  assert.equal(signedIn.headers.location, reviewUrl);
  assert.equal(signedIn.cookies.some(c => c.name === 'suria_v2_guest'), false);

  const signedOut = await app.inject({ url, headers: { host } });
  assert.equal(signedOut.statusCode, 302);
  assert.equal(signedOut.headers.location, '/?mode=formal-review&guest=1&projectId=' + project.id);
  const credential = signedOut.cookies.find(c => c.name === 'suria_v2_guest');
  assert.ok(credential?.value);
  const guest = credential.name + '=' + credential.value;
  const context = async (cookie: string) => {
    const response = await app.inject({ url: '/api/site-context?guest=1', headers: { host, cookie } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  };
  assert.equal((await context(guest)).authType, 'guest');
  assert.equal((await context(admin + '; ' + guest)).authType, 'guest');
  const data = (cookie: string) => app.inject({ url: root + '/review-data?lite=1', headers: { host, cookie } });
  assert.equal((await data(admin)).statusCode, 401);
  for (const cookie of [member, both + '; ' + guest]) {
    const viewer = await context(cookie);
    assert.equal(viewer.authType, 'member');
    assert.equal(viewer.member.username, 'pmb');
    const response = await data(cookie);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json().requirements.map((r: { id: string }) => r.id), [requirementIds[0]]);
  }
  const workbench = await app.inject({ url: root + '/review-data?lite=1', headers: { cookie: both + '; ' + guest } });
  assert.equal(workbench.statusCode, 200, workbench.body);
  assert.deepEqual(workbench.json().requirements.map((r: { id: string }) => r.id).sort(), [...requirementIds].sort());
  assert.equal((await app.inject({ url: root + '/review-data', headers: { cookie: guest } })).statusCode, 401);
});

it('with sign-in disabled a member can still log in on localhost', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  const project = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Local review' } });
  assert.equal(project.statusCode, 201, project.body);
  const root = '/api/projects/' + project.json().id;
  const credentials = { username: 'local-pm', password: 'Fixture-Priority-2026' };
  const added = await app.inject({ method: 'POST', url: root + '/members', payload: { ...credentials, role: 'pm' } });
  assert.equal(added.statusCode, 201, added.body);
  const login = await app.inject({ method: 'POST', url: root + '/review-login', headers: { host: 'localhost' }, payload: credentials });
  assert.equal(login.statusCode, 200, login.body);
  assert.ok(login.cookies.find(c => c.name === 'suria_v2_member')?.value);
});

it('a page opened before 1.2.31 cannot apply a member’s personal writes to the workbench account', async t => {
  const { app, root, admin, both } = await browserCookies(t);
  const tokens = () => Number(app.db.prepare('SELECT COUNT(*) AS n FROM dev_tokens WHERE revoked_at IS NULL').get()!.n);
  const requirement = (await app.inject({ method: 'POST', url: root + '/requirements', headers: { cookie: admin }, payload: { title: 'Prompt' } })).json().id as string;
  const before = tokens();
  for (const [method, url, payload] of [
    ['POST', root + '/review-dev-token/revoke', {}],
    ['POST', root + '/review-agent-token/rotate', {}],
    ['PUT', root + '/review-push-channel', { channelType: 'webhook', enabled: true, endpoint: 'https://fixture.example.test/member' }],
    ['POST', root + '/review-dev-prompt', { requirementId: requirement, track: 'fullstack' }],
    ['POST', root + '/review-notifications/read-all', {}],
    ['POST', root + '/review-notifications/ntf-fixture/read', {}],
  ] as const) {
    // With a leftover member cookie, and after it expired (only the workbench session is sent).
    for (const cookie of [both, admin]) {
      const res = await app.inject({ method, url, headers: { cookie }, payload });
      assert.equal(res.statusCode, 409, url + ' ' + res.body);
      assert.equal(res.json().code, 'VIEWER_CHANGED');
    }
  }
  assert.equal(tokens(), before);
  // Reads are not writes: a HEAD on a personal route is not refused.
  const head = await app.inject({ method: 'HEAD', url: root + '/review-push-channel', headers: { cookie: both } });
  assert.notEqual(head.statusCode, 409, head.body);
  const userId = String(app.db.prepare('SELECT id FROM users LIMIT 1').get()!.id);
  assert.equal(getPersonalPushConfig(app.db, String(root.split('/').pop()), 'user:' + userId).enabled, false);
  // Without a leftover member cookie, or from a 1.2.31 page that names its viewer, the account acts.
  const viewer = (await app.inject({ url: root + '/review-data?lite=1', headers: { cookie: admin } })).headers['x-review-viewer'] as string;
  const named = await app.inject({ method: 'POST', url: root + '/review-agent-token/rotate', headers: { cookie: both, 'x-expected-viewer': viewer }, payload: {} });
  assert.equal(named.statusCode, 200, named.body);
  // Workbench writes elsewhere are not affected by a leftover member cookie.
  const created = await app.inject({ method: 'POST', url: root + '/requirements', headers: { cookie: both }, payload: { title: 'Still works' } });
  assert.equal(created.statusCode, 201, created.body);
});

it('a signed-in member on the review host is never relabelled by a leftover guest link', async t => {
  const { app, root, reviewHost: host, admin, member } = await browserCookies(t);
  const link = await app.inject({ method: 'POST', url: root + '/guest-links', headers: { cookie: admin }, payload: { label: 'Old link', scopeType: 'project' } });
  const issued = await app.inject({ url: link.json().sharePath, headers: { host } });
  const guest = issued.cookies.find(c => c.name === 'suria_v2_guest')!;
  const data = await app.inject({ url: root + '/review-data?lite=1', headers: { host, cookie: member + '; ' + guest.name + '=' + guest.value } });
  assert.equal(data.statusCode, 200, data.body);
  assert.equal(data.json().guestSession, null);
  assert.equal(data.json().memberPermissions.normalizedRole, 'pm');
});

it('sign-out on the workbench host only clears leftovers and a moved domain keeps the other project signed in', async t => {
  const { app, root, project, reviewHost: host, admin, member } = await browserCookies(t);
  const revoked = () => Number(app.db.prepare('SELECT COUNT(*) AS n FROM revoked_review_sessions').get()!.n);
  const out = await app.inject({ method: 'POST', url: root + '/review-logout', headers: { cookie: admin + '; ' + member } });
  assert.equal(out.statusCode, 200, out.body);
  assert.equal(revoked(), 0, 'a member credential is not read or revoked on the workbench host');
  assert.equal((await app.inject({ url: root + '/review-data?lite=1', headers: { host, cookie: member } })).statusCode, 200);

  // The domain moves to project B; a member of B signs in there. A's old tab signs out.
  const other = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: admin }, payload: { name: 'Other', slug: 'other' } });
  const b = other.json().id as string;
  app.db.prepare('UPDATE projects SET public_domain=NULL WHERE id=?').run(project.id);
  app.db.prepare('UPDATE projects SET public_domain=? WHERE id=?').run(host, b);
  await app.inject({ method: 'POST', url: '/api/projects/' + b + '/members', headers: { cookie: admin }, payload: { username: 'pmc', password: 'Fixture-Priority-2026', role: 'pm' } });
  const login = await app.inject({ method: 'POST', url: '/api/projects/' + b + '/review-login', headers: { host }, payload: { username: 'pmc', password: 'Fixture-Priority-2026' } });
  assert.equal(login.statusCode, 200, login.body);
  const bMember = login.cookies.find(c => c.name === 'suria_v2_member')!;
  const oldTab = await app.inject({ method: 'POST', url: root + '/review-logout', headers: { host, cookie: bMember.name + '=' + bMember.value } });
  assert.equal(oldTab.statusCode, 200, oldTab.body);
  assert.equal(oldTab.cookies.some(c => c.name === 'suria_v2_member'), false, 'B’s session is left alone');

  // Then the domain is unbound altogether: A's old tab still cannot clear B's cookie there.
  app.db.prepare('UPDATE projects SET public_domain=NULL WHERE id=?').run(b);
  const unbound = await app.inject({ method: 'POST', url: root + '/review-logout', headers: { host, cookie: bMember.name + '=' + bMember.value } });
  assert.equal(unbound.statusCode, 200, unbound.body);
  assert.equal(unbound.cookies.some(c => c.name === 'suria_v2_member'), false, 'an unbound host clears nothing it cannot verify');
});

it('a former review host never accepts the workbench account', async t => {
  const { app, root, project, reviewHost: host, admin } = await browserCookies(t);
  const viewer = (await app.inject({ url: root + '/review-data?lite=1', headers: { cookie: admin } })).headers['x-review-viewer'] as string;
  app.db.prepare('UPDATE projects SET public_domain=NULL WHERE id=?').run(project.id);
  const res = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { host, cookie: admin, 'x-expected-viewer': viewer }, payload: {} });
  assert.equal(res.statusCode, 403, res.body);
});

it('only the workbench host asks the page for a workbench sign-in', async t => {
  const { app, project, reviewHost: host } = await browserCookies(t);
  const workbench = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + project.id });
  assert.equal(workbench.statusCode, 401);
  assert.equal(workbench.json().code, 'WORKBENCH_LOGIN_REQUIRED');
  const review = await app.inject({ url: '/api/site-context', headers: { host } });
  assert.equal(review.statusCode, 200, review.body);
  assert.equal(review.json().authenticated, false);
});

// Every review write is classed here. A personal one acts on the signed-in person's own tokens, push
// channel or read marks, so a page opened before 1.2.31 must not apply it to the workbench account; a new
// review write route fails this test until it is added to one list (and, if personal, to the guard).
const PERSONAL_REVIEW_ROUTES = [
  'POST /review-agent-token/rotate', 'POST /review-dev-prompt', 'POST /review-dev-token/revoke',
  'POST /review-notifications/:ntfId/read', 'POST /review-notifications/read-all',
  'PUT /review-push-channel', 'POST /review-push-channel/test',
];
// Project-level writes (recorded under whoever the page shows), sign-in and sign-out, and the
// member-only password change, which needs a member cookie the workbench host never accepts.
const SHARED_REVIEW_ROUTES = [
  'POST /review-contracts/:contractId/ack', 'POST /review-dev-issues', 'PATCH /review-dev-issues/:issueId',
  'POST /review-login', 'POST /review-logout',
  'PATCH /review-pages/:pageId/change-items', 'PATCH /review-pages/:pageId/spec', 'POST /review-password',
  'POST /review-snapshots/confirm-pending', 'POST /review-snapshots/refreeze-changed', 'POST /review-status', 'PATCH /review-status',
];
it('every review write route is classed as personal or shared, and the guard matches exactly the personal ones', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  await app.ready();
  // Rebuild full paths from the printed route tree (each level indents by four columns).
  const stack: string[] = [];
  const writes: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^(.*?)[├└]── (\S+)(?: \(([^)]*)\))?/.exec(line);
    if (!m) continue;
    const depth = Math.round(m[1].length / 4);
    stack.length = depth;
    stack[depth] = m[2];
    const full = stack.join('');
    const prefix = '/api/projects/:id/review-';
    if (!full.startsWith(prefix) || !m[3]) continue;
    for (const method of m[3].split(',').map(x => x.trim())) {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) writes.push(method + ' ' + full.slice('/api/projects/:id'.length));
    }
  }
  assert.ok(writes.length >= 10, 'the route tree was read: ' + writes.join(', '));
  assert.deepEqual([...writes].sort(), [...PERSONAL_REVIEW_ROUTES, ...SHARED_REVIEW_ROUTES].sort());
  for (const route of writes) {
    const [method, path] = route.split(' ');
    const concrete = '/api/projects/p1' + path.replace(/:[A-Za-z]+/g, 'x1');
    assert.equal(isPersonalReviewWrite(method, concrete), PERSONAL_REVIEW_ROUTES.includes(route), route);
    assert.equal(isPersonalReviewWrite('HEAD', concrete), false, route);
  }
});

// The review page shows the identity and permissions resolveReviewActor enforces. It used to rebuild
// them: the workbench account took the project's own "admin" role settings (which the server ignores for
// workbench accounts), and a whole-project member kept stale scope ids.
it('the review page shows the permissions the server enforces for the workbench account and members', async t => {
  const { app, root, project, reviewHost: host, admin, member, memberId } = await browserCookies(t);
  const dict = loadProjectDictionaries(app.db, project.id);
  saveProjectDictionaries(app.db, project.id, {
    ...dict, memberRoles: dict.memberRoles.map(r => r.key === 'admin' ? { ...r, enabled: false } : r)
  });
  const page = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=' + project.id, headers: { cookie: admin } });
  assert.equal(page.statusCode, 200, page.body);
  const shown = page.json().member;
  assert.equal(shown.role, 'admin');
  assert.equal(shown.canChangeStatus, true, 'a workbench account may change status whatever the project role settings say');
  assert.equal(shown.canViewStatus, true);
  // And the server agrees: the same account changes a requirement's review status.
  const req = await app.inject({ method: 'POST', url: root + '/requirements', headers: { cookie: admin }, payload: { title: 'Status' } });
  const viewer = page.json().viewer as string;
  const status = await app.inject({ method: 'PATCH', url: root + '/review-status', headers: { cookie: admin, 'x-expected-viewer': viewer },
    payload: { targetType: 'requirement', targetId: req.json().id, status: shown.allowedReviewStatuses.at(-1) } });
  assert.ok(status.statusCode < 300, status.body);

  app.db.prepare("UPDATE project_members SET scope_type='project', scope_ids_json=? WHERE id=?").run(JSON.stringify(['stale']), memberId);
  const memberPage = await app.inject({ url: '/api/site-context', headers: { host, cookie: member } });
  assert.equal(memberPage.statusCode, 200, memberPage.body);
  assert.equal(memberPage.json().member.scopeType, 'project');
  assert.deepEqual(memberPage.json().member.scopeIds, [], 'a whole-project member has no scope ids, as enforced');
});

it('with auth disabled, dual cookies on the workbench host unify on the workbench account while review host stays member-scoped', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());

  const ts = '2026-01-01T00:00:00.000Z';
  const password = 'Fixture-Local-2026';
  const reviewHost = 'local-dual.example.test';

  app.db.prepare(
    `INSERT INTO users (id, username, display_name, role, password_hash, created_at)
     VALUES ('wb-local', 'staff', 'Staff Local', 'admin', ?, ?)`
  ).run(hashPassword(password), ts);
  const workbenchToken = createSessionCookieForUser(app.db, 'wb-local');
  const workbenchCookie = `suria_v2_session=${workbenchToken}`;

  const projectRes = await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: 'Local Dual', slug: 'local-dual', publicDomain: reviewHost }
  });
  assert.equal(projectRes.statusCode, 201, projectRes.body);
  const projectId = projectRes.json().id as string;
  const root = `/api/projects/${projectId}`;

  const reqA = (await app.inject({ method: 'POST', url: root + '/requirements', payload: { title: 'Scoped Req A' } })).json().id as string;
  const reqB = (await app.inject({ method: 'POST', url: root + '/requirements', payload: { title: 'Unscoped Req B' } })).json().id as string;

  const addMember = await app.inject({
    method: 'POST',
    url: root + '/members',
    payload: {
      username: 'cust',
      displayName: 'Customer Scoped',
      password,
      role: 'customer',
      canViewPrd: false,
      canDownloadPrd: false,
      scopeType: 'requirement',
      scopeIds: [reqA]
    }
  });
  assert.equal(addMember.statusCode, 201, addMember.body);
  const memberId = addMember.json().member.id as string;

  const login = await app.inject({
    method: 'POST',
    url: root + '/review-login',
    headers: { host: 'localhost' },
    payload: { username: 'cust', password }
  });
  assert.equal(login.statusCode, 200, login.body);
  const memberToken = login.cookies.find(c => c.name === 'suria_v2_member')!.value;
  const memberCookie = `suria_v2_member=${memberToken}`;
  const both = `${workbenchCookie}; ${memberCookie}`;

  // 1. Direct unit check on resolveReviewActor & tokenOwner with dual cookies on workbench host.
  const syntheticReq = {
    cookies: { suria_v2_session: workbenchToken, suria_v2_member: memberToken },
    reviewSiteProjectId: undefined
  } as unknown as Parameters<typeof resolveReviewActor>[1];
  const resolved = resolveReviewActor(app.db, syntheticReq, projectId);
  assert.equal(resolved.actor, 'staff');
  assert.equal(resolved.notificationActor.readerKey, 'user:wb-local');
  assert.equal(resolved.notificationActor.memberId, null);
  assert.equal(tokenOwner(resolved), 'user:wb-local');
  assert.equal(resolved.rolePermissions.normalizedRole, 'admin');
  assert.equal(resolved.memberPermissions?.normalizedRole, 'admin');
  assert.equal(resolved.memberPermissions?.canViewPrd, true);
  assert.equal(resolved.memberPermissions?.canDownloadPrd, true);
  assert.equal(resolved.memberPermissions?.canChangeStatus, true);
  assert.equal(resolved.memberPermissions?.scopeType, 'project');
  assert.deepEqual(resolved.memberPermissions?.scopeIds, []);
  assert.equal(resolved.allowedRequirementIds, null);
  assert.equal(resolved.canChangeStatus, true);

  // 2. Site context & review-data on workbench host show and enforce workbench permissions & scope.
  const ctx = await app.inject({
    url: `/api/site-context?mode=formal-review&projectId=${projectId}`,
    headers: { host: 'localhost', cookie: both }
  });
  assert.equal(ctx.statusCode, 200, ctx.body);
  assert.equal(ctx.json().authType, 'workbench');
  assert.equal(ctx.json().member.username, 'staff');
  assert.equal(ctx.json().member.role, 'admin');
  assert.equal(ctx.json().member.canChangeStatus, true);
  assert.equal(ctx.json().member.canViewPrd, true);
  assert.equal(ctx.json().member.scopeType, 'project');
  assert.deepEqual(ctx.json().member.scopeIds, []);

  const data = await app.inject({
    url: root + '/review-data?lite=1',
    headers: { host: 'localhost', cookie: both }
  });
  assert.equal(data.statusCode, 200, data.body);
  assert.equal(data.headers['x-review-viewer'], ctx.json().viewer);
  assert.deepEqual(
    (data.json().requirements as Array<{ id: string }>).map(r => r.id).sort(),
    [reqA, reqB].sort(),
    'workbench session is not narrowed by the member cookie scope'
  );

  // 3. Personal push channel & dev token ownership go to the workbench account, not the member.
  const savePush = await app.inject({
    method: 'PUT',
    url: root + '/review-push-channel',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': ctx.json().viewer },
    payload: { channelType: 'webhook', enabled: true, endpoint: 'https://fixture.example.test/wb-local' }
  });
  assert.equal(savePush.statusCode, 200, savePush.body);
  assert.equal(getPersonalPushConfig(app.db, projectId, 'user:wb-local').enabled, true);
  assert.equal(getPersonalPushConfig(app.db, projectId, 'member:' + memberId).enabled, false);

  const promptRes = await app.inject({
    method: 'POST',
    url: root + '/review-dev-prompt',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': ctx.json().viewer },
    payload: { requirementId: reqB, track: 'fullstack' }
  });
  assert.equal(promptRes.statusCode, 200, promptRes.body);
  const issuedToken = resolveDevToken(app.db, promptRes.json().rawToken);
  assert.ok(issuedToken);
  const tokenRow = app.db.prepare('SELECT review_owner FROM dev_tokens WHERE id = ?').get(issuedToken.id) as { review_owner: string };
  assert.equal(tokenRow.review_owner, 'user:wb-local');

  // 4. Review inbox & read receipts use the workbench account without member scope filtering.
  const noteRes = await app.inject({
    method: 'POST',
    url: root + '/release-notify',
    payload: { type: 'status_changed', title: 'Req B updated', body: 'outside member scope', entityType: 'requirement', entityId: reqB }
  });
  assert.equal(noteRes.statusCode, 201, noteRes.body);
  const noteId = noteRes.json().notification.id as string;

  const inbox = await app.inject({
    url: root + '/review-notifications',
    headers: { host: 'localhost', cookie: both }
  });
  assert.equal(inbox.statusCode, 200, inbox.body);
  assert.ok((inbox.json().items as Array<{ id: string }>).some(n => n.id === noteId));

  const readAll = await app.inject({
    method: 'POST',
    url: root + '/review-notifications/read-all',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': ctx.json().viewer }
  });
  assert.equal(readAll.statusCode, 200, readAll.body);
  const receipt = app.db.prepare('SELECT reader_key FROM notification_reads WHERE notification_id = ?').get(noteId) as { reader_key: string } | undefined;
  assert.equal(receipt?.reader_key, 'user:wb-local');

  // 5. On the project's own review domain, workbenchSession is still dropped and member rules apply.
  const reviewCtx = await app.inject({
    url: '/api/site-context',
    headers: { host: reviewHost, cookie: both }
  });
  assert.equal(reviewCtx.statusCode, 200, reviewCtx.body);
  assert.equal(reviewCtx.json().authType, 'member');
  assert.equal(reviewCtx.json().member.username, 'cust');
  assert.equal(reviewCtx.json().member.role, 'customer');
  assert.equal(reviewCtx.json().member.canChangeStatus, false);
  assert.deepEqual(reviewCtx.json().member.scopeIds, [reqA]);

  const memberPush = await app.inject({
    method: 'PUT',
    url: root + '/review-push-channel',
    headers: { host: reviewHost, cookie: both, 'x-expected-viewer': reviewCtx.json().viewer },
    payload: { channelType: 'webhook', enabled: true, endpoint: 'https://fixture.example.test/member-local' }
  });
  assert.equal(memberPush.statusCode, 200, memberPush.body);
  assert.equal(getPersonalPushConfig(app.db, projectId, 'member:' + memberId).enabled, true);

  // 6. Dual-cookie formal review verdicts & viewer key prioritize the workbench account on workbench host.
  const workbenchOnlyViewer = reviewViewerKey({ projectId, memberId: null, workbenchUserId: 'wb-local', guestLinkId: null });
  const preUpgradeDualViewer = reviewViewerKey({ projectId, memberId, workbenchUserId: 'wb-local', guestLinkId: null });
  assert.equal(ctx.json().viewer, workbenchOnlyViewer);
  assert.notEqual(ctx.json().viewer, preUpgradeDualViewer);

  const staleVerdict = await app.inject({
    method: 'POST',
    url: root + '/verdicts',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': preUpgradeDualViewer },
    payload: { verdict: 'approved', note: 'stale tab', targetType: 'project', targetId: projectId, snapshotId: 'none' }
  });
  assert.equal(staleVerdict.statusCode, 409, staleVerdict.body);
  assert.equal(staleVerdict.json().code, 'VIEWER_CHANGED');

  const wbVerdict = await app.inject({
    method: 'POST',
    url: root + '/verdicts',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': ctx.json().viewer },
    payload: { verdict: 'approved', note: 'workbench approval', targetType: 'project', targetId: projectId, snapshotId: 'none' }
  });
  assert.equal(wbVerdict.statusCode, 201, wbVerdict.body);
  assert.equal(wbVerdict.json().verdict.authorName, 'Staff Local');
  assert.equal(wbVerdict.json().verdict.authorRole, 'admin');
  const wbVerdictRow = app.db.prepare('SELECT reviewer_id, author_name, author_role FROM review_verdicts WHERE id = ?')
    .get(wbVerdict.json().verdict.id) as { reviewer_id: string; author_name: string; author_role: string };
  assert.deepEqual({ ...wbVerdictRow }, { reviewer_id: 'user:wb-local', author_name: 'Staff Local', author_role: 'admin' });

  const myWbVerdicts = await app.inject({
    url: root + '/verdicts?mine=1',
    headers: { host: 'localhost', cookie: both }
  });
  assert.equal(myWbVerdicts.statusCode, 200, myWbVerdicts.body);
  assert.deepEqual(
    (myWbVerdicts.json().verdicts as Array<{ id: string }>).map(v => v.id),
    [wbVerdict.json().verdict.id]
  );

  // On the review host, the workbench session is dropped so verdicts attribute to the member.
  const memberVerdict = await app.inject({
    method: 'POST',
    url: root + '/verdicts',
    headers: { host: reviewHost, cookie: both, 'x-expected-viewer': reviewCtx.json().viewer },
    payload: { verdict: 'changes_requested', note: 'member feedback', targetType: 'requirement', targetId: reqA, snapshotId: 'none' }
  });
  assert.equal(memberVerdict.statusCode, 201, memberVerdict.body);
  const memberVerdictRow = app.db.prepare('SELECT reviewer_id, author_name, author_role FROM review_verdicts WHERE id = ?')
    .get(memberVerdict.json().verdict.id) as { reviewer_id: string; author_name: string; author_role: string };
  assert.deepEqual({ ...memberVerdictRow }, { reviewer_id: 'member:' + memberId, author_name: 'Customer Scoped', author_role: 'customer' });
});

it('archived project self-revoke rejects legacy dual-cookie viewer key when workbench session is active with requireAuth: false while pure member still revokes on review host', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());

  const reviewHost = 'archive-dual-noauth.example.test';
  const created = await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: 'Archive Dual NoAuth', slug: 'archive-dual-noauth', publicDomain: reviewHost }
  });
  assert.equal(created.statusCode, 201, created.body);
  const projectId = created.json().id as string;
  const root = '/api/projects/' + projectId;

  const req = (await app.inject({
    method: 'POST',
    url: root + '/requirements',
    payload: { title: 'Archived Requirement' }
  })).json() as { id: string };

  const password = 'Fixture-Archive-NoAuth-2026';
  app.db.prepare(
    `INSERT INTO users (id, username, display_name, role, password_hash, created_at)
     VALUES ('wb-archive', 'staff_archive', 'Staff Archive', 'admin', ?, '2026-01-01T00:00:00.000Z')`
  ).run(hashPassword(password));
  const wbCookie = `suria_v2_session=${createSessionCookieForUser(app.db, 'wb-archive')}`;

  const addMember = await app.inject({
    method: 'POST',
    url: root + '/members',
    payload: { username: 'pm_archive', displayName: 'PM Archive', password, role: 'pm' }
  });
  assert.equal(addMember.statusCode, 201, addMember.body);
  const memberId = String(addMember.json().member.id);

  const memberLogin = await app.inject({
    method: 'POST',
    url: root + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'pm_archive', password }
  });
  assert.equal(memberLogin.statusCode, 200, memberLogin.body);
  const memberCookie = ([] as string[]).concat(memberLogin.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
  const both = `${wbCookie}; ${memberCookie}`;

  // Issue one dev token for the workbench user and one for the member.
  const wbViewer = String((await app.inject({ url: root + '/review-data?lite=1', headers: { host: 'localhost', cookie: both } })).headers['x-review-viewer'] ?? '');
  const memberViewer = String((await app.inject({ url: root + '/review-data?lite=1', headers: { host: reviewHost, cookie: memberCookie } })).headers['x-review-viewer'] ?? '');
  assert.ok(wbViewer && memberViewer && wbViewer !== memberViewer);

  const wbPrompt = await app.inject({
    method: 'POST',
    url: root + '/review-dev-prompt',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': wbViewer },
    payload: { requirementId: req.id, track: 'fullstack' }
  });
  assert.equal(wbPrompt.statusCode, 200, wbPrompt.body);
  const wbTokenId = resolveDevToken(app.db, wbPrompt.json().rawToken)!.id;

  const memberPrompt = await app.inject({
    method: 'POST',
    url: root + '/review-dev-prompt',
    headers: { host: reviewHost, cookie: memberCookie, 'x-expected-viewer': memberViewer },
    payload: { requirementId: req.id, track: 'fullstack' }
  });
  assert.equal(memberPrompt.statusCode, 200, memberPrompt.body);
  const memberTokenId = resolveDevToken(app.db, memberPrompt.json().rawToken)!.id;

  // Archive the project.
  const archived = await app.inject({
    method: 'PATCH',
    url: root,
    payload: { status: 'archived' }
  });
  assert.equal(archived.statusCode, 200, archived.body);

  // Dual-cookie self-revoke carrying pre-upgrade combined viewer key must be rejected with 409 VIEWER_CHANGED
  // and must NOT revoke the workbench user's token.
  const legacyDualViewer = reviewViewerKey({ projectId, memberId, workbenchUserId: 'wb-archive' });
  const staleRevoke = await app.inject({
    method: 'POST',
    url: root + '/review-dev-token/revoke',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': legacyDualViewer }
  });
  assert.equal(staleRevoke.statusCode, 409, staleRevoke.body);
  assert.equal(staleRevoke.json().code, 'VIEWER_CHANGED');
  assert.equal(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(wbTokenId)?.revoked_at, null);
  assert.equal(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(memberTokenId)?.revoked_at, null);

  // Pure member on the review host can still self-revoke their own token using their pre-archival viewer key.
  const memberRevoke = await app.inject({
    method: 'POST',
    url: root + '/review-dev-token/revoke',
    headers: { host: reviewHost, cookie: memberCookie, 'x-expected-viewer': memberViewer }
  });
  assert.equal(memberRevoke.statusCode, 200, memberRevoke.body);
  assert.equal(memberRevoke.json().revoked, 1);
  assert.equal(memberRevoke.json().activeTokenCount, 0);
  assert.equal(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(wbTokenId)?.revoked_at, null);
  assert.ok(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(memberTokenId)?.revoked_at);
});

it('dual-cookie self-revoke returns 409 VIEWER_CHANGED and preserves member tokens when workbench user loses project scope', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());

  const reviewHost = 'scope-loss-revoke.example.test';
  const created = await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: 'Scope Loss Revoke', slug: 'scope-loss-revoke', publicDomain: reviewHost }
  });
  assert.equal(created.statusCode, 201, created.body);
  const projectId = created.json().id as string;
  const root = '/api/projects/' + projectId;

  const req = (await app.inject({
    method: 'POST',
    url: root + '/requirements',
    payload: { title: 'Scoped Requirement' }
  })).json() as { id: string };

  const password = 'Fixture-Scope-Loss-2026';
  app.db.prepare(
    `INSERT INTO users (id, username, display_name, role, project_scope_mode, password_hash, created_at)
     VALUES ('wb-scoped', 'staff_scoped', 'Staff Scoped', 'pm', 'selected', ?, '2026-01-01T00:00:00.000Z')`
  ).run(hashPassword(password));
  setUserProjectIds(app.db, 'wb-scoped', 'selected', [projectId], '2026-01-01T00:00:00.000Z');
  const wbCookie = `suria_v2_session=${createSessionCookieForUser(app.db, 'wb-scoped')}`;

  const addMember = await app.inject({
    method: 'POST',
    url: root + '/members',
    payload: { username: 'pm_scoped', displayName: 'PM Scoped', password, role: 'pm' }
  });
  assert.equal(addMember.statusCode, 201, addMember.body);

  const memberLogin = await app.inject({
    method: 'POST',
    url: root + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'pm_scoped', password }
  });
  assert.equal(memberLogin.statusCode, 200, memberLogin.body);
  const memberCookie = ([] as string[]).concat(memberLogin.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
  const both = `${wbCookie}; ${memberCookie}`;

  // Capture old workbench viewer key while workbench user still has project scope.
  const oldWbViewer = String((await app.inject({
    url: root + '/review-data?lite=1',
    headers: { host: 'localhost', cookie: both }
  })).headers['x-review-viewer'] ?? '');
  const memberViewer = String((await app.inject({
    url: root + '/review-data?lite=1',
    headers: { host: reviewHost, cookie: memberCookie }
  })).headers['x-review-viewer'] ?? '');
  assert.ok(oldWbViewer && memberViewer && oldWbViewer !== memberViewer);

  // Issue a dev token for the member.
  const memberPrompt = await app.inject({
    method: 'POST',
    url: root + '/review-dev-prompt',
    headers: { host: reviewHost, cookie: memberCookie, 'x-expected-viewer': memberViewer },
    payload: { requirementId: req.id, track: 'fullstack' }
  });
  assert.equal(memberPrompt.statusCode, 200, memberPrompt.body);
  const memberTokenId = resolveDevToken(app.db, memberPrompt.json().rawToken)!.id;

  // Revoke project scope from the workbench user.
  setUserProjectIds(app.db, 'wb-scoped', 'selected', [], '2026-01-02T00:00:00.000Z');

  // Dual-cookie self-revoke carrying the old workbench viewer key must fail with 409 VIEWER_CHANGED
  // and must NOT revoke the member's token.
  const staleRevoke = await app.inject({
    method: 'POST',
    url: root + '/review-dev-token/revoke',
    headers: { host: 'localhost', cookie: both, 'x-expected-viewer': oldWbViewer }
  });
  assert.equal(staleRevoke.statusCode, 409, staleRevoke.body);
  assert.equal(staleRevoke.json().code, 'VIEWER_CHANGED');
  assert.equal(app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id = ?').get(memberTokenId)?.revoked_at, null);
});
