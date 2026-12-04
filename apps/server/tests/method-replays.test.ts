import assert from 'node:assert/strict';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { createApp as createAuthApp } from './fixtures/authenticated-setup.js';
import { outbound } from '../src/utils/outbound.js';

test('project replays freeze one input, preserve independent assessments and isolate all nested IDs', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const call = async (method: HTTPMethods, url: string, body?: Record<string, unknown>, status = 200) => {
    const response = await app.inject({ method, url, payload: body });
    assert.equal(response.statusCode, status, response.body);
    return response.json();
  };
  const a = (await call('POST','/api/projects',{ name: 'A', slug: 'replay-a' },201)).id;
  const b = (await call('POST','/api/projects',{ name: 'B', slug: 'replay-b' },201)).id;
  const wo = (await call('POST','/api/projects/' + a + '/work-orders',{title:'发布甲版',goal:'发布说明包含甲版实际信息'},201)).workOrder.id;
  const foreign = (await call('POST','/api/projects/' + b + '/requirements',{title:'乙项目私有资料'},201)).id;
  const path = (project: string) => '/api/projects/' + project + '/method-replays';
  const data = { workOrderId: wo, criteria: ['说明谁能使用'] };
  await call('POST',path(b),data,404);
  await call('POST',path(a),{...data,criteria:[]},400);
  app.db.prepare('UPDATE work_orders SET requirement_id=? WHERE id=?').run(foreign,wo);
  await call('POST',path(a),data,404);
  app.db.prepare('UPDATE work_orders SET requirement_id=NULL WHERE id=?').run(wo);
  const id = (await call('POST',path(a),data,201)).id;
  const base = path(a) + '/' + id;
  const get = async () => (await call('GET',base)).sample;
  const frozen = await get();
  assert.ok(frozen.brief.includes('甲版实际信息'));
  app.db.prepare("UPDATE work_orders SET goal='后续目标' WHERE id=?").run(wo);
  assert.deepEqual((await get()).input, frozen.input);
  await call('GET',path(b) + '/' + id,undefined,404);
  const external = (await call('POST',base + '/runs',{ model:'外部模型', delivery:'客服可使用' },201)).id;
  const review = { items:[{ verdict:'pass',reason:'写明客服角色' }] };
  await call('PUT',path(b) + '/' + id + '/runs/' + external + '/assessment',review,404);
  await call('PUT',base + '/runs/' + external + '/assessment',{items:[]},400);
  await Promise.all([call('PUT',base + '/runs/' + external + '/assessment',review),
    call('PUT',base + '/runs/' + external + '/assessment',{items:[{verdict:'revise',reason:'遗漏地区'}]})]);
  assert.equal((await get()).runs[0].assessments.length,2);

  const config = JSON.stringify({ baseUrl:'https://test.invalid', apiKey:'fixture',model:'local-model' });
  for (const [key, project] of [['llm-a',a],['llm-b',b]]) {
    app.db.prepare("INSERT INTO integrations(id,project_id,provider,name,config_json,updated_at) VALUES(?,?,'llm','fixture',?,'now')").run(key,project,config);
  }
  assert.deepEqual((await call('GET',path(a))).models.map((r: { integrationId:string }) => r.integrationId), ['llm-a']);
  await call('POST',base + '/run',{integrationId:'llm-b',requestId:'x'},400);
  const capture: string[] = [];
  t.mock.method(outbound,'fetch', async (_url:string, init:RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.equal(body.temperature,0);
    capture.push(body.messages.map((m: {content:string}) => m.content).join('\n'));
    return Response.json({choices:[{finish_reason:'stop', message:{content:'配置模型实际交付'}}]});
  });
  const input = {integrationId:'llm-a',requestId:'same'};
  const first = await call('POST',base + '/run',input,201);
  const retry = await call('POST',base + '/run',input);
  assert.equal(first.id,retry.id);
  assert.deepEqual(capture,[frozen.input]);
  const final = await get();
  assert.equal(final.runs.length,2);
  const configured = final.runs.find((r: {id:string}) => r.id === first.id);
  assert.equal(configured.delivery,'配置模型实际交付');
  assert.equal(configured.model,'local-model');
  assert.equal(configured.temperature,0);
  assert.equal(final.runs.find((r: {id:string}) => r.id === external).temperature,null);
  const expiredAt = new Date(Date.now() - 91_000).toISOString();
  app.db.prepare(`INSERT INTO method_replay_runs(id,sample_id,request_id,source,model,status,created_by,created_at,temperature)
    VALUES('stalled',?,'timeout','configured','local-model','pending','pm',?,0)`).run(id,expiredAt);
  assert.equal((await call('POST',base + '/run',{integrationId:'llm-a',requestId:'timeout'})).id,'stalled');
  const stalled = (await get()).runs.find((r: {id:string}) => r.id === 'stalled');
  assert.equal(stalled.status,'failed');
  assert.match(stalled.error,/运行超时或服务中断/);
  assert.deepEqual(capture,[frozen.input]);

  await call('POST',base + '/refresh-rules',{},409);
  app.db.prepare("UPDATE knowledge_rules SET content='新的阶段规则' WHERE id='task_release_evidence'").run();
  const next = (await call('POST',base + '/refresh-rules',{},201)).id;
  const derived = (await call('GET',path(a) + '/' + next)).sample;
  assert.equal(derived.version,2);
  assert.equal(derived.familyId,id);
  assert.ok(derived.brief.includes('新的阶段规则') && !derived.brief.includes('后续目标'));
  assert.deepEqual(derived.criteria,frozen.criteria);
  assert.deepEqual(derived.comparisons[0].runs,(await get()).runs);
  assert.equal((await get()).input,frozen.input);

  const report = (await call('POST','/api/projects/' + a + '/work-orders',{goal:'查清门店为什么漏单'},201)).workOrder;
  assert.equal(report.pipeline.deliveryKind,'research');
  const reportId = (await call('POST',path(a),{...data,workOrderId:report.id},201)).id;
  const reportBase = path(a) + '/' + reportId;
  const reportSample = (await call('GET',reportBase)).sample;
  app.db.prepare("UPDATE knowledge_rules SET content='新的调研证据要求' WHERE id='task_discovery_problem'").run();
  const nextReport = (await call('POST',reportBase + '/refresh-rules',{},201)).id;
  assert.ok((await call('GET',path(a) + '/' + nextReport)).sample.brief.includes('新的调研证据要求'));
  assert.deepEqual((await call('GET',reportBase)).sample.brief,reportSample.brief);
});

test('a workbench reader only sees samples inside current project grants', async t => {
  const app = await createAuthApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Fixture-Sample-829';
  const auth = (header: unknown) => ({cookie: String(header).split(';')[0]});
  const setup = await app.inject({method:'POST',url:'/api/auth/setup',payload:{username:'owner',password}});
  assert.equal(setup.statusCode,201,setup.body);
  const owner = auth(setup.headers['set-cookie']);
  const post = async (url: string,payload: Record<string,unknown>) => {
    const res = await app.inject({method:'POST',url,payload,headers:owner});
    assert.ok(res.statusCode < 300,res.body);
    return res.json();
  };
  const a = (await post('/api/projects',{name:'一组',slug:'group-one',publicDomain:'sample-review.example.test'})).id;
  const b = (await post('/api/projects',{name:'二组',slug:'group-two'})).id;
  await post('/api/workbench-users',{username:'reader',password,role:'reviewer',projectIds:[a]});
  const login = await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'reader',password}});
  assert.equal(login.statusCode,200,login.body);
  const headers = auth(login.headers['set-cookie']);
  const path = (id: string) => '/api/projects/' + id + '/method-replays';
  const scoped = await app.inject({url:path(a),headers});
  assert.equal(scoped.statusCode,200);
  assert.equal(scoped.json().canManage,false);
  assert.equal((await app.inject({url:path(b),headers})).statusCode,403);
  assert.equal((await app.inject({method:'POST',url:path(a),headers,payload:{}})).statusCode,403);
  const projectPath = '/api/projects/' + a;
  const requirement = (await post(projectPath + '/requirements',{title:'订单权限'})).id;
  const workOrderId = (await post(projectPath + '/work-orders',{title:'限定项目内资料',requirementId:requirement})).workOrder.id;
  const body = {workOrderId,criteria:['负责人核对金额']};
  const sampleId = (await post(path(a),body)).id;
  const samplePath = path(a) + '/' + sampleId;
  const run = await post(samplePath + '/runs',{model:'外部模型',delivery:'私有记录'});
  const member = (await post(projectPath + '/members',{username:'site-reviewer',password,role:'frontend',scopeType:'project',canViewPrd:false})).member;
  const memberLogin = await app.inject({method:'POST',url:projectPath + '/review-login',
    payload:{username:'site-reviewer',password},headers:{host:'sample-review.example.test'}});
  assert.equal(memberLogin.statusCode,200,memberLogin.body);
  const cookie = [memberLogin.headers['set-cookie']].flat().find(c => c?.startsWith('suria_v2_member='))!.split(';')[0];
  const dual = {cookie: owner.cookie + '; ' + cookie};
  const modifyMember = async (payload: Record<string,unknown>) => {
    const result = await app.inject({method:'PATCH',url:projectPath + '/members/' + member.id,headers:owner,payload});
    assert.equal(result.statusCode,200,result.body);
  };
  const checkWorkbenchOnly = async () => {
    const calls: Array<[HTTPMethods,string,Record<string,unknown>?]> = [
      ['GET',path(a) + '/receipts?workOrderId=' + workOrderId], ['POST',path(a),{workOrderId,receiptId:'any'}],
      ['GET',path(a)], ['GET',samplePath], ['POST',path(a),body], ['POST',samplePath + '/refresh-rules',{}],
      ['POST',samplePath + '/run',{integrationId:'any',requestId:'forbidden'}],
      ['POST',samplePath + '/runs',{model:'外部模型',delivery:'私有记录'}],
      ['PUT',samplePath + '/runs/' + run.id + '/assessment',{items:[{verdict:'pass',reason:'观察到'}]}],
    ];
    for (const [method,url,payload] of calls) {
      const response = await app.inject({method,url,headers:{cookie},payload});
      assert.equal(response.statusCode,401,method + ' ' + url + ' ' + response.body);
      assert.ok(!response.body.includes('私有记录'));
    }
    assert.deepEqual((await app.inject({url:samplePath,headers:dual})).json(), (await app.inject({url:samplePath,headers:owner})).json());
  };
  await checkWorkbenchOnly();
  await modifyMember({scopeType:'requirement',scopeIds:[requirement],canViewPrd:true});
  await checkWorkbenchOnly();
  await modifyMember({scopeType:'project',canViewPrd:true});
  assert.equal((await app.inject({url:samplePath,headers:dual})).statusCode,200);
});
