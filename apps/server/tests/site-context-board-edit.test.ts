import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSessionCookieForUser } from '../src/modules/auth/workbench-session.js';
import { hashPassword } from '../src/utils/crypto.js';
import { createApp } from './fixtures/authenticated-setup.js';

// The review site shows flow-board edit controls to exactly the people the board write routes accept.
test('site context says who may edit the flow board: product editors only', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const password = 'Fixture-Board-Edit-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'staff', password } });
  assert.equal(setup.statusCode, 201, setup.body);
  const admin = String(setup.headers['set-cookie']).split(';')[0];
  const reviewHost = 'board.example.test';
  const project = (
    await app.inject({ method: 'POST', url: '/api/projects', headers: { cookie: admin }, payload: { name: 'Board', slug: 'board', publicDomain: reviewHost } })
  ).json() as { id: string };
  const context = async (cookie: string, host?: string) => {
    const r = await app.inject({
      method: 'GET',
      url: host ? '/api/site-context' : `/api/site-context?mode=formal-review&projectId=${project.id}`,
      headers: host ? { cookie, host } : { cookie },
    });
    assert.equal(r.statusCode, 200, r.body);
    return r.json() as { authType: string; canEditBoard?: boolean };
  };
  const workbench = (id: string, role: string) => {
    app.db
      .prepare(
        `INSERT INTO users (id, username, display_name, role, password_hash, created_at)
         VALUES (?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z')`
      )
      .run(id, id, id, role, hashPassword(password));
    return `suria_v2_session=${createSessionCookieForUser(app.db, id)}`;
  };

  assert.equal((await context(admin)).canEditBoard, true);
  assert.equal((await context(workbench('wb-designer', 'designer'))).canEditBoard, true);
  assert.equal((await context(workbench('wb-dev', 'dev'))).canEditBoard, false);

  // A project member on the review host never edits the board, whatever their project role.
  const add = await app.inject({
    method: 'POST', url: `/api/projects/${project.id}/members`, headers: { cookie: admin },
    payload: { username: 'pmb', displayName: 'PM B', password, role: 'pm' },
  });
  assert.ok(add.statusCode < 300, add.body);
  const login = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/review-login`, headers: { host: reviewHost }, payload: { username: 'pmb', password } });
  assert.equal(login.statusCode, 200, login.body);
  const member = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find((c) => c.startsWith('suria_v2_member='))!.split(';')[0]!;
  const asMember = await context(member, reviewHost);
  assert.equal(asMember.authType, 'member');
  assert.equal(asMember.canEditBoard, false);
});
