import assert from 'node:assert/strict';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { outbound } from '../src/utils/outbound.js';

test('a meeting decision, an open question and a chosen action retain their evidence and only the chosen action becomes work', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const call = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>, error?: number) => {
    const r = await app.inject({ method, url, payload });
    if (error) assert.equal(r.statusCode, error, r.body);
    else assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await call('POST', '/api/projects', { name: '纪要试点' })).id;
  const other = (await call('POST', '/api/projects', { name: '另一项目' })).id;
  const base = '/api/projects/' + project;
  const requirement = (await call('POST', base + '/requirements', { title: '试点范围' })).id;
  const rows = [
    ['decision', '林岚决定：12 月 1 日起仅在南区试点。'],
    ['proposal', '西区是否加入待拍板，未定负责人和日期。'],
    ['action', '周宁在 12 月 4 日前核对试点验收样本，内部口令仅见原件。']
  ];
  const raw = rows.map(([, quote]) => quote).join('\n');
  const items = rows.map(([suggestion, quote], i) => ({
    statement: quote,
    scope: '本次试点',
    locator: '第 ' + (i + 1) + ' 行',
    quote,
    suggestion
  }));
  app.db
    .prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES ('llm','llm','示例',?,'now')")
    .run(JSON.stringify({ baseUrl: 'https://model.invalid', apiKey: 'fixture', model: 'test' }));
  const provider = t.mock.method(outbound, 'fetch', async () =>
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items }) } }] })
  );
  const source =
    base +
    '/materials/' +
    (
      await call('POST', base + '/materials', {
        kind: 'strategy',
        title: '示例纪要',
        raw,
        allowAi: true,
        visibility: 'requirement',
        requirementId: requirement
      })
    ).id;
  const version = source + '/versions/' + (await call('GET', source)).version.id;
  await call('POST', version + '/analyze', {});
  for (let i = 0; i < 100 && (await call('GET', source)).version.analysis === 'running'; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(provider.mock.callCount(), 1);
  const m = await call('GET', source);
  assert.equal(m.version.analysis, 'done');
  assert.equal(m.findings.length, 3);
  const [decision, proposal, action] = rows.map(([key]) =>
    m.findings.find((f: { suggestedClassification: string }) => f.suggestedClassification === key)
  );
  assert.deepEqual((await call('GET', base + '/materials/knowledge')).items, []);
  const goal = '12 月 4 日前核对试点验收样本';
  const body = { materialActionId: action.id, goal, assignee: '周宁' };
  await call('POST', base + '/work-orders', body, 404);
  await call('POST', version + '/review/' + decision.id, {
    action: 'confirm',
    classification: 'decision',
    decisionMaker: '林岚',
    effectiveOn: '2026-12-01'
  });
  await call('POST', version + '/review/' + proposal.id, { action: 'confirm', classification: 'proposal' });
  await call('POST', version + '/review/' + action.id, { action: 'confirm', classification: 'action' });
  const count = () => app.db.prepare('SELECT count(*) n FROM work_orders WHERE project_id=?').get(project)?.n;
  assert.equal(count(), 0);
  await call('POST', base + '/work-orders', { ...body, materialActionId: proposal.id }, 409);
  await call('POST', '/api/projects/' + other + '/work-orders', body, 404);
  await call('POST', base + '/work-orders', { ...body, assignee: ' ' }, 400);
  await call('POST', base + '/work-orders', { ...body, requirementId: null }, 400);
  const [a, b] = await Promise.all([
    call('POST', base + '/work-orders', body),
    call('POST', base + '/work-orders', body)
  ]);
  const order = a.workOrder;
  assert.equal(order.id, b.workOrder.id);
  assert.equal(count(), 1);
  assert.equal(order.requirementId, requirement);
  await call('POST', base + '/work-orders', { ...body, assignee: '其他人' }, 409);
  assert.deepEqual(
    (await call('GET', base + '/materials/references?type=work_order&target=' + order.id)).items.map(
      (f: { id: string }) => f.id
    ),
    [action.id]
  );
  const path = '/api/work-orders/' + order.id;
  assert.doesNotMatch(JSON.stringify(await call('GET', path + '/brief')), /内部口令|西区是否加入/);
  const fresh = await call('GET', source);
  assert.deepEqual(
    fresh.usedBy.map((r: { assignee: string; statusLabel: string; actionFindingId: string }) => [
      r.assignee,
      r.statusLabel,
      r.actionFindingId
    ]),
    [['周宁', '待处理', action.id]]
  );
  assert.equal(fresh.usedBy[0].memberBound, false);
  await call('POST', base + '/members', {
    username: 'review-lead',
    displayName: '刘悦',
    password: 'Pilot-Materials-2026',
    role: 'pm'
  });
  await call('PATCH', path, { assignee: '刘悦' });
  const latest = (await call('GET', source)).usedBy[0];
  assert.equal(latest.assignee, '刘悦');
  assert.equal(latest.memberBound, true);
  await call('POST', path + '/stage-action', { action: 'confirm_scope' });
  assert.notEqual((await call('GET', source)).usedBy[0].statusLabel, '待处理');
  await call('PATCH', source + '/policy', {
    visibility: 'requirement',
    requirementId: requirement,
    allowAgent: true,
    revision: 1
  });
  await call('POST', path + '/stage-action', { action: 'confirm_scope' });
  const signed = (await call('GET', path + '/brief')).fullBrief;
  assert.match(signed, /内部口令/);
  assert.doesNotMatch(signed, /西区是否加入/);
});

test('a member cookie alone cannot turn meeting evidence into a workbench collaboration order', async (t) => {
  const { createApp: authenticatedApp } = await import('./fixtures/authenticated-setup.js');
  const app = await authenticatedApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Minutes-Trial-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  assert.ok(setup.statusCode < 300, setup.body);
  const owner = String(setup.headers['set-cookie']).split(';')[0];
  const post = async (url: string, payload: Record<string, unknown>, cookie = owner) =>
    app.inject({ method: 'POST', url, payload, headers: { cookie } });
  const create = async (url: string, payload: Record<string, unknown>) => {
    const r = await post(url, payload);
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const reviewHost = 'meeting.example.test';
  const p = (await create('/api/projects', { name: '受限会议', publicDomain: reviewHost })).id,
    base = '/api/projects/' + p;
  const r = (await create(base + '/requirements', { title: '门店试点' })).id;
  await create(base + '/members', {
    username: 'partial',
    password,
    role: 'pm',
    scopeType: 'requirement',
    scopeIds: [r]
  });
  const login = await app.inject({ method: 'POST', url: base + '/review-login', headers: { host: reviewHost }, payload: { username: 'partial', password } });
  const member = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)?.[0];
  assert.ok(member, login.body);
  for (const visibility of ['requirement', 'private']) {
    const source =
      base +
      '/materials/' +
      (
        await create(base + '/materials', {
          title: '例会',
          raw: '小周联系门店',
          kind: 'strategy',
          requirementId: r,
          visibility
        })
      ).id;
    const get = async () => (await app.inject({ url: source, headers: { cookie: owner } })).json();
    const v = source + '/versions/' + (await get()).version.id;
    await create(v + '/candidates', {
      statement: '联系门店',
      scope: '本周',
      quote: '小周联系门店',
      locator: '第 1 行'
    });
    const id = (await get()).findings[0].id;
    await create(v + '/review/' + id, { action: 'confirm', classification: 'action' });
    const result = await post(
      base + '/work-orders',
      { materialActionId: id, goal: '确认门店收货', assignee: '小周' },
      member
    );
    assert.equal(result.statusCode, 401, result.body);
    assert.doesNotMatch(result.body, /小周联系门店/);
  }
  assert.equal(app.db.prepare('SELECT count(*) n FROM work_orders WHERE project_id=?').get(p)?.n, 0);
});
