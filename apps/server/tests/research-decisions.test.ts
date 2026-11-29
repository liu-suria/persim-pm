import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';

test('only the reviewed continue receipt can create or attach one candidate with its original evidence', async t => {
  const app = await createApp({dbPath:':memory:',seedDemo:false,requireAuth:false});
  t.after(() => app.close());
  const post = (url:string,payload:Record<string,unknown>) => app.inject({method:'POST',url,payload});
  const get = async (url:string) => (await app.inject({url})).json();
  const project = (await post('/api/projects',{name:'交易',slug:'research-decisions'})).json().id;
  const p = '/api/projects/'+project;
  const original = (await post(p+'/requirements',{title:'旧需求',summary:'已有简介'})).json().id;
  const other = (await post('/api/projects',{name:'其他',slug:'research-other'})).json().id;
  const foreign = (await post('/api/projects/'+other+'/requirements',{title:'其他项目需求'})).json().id;
  async function accepted(decision:string) {
    const {workOrder}=(await post(p+'/work-orders',{goal:'查清退款为什么遗漏'})).json();
    const w='/api/work-orders/'+workOrder.id;
    const d=p+'/work-orders/'+workOrder.id+'/research-decision';
    await post(w+'/stage-action',{action:'confirm_scope',scope:{acceptance:['核对原登记']}});
    await post(w+'/stage-action',{action:'submit_review',deliveryReport:{content:'缺少签收',evidence:'单号2901',counterEvidence:'仅试点',decision}});
    assert.equal((await post(d,{title:'未验收',receiptId:'missing'})).statusCode,409);
    const scope=await get(w+'/acceptance-scope');
    assert.equal((await post(w+'/accept',{revision:scope.revision})).statusCode,200);
    return {d,receiptId:(await get(d)).receiptId};
  }
  const a=await accepted('continue');
  assert.ok(a.receiptId);
  assert.equal((await post(a.d,{title:'退款签收',receiptId:'obsolete'})).statusCode,409);
  const results=await Promise.all([post(a.d,{title:'退款签收',receiptId:a.receiptId}),post(a.d,{title:'退款签收',receiptId:a.receiptId})]);
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,201]);
  const target=results[0]!.json().target.id;
  assert.equal((await get(p+'/requirements/'+target+'/research-sources')).sources[0].report.evidence,'单号2901');
  assert.equal(app.db.prepare('SELECT status FROM requirements WHERE id=?').get(target)!.status,'draft');
  const b=await accepted('continue');
  assert.equal((await post(b.d,{receiptId:b.receiptId,requirementId:foreign})).statusCode,400);
  assert.equal((await post(b.d,{receiptId:b.receiptId,requirementId:original})).statusCode,201);
  assert.equal(app.db.prepare('SELECT summary FROM requirements WHERE id=?').get(original)!.summary,'已有简介');
  for(const decision of ['pause','stop']) {
    const c=await accepted(decision);
    assert.equal(c.receiptId,null);
    assert.equal((await post(c.d,{title:'新需求',receiptId:a.receiptId})).statusCode,409);
  }
});
