import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createApp as authenticatedApp } from './fixtures/authenticated-setup.js';

test('only the reviewed continue receipt can create or attach one candidate with its original evidence', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload });
  const get = async (url: string) => (await app.inject({ url })).json();
  const project = (await post('/api/projects', { name: '交易', slug: 'research-decisions' })).json().id;
  const p = '/api/projects/' + project;
  const original = (await post(p + '/requirements', { title: '旧需求', summary: '已有简介' })).json().id;
  const other = (await post('/api/projects', { name: '其他', slug: 'research-other' })).json().id;
  const foreign = (await post('/api/projects/' + other + '/requirements', { title: '其他项目需求' })).json().id;
  async function accepted(decision: string) {
    const { workOrder } = (await post(p + '/work-orders', { goal: '查清退款为什么遗漏' })).json();
    const w = '/api/work-orders/' + workOrder.id;
    const d = p + '/work-orders/' + workOrder.id + '/research-decision';
    await post(w + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['核对原登记'] } });
    await post(w + '/stage-action', {
      action: 'submit_review',
      deliveryReport: { content: '缺少签收', evidence: '单号2901', counterEvidence: '仅试点', decision }
    });
    assert.equal((await post(d, { title: '未验收', receiptId: 'missing' })).statusCode, 409);
    const scope = await get(w + '/acceptance-scope');
    assert.equal((await post(w + '/accept', { revision: scope.revision })).statusCode, 200);
    return { d, receiptId: (await get(d)).receiptId };
  }
  const a = await accepted('continue');
  assert.ok(a.receiptId);
  assert.equal((await post(a.d, { title: '退款签收', receiptId: 'obsolete' })).statusCode, 409);
  const results = await Promise.all([
    post(a.d, { title: '退款签收', receiptId: a.receiptId }),
    post(a.d, { title: '退款签收', receiptId: a.receiptId })
  ]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 201]);
  const target = results[0]!.json().target.id;
  assert.equal((await get(p + '/requirements/' + target + '/research-sources')).sources[0].report.evidence, '单号2901');
  assert.equal(app.db.prepare('SELECT status FROM requirements WHERE id=?').get(target)!.status, 'draft');
  const b = await accepted('continue');
  assert.equal((await post(b.d, { receiptId: b.receiptId, requirementId: foreign })).statusCode, 400);
  assert.equal((await post(b.d, { receiptId: b.receiptId, requirementId: original })).statusCode, 201);
  assert.equal((await post(b.d, { receiptId: b.receiptId, title: '另建一项' })).statusCode, 409);
  assert.equal(app.db.prepare('SELECT summary FROM requirements WHERE id=?').get(original)!.summary, '已有简介');
  for (const decision of ['pause', 'stop']) {
    const c = await accepted(decision);
    assert.equal(c.receiptId, null);
    assert.equal((await post(c.d, { title: '新需求', receiptId: a.receiptId })).statusCode, 409);
  }
});

test('source page ownership stays immutable and workbench research evidence survives order relinking', async (t) => {
  const app = await authenticatedApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Receipt-Test-2026';
  const login = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const headers = { cookie };
  async function post(url: string, payload: Record<string, unknown>) {
    const res = await app.inject({ method: 'POST', url, payload, headers });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  }
  const reviewHost = 'research.example.test';
  const project = (await post('/api/projects', { name: '研究', slug: 'research-permissions', publicDomain: reviewHost })).id;
  const base = '/api/projects/' + project;
  const original = (await post(base + '/requirements', { title: '访谈来源' })).id;
  const target = (await post(base + '/requirements', { title: '拟办需求' })).id;
  const page = (await post('/api/requirements/' + original + '/pages', { title: '访谈登记' })).id;
  const { workOrder } = await post(base + '/work-orders', { goal: '查清退款为什么遗漏', linkedPageIds: [page] });
  const order = '/api/work-orders/' + workOrder.id;
  await post(order + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['核对登记'] } });
  await post(order + '/stage-action', {
    action: 'submit_review',
    deliveryReport: { content: '缺少签收', evidence: '访谈原文', counterEvidence: '试点报告', decision: 'continue' }
  });
  const scope = (await app.inject({ url: order + '/acceptance-scope', headers })).json();
  await post(order + '/accept', { revision: scope.revision });
  const decisionUrl = base + '/work-orders/' + workOrder.id + '/research-decision';
  const { receiptId } = (await app.inject({ url: decisionUrl, headers })).json();
  await post(decisionUrl, { receiptId, requirementId: target });
  await post(base + '/members', {
    username: 'scoped',
    password,
    role: 'pm',
    scopeType: 'requirement',
    scopeIds: [target]
  });
  const member = await app.inject({
    method: 'POST',
    url: base + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'scoped', password }
  });
  assert.equal(member.statusCode, 200, member.body);
  const memberCookie = String(member.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  const sourcesUrl = base + '/requirements/' + target + '/research-sources';
  const checkSources = async () => {
    const denied = await app.inject({ url: sourcesUrl, headers: { cookie: memberCookie } });
    assert.equal(denied.statusCode, 401);
    assert.doesNotMatch(denied.body, /访谈原文/);
    const result = await app.inject({ url: sourcesUrl, headers: { cookie: cookie + '; ' + memberCookie } });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().sources[0].report.evidence, '访谈原文');
  };
  await checkSources();
  assert.throws(
    () => app.db.prepare('UPDATE pages SET requirement_id=? WHERE id=?').run(target, page),
    /ownership is immutable/
  );
  // Simulate a later relink of the original order to the reader's visible requirement.
  app.db
    .prepare("UPDATE work_orders SET requirement_id=?, linked_page_ids_json='[]' WHERE id=?")
    .run(target, workOrder.id);
  await checkSources();
});
