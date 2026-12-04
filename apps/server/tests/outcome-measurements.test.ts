import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from './fixtures/authenticated-setup.js';

test('workbench users can select observed releases for the requirement and each evidence revision travels independently', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Receipt-Test-2026';
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { username: 'owner', password }
  });
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload, headers: { cookie } });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const reviewHost = 'outcomes.example.test';
  const p = (await post('/api/projects', { name: '样本', slug: 'outcome-samples', publicDomain: reviewHost })).id,
    prefix = '/api/projects/' + p;
  const a = (await post(prefix + '/requirements', { title: '甲需求' })).id,
    b = (await post(prefix + '/requirements', { title: '乙需求' })).id;
  const version = (await post(prefix + '/versions', { title: '发布', code: 'v1', requirementIds: [a, b] })).version;
  const make = (ids: string[], coverage: string) =>
    post(prefix + '/versions/' + version.id + '/rollouts', {
      requestId: coverage,
      releasedAt: '2022-03-01T20:00:00.000Z',
      coverage,
      evidence: '发布单 ' + coverage,
      requirementIds: ids
    });
  const own = await make([a], 'A试点'),
    mixed = await make([a, b], 'AB联合'),
    unrelated = await make([b], 'B单独');
  const url = prefix + '/requirements/' + a + '/outcome';
  const get = async (path = url, auth = cookie) => (await app.inject({ url: path, headers: { cookie: auth } })).json();
  const put = (payload: Record<string, unknown>, auth = cookie) =>
    app.inject({ method: 'PUT', url, payload, headers: { cookie: auth } });
  await post(prefix + '/members', {
    username: 'limited',
    password,
    role: 'pm',
    scopeType: 'requirement',
    scopeIds: [a]
  });
  const login = await app.inject({
    method: 'POST',
    url: prefix + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'limited', password }
  });
  const member = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  const both = cookie + '; ' + member;
  assert.deepEqual(
    (await get(url, both)).rolloutChoices.map((r: { id: string }) => r.id).sort(),
    [own.id, mixed.id].sort()
  );
  await put({ revision: 0, action: 'plan', expectation: '原始预期', observeOn: (await get()).today });
  const measure = { rolloutId: mixed.id, before: { total: 10, events: 0 }, after: { total: 20, events: 8 } };
  const review = {
    revision: 1,
    action: 'review',
    decision: 'continue',
    actual: '本次抽样',
    evidenceUrl: 'https://example.org/count',
    measurement: measure
  };
  assert.equal((await put(review, member)).statusCode, 401);
  assert.equal((await put({ ...review, measurement: { ...measure, rolloutId: unrelated.id } })).statusCode, 400);
  for (const total of [-1, 0, 1.5, 5])
    assert.equal((await put({ ...review, measurement: { ...measure, after: { total, events: 8 } } })).statusCode, 400);
  const writes = await Promise.all([put(review), put(review)]);
  assert.deepEqual(writes.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal((await get(url, both)).outcome.measurement.rollout.id, mixed.id);
  assert.equal(
    (await put({ ...review, revision: 2, measurement: { ...measure, rolloutId: own.id } }, member)).statusCode,
    401
  );
  assert.equal((await put({ ...review, revision: 2, measurement: { ...measure, rolloutId: own.id } }, both)).statusCode, 200);
  const saved = await get();
  // These result revisions predate any batch planning records. Both remain authoritative.
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM rollout_observation_links').get()!.n, 0);
  for (const id of [own.id, mixed.id]) {
    assert.equal(saved.rolloutChoices.find((r: { id: string }) => r.id === id).observationRound, 1);
    assert.equal((await put({ revision: 3, action: 'skip-rollout', rolloutId: id })).statusCode, 409);
  }
  assert.equal(saved.history[0].measurement.rollout.coverage, 'AB联合');
  assert.equal(saved.outcome.measurement.rollout.coverage, 'A试点');
  assert.equal((await get(url, both)).history[0].measurement.rollout.id, mixed.id);
  const bundle = await get(prefix + '/export/portable');
  const copy = (await post('/api/projects/import-portable', { bundle, newSlug: 'copied-samples' })).projectId;
  const reqs = (await get('/api/projects/' + copy + '/requirements')).requirements;
  const mapped = reqs.find((r: { title: string }) => r.title === '甲需求').id;
  const restored = await get('/api/projects/' + copy + '/requirements/' + mapped + '/outcome');
  assert.equal(restored.history[0].measurement.rollout.evidence, '发布单 AB联合');
  assert.deepEqual(restored.outcome.measurement.before, { events: 0, total: 10 });
  assert.deepEqual(restored.outcome.measurement.rollout.requirementIds, [mapped]);
  assert.equal(restored.outcome.expectation, '原始预期');
});

test('workbench batch plans reuse one reminder and keep an independent disposition per release and requirement', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Rollout-Review-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  const post = async (url: string, payload: Record<string, unknown>) => {
    const response = await app.inject({ method: 'POST', url, payload, headers: { cookie } });
    assert.ok(response.statusCode < 300, response.body);
    return response.json();
  };
  const reviewHost = 'batch.example.test';
  const project = (await post('/api/projects', { name: '批次观察', slug: 'batch-observation', publicDomain: reviewHost })).id;
  const base = '/api/projects/' + project;
  const a = (await post(base + '/requirements', { title: '门店' })).id;
  const b = (await post(base + '/requirements', { title: '仓库' })).id;
  const version = (await post(base + '/versions', { title: '投放', code: 'V3', requirementIds: [a, b] })).version;
  const make = (name: string, ids: string[]) =>
    post(base + '/versions/' + version.id + '/rollouts', {
      requestId: name,
      coverage: name,
      evidence: '上线确认',
      releasedAt: '2024-10-25T09:00:00.000Z',
      requirementIds: ids
    });
  const first = await make('联合试点', [a, b]);
  const second = await make('扩展投放', [a]);
  const url = (id: string) => base + '/requirements/' + id + '/outcome';
  const get = async (path: string, auth = cookie) =>
    (await app.inject({ url: path, headers: { cookie: auth } })).json();
  const put = (id: string, payload: Record<string, unknown>, auth = cookie) =>
    app.inject({ method: 'PUT', url: url(id), payload, headers: { cookie: auth } });
  await post(base + '/members', { username: 'limited', password, role: 'pm', scopeType: 'requirement', scopeIds: [a] });
  const login = await app.inject({
    method: 'POST',
    url: base + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'limited', password }
  });
  const member = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  const both = cookie + '; ' + member;
  const day = (await get(url(a))).today;
  const plan = { action: 'plan', revision: 0, expectation: '降低漏单率', observeOn: day, rolloutId: first.id };
  assert.equal((await put(a, plan, member)).statusCode, 401);
  assert.equal((await put(a, plan, both)).statusCode, 200);
  assert.equal((await put(a, plan)).statusCode, 200);
  assert.equal((await put(a, { ...plan, expectation: '另一份计划' })).statusCode, 409);
  const reuse = { action: 'reuse-rollout', rolloutId: second.id, revision: 1 };
  assert.equal((await put(a, { ...reuse, revision: 0 })).statusCode, 409);
  const result = (await put(a, reuse)).json();
  assert.equal(result.outcome.observeOn, day);
  assert.equal(result.outcome.measurement.rollout.id, first.id);
  assert.equal((await put(a, reuse)).json().outcome.revision, 2);
  assert.equal((await get(url(a), both)).outcome.measurement.rollout.id, first.id);
  const skip = { action: 'skip-rollout', revision: 0, rolloutId: first.id };
  assert.equal((await put(b, { ...skip, rolloutId: second.id })).statusCode, 400);
  assert.equal((await put(b, skip)).statusCode, 200);
  assert.equal((await put(b, skip)).statusCode, 200);
  const saved = await get(url(b));
  assert.equal(saved.rolloutChoices[0].observationRound, null);
  assert.equal(saved.outcome, null);
  const inbox = await get('/api/todos?projectId=' + project);
  assert.deepEqual(
    inbox.items
      .filter((i: { kind: string }) => i.kind === 'outcome_review')
      .map((i: { requirementId: string }) => i.requirementId),
    [a]
  );
  // The requirement detail can later record actual evidence for an explicitly skipped batch.
  assert.equal(
    (await put(b, { action: 'plan', revision: 0, expectation: '观察仓库', observeOn: day })).statusCode,
    200
  );
  const measured = await put(b, {
    action: 'review',
    revision: 1,
    actual: '已核查',
    decision: 'continue',
    evidenceUrl: 'https://example.org/warehouse',
    measurement: { rolloutId: first.id, before: null, after: null }
  });
  assert.equal(measured.statusCode, 200, measured.body);
  assert.equal(measured.json().rolloutChoices[0].observationRound, 1);
  assert.equal((await put(b, { ...skip, revision: 2 })).statusCode, 409);
  assert.equal((await get(url(b))).rolloutChoices[0].observationRound, 1);
  const bundle = await get(base + '/export/portable');
  assert.ok((await post('/api/projects/import-portable', { bundle, newSlug: 'copied-batch-observation' })).projectId);
});
