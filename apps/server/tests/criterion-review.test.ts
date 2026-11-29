import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createApp as createSecureApp } from './fixtures/authenticated-setup.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('partial receipt reviews keep untouched passes, invalidate changed evidence and bind retries to the original receipt',async t=>{
  const app=await createApp({dbPath:':memory:',requireAuth:false,seedDemo:false});
  t.after(()=>app.close());
  const post=async (url:string,payload:Record<string,unknown>,status=200)=>{
    const r=await app.inject({method:'POST',url,payload});assert.equal(r.statusCode,status,r.body);return r.json();
  };
  const get=async (url:string)=>(await app.inject({url})).json();
  const p='/api/projects/'+(await post('/api/projects',{name:'审查',slug:'criterion-review'},201)).id;
  const wo=(await post(p+'/work-orders',{goal:'调查门店为什么漏单'},201)).workOrder;
  const w='/api/work-orders/'+wo.id, check=w+'/criterion-review';
  const stage=(data:Record<string,unknown>)=>post(w+'/stage-action',data);
  await stage({action:'confirm_scope',scope:{acceptance:['白班样本','晚班样本']}});
  const version=(await get(w+'/brief')).version.id;
  const item=(index:number,n:string)=>({index,source:index===0?'report.evidence':'report.content',location:'记录第'+index+'页',artifactVersion:n,explanation:'观察说明'});
  const report={content:'两班调查',evidence:'访谈',counterEvidence:'样本有限',decision:'continue'};
  const submit=(entries:unknown[],v=version)=>({action:'submit_review',briefVersionId:v,criterionEvidence:entries,deliveryReport:report});
  const tool=(name:string,args:Record<string,unknown>)=>executeProductTool(app.db,name,{workOrderId:wo.id,...args},
    {actor:'owner',source:'session',workbenchRole:'pm'},'');
  const payload=submit([item(0,'v1')]);
  const first=tool('submit_work_order',payload);
  assert.ok(!first.isError,first.content[0].text);
  assert.deepEqual(tool('submit_work_order',payload),first);
  let view=await get(check);
  assert.deepEqual(view.review.items.map((x:{criterion:string})=>x.criterion),['白班样本','晚班样本']);
  await post(w+'/accept',{revision:view.deliveryRevision},409);
  const decide=(v:typeof view,items:unknown[])=>({receiptId:v.review.receiptId,revision:v.review.revision,deliveryRevision:v.deliveryRevision,items});
  const pass=(index:number)=>({index,verdict:'pass',reason:'已核实'});
  const gap=(index:number)=>({index,verdict:'revise',reason:'缺少晚班位置'});
  const old=decide(view,[pass(0),gap(1)]);
  await post(check,old);
  await post(check,old);
  const relay=JSON.parse(tool('get_work_order_relay',{}).content[0].text);
  assert.equal(relay.criterionReview.items[1].reason,'缺少晚班位置');
  async function resume() {const res=await app.inject({method:'PATCH',url:w,payload:{status:'in_progress'}});assert.equal(res.statusCode,200,res.body);}
  await resume();
  await post(w+'/stage-action',{action:'submit_review',deliveryReport:report},400);
  await stage({...submit([item(1,'v2')]),deliveryReport:{...report,content:'补充夜班'}});
  await post(check,old,409);
  assert.equal((await get(check+'?receiptId='+old.receiptId)).review.items[1].reason,'缺少晚班位置');
  view=await get(check);
  assert.deepEqual(view.review.items.map((i:{verdict:string})=>i.verdict),['pass','pending']);
  assert.equal(view.review.items[0].evidence.artifactVersion,'v1');
  await post(check,decide(view,[pass(0),gap(1)]));
  await resume();
  await stage(submit([item(0,'v3'),item(1,'v3')]));
  view=await get(check);
  assert.deepEqual(view.review.items.map((i:{verdict:string})=>i.verdict),['pending','pending']);
  await post(check,decide(view,[pass(0),pass(1)]));
  await post(w+'/accept',{revision:view.deliveryRevision});
});

test('a restricted second session cannot read the archived evidence or authorize a previously visible receipt',async t=>{
  const app=await createSecureApp({dbPath:':memory:',requireAuth:true,seedDemo:false});
  t.after(()=>app.close());
  const password='Evidence-ACL-Demo2026';
  const setup=await app.inject({method:'POST',url:'/api/auth/setup',payload:{username:'owner',password}});
  const cookie=String(setup.headers['set-cookie']).split(';')[0];
  async function post(url:string,payload:Record<string,unknown>) {
    const r=await app.inject({url,method:'POST',payload,headers:{cookie}});
    assert.ok(r.statusCode<300,r.body);return r.json();
  }
  const p='/api/projects/'+(await post('/api/projects',{name:'授权',slug:'criterion-acl',publicDomain:'criterion.example.test'})).id;
  const id=(await post(p+'/work-orders',{goal:'调查为什么漏单'})).workOrder.id;
  const w='/api/work-orders/'+id;
  await post(w+'/stage-action',{action:'confirm_scope',scope:{acceptance:['核验样本']}});
  const version=(await app.inject({url:w+'/brief',headers:{cookie}})).json().version.id;
  await post(w+'/stage-action',{action:'submit_review',briefVersionId:version,criterionEvidence:[{index:0,location:'内部凭证',artifactVersion:'v1',explanation:'核对凭据'}],
    deliveryReport:{content:'结论',evidence:'访谈',counterEvidence:'部分范围',decision:'continue'}});
  const check=w+'/criterion-review';
  const current=(await app.inject({url:check,headers:{cookie}})).json();
  await post(p+'/members',{username:'reader',password,role:'frontend',scopeType:'project',canViewPrd:false});
  const login=await app.inject({method:'POST',url:p+'/review-login',headers:{host:'criterion.example.test'},payload:{username:'reader',password}});
  const headers={cookie:cookie+'; '+String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0]};
  const hidden=await app.inject({url:check+'?receiptId='+current.review.receiptId,headers});
  assert.equal(hidden.statusCode,200);
  assert.equal(hidden.json().review,null);
  assert.doesNotMatch(hidden.body,/内部凭证/);
  const decision=await app.inject({url:check,method:'POST',headers,payload:{receiptId:current.review.receiptId,revision:current.review.revision,
    deliveryRevision:current.deliveryRevision,items:[{index:0,verdict:'pass',reason:'冒用旧窗口'}]}});
  assert.equal(decision.statusCode,409);
});
