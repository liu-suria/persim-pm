import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { observationCalendar } from '../src/modules/projects/time-zone.js';

test('next observation day follows daylight saving and fractional offsets', () => {
  for (const [zone, instant, today, next] of [
    ['America/New_York', '2026-03-08T05:00:00Z', '2026-03-08', '2026-03-09T04:00:00.000Z'],
    ['America/New_York', '2026-11-01T04:00:00Z', '2026-11-01', '2026-11-02T05:00:00.000Z'],
    ['Asia/Kathmandu', '2026-11-29T18:14:59.999Z', '2026-11-29', '2026-11-29T18:15:00.000Z'],
    ['Pacific/Apia', '2011-12-30T09:59:59.999Z', '2011-12-29', '2011-12-30T10:00:00.000Z'],
  ]) assert.deepEqual(observationCalendar(zone, instant), { timeZone: zone, today, nextDayAt: next });
});

test('observation plans keep their original zone through project edits and portable imports', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-29T15:59:59.999Z') });
  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, payload });
  const p = (await call('POST', '/api/projects', { name: '门店', slug: 'stores', timeZone: 'Asia/Shanghai' })).json();
  assert.equal(p.timeZone, 'Asia/Shanghai');
  const base = '/api/projects/' + p.id;
  const req = (await call('POST', base + '/requirements', { title: '收货' })).json();
  const endpoint = base + '/requirements/' + req.id + '/outcome';
  const plan = { action: 'plan', revision: 0, expectation: '每单有记录', observeOn: '2026-11-30' };
  const before = (await call('PUT', endpoint, plan)).json();
  assert.equal(before.today, '2026-11-29');
  const review = { action: 'review', revision: 1, actual: '均有记录', evidenceUrl: 'https://example.org/records', decision: 'continue' };
  assert.equal((await call('PUT', endpoint, review)).statusCode, 409);
  t.mock.timers.tick(1);
  assert.equal((await call('PATCH', base, { timeZone: 'America/Los_Angeles' })).json().timeZone, 'America/Los_Angeles');
  const req2 = (await call('POST', base + '/requirements', { title: '出库' })).json();
  const endpoint2 = base + '/requirements/' + req2.id + '/outcome';
  assert.equal((await call('GET', endpoint2)).json().today, '2026-11-29');
  assert.equal((await call('PUT', endpoint2, { ...plan, expectedTimeZone: 'Asia/Shanghai' })).statusCode, 409);
  assert.equal((await call('PUT', endpoint, { ...plan, revision: 1 })).statusCode, 409);
  const saved = (await call('PUT', endpoint, review)).json();
  assert.equal(saved.timeZone, 'Asia/Shanghai');
  assert.equal(saved.today, '2026-11-30');
  assert.equal(saved.outcome.decision, 'continue');
  const bundle = (await call('GET', base + '/export/portable')).json();
  assert.equal(bundle.project.time_zone, 'America/Los_Angeles');
  assert.equal(bundle.outcomes[0].timeZone, 'Asia/Shanghai');
  const imported = (await call('POST', '/api/projects/import-portable', { bundle, newSlug: 'copied-stores' })).json();
  const copiedBase = '/api/projects/' + imported.projectId;
  const copied = (await call('GET', copiedBase + '/requirements')).json().requirements.find((r: {title: string}) => r.title === '收货');
  const copy = (await call('GET', copiedBase + '/requirements/' + copied.id + '/outcome')).json();
  assert.equal(copy.timeZone, saved.timeZone);
  assert.equal(copy.outcome.actual, saved.outcome.actual);
  assert.equal((await call('GET', copiedBase)).json().timeZone, 'America/Los_Angeles');
  bundle.outcomes[0].timeZone = 'America/Los_Angeles';
  assert.equal((await call('POST', '/api/projects/import-portable', { bundle })).statusCode, 400);
  bundle.outcomes[0].timeZone = 'invalid/time';
  assert.equal((await call('POST', '/api/projects/import-portable', { bundle })).statusCode, 400);
  delete bundle.project.time_zone;
  delete bundle.outcomes[0].timeZone;
  bundle.outcomes[0].observeOn = '2026-11-29';
  const legacy = (await call('POST', '/api/projects/import-portable', { bundle })).json();
  assert.equal((await call('GET', '/api/projects/' + legacy.projectId)).json().timeZone, 'UTC');
  assert.equal((await call('PATCH', base, { timeZone: '+08:00' })).statusCode, 400);
  assert.equal((await call('PATCH', base, { timeZone: 'Asia/Atlantis' })).statusCode, 400);
});

test('existing projects and observation plans receive UTC when migrated', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const { id } = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '旧项目' } })).json();
  const requirement = (await app.inject({ method: 'POST', url: '/api/projects/' + id + '/requirements', payload: { title: '旧计划' } })).json();
  app.db.exec(`ALTER TABLE requirement_outcomes DROP COLUMN time_zone;
    ALTER TABLE projects DROP COLUMN time_zone;
    DELETE FROM schema_migrations WHERE version='202611_project_observation_time_zones'`);
  app.db.prepare(`INSERT INTO requirement_outcomes(requirement_id,revision,expectation,observe_on,updated_at,updated_by)
    VALUES (?,1,'检查旧工单','2026-01-01','2025-12-31','owner')`).run(requirement.id);
  runSchemaMigrations(app.db);
  assert.equal(app.db.prepare('SELECT time_zone FROM projects WHERE id=?').get(id)?.time_zone, 'UTC');
  assert.equal(app.db.prepare('SELECT time_zone FROM requirement_outcomes WHERE requirement_id=?').get(requirement.id)?.time_zone, 'UTC');
});

test('only an admin or PM can change the zone of an authorized project', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Zone-Owner-2026';
  const cookieOf = (value: unknown) => String(value).split(';')[0];
  const owner = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password } });
  const headers = { cookie: cookieOf(owner.headers['set-cookie']) };
  const create = async (url: string, payload: Record<string, unknown>) => (await app.inject({ method: 'POST', url, headers, payload })).json();
  const a = await create('/api/projects', { name: '西区', slug: 'zone-west' });
  const b = await create('/api/projects', { name: '东区', slug: 'zone-east' });
  for (const role of ['pm', 'reviewer']) {
    const username = 'zone-' + role;
    await create('/api/workbench-users', { username, role, password, projectIds: [a.id] });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
    const patch = (id: string) => app.inject({ method: 'PATCH', url: '/api/projects/' + id,
      headers: { cookie: cookieOf(login.headers['set-cookie']) }, payload: { timeZone: 'Europe/London' } });
    assert.equal((await patch(a.id)).statusCode, role === 'pm' ? 200 : 403);
    assert.equal((await patch(b.id)).statusCode, 403);
  }
});
