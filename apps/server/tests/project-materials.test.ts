import assert from 'node:assert/strict';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { csvRows } from '../src/modules/materials/fragments.js';

test('CSV locators preserve quoted values, newlines and validated columns', () => {
  assert.deepEqual(csvRows('门店,反馈\r\n"A,区","第一行\n第二行""引用"""\r\n'), [
    ['门店', '反馈'],
    ['A,区', '第一行\n第二行"引用"']
  ]);
  for (const invalid of ['a,a\n1,2', 'a,\n1,2', 'a,b\n1', 'a,b\n"one,two']) assert.throws(() => csvRows(invalid));
});
test('a project archives source versions and confirms exact evidence while AI is unavailable', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const call = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>, status = 200) => {
    const r = await app.inject({ method, url, payload });
    if (status === 200) assert.ok(r.statusCode < 300, r.body);
    else assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  const p = await call('POST', '/api/projects', { slug: 'knowledge', name: '试点' });
  const base = '/api/projects/' + p.id + '/materials';
  const input = {
    title: '门店周报',
    period: '本周',
    kind: 'operations',
    format: 'csv',
    raw: '门店,事件,样本\nA,18,200',
    visibility: 'project',
    allowAgent: true
  };
  const { id } = await call('POST', base, input);
  assert.equal((await call('POST', base, input)).id, id);
  const source = base + '/' + id;
  const m = await call('GET', source),
    v = source + '/versions/' + m.version.id;
  await call('POST', v + '/analyze', {}, 403);
  await call('PATCH', source + '/policy', { revision: 1, visibility: 'project', allowAgent: true, allowAi: true });
  await call('POST', v + '/analyze', {}, 503);
  await call('POST', v + '/ratio', { record: 2, events: '事件', total: '样本', scope: '试点 A' });
  await call(
    'POST',
    v + '/candidates',
    { statement: '错误摘录', locator: '记录 2', quote: '虚构', scope: '所有客户' },
    422
  );
  assert.deepEqual((await call('GET', base + '/knowledge')).items, []);
  const [f] = (await call('GET', source)).findings;
  await call('POST', v + '/review/' + f.id, { action: 'confirm' });
  const [approved] = (await call('GET', base + '/knowledge?q=9%25')).items;
  assert.equal(approved.id, f.id);
  assert.equal(approved.locator, '记录 2');
  const next = { base: 1, format: 'csv', raw: '门店,事件,样本\nB,1,10' };
  await call('POST', source + '/versions', next);
  await call('POST', source + '/versions', { ...next, raw: '门店,事件,样本\nC,1,10' }, 409);
  assert.equal((await call('GET', source + '?version=' + m.version.id)).raw, input.raw);
  const other = await call('POST', '/api/projects', { name: '其他' });
  await call('GET', '/api/projects/' + other.id + '/materials/' + id, undefined, 404);
});

test('unparseable and oversized CSV projections retain exact archival bytes', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '原件保全' } })).json();
  const base = '/api/projects/' + project.id + '/materials';
  for (const raw of ['a,b\r\n1', 'x'.repeat(2000) + '\n' + '1\n'.repeat(2000)]) {
    const r = await app.inject({
      method: 'POST',
      url: base,
      payload: { title: '待修复', kind: 'operations', format: 'csv', raw }
    });
    assert.equal(r.statusCode, 200, r.body);
    const m = (await app.inject({ url: base + '/' + r.json().id })).json();
    assert.equal(m.raw, raw);
    assert.ok(m.version.parseError);
    assert.deepEqual(m.fragments, []);
  }
});

test('AI extraction publishes only cited drafts, reuses completed work, and stops on revoked access', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const { outbound } = await import('../src/utils/outbound.js');
  const p = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '证据审阅' } })).json();
  const prefix = '/api/projects/' + p.id,
    base = prefix + '/materials';
  const req = (await app.inject({ method: 'POST', url: prefix + '/requirements', payload: { title: '门店' } })).json()
    .id;
  app.db
    .prepare("INSERT INTO integrations(id,provider,name,config_json,updated_at) VALUES('llm','llm','test',?,'now')")
    .run(JSON.stringify({ baseUrl: 'https://model.invalid', apiKey: 'fixture', model: 'test' }));
  const insight = { locator: '第 1 行', quote: '本月三店试点', scope: '本月', statement: '试点覆盖三家门店' };
  const response = () =>
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ items: [insight] }) } }] });
  const mock = t.mock.method(outbound, 'fetch', async () => response());
  const source = async (raw: string) => {
    const result = await app.inject({
      method: 'POST',
      url: base,
      payload: {
        title: '试点纪要',
        kind: 'strategy',
        raw,
        visibility: 'requirement',
        requirementId: req,
        allowAi: true
      }
    });
    assert.equal(result.statusCode, 200, result.body);
    const url = base + '/' + result.json().id;
    const data = (await app.inject({ url })).json();
    return { url, analyze: url + '/versions/' + data.version.id + '/analyze', version: data.version.id };
  };
  const first = await source('本月三店试点');
  const analyze = async (url: string) => {
    const r = await app.inject({ method: 'POST', url, payload: {} });
    assert.equal(r.statusCode, 202, r.body);
  };
  async function waitForResult(version: string) {
    for (let i = 0; i < 100; i++) {
      const row = app.db.prepare('SELECT analysis FROM material_versions WHERE id=?').get(version);
      if (row?.analysis !== 'running') return row?.analysis;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail('分析作业在预期时间内未结束');
  }
  await analyze(first.analyze);
  assert.equal(await waitForResult(first.version), 'done');
  await analyze(first.analyze);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal((await app.inject({ url: first.url })).json().findings[0].status, 'draft');
  assert.deepEqual((await app.inject({ url: base + '/knowledge' })).json().items, []);
  const broken = await source('另一份纪要');
  await analyze(broken.analyze);
  assert.equal(await waitForResult(broken.version), 'failed');
  assert.deepEqual((await app.inject({ url: broken.url })).json().findings, []);
  const next = await source('本月三店试点\n' + '甲'.repeat(9000) + '\n' + '乙'.repeat(9000));
  const entered = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  mock.mock.mockImplementationOnce(async () => {
    entered.resolve();
    await resume.promise;
    return response();
  });
  await analyze(next.analyze);
  await entered.promise;
  app.db.prepare('UPDATE requirements SET deleted_at=? WHERE id=?').run(new Date().toISOString(), req);
  resume.resolve();
  assert.equal(await waitForResult(next.version), 'failed');
  assert.equal(mock.mock.callCount(), 3);
  assert.equal(
    app.db.prepare('SELECT count(*) AS n FROM material_findings WHERE version_id=?').get(next.version)?.n,
    0
  );
});

test('feedback keeps its originating audience and a stopped extraction is retryable from its UI status', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await post('/api/projects', { name: '反馈归档' })).id,
    prefix = '/api/projects/' + project,
    base = prefix + '/materials';
  const req = (await post(prefix + '/requirements', { title: '新需求' })).id;
  const feedback = await post(prefix + '/intake', { source: '到店访谈', quote: '优惠显示过晚' });
  const source =
    base +
    '/' +
    (await post(base, { title: '访谈记录', intakeId: feedback.id, visibility: 'project', allowAgent: true })).id;
  const m = (await app.inject({ url: source })).json();
  assert.equal(m.raw, '优惠显示过晚');
  app.db
    .prepare(
      "UPDATE material_versions SET analysis='running',started_at='2000-01-01',analysis_token='inactive' WHERE id=?"
    )
    .run(m.version.id);
  const stale = (await app.inject({ url: source })).json();
  assert.equal(stale.version.analysis, 'failed');
  assert.match(stale.version.message, /重试/);
  await post(prefix + '/intake/' + feedback.id + '/attach', { kind: 'requirement', target: req });
  assert.equal((await app.inject({ url: source })).statusCode, 404);
  assert.deepEqual((await app.inject({ url: base })).json().sources, []);
  const invalid = await app.inject({
    method: 'POST',
    url: base,
    payload: { title: '错误范围', intakeId: feedback.id, visibility: 'project' }
  });
  assert.equal(invalid.statusCode, 403);
  const narrower = await post(base, {
    title: '归入对应需求',
    intakeId: feedback.id,
    visibility: 'requirement',
    requirementId: req
  });
  assert.equal((await app.inject({ url: base + '/' + narrower.id })).json().raw, m.raw);
});
