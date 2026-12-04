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
import { createApp } from './fixtures/authenticated-setup.js';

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
  const post = async (path: string, cookie: string, payload: Record<string, unknown>, host = 'localhost') => {
    const res = await app.inject({ method: 'POST', url: root + path, headers: { cookie, host }, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const req = await post('/requirements', admin, { title: 'Requirement' });
  const issue = async (cookie: string, host = 'localhost', track = 'fullstack', requirementId = req.id) => {
    const res = await post('/review-dev-prompt', cookie, { requirementId, track }, host);
    assert.ok(resolveDevToken(app.db, res.rawToken), 'the issued bearer resolves before rotation');
    return res.rawToken as string;
  };
  return { app, root, reviewHost, admin, both, memberId, req, issue, post };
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

it('a page loaded before the upgrade revokes on an archived project what 1.2.30 revoked', async t => {
  const { app, root, reviewHost, admin, both, issue } = await tokenFixture(t);
  const workbenchToken = await issue(admin);
  const memberToken = await issue(both, reviewHost);
  const archived = await app.inject({ method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } });
  assert.equal(archived.statusCode, 200, archived.body);
  // No X-Expected-Viewer: the old page showed and counted the workbench account.
  const res = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { cookie: both } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().revoked, 1);
  assert.equal(resolveDevToken(app.db, workbenchToken), null);
  assert.ok(resolveDevToken(app.db, memberToken));
});

it('a page loaded before the upgrade is refused on an archived project once the workbench signed out, as in 1.2.30', async t => {
  const { app, root, reviewHost, admin, both, issue } = await tokenFixture(t);
  const memberToken = await issue(both, reviewHost);
  const archived = await app.inject({ method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } });
  assert.equal(archived.statusCode, 200, archived.body);
  const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie: admin } });
  assert.equal(out.statusCode, 200, out.body);
  const res = await app.inject({ method: 'POST', url: root + '/review-dev-token/revoke', headers: { cookie: both } });
  assert.equal(res.statusCode, 403, res.body);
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
  const issued = await issue(both);
  const result = await post('/review-dev-token/revoke', both, {});
  assert.equal(result.revoked, 1);
  assert.equal(result.activeTokenCount, 0);
  assert.deepEqual([
    Boolean(resolveDevToken(app.db, issued)),
    app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id=?').get(oldMemberId)?.revoked_at
  ], [false, null]);
  const archived = await app.inject({ method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } });
  assert.equal(archived.statusCode, 200);
  const fallback = await post('/review-dev-token/revoke', both, {});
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
    const res = await app.inject({ method: 'POST', url: root + '/review-notifications/' + path, headers: { cookie: both } });
    assert.equal(res.statusCode, 200, res.body);
  }
  const readBy = app.db.prepare('SELECT reader_key FROM notification_reads WHERE notification_id IN (?,?)').all(...ids);
  assert.deepEqual(readBy.map(r => r.reader_key), ids.map(() => 'user:' + displayed.id));
  const inbox = await app.inject({ url: root + '/review-notifications', headers: { host: reviewHost, cookie: both } });
  assert.equal(inbox.json().unreadCount, 2);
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
  const { app, project, root, both, memberId } = await browserCookies(t);
  const res = await app.inject({ method: 'PUT', url: root + '/review-push-channel', headers: { cookie: both },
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
