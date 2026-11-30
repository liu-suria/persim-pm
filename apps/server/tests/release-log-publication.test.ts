import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

test('发布重试以账号、项目和完整意图为界，同次投递只生成一份站内回执', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false, logger: false });
  t.after(() => app.close());
  const post = (url: string, payload: Record<string, unknown>, cookie = '') =>
    app.inject({ method: 'POST', url, payload, headers: { cookie } });
  const session = async (url: string, username: string) => {
    const res = await post(url, { username, password: 'Fixture-only-pass-2026' });
    assert.ok(res.statusCode < 300, res.body);
    return [res.headers['set-cookie']].flat().find(v => v?.startsWith('suria_v2_session='))!.split(';')[0]!;
  };
  const owner = await session('/api/auth/setup', 'owner');
  assert.equal((await post('/api/workbench-users', { username: 'editor', role: 'pm', password: 'Fixture-only-pass-2026' }, owner)).statusCode, 201);
  const editor = await session('/api/auth/login', 'editor');
  const project = (await post('/api/projects', { slug: 'notice-one', name: '原项目' }, owner)).json().id;
  const other = (await post('/api/projects', { slug: 'notice-two', name: '其他项目' }, owner)).json().id;
  const payload = { kind: 'release_log', label: '签收', key: 'unique', value: { title: '签收', content: '本期内容' },
    noticeMemberIds: [], publicationRequestId: 'b'.repeat(32) };
  const create = (id: string, body = payload, as = owner) => post('/api/projects/' + id + '/specs', body, as);
  const first = await create(project);
  assert.equal(first.statusCode, 201, first.body);
  const log = first.json().spec.id;
  assert.equal((await create(project)).json().spec.id, log);
  assert.equal((await create(project, { ...payload, label: '新正文' })).statusCode, 409);
  assert.equal((await create(project, payload, editor)).statusCode, 409);
  assert.equal((await create(other)).statusCode, 409);
  assert.equal(Number(app.db.prepare('SELECT count(*) AS n FROM project_release_logs WHERE log_key=?').get(payload.key)?.n), 1);

  const notify = () => post('/api/projects/' + project + '/release-notify', { releaseLogId: log, useSavedAudience: true }, owner);
  // Simulate a write failure after notification insertion, before its receipt can commit.
  app.db.exec("CREATE TRIGGER fail_notice BEFORE UPDATE ON release_log_publications BEGIN SELECT RAISE(ABORT,'receipt unavailable'); END");
  assert.equal((await notify()).statusCode, 500);
  assert.equal(Number(app.db.prepare('SELECT count(*) AS n FROM notifications WHERE entity_id=?').get(log)?.n), 0);
  app.db.exec('DROP TRIGGER fail_notice');
  const delivered = await notify();
  assert.equal(delivered.statusCode, 201, delivered.body);
  const replay = await notify();
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().notification.id, delivered.json().notification.id);
  assert.equal(Number(app.db.prepare('SELECT count(*) AS n FROM notifications WHERE entity_id=?').get(log)?.n), 1);
  const removed = await app.inject({ method: 'DELETE', url: '/api/projects/' + project + '/specs/' + log, headers: { cookie: owner } });
  assert.ok(removed.statusCode < 300, removed.body);
  assert.equal((await create(project)).statusCode, 409, 'a late publication retry must respect a later deletion');
});
