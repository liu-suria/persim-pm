import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('归档禁止项目与扁平业务写入，保留读取、会话认证和显式解档', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: true, requireAuth: false });
  t.after(() => app.close());
  const p = app.db.prepare("SELECT id FROM projects WHERE slug='persim-demo'").get()!;
  const req = app.db.prepare('SELECT id FROM requirements WHERE project_id=? LIMIT 1').get(p.id)!;
  const base = '/api/projects/' + p.id;
  assert.equal((await app.inject({ method: 'POST', url: base + '/archive-readonly', payload: {} })).statusCode, 400);
  const change = (archived: boolean) =>
    app.inject({ method: 'POST', url: base + '/archive-readonly', payload: { archived } });
  assert.equal((await change(true)).statusCode, 200);
  assert.equal((await app.inject({ url: base + '/requirements' })).statusCode, 200);
  assert.equal(
    (await app.inject({ method: 'PATCH', url: '/api/requirements/' + req.id, payload: { title: '禁止覆盖' } }))
      .statusCode,
    423,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/milestones',
        payload: { entityId: req.id, entityType: 'requirement_prd' },
      })
    ).statusCode,
    423,
  );
  assert.equal(
    (await app.inject({ method: 'PATCH', url: base, payload: { status: 'active', name: '拒绝隐式解档' } })).statusCode,
    423,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: base + '/review-login',
        payload: { username: 'unknown', password: 'wrong' },
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/dev/progress', payload: { projectId: p.id } })).statusCode,
    401,
  );
  const result = executeProductTool(
    app.db,
    'save_prd_draft',
    { projectId: p.id, requirementId: req.id, content: '禁止写入' },
    { source: 'session', actor: 'pm', agentLabel: 'pm', workbenchRole: 'admin', projectScope: null },
    '/tmp',
  );
  assert.match(JSON.stringify(result), /只读归档/);
  assert.equal((await change(false)).statusCode, 200);
  assert.equal(
    (await app.inject({ method: 'PATCH', url: '/api/requirements/' + req.id, payload: { title: '可以编辑' } }))
      .statusCode,
    200,
  );
});

test('模板清单与 JSON 相符；审计 CSV 和对象检索共用筛选、日期与排序', async (t) => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: true, requireAuth: false });
  t.after(() => app.close());
  const p = app.db.prepare("SELECT id FROM projects WHERE slug='persim-demo'").get()!;
  const bundle = (await app.inject({ url: '/api/projects/' + p.id + '/export/portable?mode=template' })).json();
  for (const name of [
    'requirements',
    'outcomes',
    'pages',
    'versions',
    'versionRequirements',
    'workingDrafts',
    'kpis',
    'competitors',
  ])
    assert.deepEqual(bundle[name], []);
  for (const label of ['需求', '工作正文草稿', '版本与需求关联', '项目指标'])
    assert.equal(bundle.manifest.included.find((r: { label: string }) => r.label === label).count, 0);
  assert.ok(bundle.manifest.excluded.find((r: { label: string }) => r.label === '需求').count > 0);
  const add = app.db.prepare(
    "INSERT INTO audit_logs(id,project_id,actor,action,entity_type,entity_id,created_at) VALUES (?,?,?,'test.publish','work_order',?,?)",
  );
  for (const [id, object, when] of [
    ['x', 'object1', '2026-02-11T18:00:00.000Z'],
    ['y', 'object2', '2026-02-11T18:00:00.000Z'],
    ['z', 'object1', '2026-02-12T00:00:00.000Z'],
  ])
    add.run(id, p.id, '=Tester', object, when);
  const query = '?projectId=' + p.id + '&actor=tester&action=publish&entityId=object1&to=2026-02-11';
  assert.deepEqual(
    (await app.inject({ url: '/api/audit-logs' + query })).json().logs.map((r: { id: string }) => r.id),
    ['x'],
  );
  const out = await app.inject({ url: '/api/system/audit-logs' + query + '&format=csv' });
  assert.match(out.headers['content-type'] as string, /text\/csv/);
  assert.match(out.body, /"'=Tester"/);
  assert.doesNotMatch(out.body, /object2|2026-02-12/);
});

test('异步发布启动后归档不会提交快照',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'archive-publishing-'));
  const app=await createApp({dbPath:join(temp,'db.sqlite'),requireAuth:false,seedDemo:false});
  t.after(async()=>{await app.close();await rm(temp,{recursive:true,force:true});});
  const {id}=(await app.inject({method:'POST',url:'/api/projects',payload:{name:'发布中的归档'}})).json();
  const base='/api/projects/'+id;
  const publish=await app.inject({method:'POST',url:base+'/snapshots?async=1',payload:{versionLabel:'归档前发起',acknowledgeUnconfirmed:true,activate:true}});
  assert.equal(publish.statusCode,202,publish.body);
  const archive=await app.inject({method:'POST',url:base+'/archive-readonly',payload:{archived:true}});
  assert.equal(archive.statusCode,200,archive.body);
  for(let i=0;i<200;i++){
    const {job}=(await app.inject({url:base+'/jobs/'+publish.json().job.id})).json();
    if(job.status==='failed'){
      assert.match(job.errorText,/只读归档/);
      assert.equal(app.db.prepare('SELECT count(*) AS n FROM review_snapshots WHERE project_id=?').get(id)?.n,0);
      return;
    }
    assert.notEqual(job.status,'succeeded');
    await delay(40);
  }
  assert.fail('发布任务未报告终态');
});
