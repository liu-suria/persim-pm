import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runTransaction } from '../src/db/connection.js';
import { STEPS_2026_12_LEGACY_A } from '../src/db/migrations/steps-2026-12-legacy-a.js';
import { createNotification, parseMemberIdsJson } from '../src/modules/notifications/delivery.js';
import { savePersonalPushConfig, triggerExternalPushesAsync } from '../src/modules/notifications/push-channels.js';
import { memberNotificationFilter } from '../src/modules/notifications/visibility.js';
import { outbound } from '../src/utils/outbound.js';
import { createApp } from './fixtures/authenticated-setup.js';

test('recipient migration maps broadcasts once, removes the sentinel and closes malformed lists', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE notifications(id INTEGER PRIMARY KEY,target_member_ids_json TEXT NOT NULL DEFAULT '[]')");
  const insert = db.prepare('INSERT INTO notifications(target_member_ids_json) VALUES(?)');
  for (const raw of ['[ ]', '["__none__"]', '["user","__none__","user"]', '{}', 'null', '[', '["user",1]']) insert.run(raw);
  const step = STEPS_2026_12_LEGACY_A.find(s => s.version.endsWith('_notification_recipients'))!;
  step.apply(db);
  db.exec("INSERT INTO notifications(target_member_ids_json) VALUES('[]'),(NULL)");
  step.apply(db);
  const rows = db.prepare('SELECT target_member_ids_json FROM notifications ORDER BY id').all();
  assert.deepEqual(rows.map(r => r.target_member_ids_json), [null, '[]', '["user"]', '[]', '[]', '[]', '[]', '[]', null]);
});

test('member inbox, workbench read operations and personal push agree on an empty or damaged audience', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Fixture-only-pass-2026';
  const session = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  assert.equal(session.statusCode, 201, session.body);
  const cookie = String(session.headers['set-cookie']).split(';')[0]!;
  const post = async (url: string, payload: Record<string, unknown>) => {
    const response = await app.inject({ method: 'POST', url, payload, headers: { cookie } });
    assert.equal(response.statusCode, 201, response.body);
    return response.json();
  };
  const project = (await post('/api/projects', { name: 'Inbox' })).id;
  const member = (await post('/api/projects/' + project + '/members', { username: 'reader', password, role: 'pm' })).member.id;
  const user = app.db.prepare("SELECT id FROM users WHERE username='owner'").get()!.id;
  const config = { enabled: true, channelType: 'webhook' as const, endpoint: 'https://example.test/member', secret: '' };
  savePersonalPushConfig(app.db, project, 'member:' + member, config);
  savePersonalPushConfig(app.db, null, 'user:' + user, { ...config, endpoint: 'https://example.test/admin' });
  const transport = t.mock.method(outbound, 'fetch', () => Promise.resolve(new Response(null, { status: 204 })));
  const event = { projectId: project, type: 'info', title: 'test', body: 'content' };
  const all = createNotification(app.db, event);
  assert.equal(all.targetMemberIds, null);
  assert.equal(transport.mock.callCount(), 2);
  const none = createNotification(app.db, { ...event, targetMemberIds: [] });
  assert.deepEqual(none.targetMemberIds, []);
  const visible = memberNotificationFilter(app.db, project, member);
  assert.equal(visible(all), true);
  for (const raw of ['[]', 'null', '{}', '"someone"', '[', '["reader",5]']) {
    app.db.prepare('UPDATE notifications SET target_member_ids_json=? WHERE id=?').run(raw, none.id);
    const targetMemberIds = parseMemberIdsJson(raw);
    assert.equal(visible({ ...event, targetMemberIds }), false);
    triggerExternalPushesAsync(app.db, { ...event, targetMemberIds });
    const inbox = (await app.inject({ url: '/api/notifications', headers: { cookie } })).json();
    assert.deepEqual(inbox.items.map((row: { id: string }) => row.id), [all.id]);
    assert.equal(inbox.unreadCount, 1);
    const read = await app.inject({ method: 'POST', url: '/api/notifications/' + none.id + '/read', headers: { cookie } });
    assert.equal(read.statusCode, 404);
  }
  runTransaction(app.db, () => {
    const pending = createNotification(app.db, event);
    app.db.prepare("UPDATE notifications SET target_member_ids_json='{' WHERE id=?").run(pending.id);
  });
  const explicit = await post('/api/projects/' + project + '/release-notify', { title: 'Empty', memberIds: [] });
  assert.deepEqual(explicit.notification.targetMemberIds, []);
  const { spec } = await post('/api/projects/' + project + '/specs', { kind: 'release_log', label: 'notes', value: { content: 'body' } });
  const unstable = await app.inject({ method: 'POST', url: '/api/projects/' + project + '/release-notify',
    headers: { cookie }, payload: { title: '发版更新：notes', body: 'body', entityType: 'requirement' } });
  assert.equal(unstable.statusCode, 409, unstable.body);
  const wrongType = await app.inject({ method: 'POST', url: '/api/projects/' + project + '/release-notify',
    headers: { cookie }, payload: { title: 'notes', entityType: 'release', entityId: spec.id } });
  assert.equal(wrongType.statusCode, 409, wrongType.body);
  assert.equal(transport.mock.callCount(), 2);
});
