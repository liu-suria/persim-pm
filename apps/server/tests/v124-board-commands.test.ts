import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('board revisions, atomic replacement, endpoint ownership, blueprint retries and inheritance', async t => {
  const app = await createApp({dbPath:':memory:',requireAuth:false,seedDemo:false});
  t.after(() => app.close());
  const send = (method:'POST'|'PUT'|'DELETE',url:string,payload:Record<string,unknown>={}) => app.inject({method,url,payload});
  const post = async (url:string,payload:Record<string,unknown>) => {
    const r=await send('POST',url,payload); assert.equal(r.statusCode,201,r.body); return r.json();
  };
  const project=(await post('/api/projects',{name:'Board',slug:'board'})).id;
  const other=(await post('/api/projects',{name:'Other',slug:'board-other'})).id;
  const root='/api/projects/'+project;
  const foreignEnd=(await post('/api/projects/'+other+'/endpoints',{name:'web',code:'web'})).id;
  const a=(await post(root+'/requirements',{title:'A'})).id;
  const b=(await post(root+'/requirements',{title:'B'})).id;
  const route=(req:string)=>root+'/requirements/'+req+'/flows';
  assert.equal((await send('POST',root+'/project-flows',{title:'Invalid',endpointId:foreignEnd})).statusCode,400);
  assert.equal((await send('POST',route(a),{title:'Invalid',endpointId:foreignEnd})).statusCode,400);
  const pf=(await post(root+'/project-flows',{title:'Blueprint'})).projectFlow;
  const bound=(await post(route(a)+'/bind',{projectFlowId:pf.id})).flow;
  const retry=await send('POST',route(a)+'/bind',{projectFlowId:pf.id});
  assert.equal(retry.statusCode,200);assert.equal(retry.json().flow.id,bound.id);
  const url=route(a)+'/'+bound.id;
  assert.equal((await send('PUT',url,{nodes:[]})).statusCode,428);
  assert.equal((await send('PUT',url,{title:'bad',endpointId:foreignEnd})).statusCode,400);
  const outcomes=await Promise.all(['one','two'].map(title=>send('PUT',url,{title,nodes:[],expectedUpdatedAt:bound.updatedAt})));
  assert.deepEqual(outcomes.map(r=>r.statusCode).sort(),[200,409]);
  const current=outcomes.find(r=>r.statusCode===200)!.json().flow;
  const failed=await send('PUT',url,{title:'partial',expectedUpdatedAt:current.updatedAt,nodes:[{pageId:'missing'}]});
  assert.equal(failed.statusCode,400);
  assert.equal(app.db.prepare('SELECT updated_at FROM requirement_flows WHERE id=?').get(bound.id)?.updated_at,current.updatedAt);
  assert.equal((await send('DELETE',url,{expectedUpdatedAt:bound.updatedAt})).statusCode,409);
  assert.equal((await send('DELETE',url)).statusCode,428);
  app.db.prepare('UPDATE requirements SET deleted_at=? WHERE id=?').run(new Date().toISOString(),a);
  assert.equal((await send('PUT',url,{title:'gone'})).statusCode,404);
  assert.equal((await send('DELETE',url,{expectedUpdatedAt:current.updatedAt})).statusCode,404);
  const second=await post(route(b)+'/bind',{projectFlowId:pf.id});assert.equal(second.inheritedFromFlowId,null);
});

test('MCP board artifact is attached to its work order and authenticated prototype attempt', async t=>{
  const app=await createApp({dbPath:':memory:',requireAuth:false,seedDemo:false});t.after(()=>app.close());
  const post=async(url:string,payload:Record<string,unknown>)=>(await app.inject({method:'POST',url,payload})).json();
  const p=(await post('/api/projects',{name:'Agents',slug:'board-agents'})).id;
  const req=(await post('/api/projects/'+p+'/requirements',{title:'R'})).id;
  const wo=(await post('/api/projects/'+p+'/work-orders',{goal:'制作页面原型',requirementId:req,delegation:{steps:{prototype:'A'}}})).workOrder.id;
  await post('/api/work-orders/'+wo+'/stage-action',{action:'confirm_scope',scope:{acceptance:['确认流程']}});
  const call=(name:string,args:Record<string,unknown>,token='A')=>executeProductTool(app.db,name,args,
    {actor:'agent',tokenId:token,source:'dev_token',tokenTrack:'product',tokenProjectId:p,projectScope:new Set([p])},'');
  const attempt=JSON.parse(call('execute_work_order_step',{workOrderId:wo,taskId:'prototype',agent:'A',action:'claim'}).content[0].text)
    .tasks.find((task:{id:string})=>task.id==='prototype').attempts[0].id;
  const args={workOrderId:wo,attemptId:attempt,requirementId:req,title:'Agent board',nodes:[]};
  assert.equal(call('save_requirement_flow',args,'B').isError,true);
  const saved=call('save_requirement_flow',args);
  assert.ok(!saved.isError,saved.content[0].text);
  const {flow}=JSON.parse(saved.content[0].text);
  assert.equal(JSON.parse(call('save_requirement_flow',{...args,flowId:flow.id}).content[0].text).status,428);
  const outputs=JSON.parse(String(app.db.prepare('SELECT pipeline_json FROM work_orders WHERE id=?').get(wo)?.pipeline_json)).outputs;
  assert.ok(outputs.some((o:{type:string;id:string})=>o.type==='requirement_flow' && o.id===flow.id));
  const {writes}=JSON.parse(String(app.db.prepare('SELECT record FROM work_order_step_attempts WHERE id=?').get(attempt)?.record));
  assert.deepEqual(writes.map((w:{artifact:string;revision:string})=>[w.artifact,w.revision]),[[flow.id,flow.updatedAt]]);
});

test('REST and MCP reject malformed board writes without changing the saved board or blueprint', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const send = (method: 'POST' | 'PUT', url: string, payload: Record<string,unknown>) =>
    app.inject({ method, url, payload });
  const project = (await send('POST','/api/projects',{name:'Input',slug:'board-input'})).json().id;
  const root = '/api/projects/' + project;
  const req = (await send('POST',root + '/requirements',{title:'R'})).json().id;
  const blueprints = root + '/project-flows';
  const blueprint = (await send('POST', blueprints, {title:'Blueprint'})).json().projectFlow;
  for (const body of [{code:'   '},{code:null},{sortOrder:'2'},{sortOrder:1.2}]) {
    for (const method of ['POST','PUT'] as const) {
      const res = await send(method, method === 'POST' ? blueprints : blueprints + '/' + blueprint.id, {title:'invalid',...body});
      assert.equal(res.statusCode,400,res.body);
      assert.match(res.json().error,/code|sortOrder/);
    }
  }
  assert.deepEqual(app.db.prepare('SELECT code,title,updated_at FROM project_flows').all().map(row=>({...row})),
    [{code:blueprint.code,title:'Blueprint',updated_at:blueprint.updatedAt}]);
  const flows = root + '/requirements/' + req + '/flows';
  const flow = (await send('POST',flows,{title:'original'})).json().flow;
  const invalid = [
    {sortOrder:{}}, {nodes:null}, {nodes:[null]}, {nodes:[{pageId:'p',branches:{}}]},
    {nodes:[{pageId:'p',branches:[null]}]}, {nodes:[{pageId:'p',sortOrder:'1'}]},
    {nodes:[{pageId:'p',branches:[{pageId:'q',branches:[{pageId:'r'}]}]}]}
  ];
  for (const body of invalid) {
    for (const method of ['POST','PUT'] as const) {
      const payload = {title:'invalid',expectedUpdatedAt:flow.updatedAt,...body};
      const res = await send(method, method === 'POST' ? flows : flows + '/' + flow.id, payload);
      assert.equal(res.statusCode,400,res.body);
      const result = executeProductTool(app.db,'save_requirement_flow',{
        requirementId:req,...(method === 'PUT' ? {flowId:flow.id} : {}),...payload
      }, {source:'session',actor:'pm',workbenchRole:'pm'},'');
      assert.equal(result.isError,true);
      assert.match(JSON.parse(result.content[0].text).error,/sortOrder|nodes|节点|branches/);
    }
  }
  assert.deepEqual(app.db.prepare('SELECT title,updated_at FROM requirement_flows').all().map(row=>({...row})),
    [{title:'original',updated_at:flow.updatedAt}]);
});
