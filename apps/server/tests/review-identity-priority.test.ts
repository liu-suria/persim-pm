import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

// Owner decision 2026-12-04: on the workbench host a signed-in workbench account is who is recorded as
// acting, as the page shows it, even if the browser also holds a member cookie for the same project.
// Permissions are not widened: the member cookie still narrows the combined session (other tests).
it('a workbench account is recorded as the actor over a member cookie on the workbench host', async t => {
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
