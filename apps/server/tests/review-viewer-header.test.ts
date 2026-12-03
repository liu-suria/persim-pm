import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

// Review cookies are shared by every tab, so the review page compares this header between answers
// to notice a sign-in made in another tab and drop the previous viewer's unsent drafts.
it('review data names, opaquely, the viewer it was made for, on 200 and on 304', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const password = 'Fixture-Viewer-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'staff', password } });
  assert.equal(setup.statusCode, 201, setup.body);
  const admin = String(setup.headers['set-cookie']).split(';')[0];
  const host = 'viewer.example.test';
  const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: admin }, payload: { name: 'Viewer', slug: 'viewer-key', publicDomain: host } });
  assert.equal(created.statusCode < 300, true, created.body);
  const project = created.json() as { id: string };
  const root = '/api/projects/' + project.id;
  const memberCookie = async (username: string) => {
    const add = await app.inject({ method: 'POST', url: root + '/members', headers: { cookie: admin }, payload: { username, displayName: username, password, role: 'pm' } });
    assert.ok(add.statusCode < 300, add.body);
    const login = await app.inject({ method: 'POST', url: root + '/review-login', headers: { host }, payload: { username, password } });
    return ([] as string[]).concat(login.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
  };
  const read = (cookie: string, etag?: string) => app.inject({
    method: 'GET', url: root + '/review-data?lite=1',
    headers: { cookie, host, ...(etag ? { 'if-none-match': etag } : {}) },
  });

  const alice = await memberCookie('alice');
  const bob = await memberCookie('bob');
  const first = await read(alice);
  assert.equal(first.statusCode, 200, first.body);
  const aliceKey = first.headers['x-review-viewer'];
  assert.match(String(aliceKey), /^[0-9a-f]{16}$/);
  assert.ok(!String(aliceKey).includes('alice'));

  const again = await read(alice, String(first.headers.etag));
  assert.equal(again.statusCode, 304);
  assert.equal(again.headers['x-review-viewer'], aliceKey);

  const other = await read(bob, String(first.headers.etag));
  assert.equal(other.statusCode, 200, 'another member never gets the first one\'s cached copy');
  assert.notEqual(other.headers['x-review-viewer'], aliceKey);
  const bobKey = String(other.headers['x-review-viewer']);

  // ADR-024: a write the page made for one viewer is refused once the cookies belong to another.
  const post = (cookie: string, expected?: string) => app.inject({
    method: 'POST', url: root + '/annotations',
    headers: { cookie, host, ...(expected ? { 'x-expected-viewer': expected } : {}) },
    payload: { targetType: 'project', targetId: null, pageId: null, content: 'viewer check', authorName: 'x', authorRole: 'pm', category: 'other' },
  });
  const stale = await post(bob, String(aliceKey));
  assert.equal(stale.statusCode, 409, stale.body);
  assert.equal(stale.json().code, 'VIEWER_CHANGED');
  assert.equal(stale.headers['x-review-viewer'], bobKey);
  const list = await app.inject({ method: 'GET', url: root + '/annotations', headers: { cookie: bob, host } });
  assert.equal(list.statusCode, 200, list.body);
  assert.equal(list.headers['x-review-viewer'], bobKey, 'comment reads name their viewer too');
  assert.equal((list.json().annotations as unknown[]).length, 0, 'the refused write stored nothing');
  const current = await post(bob, bobKey);
  assert.equal(current.statusCode, 201, current.body);
  const id = current.json().annotation.id as string;
  const reply = await app.inject({
    method: 'POST', url: `${root}/annotations/${id}/comments`,
    headers: { cookie: bob, host, 'x-expected-viewer': String(aliceKey) },
    payload: { content: 'stale reply', authorName: 'x', authorRole: 'pm' },
  });
  assert.equal(reply.statusCode, 409, 'replies are guarded as well');
  const patch = await app.inject({
    method: 'PATCH', url: `${root}/annotations/${id}`,
    headers: { cookie: bob, host, 'x-expected-viewer': String(aliceKey) },
    payload: { status: 'resolved' },
  });
  assert.equal(patch.statusCode, 409, 'status changes are guarded as well');
  const legacy = await post(bob);
  assert.equal(legacy.statusCode, 201, 'a write without the header is judged by the route alone');

  // The page binds to the viewer its context names; review data for the same cookies names the same.
  const context = await app.inject({ method: 'GET', url: '/api/site-context', headers: { cookie: bob, host } });
  assert.equal(context.statusCode, 200, context.body);
  assert.equal(context.json().viewer, bobKey);

  // A member who also opens a guest link is still that member, to the comment routes and the key.
  const share = await app.inject({ method: 'POST', url: root + '/guest-links', headers: { cookie: admin }, payload: { scopeType: 'project' } });
  assert.equal(share.statusCode, 201, share.body);
  const entered = await app.inject({ method: 'GET', url: share.json().sharePath, headers: { host } });
  const guestCookie = ([] as string[]).concat(entered.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_guest='))!.split(';')[0];
  const both = `${bob}; ${guestCookie}`;
  const withGuest = await read(both);
  assert.equal(withGuest.headers['x-review-viewer'], bobKey);
  assert.equal((await post(both, bobKey)).statusCode, 201);
  const guestOnly = await read(guestCookie);
  assert.equal(guestOnly.statusCode, 200, guestOnly.body);
  assert.notEqual(guestOnly.headers['x-review-viewer'], bobKey, 'a guest alone is someone else');
});

it('the viewer key changes when any identity behind the request changes, and differs per project', async () => {
  const { reviewViewerKey } = await import('../src/modules/review/review-viewer.js');
  const base = { projectId: 'p1', memberId: 'm1', workbenchUserId: 'w1', guestLinkId: null };
  const key = reviewViewerKey(base);
  // A member session kept on the workbench domain must not hide a workbench account switch.
  assert.notEqual(reviewViewerKey({ ...base, workbenchUserId: 'w2' }), key);
  assert.notEqual(reviewViewerKey({ ...base, memberId: 'm2' }), key);
  assert.notEqual(reviewViewerKey({ ...base, memberId: null }), key);
  assert.notEqual(reviewViewerKey({ ...base, projectId: 'p2' }), key);
  assert.equal(reviewViewerKey({ ...base }), key);
});
