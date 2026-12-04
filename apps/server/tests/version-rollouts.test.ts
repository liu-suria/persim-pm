import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { createApp as authenticatedApp } from './fixtures/authenticated-setup.js';

test('product acceptance keeps its receipt and an owner separately records pilot and expanded releases', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload });
  const get = async (url: string) => (await app.inject({ url })).json();
  const project = (
    await post('/api/projects', { name: '发布', slug: 'manual-rollout', timeZone: 'Asia/Shanghai' })
  ).json().id;
  const p = '/api/projects/' + project;
  const reqId = (await post(p + '/requirements', { title: '签收登记' })).json().id;
  const other = (await post(p + '/requirements', { title: '应收账款' })).json().id;
  const v = (
    await post(p + '/versions', { code: 'V2', title: '签收试点', launchedDate: '2022-02-25', requirementIds: [reqId] })
  ).json().version;
  const path = p + '/versions/' + v.id + '/rollouts';
  const w = (
    await post(p + '/work-orders', { goal: '修改签收说明', requirementId: reqId, workflowType: 'quick_fix' })
  ).json().workOrder;
  const target = '/api/work-orders/' + w.id;
  const start = await app.inject({ method: 'PATCH', url: target, payload: { status: 'in_progress' } });
  assert.equal(start.statusCode, 200, start.body);
  const submit = await post(target + '/stage-action', { action: 'submit_review', summary: '签收说明已检查' });
  assert.equal(submit.statusCode, 200, submit.body);
  const scope = await get(target + '/acceptance-scope');
  const accepted = await post(target + '/accept', { revision: scope.revision });
  assert.equal(accepted.statusCode, 200, accepted.body);
  assert.deepEqual((await get(path)).rollouts, []);
  assert.equal(app.db.prepare('SELECT count(*) n FROM project_release_logs WHERE project_id=?').get(project)!.n, 0);
  const body = {
    requestId: 'pilot',
    coverage: '杭州三家试点',
    evidence: '验收单 R1',
    releasedAt: '2022-03-01T20:00:00.000Z',
    requirementIds: [reqId]
  };
  assert.equal((await post(path, { ...body, requirementIds: [other] })).statusCode, 409);
  assert.equal((await post(path, { ...body, releasedAt: '2099-03-01T00:00:00.000Z' })).statusCode, 400);
  const pair = await Promise.all([post(path, body), post(path, body)]);
  assert.deepEqual(pair.map((r) => r.statusCode).sort(), [200, 201]);
  assert.equal((await post(path, { ...body, evidence: '另一个凭据' })).statusCode, 409);
  assert.equal((await post(path, { ...body, requestId: 'duplicate' })).json().id, pair[0]!.json().id);
  assert.equal((await post(path, { ...body, requestId: 'duplicate', coverage: '改为全量' })).statusCode, 409);
  assert.equal(
    (await post(path, { ...body, requestId: 'whole', coverage: '全量', releasedAt: '2022-03-15T07:00:00.000Z' }))
      .statusCode,
    201
  );
  assert.equal((await get(p + '/versions')).versions[0].launchedDate, '2022-03-02');
  assert.equal(
    (await app.inject({ method: 'PATCH', url: p + '/versions/' + v.id, payload: { launchedDate: null } })).statusCode,
    409
  );
  await app.inject({ method: 'PATCH', url: p + '/versions/' + v.id, payload: { requirementIds: [] } });
  const history = await get(path);
  assert.equal(history.rollouts.length, 2);
  assert.equal(history.unverifiedDate, '2022-02-25');
  assert.equal((await app.inject({ method: 'DELETE', url: p + '/versions/' + v.id })).statusCode, 409);
  assert.equal(history.rollouts[1].requirements[0].title, '签收登记');
});

test('workbench rollout choices and writes use the workbench project grant', async (t) => {
  const app = await authenticatedApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Receipt-Test-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  const cookie = String(setup.headers['set-cookie']).split(';')[0]!;
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload, headers: { cookie } });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const reviewHost = 'rollout.example.test';
  const id = (await post('/api/projects', { name: '灰度', slug: 'rollout-scope', publicDomain: reviewHost })).id;
  const base = '/api/projects/' + id;
  const a = (await post(base + '/requirements', { title: '可见' })).id,
    b = (await post(base + '/requirements', { title: '隐藏' })).id;
  const version = (await post(base + '/versions', { title: '版本', code: 'V1', requirementIds: [a, b] })).version;
  const url = base + '/versions/' + version.id + '/rollouts';
  const data = {
    releasedAt: '2022-03-01T20:00:00.000Z',
    coverage: '试点',
    evidence: '内部发布单',
    requestId: 'all',
    requirementIds: [a, b]
  };
  await post(url, data);
  await post(base + '/members', { username: 'scoped', password, role: 'pm', scopeType: 'requirement', scopeIds: [a] });
  const login = await app.inject({
    method: 'POST',
    url: base + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'scoped', password }
  });
  const member = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  const headers = { cookie: cookie + '; ' + member };
  const index = (await app.inject({ url, headers })).json();
  assert.deepEqual(index.rollouts.map((r: { coverage: string }) => r.coverage), ['试点']);
  assert.deepEqual(
    index.choices.map((r: { id: string }) => r.id).sort(),
    [a, b].sort()
  );
  assert.equal((await app.inject({ method: 'POST', url, headers: { cookie: member }, payload: data })).statusCode, 401);
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { ...data, requirementIds: [a], requestId: 'permitted' }
      })
    ).statusCode,
    201
  );
});

test('portable export of release and observation records requires a workbench account', async t => {
  const app = await authenticatedApp({dbPath:':memory:',seedDemo:false,requireAuth:true});
  t.after(()=>app.close());
  const password='Permission-Test-2026';
  const setup=await app.inject({method:'POST',url:'/api/auth/setup',payload:{username:'owner',password}});
  const cookie=String(setup.headers['set-cookie']).split(';')[0]!;
  const reviewHost = 'export.example.test';
  const project=await app.inject({method:'POST',url:'/api/projects',headers:{cookie},payload:{name:'导出测试',slug:'export-access',publicDomain:reviewHost}});
  const base='/api/projects/'+project.json().id;
  const create=await app.inject({method:'POST',url:base+'/members',headers:{cookie},payload:{
    username:'limited',password,role:'frontend',scopeType:'project',canViewPrd:false}});
  assert.equal(create.statusCode,201,create.body);
  const login=await app.inject({method:'POST',url:base+'/review-login',headers:{host:reviewHost},payload:{username:'limited',password}});
  const member=String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)![0];
  assert.equal((await app.inject({url:base+'/export/portable',headers:{cookie:member}})).statusCode,401);
  for (const session of [cookie, cookie + '; ' + member]) {
    const exported = await app.inject({ url: base + '/export/portable', headers: { cookie: session } });
    assert.equal(exported.statusCode, 200, exported.body);
    assert.equal(exported.json().project.id, project.json().id);
  }
});
