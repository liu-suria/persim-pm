import assert from 'node:assert/strict';
import test from 'node:test';
import { outbound } from '../src/utils/outbound.js';
import { createApp } from '../src/app.js';
import { ensureProposalReviewTables } from '../src/db/proposal-review-schema.js';
import { readOrder } from '../src/modules/work-orders/work-order-commands.js';
import { openProposalRound, submitProposal } from '../src/modules/work-orders/proposal-rounds.js';
import { getProposalReview, saveProposalReview, analyzeProposals, signProposalReview } from '../src/modules/work-orders/proposal-review.js';

test('竞稿来源、实时范围、并发和人工签发在同一工单下闭环', async t=>{
  const app=await createApp({dbPath:':memory:',seedDemo:false,requireAuth:false});
  t.after(()=>app.close());
  ensureProposalReviewTables(app.db);
  const post=async(url:string,payload:Record<string,unknown>,status:number)=>{
    const r=await app.inject({method:'POST',url,payload});
    assert.equal(r.statusCode,status,r.body);
    return r.json();
  };
  const project=(await post('/api/projects',{name:'对照',slug:'proposal-review'},201)).id;
  const req=(await post('/api/projects/'+project+'/requirements',{title:'值班'},201)).id;
  const id=(await post('/api/projects/'+project+'/work-orders',{goal:'原目标',requirementId:req},201)).workOrder.id;
  const path='/api/work-orders/'+id+'/stage-action';
  await post(path,{action:'confirm_scope',scope:{acceptance:['原条件']}},200);
  const ctx={db:app.db,wo:readOrder(app.db,id),access:{},actor:'pm'};
  const {roundId,invitations}=openProposalRound(ctx,{question:'核对',invites:[{name:'甲',angle:'白班'},{name:'乙',angle:'夜班'}]});
  await post(path,{action:'confirm_scope'},409);
  const submit=(i:number,label:string,revision=0)=>submitProposal(ctx,{roundId,inviteId:invitations[i].inviteId,
    messageId:label,expectedRevision:revision,draft:{model:'外部',points:[{topic:'验证',condition:'白班',proposal:label,basis:'样本',acceptance:'有记录',assumption:false}]}});
  submit(0,'建议甲');
  const early=getProposalReview(ctx,roundId);
  submit(1,'建议乙');
  assert.throws(()=>saveProposalReview(ctx,roundId,early),/已变化/);
  let all=getProposalReview(ctx,roundId);
  assert.throws(()=>getProposalReview({...ctx,access:{allowedRequirementIds:new Set<string>()}},roundId));
  assert.throws(()=>getProposalReview({...ctx,credential:'invite'},roundId));
  await assert.rejects(analyzeProposals(app,ctx,roundId,all),/人工核对/);
  app.db.prepare("INSERT INTO integrations(id,project_id,provider,name,config_json,updated_at) VALUES('local',?,'llm','test',?,'now')")
    .run(project,JSON.stringify({baseUrl:'https://unused.invalid',apiKey:'fixture',model:'fixture'}));
  let cited=all.items.flatMap(i=>i.sources);
  t.mock.method(outbound,'fetch',async()=>Response.json({model:'fixture',choices:[{finish_reason:'stop',message:{content:JSON.stringify({
    groups:[{classification:'conflict',summary:'需核对白班与夜班差异',sources:cited}]
  })}}]}));
  await assert.rejects(analyzeProposals(app,ctx,roundId,all,()=>({...ctx,access:{allowedRequirementIds:new Set<string>()}})));
  assert.equal(getProposalReview(ctx,roundId).analysis,null);
  const validSources=cited;
  cited=[{submissionId:'凭空生成',pointIndex:0}];
  await assert.rejects(analyzeProposals(app,ctx,roundId,all),/有效稿件/);
  cited=validSources;
  all=await analyzeProposals(app,ctx,roundId,all);
  assert.equal(all.analysis?.groups[0].classification,'conflict');
  assert.ok(all.items.every(i=>i.disposition==='pending'));
  assert.throws(()=>signProposalReview(ctx,roundId,{...all,ownerConfirmation:'确认'}),/处理每项/);
  const items=all.items.map(i=>({...i,field:'acceptance' as const,disposition:'adopt' as const,reason:'负责人查阅原稿'}));
  assert.throws(()=>saveProposalReview(ctx,roundId,{...all,items:[{...items[0],sources:[{submissionId:'其他轮次',pointIndex:0}]}]}),/当前稿件/);
  const saved=saveProposalReview(ctx,roundId,{...all,items});
  assert.deepEqual(saved.mergedScope.acceptance,['原条件','建议甲','建议乙']);
  app.db.prepare('UPDATE work_orders SET description=? WHERE id=?').run('新增实际事实',id);
  assert.throws(()=>signProposalReview(ctx,roundId,{...saved,ownerConfirmation:'确认'}),/已变化/);
  const current=getProposalReview(ctx,roundId);
  const sign={...current,ownerConfirmation:'确认白班及夜班的逐条核对'};
  const signed=signProposalReview(ctx,roundId,sign);
  assert.equal(signed.signedBrief?.number,2);
  assert.deepEqual(signed.signedBrief?.scope.acceptance,saved.mergedScope.acceptance);
  assert.deepEqual(signProposalReview(ctx,roundId,sign),signed);
  assert.throws(()=>submit(1,'迟到修改',1),/本轮已结束/);
  assert.throws(()=>saveProposalReview(ctx,roundId,all),/本轮已结束/);
  const brief=(await app.inject({url:'/api/work-orders/'+id+'/brief'})).json();
  assert.ok(brief.fullBrief.includes('建议甲') && brief.fullBrief.includes('原条件'));
});
