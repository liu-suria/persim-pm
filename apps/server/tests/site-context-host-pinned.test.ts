import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';

test('site context says whether it is served on the project domain', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false, logger: false });
  t.after(() => app.close());
  const at = new Date().toISOString();
  app.db.prepare(`INSERT INTO projects(id,slug,name,public_domain,created_at,updated_at) VALUES('p','pinned','Pinned','https://review.example.com',?,?)`).run(at, at);
  const onDomain = await app.inject({ url: '/api/site-context', headers: { host: 'review.example.com' } });
  assert.equal(onDomain.json().hostPinned, true);
  const preview = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=p' });
  assert.equal(preview.json().hostPinned, false);
});

test('an internal preview guest link without a guest session says the link expired', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const at = new Date().toISOString();
  app.db.prepare(`INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','guestly','Guestly',?,?)`).run(at, at);
  const guest = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=p&guest=1' });
  assert.equal(guest.statusCode, 401);
  assert.match(guest.json().error, /访客链接已失效/);
  const plain = await app.inject({ url: '/api/site-context?mode=formal-review&projectId=p' });
  assert.equal(plain.json().error, '请先登录');
});
