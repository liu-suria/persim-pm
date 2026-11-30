import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createApp } from './fixtures/authenticated-setup.js';
import { outbound } from '../src/utils/outbound.js';
import { createNotification } from '../src/modules/notifications/delivery.js';
import { getPersonalPushConfig,savePersonalPushConfig } from '../src/modules/notifications/push-channels.js';
import { deleteSystemSetting, setJsonSystemSetting } from '../src/utils/system-settings.js';

it('shows a business receipt to eligible owners, and ignores superseded sends and edited or deleted channels',async t => {
  const app = await createApp({dbPath:':memory:',requireAuth:true,seedDemo:false});
  t.after(() => app.close());
  const password = 'Synthetic-Receipt-2026';
  const setup = await app.inject({method:'POST',url:'/api/auth/setup',payload:{username:'staff',password}});
  assert.equal(setup.statusCode,201,setup.body);
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  const post = async (url: string,payload: Record<string,unknown>) => {
    const res = await app.inject({method:'POST',url,headers:{cookie},payload});
    assert.ok(res.statusCode < 300,res.body);
    return res.json();
  };
  const project = (await post('/api/projects',{name:'退款',slug:'push-receipt',publicDomain:'review.example.test'})).id;
  const base = '/api/projects/' + project;
  const memberKeys: string[] = [];
  for (const username of ['finance','outside']) {
    const created = await post(base + '/members',{username,displayName:username,password,role:'pm'});
    memberKeys.push('member:' + created.member.id);
  }
  const staff = 'user:' + app.db.prepare("SELECT id FROM users WHERE username='staff'").get()!.id;
  const cfg = {enabled:true,channelType:'webhook',endpoint:'https://receiver.example.test/secret-token',secret:'shared-secret'};
  const save = (projectId: string|null,key:string,config: Record<string,unknown> = cfg) => savePersonalPushConfig(app.db,projectId,key,config);
  for (const owner of memberKeys) save(project,owner);
  save(null,staff,{...cfg,secret:'unused-workbench-secret'});
  const receipt = (projectId:string|null,owner:string) => getPersonalPushConfig(app.db,projectId,owner).lastBusinessDelivery;
  const receivers: Array<(res:Response) => void> = [];
  const transport = t.mock.method(outbound,'fetch',() => new Promise<Response>(resolve => receivers.push(resolve)));
  const notify = () => createNotification(app.db,{projectId:project,type:'info',title:'private-body',targetMemberIds:[memberKeys[0]!.slice(7)]});
  notify();
  assert.equal(transport.mock.callCount(),1);
  assert.equal(receipt(project,memberKeys[0]!)?.status,'pending');
  assert.equal(receipt(project,memberKeys[1]!),null);
  notify();
  assert.equal(transport.mock.callCount(),2);
  save(null,staff,{...cfg,secret:'unused-workbench-secret'}); // An equivalent save keeps the latest attempt.
  receivers[1]!(new Response('private-upstream-error',{status:503}));
  await setImmediate();
  receivers[0]!(new Response(null,{status:204}));
  await setImmediate();
  assert.equal(receipt(project,memberKeys[0]!)?.status,'failed');
  const response = await app.inject({url:'/api/notifications/push-channel',headers:{cookie}});
  assert.equal(response.json().config.lastBusinessDelivery.status,'failed');
  assert.deepEqual(Object.keys(response.json().config.lastBusinessDelivery).sort(),['attemptedAt','status']);
  assert.doesNotMatch(response.body,/private-body|private-upstream-error|secret-token|shared-secret/);
  const login = await app.inject({method:'POST',url:base+'/review-login',headers:{host:'review.example.test'},payload:{username:'finance',password}});
  assert.equal(login.statusCode,200,login.body);
  const memberCookie = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find(c=>c.startsWith('suria_v2_member='))!.split(';')[0];
  const memberView = await app.inject({url:base+'/review-push-channel',headers:{cookie:memberCookie,host:'review.example.test'}});
  assert.equal(memberView.json().config.lastBusinessDelivery.status,'failed');

  for (const edit of [{endpoint:'https://new.example.test/new'}, {secret:'new-secret'}, {enabled:false}]) {
    save(null,staff);
    save(project,memberKeys[0]!);
    notify();
    save(null,staff,{...cfg,...edit});
    save(project,memberKeys[0]!,{...cfg,...edit});
    save(null,staff);
    save(project,memberKeys[0]!);
    receivers.at(-1)!(new Response(null,{status:204}));
    await setImmediate();
    assert.equal(receipt(null,staff),null);
    assert.equal(receipt(project,memberKeys[0]!),null);
  }
  notify();
  receivers.at(-1)!(new Response(null,{status:204}));
  await setImmediate();
  assert.equal(receipt(null,staff)?.status,'accepted');
  assert.equal(receipt(project,memberKeys[0]!)?.status,'accepted');
  notify();
  deleteSystemSetting(app.db,'push_channel:'+staff);
  app.db.prepare("DELETE FROM project_standard_overrides WHERE project_id=? AND kind='member_push_channel' AND key=?").run(project,memberKeys[0]!);
  receivers.at(-1)!(new Response(null,{status:204}));
  await setImmediate();
  assert.equal(receipt(null,staff),null);
  assert.equal(receipt(project,memberKeys[0]!),null);
  setJsonSystemSetting(app.db,'push_channel:'+staff,{
    ...cfg,businessReceipt:{attemptId:'interrupted',attemptedAt:'2020-01-01T00:00:00.000Z',status:'pending'}
  });
  assert.equal(receipt(null,staff)?.status,'unknown');
});
