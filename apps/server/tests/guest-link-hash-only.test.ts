import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { hasColumn } from '../src/db/migrations/helpers.js';

// Owner decision 2026-12-04: a guest link is stored as its hash only. The full link appears once,
// in the create response; lists never carry it, and links made earlier keep working.
it('keeps only the hash of a guest link and still opens links that were sent earlier', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false });
  t.after(() => app.close());
  const projectId = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '评审', slug: 'hash-only' } })).json().id;
  const created = await app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/guest-links`,
    payload: { scopeType: 'project', label: '终审' }
  });
  assert.equal(created.statusCode, 201);
  const { token, sharePath, link } = created.json();
  assert.equal(sharePath, `/guest/${token}`);
  assert.equal(link.token, undefined);
  assert.equal(link.sharePath, undefined);

  assert.equal(hasColumn(app.db, 'guest_links', 'share_token'), false);
  assert.doesNotMatch(JSON.stringify(app.db.prepare('SELECT * FROM guest_links').all()), new RegExp(token));
  const listed = await app.inject({ url: `/api/projects/${projectId}/guest-links` });
  assert.equal(listed.statusCode, 200);
  assert.doesNotMatch(listed.body, new RegExp(token));

  // A database from before the decision: the column exists and holds the token.
  app.db.exec('ALTER TABLE guest_links ADD COLUMN share_token TEXT');
  app.db.prepare('UPDATE guest_links SET share_token=?').run(token);
  app.db.exec("DELETE FROM schema_migrations WHERE version='202612_v1_2_32_guest_link_hash_only'");
  runSchemaMigrations(app.db);
  assert.equal(hasColumn(app.db, 'guest_links', 'share_token'), false);
  assert.doesNotMatch(JSON.stringify(app.db.prepare('SELECT * FROM guest_links').all()), new RegExp(token));
  assert.doesNotMatch((await app.inject({ url: `/api/projects/${projectId}/guest-links` })).body, new RegExp(token));

  const opened = await app.inject({ url: sharePath });
  assert.equal(opened.statusCode < 400, true, `the earlier link still opens (${opened.statusCode})`);
});
