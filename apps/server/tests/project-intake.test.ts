import assert from 'node:assert/strict';
import test from 'node:test';
import { executeProductTool } from '../src/modules/mcp/server.js';
import { createApp } from './fixtures/authenticated-setup.js';

test('intake preserves independent sources, matches offline and creates exactly one traceable research order', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Voice-Source-2026!';
  const owner = (
    await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } })
  ).headers['set-cookie'];
  const cookie = String(owner).split(';')[0];
  const post = (url: string, payload: Record<string, unknown>, auth = cookie) =>
    app.inject({ method: 'POST', url, payload, headers: { cookie: auth } });
  const get = (url: string, auth = cookie) => app.inject({ url, headers: { cookie: auth } });
  const create = async (url: string, payload: Record<string, unknown>) => {
    const r = await post(url, payload);
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const reviewHost = 'intake.example.test';
  const p = (await create('/api/projects', { name: '门店', slug: 'voice-store', publicDomain: reviewHost })).id;
  const other = (await create('/api/projects', { name: '他店', slug: 'voice-other' })).id;
  const base = '/api/projects/' + p,
    inbox = base + '/intake';
  const a = (await create(base + '/requirements', { title: '签收凭证' })).id,
    b = (await create(base + '/requirements', { title: '签收隐藏资料' })).id;
  const hist = (
    await create(base + '/work-orders', { goal: '调查签收问题', workflowType: 'research', requirementId: a })
  ).workOrder.id;
  const work = (await create(base + '/work-orders', { goal: '制作签收凭证页面', requirementId: a })).workOrder.id;
  const histBase = '/api/work-orders/' + hist;
  await create(histBase + '/stage-action', { action: 'confirm_scope' });
  await create(histBase + '/stage-action', {
    action: 'submit_review',
    deliveryReport: {
      content: '签收丢件源于交接',
      evidence: '访谈笔记',
      counterEvidence: '白班完整',
      decision: 'continue',
    },
  });
  await create(histBase + '/accept', { revision: (await get(histBase + '/acceptance-scope')).json().revision });
  const quote = '签收没有留底，可以查到原件吗？';
  const first = await create(inbox, { source: '一店 反馈17', quote });
  assert.equal((await create(inbox, { source: '一店 反馈17', quote })).id, first.id);
  const independent = await create(inbox, { source: '二店 反馈42', quote });
  const candidates = (await get(inbox + '/' + first.id + '/matches')).json().items;
  for (const id of [a, hist, work, independent.id]) assert.ok(candidates.some((x: { id: string }) => x.id === id));
  const attach = inbox + '/' + first.id + '/attach';
  assert.equal((await post(attach, { kind: 'requirement', target: a })).statusCode, 200);
  assert.equal((await post(attach, { kind: 'requirement', target: a })).statusCode, 200);
  assert.equal((await post(attach, { kind: 'work_order', target: hist })).statusCode, 409);
  assert.equal((await get(inbox + '?kind=requirement&target=' + a)).json().items[0].quote, quote);
  const createOrder = {
    intakeId: independent.id,
    goal: '调查签收凭证丢失',
    workflowType: 'research',
    requirementId: a,
  };
  const results = await Promise.all([
    post(base + '/work-orders', createOrder),
    post(base + '/work-orders', createOrder),
  ]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 201]);
  const id = results[0].json().workOrder.id;
  assert.equal(results[1].json().workOrder.id, id);
  const route = '/api/work-orders/' + id;
  await create(route + '/stage-action', { action: 'confirm_scope' });
  const brief = (await get(route + '/brief')).json().fullBrief;
  assert.ok(brief.includes(quote) && brief.includes('二店 反馈42'));
  assert.equal((await get(inbox + '?kind=work_order&target=' + id)).json().items[0].id, independent.id);
  for (const [target, label] of [
    [hist, '历史研究'],
    [work, '进行中工单'],
  ]) {
    const extra = await create(inbox, { source: label + '访谈', quote });
    assert.equal((await post(inbox + '/' + extra.id + '/attach', { kind: 'work_order', target })).statusCode, 200);
    assert.equal((await get(inbox + '?kind=work_order&target=' + target)).json().items[0].id, extra.id);
  }
  assert.equal((await get(histBase)).json().workOrder.status, 'accepted');
  const third = await create(inbox, { source: '三店', quote: '签收隐藏样本' });
  assert.equal(
    (await post('/api/projects/' + other + '/intake/' + third.id + '/attach', { kind: 'requirement', target: a }))
      .statusCode,
    404,
  );
  const hiddenReq = (await create('/api/projects/' + other + '/requirements', { title: '外部签收' })).id;
  assert.equal(
    (await post(inbox + '/' + third.id + '/attach', { kind: 'requirement', target: hiddenReq })).statusCode,
    404,
  );
  await create(base + '/members', {
    username: 'partial',
    password,
    role: 'pm',
    scopeType: 'requirement',
    scopeIds: [a],
  });
  const member = await app.inject({ method: 'POST', url: base + '/review-login', headers: { host: reviewHost }, payload: { username: 'partial', password } });
  const both = cookie + '; ' + String(member.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  assert.ok((await get(inbox, both)).body.includes('签收隐藏样本'));
  assert.ok((await get(inbox + '/' + first.id + '/matches', both)).body.includes(b));
  assert.equal((await get(inbox + '/' + third.id + '/matches', both)).statusCode, 200);
  await create('/api/workbench-users', { username: 'ordinary', password, role: 'reviewer', projectIds: [p] });
  const user = String(
    (await post('/api/auth/login', { username: 'ordinary', password })).headers['set-cookie'],
  ).split(';')[0];
  assert.deepEqual((await get(inbox, user)).json().items, []);
  const saved = await post(inbox, { source: '门店台账', quote: '签收样本' }, user);
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal((await get(inbox, user)).json().items.length, 1);
  assert.equal(
    (await post(inbox + '/' + saved.json().id + '/attach', { kind: 'work_order', target: id }, user)).statusCode,
    403,
  );
  const frozen=(await get(route+'/brief')).json();
  const late=await create(inbox,{source:'签发后回访',quote:'晚班盘点缺少工号'});
  await create(inbox+'/'+late.id+'/attach',{kind:'work_order',target:id});
  const latest=(await get(route+'/brief')).json();
  assert.match(latest.fullBrief,/签发后补充的来源原话/);
  assert.match(latest.fullBrief,/晚班盘点缺少工号/);
  assert.equal((await get(route+'/brief?briefVersionId='+frozen.version.id)).json().fullBrief,frozen.fullBrief);
  const relay=executeProductTool(app.db,'get_work_order_relay',{workOrderId:id},{actor:'owner',source:'session',workbenchRole:'pm'},'');
  assert.ok(!relay.isError);
  const handoff=JSON.parse(relay.content[0].text);
  assert.equal(handoff.confirmedBrief,frozen.fullBrief);
  assert.match(handoff.currentSourceAddendum,/晚班盘点缺少工号/);
  await create(route+'/stage-action',{action:'confirm_scope'});
  const next=(await get(route+'/brief')).json();
  assert.notEqual(next.version.id,frozen.version.id);
  assert.match(next.fullBrief,/晚班盘点缺少工号/);
  assert.equal(next.sourceAddendum,'');
  assert.equal((await post(base+'/work-orders',{...createOrder,title:'不同意图'})).statusCode,400);
  const changed=await app.inject({method:'PATCH',url:route,headers:{cookie},payload:{goal:'负责人的新调查目标'}});
  assert.equal(changed.statusCode,200,changed.body);
  assert.equal((await post(base+'/work-orders',createOrder)).statusCode,200);
  assert.equal((await post(base+'/work-orders',{...createOrder,goal:'负责人的新调查目标'})).statusCode,409);
  assert.equal((await app.inject({method:'DELETE',url:route,headers:{cookie}})).statusCode,200);
  const removed=(await get(inbox)).json().items.find((r:{id:string})=>r.id===independent.id);
  assert.equal(removed.targetDeleted,true);
  assert.equal(removed.target,id);
  assert.equal((await create(inbox,{source:'二店 反馈42',quote})).id,independent.id);
  const recover=inbox+'/'+independent.id+'/recover';
  assert.equal((await post(recover,{kind:'work_order',target:work})).statusCode,409);
  const pending=await create(recover,{kind:'work_order',target:id});
  assert.equal(pending.history[0].target,id);
  assert.equal((await post(base+'/work-orders',createOrder)).statusCode,409);
  assert.equal((await post(inbox+'/'+independent.id+'/attach',{kind:'requirement',target:a,recoveryRevision:pending.recoveryRevision})).statusCode,200);

});
