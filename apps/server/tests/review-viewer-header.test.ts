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
});

it('the viewer key changes when any identity behind the request changes, and differs per project', async () => {
  const { reviewViewerKey } = await import('../src/modules/review/review-etag.js');
  const base = { projectId: 'p1', memberId: 'm1', workbenchUserId: 'w1', guestLinkId: null };
  const key = reviewViewerKey(base);
  // A member session kept on the workbench domain must not hide a workbench account switch.
  assert.notEqual(reviewViewerKey({ ...base, workbenchUserId: 'w2' }), key);
  assert.notEqual(reviewViewerKey({ ...base, memberId: 'm2' }), key);
  assert.notEqual(reviewViewerKey({ ...base, memberId: null }), key);
  assert.notEqual(reviewViewerKey({ ...base, projectId: 'p2' }), key);
  assert.equal(reviewViewerKey({ ...base }), key);
});
