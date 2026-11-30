import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';

test('scoped review boards filter page lineage and branches; publication freezes the visible board', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v124-review-flows-'));
  const app = await createApp({ dbPath: join(dir,'db.sqlite'), requireAuth: true, seedDemo: false });
  t.after(async () => { await app.close(); rmSync(dir,{ recursive:true, force:true }); });
  const host = 'board.fixture.test';
  const password = 'Review-board-fixture';
  const setup = await app.inject({ method:'POST', url:'/api/auth/setup', payload:{ username:'owner', password } });
  const owner = 'suria_v2_session=' + setup.cookies.find(c=>c.name==='suria_v2_session')!.value;
  const api = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = owner) => {
    const res = await app.inject({ method, url, payload, headers:{cookie, host:cookie === owner ? 'localhost' : host} });
    assert.ok(res.statusCode < 300, url + ' ' + res.body.slice(0,500));
    return res.json();
  };
  const {id} = await api('POST','/api/projects',{slug:'board-test',name:'Board',publicDomain:host});
  const base = '/api/projects/' + id;
  const ep = (await api('POST',base+'/endpoints',{name:'移动',code:'H5',kind:'h5'})).id;
  const a = (await api('POST',base+'/requirements',{title:'客服'})).id;
  const b = (await api('POST',base+'/requirements',{title:'分拣'})).id;
  const page = async (req:string, code:string, key:string) =>
    (await api('POST','/api/requirements/'+req+'/pages',{title:code,code,endpointId:ep,canonicalKey:key,initialHtml:'<main>看板</main>'})).id;
  const first = await page(a,'H5-001-v1','board:home');
  const second = await page(b,'H5-001-v2','board:home');
  const separate = await page(b,'H5-002-v1','board:other');
  const blueprint = (await api('POST',base+'/project-flows',{title:'已绑定蓝图',endpointId:ep})).projectFlow;
  await api('POST',base+'/project-flows',{title:'计划中的蓝图',endpointId:ep});
  const path = base+'/requirements/'+a+'/flows';
  const flow = (await api('POST',path+'/bind',{projectFlowId:blueprint.id})).flow;
  await api('PUT',path+'/'+flow.id,{expectedUpdatedAt:flow.updatedAt,title:'第一版流程',nodes:[
    {pageId:first,branches:[{pageId:second}]},{pageId:separate}
  ]});
  await api('POST',base+'/members',{username:'reviewer',password,role:'customer',scopeType:'requirement',scopeIds:[a]});
  const login = await app.inject({method:'POST',url:base+'/review-login',headers:{host},payload:{username:'reviewer',password}});
  assert.equal(login.statusCode,200,login.body);
  const member = 'suria_v2_member='+login.cookies.find(c=>c.name==='suria_v2_member')!.value;
  const read = (suffix:string) => api('GET',base+suffix,undefined,member);
  confirmReleaseFixture(app,id);
  const scoped = (await read('/flows')).flows[0];
  assert.deepEqual(scoped.nodes.map((n:{pageId:string})=>n.pageId),[first]);
  assert.deepEqual(scoped.nodes[0].branches,[]);
  assert.deepEqual(scoped.nodes[0].versionChain.map((v:{pageId:string})=>v.pageId),[first]);
  assert.equal(scoped.nodes[0].latestVersion,null);
  assert.equal((await api('GET',base+'/flows')).flows[0].nodes[0].latestVersion.pageId,second);
  assert.equal((await api('GET',base+'/project-flows')).projectFlows.length,2);
  const publicBlueprints = (await read('/project-flows')).projectFlows;
  assert.deepEqual(publicBlueprints.map((b:{id:string})=>b.id),[blueprint.id]);
  assert.equal(publicBlueprints[0].bindings[0].nodeCount,1);
  assert.equal(Object.hasOwn(publicBlueprints[0],'description'),false);
  const etag = async (suffix:string,cookie:string,previous?:string) => app.inject({
    method:'GET',url:base+'/review-data'+suffix,headers:{cookie,host:cookie===owner?'localhost':host,...(previous?{'if-none-match':previous}:{})}
  });
  await api('POST',base+'/snapshots',{activate:true});
  const released = await etag('',member);
  assert.equal(released.statusCode,200,released.body.slice(0,500));
  assert.deepEqual(released.json().requirementFlows,[scoped]);
  const live = await etag('?source=live',owner);
  await api('PUT',path+'/'+flow.id,{expectedUpdatedAt:scoped.updatedAt,title:'第二版流程',nodes:[{pageId:first}]});
  assert.equal((await etag('',member,String(released.headers.etag))).statusCode,304);
  assert.deepEqual((await read('/flows')).flows,[scoped]);
  const changed = await etag('?source=live',owner,String(live.headers.etag));
  assert.equal(changed.statusCode,200);
  assert.equal(changed.json().requirementFlows[0].title,'第二版流程');
  await api('PUT',base+'/project-flows/'+blueprint.id,{ expectedUpdatedAt:blueprint.updatedAt, title:'下一次评审' });
  assert.equal((await read('/project-flows')).projectFlows[0].title,'已绑定蓝图');
  const renamed = await etag('?source=live',owner,String(changed.headers.etag));
  assert.equal(renamed.statusCode,200);
  assert.equal(renamed.json().projectFlows[0].title,'下一次评审');
  assert.equal((await etag('',member,String(released.headers.etag))).statusCode,304);
  // An older persisted release never captured a board. Its catalogue stays empty until republished.
  app.db.prepare("UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,'$.catalog.storyboard') WHERE project_id=? AND status='active'").run(id);
  assert.deepEqual((await read('/flows')).flows,[]);
  assert.deepEqual((await read('/project-flows')).projectFlows,[]);
  assert.deepEqual((await read('/review-data')).requirementFlows,[]);
  const revision = () => app.db.prepare('SELECT rev FROM runtime_revisions WHERE key=?').get('review_storyboard:' + id);
  assert.ok(revision());
  await api('DELETE',base);
  assert.ok(revision(), 'restorable projects retain their counters');
  const deletedAt = app.db.prepare('SELECT deleted_at FROM projects WHERE id=?').get(id)!.deleted_at;
  await api('DELETE',base+'/purge?deletedAt='+encodeURIComponent(String(deletedAt)));
  assert.equal(revision(),undefined);
});
