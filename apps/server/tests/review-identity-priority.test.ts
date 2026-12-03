import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { resolveDevToken } from '../src/modules/review-access/token-access.js';
import { createApp } from './fixtures/authenticated-setup.js';

async function dualSession(t: TestContext) {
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
  const member = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
  const both = `${admin}; ${member}`;

  const memberId = String(app.db.prepare('SELECT id FROM project_members WHERE project_id=? AND username=?').get(project.id, 'pmb')!.id);
  return { app, root, project, reviewHost, admin, memberId, both };
}

// Owner decision 2026-12-04: on the workbench host a signed-in workbench account is who is recorded as
// acting, as the page shows it, even if the browser also holds a member cookie for the same project.
// Permissions are not widened: the member cookie still narrows the combined session (other tests).
it('a workbench account is recorded as the actor over a member cookie on the workbench host', async t => {
  const { app, root, project, reviewHost, both } = await dualSession(t);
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
  const { app, root, reviewHost, admin, both, memberId } = await dualSession(t);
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
  // The review host signs with the member name. The workbench host signs with the workbench name.
  const oldMember = await issue(both, reviewHost);
  const previousIds = [oldMember, workbench, otherRequirement].map(raw => resolveDevToken(app.db, raw)!.id);
  const newMember = await issue(both);
  assert.deepEqual([oldMember, newMember, workbench, otherRequirement].map(raw => !!resolveDevToken(app.db, raw)),
    [false, true, true, true]);
  const ids = [...previousIds, resolveDevToken(app.db, newMember)!.id];
  assert.deepEqual(ids.map(id => !!app.db.prepare('SELECT revoked_at FROM dev_tokens WHERE id=?').get(id)!.revoked_at),
    [true, false, false, false]);
});

it('track fallback reads the issuing member’s tokens across both hosts', async t => {
  const { app, root, reviewHost, admin, both, issue } = await tokenFixture(t);
  await issue(both, reviewHost, 'backend');
  await issue(admin, 'localhost', 'frontend');
  const result = await app.inject({ url: root + '/review-dev-prompt', headers: { cookie: both } });
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json().track, 'backend');
});

for (const state of ['archived', 'trashed'] as const) {
  it('self-revocation keeps the workbench bearer when ' + state, async t => {
    const { app, root, admin, both, issue, post, memberId } = await tokenFixture(t);
    const workbench = await issue(admin);
    const member = await issue(both);
    const tokenIds = [member, workbench].map(raw => resolveDevToken(app.db, raw)!.id);
    const tokenRow = (id: string) => app.db.prepare('SELECT review_owner, revoked_at FROM dev_tokens WHERE id=?').get(id)!;
    assert.equal(tokenRow(tokenIds[0]).review_owner, 'member:' + memberId);
    assert.match(String(tokenRow(tokenIds[1]).review_owner), /^user:/);
    const changed = await app.inject(state === 'archived'
      ? { method: 'PATCH', url: root, headers: { cookie: admin }, payload: { status: 'archived' } }
      : { method: 'DELETE', url: root, headers: { cookie: admin } });
    assert.equal(changed.statusCode, 200, changed.body);
    const result = await post('/review-dev-token/revoke', both, {});
    assert.equal(result.revoked, 1);
    assert.deepEqual(tokenIds.map(id => !!tokenRow(id).revoked_at), [true, false]);
    assert.equal(result.activeTokenCount, 0);
  });
}

it('version notifications sign and exclude the same actor on both hosts', async t => {
  const { app, root, admin, memberId, both, reviewHost } = await dualSession(t);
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
