import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createApp as createSecureApp } from './fixtures/authenticated-setup.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

import { handoffEvidenceGaps } from '../src/modules/work-orders/criterion-review.js';
import { readOrder } from '../src/modules/work-order-model/order-access.js';

test('partial receipt reviews keep untouched passes, invalidate changed evidence and bind retries to the original receipt', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>, status = 200) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  const get = async (url: string) => (await app.inject({ url })).json();
  const p = '/api/projects/' + (await post('/api/projects', { name: '审查', slug: 'criterion-review' }, 201)).id;
  const wo = (await post(p + '/work-orders', { goal: '调查门店为什么漏单' }, 201)).workOrder;
  const w = '/api/work-orders/' + wo.id,
    check = w + '/criterion-review';
  const stage = (data: Record<string, unknown>) => post(w + '/stage-action', data);
  await stage({ action: 'confirm_scope', scope: { acceptance: ['白班样本', '晚班样本'] } });
  const version = (await get(w + '/brief')).version.id;
  const item = (index: number, n: string) => ({
    index,
    source: index === 0 ? 'report.evidence' : 'report.content',
    location: '记录第' + index + '页',
    artifactVersion: n,
    explanation: '观察说明'
  });
  const report = { content: '两班调查', evidence: '访谈', counterEvidence: '样本有限', decision: 'continue' };
  const submit = (entries: unknown[], v = version) => ({
    briefVersionId: v,
    criterionEvidence: entries,
    deliveryReport: report
  });
  const tool = (name: string, args: Record<string, unknown>) =>
    executeProductTool(
      app.db,
      name,
      { workOrderId: wo.id, ...args },
      { actor: 'owner', source: 'session', workbenchRole: 'pm' },
      ''
    );
  const payload = submit([item(0, 'v1')]);
  const first = tool('submit_work_order', payload);
  assert.ok(!first.isError, first.content[0].text);
  assert.deepEqual(tool('submit_work_order', payload), first);
  let view = await get(check);
  assert.deepEqual(
    view.review.items.map((x: { criterion: string }) => x.criterion),
    ['白班样本', '晚班样本']
  );
  await post(w + '/accept', { revision: view.deliveryRevision }, 409);
  const decide = (v: typeof view, items: unknown[]) => ({
    receiptId: v.review.receiptId,
    revision: v.review.revision,
    deliveryRevision: v.deliveryRevision,
    items
  });
  const pass = (index: number) => ({ index, verdict: 'pass', reason: '已核实' });
  const gap = (index: number) => ({ index, verdict: 'revise', reason: '缺少晚班位置' });
  const old = decide(view, [pass(0), gap(1)]);
  await post(check, old);
  await post(check, old);
  assert.deepEqual(handoffEvidenceGaps(app.db,readOrder(app.db,wo.id),{},['白班样本','晚班样本']),
    ['晚班样本 · 需更正：缺少晚班位置']);
  const relay = JSON.parse(tool('get_work_order_relay', {}).content[0].text);
  assert.equal(relay.criterionReview.items[1].reason, '缺少晚班位置');
  async function resume() {
    const res = await app.inject({ method: 'PATCH', url: w, payload: { status: 'in_progress' } });
    assert.equal(res.statusCode, 200, res.body);
  }
  await resume();
  await post(w + '/stage-action', { action: 'submit_review', deliveryReport: report }, 400);
  await stage({ action: 'submit_review', ...submit([item(1, 'v2')]), deliveryReport: { ...report, content: '补充夜班' } });
  await post(check, old, 409);
  assert.equal((await get(check + '?receiptId=' + old.receiptId)).review.items[1].reason, '缺少晚班位置');
  view = await get(check);
  assert.deepEqual(
    view.review.items.map((i: { verdict: string }) => i.verdict),
    ['pass', 'pending']
  );
  assert.equal(view.review.items[0].evidence.artifactVersion, 'v1');
  await post(check, decide(view, [pass(0), gap(1)]));
  await resume();
  await stage({ action: 'submit_review', ...submit([item(0, 'v3'), item(1, 'v3')]) });
  view = await get(check);
  assert.deepEqual(
    view.review.items.map((i: { verdict: string }) => i.verdict),
    ['pending', 'pending']
  );
  await post(check, decide(view, [pass(0), pass(1)]));
  await post(w + '/accept', { revision: view.deliveryRevision });
});

test('a workbench owner can read archived evidence and review the receipt with a restricted member cookie', async (t) => {
  const app = await createSecureApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Evidence-ACL-Demo2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  async function post(url: string, payload: Record<string, unknown>) {
    const r = await app.inject({ url, method: 'POST', payload, headers: { cookie } });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const p =
    '/api/projects/' +
    (await post('/api/projects', { name: '授权', slug: 'criterion-acl', publicDomain: 'criterion.example.test' })).id;
  const id = (await post(p + '/work-orders', { goal: '调查为什么漏单' })).workOrder.id;
  const w = '/api/work-orders/' + id;
  await post(w + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['核验样本'] } });
  const version = (await app.inject({ url: w + '/brief', headers: { cookie } })).json().version.id;
  await post(w + '/stage-action', {
    action: 'submit_review',
    briefVersionId: version,
    criterionEvidence: [{ index: 0, location: '内部凭证', artifactVersion: 'v1', explanation: '核对凭据' }],
    deliveryReport: { content: '结论', evidence: '访谈', counterEvidence: '部分范围', decision: 'continue' }
  });
  const check = w + '/criterion-review';
  const current = (await app.inject({ url: check, headers: { cookie } })).json();
  await post(p + '/members', {
    username: 'reader',
    password,
    role: 'frontend',
    scopeType: 'project',
    canViewPrd: false
  });
  const login = await app.inject({
    method: 'POST',
    url: p + '/review-login',
    headers: { host: 'criterion.example.test' },
    payload: { username: 'reader', password }
  });
  assert.equal(login.statusCode, 200, login.body);
  const member = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  const headers = { cookie: cookie + '; ' + member };
  const url = check + '?receiptId=' + current.review.receiptId;
  const memberOnly = await app.inject({ url, headers: { cookie: member } });
  assert.equal(memberOnly.statusCode, 401);
  assert.doesNotMatch(memberOnly.body, /内部凭证/);
  const receipt = await app.inject({ url, headers });
  assert.equal(receipt.statusCode, 200);
  assert.deepEqual(receipt.json().review, current.review);
  assert.match(receipt.body, /内部凭证/);
  const decision = await app.inject({
    url: check,
    method: 'POST',
    headers,
    payload: {
      receiptId: current.review.receiptId,
      revision: current.review.revision,
      deliveryRevision: current.deliveryRevision,
      items: [{ index: 0, verdict: 'pass', reason: '核对内部凭证' }]
    }
  });
  assert.equal(decision.statusCode, 200, decision.body);
});

test('only supplied report fields can support a pass, including when an older receipt referenced an empty field', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const send = async (url: string, payload: Record<string, unknown>, expected = 200) => {
    const r = await app.inject({ method: 'POST', url, payload });
    assert.equal(r.statusCode, expected, r.body);
    return r.json();
  };
  const project = (await send('/api/projects', { name: '字段', slug: 'review-report-fields' }, 201)).id;
  const get = async (url: string) => (await app.inject({ url })).json();
  for (const [goal, isResearch] of [
    ['调查门店为什么漏单', true],
    ['编写发布说明', false]
  ] as const) {
    const wo = (await send('/api/projects/' + project + '/work-orders', { goal }, 201)).workOrder;
    const w = '/api/work-orders/' + wo.id,
      check = w + '/criterion-review',
      stage = w + '/stage-action';
    await send(stage, { action: 'confirm_scope', scope: { acceptance: ['核对结果', '补夜班样本'] } });
    const briefVersionId = (await get(w + '/brief')).version.id;
    const sources = async () =>
      (await get(check + '?briefVersionId=' + briefVersionId)).sources.map((s: { id: string }) => s.id);
    assert.ok(!(await sources()).includes('report.content'));
    const report = { content: '原正文', evidence: '样本', counterEvidence: '白班样本', decision: 'continue' };
    const evidence = (source: string) => ({
      index: 0,
      source,
      location: '第一段',
      artifactVersion: 'v1',
      explanation: '已核对'
    });
    const submission = (entries: unknown[], content: string) => ({
      action: 'submit_review',
      briefVersionId,
      criterionEvidence: entries,
      deliveryReport: { ...report, content }
    });
    await send(stage, submission([evidence('report.reopenCondition')], '原正文'), 400);
    if (!isResearch) await send(stage, submission([evidence('report.counterEvidence')], '原正文'), 400);
    await send(stage, submission([evidence('report.content')], '原正文'));
    assert.ok((await sources()).includes('report.content'));
    assert.ok(!(await sources()).includes('report.reopenCondition'));
    // Reconstruct the old absence hash and a historical pass created before field validation.
    const view = await get(check);
    const row = app.db
      .prepare('SELECT * FROM work_order_criterion_reviews WHERE receipt_id=?')
      .get(view.review.receiptId)!;
    const items = JSON.parse(String(row.items)),
      hashes = JSON.parse(String(row.source_hash));
    const { createHash } = await import('node:crypto');
    hashes['report.reopenCondition'] = createHash('sha256').update('null').digest('hex');
    items[0] = { ...items[0], evidence: evidence('report.reopenCondition'), verdict: 'pass' };
    app.db
      .prepare('UPDATE work_order_criterion_reviews SET items=?,source_hash=?,reviewed_hash=? WHERE receipt_id=?')
      .run(JSON.stringify(items), JSON.stringify(hashes), view.deliveryRevision, view.review.receiptId);
    assert.equal((await get(check)).review.items[0].evidence, null);
    assert.equal((await get(check + '?receiptId=' + view.review.receiptId)).review.items[0].verdict, 'pass');
    await send(w + '/accept', { revision: view.deliveryRevision }, 409);
    const decision = {
      receiptId: view.review.receiptId,
      revision: view.review.revision,
      deliveryRevision: view.deliveryRevision,
      items: [
        { index: 0, verdict: 'pass', reason: '' },
        { index: 1, verdict: 'revise', reason: '补样本' }
      ]
    };
    await send(check, decision, 400);
    await send(w + '/stage-action', { action: 'rework', note: '补证据' });
    const resume = await app.inject({ method: 'PATCH', url: w, payload: { status: 'in_progress' } });
    assert.equal(resume.statusCode, 200, resume.body);
    await send(stage, submission([], '修订后的新正文'));
    const revised = (await get(check)).review.items[0];
    assert.equal(revised.evidence, null);
    assert.equal(revised.verdict, 'pending');
  }
});
