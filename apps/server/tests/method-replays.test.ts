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

  await call('POST',base + '/refresh-rules',{},409);
  app.db.prepare("UPDATE knowledge_rules SET content='新的阶段规则' WHERE id='task_release_evidence'").run();
  const next = (await call('POST',base + '/refresh-rules',{},201)).id;
  const derived = (await call('GET',path(a) + '/' + next)).sample;
  assert.equal(derived.version,2);
  assert.equal(derived.familyId,id);
  assert.ok(derived.brief.includes('新的阶段规则') && !derived.brief.includes('后续目标'));
  assert.deepEqual(derived.criteria,frozen.criteria);
  assert.deepEqual(derived.comparisons[0].runs,final.runs);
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
  const a = (await post('/api/projects',{name:'一组',slug:'group-one'})).id;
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
});
