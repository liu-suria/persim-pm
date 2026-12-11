import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it, type TestContext } from 'node:test';
import type { HTTPMethods } from 'fastify';
import { sendPushMessage } from '../src/modules/notifications/push-channels.js';
import { extractAndVerifyRecoveryArchive } from '../src/db/recovery-archive.js';
import { outbound } from '../src/utils/outbound.js';
import { createApp } from './fixtures/authenticated-setup.js';

async function fixture(t: TestContext) {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: true });
  t.after(() => app.close());
  const password = 'Fixture-Delivery-2026';
  const setup = await app.inject({method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password }});
  assert.equal(setup.statusCode, 201, setup.body);
  const admin = String(setup.headers['set-cookie']).split(';')[0];
  const call = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, host = 'localhost') =>
    app.inject({method, url, payload, headers: { cookie, host }});
  const project = await call('POST', '/api/projects', {name:'退款核对', slug:'delivery', publicDomain:'review.example.test'});
  assert.equal(project.statusCode, 201, project.body);
  return {call, password, project: project.json().id as string};
}

it('signs the exact system webhook bytes and associates the signature with its timestamp', async t => {
  const {call} = await fixture(t);
  const target = 'https://receiver.example.test/hook';
  const secret = 'synthetic-webhook-secret';
  const transport = t.mock.method(outbound, 'fetch', async () => new Response(null, {status: 204}));
  const saved = await call('POST', '/api/system/webhooks', {name:'签名接收端',url:target,secret});
  assert.equal(saved.statusCode,201,saved.body);
  const id = saved.json().id;
  const sent = await call('POST', '/api/system/webhooks/' + id + '/test');
  assert.equal(sent.json().ok,true,sent.body);
  assert.equal(sent.json().statusCode,204);
  assert.equal(transport.mock.callCount(),1);
  const [url,init] = transport.mock.calls[0]!.arguments;
  assert.equal(url,target);
  assert.equal(init?.method,'POST');
  const headers = new Headers(init.headers);
  const raw = String(init.body);
  const message = JSON.parse(raw);
  assert.equal(message.data.webhookId,id);
  assert.equal(message.event,'system.webhook_test');
  assert.equal(headers.get('x-persim-event'),message.event);
  assert.ok(headers.get('x-persim-delivery-id'));
  const timestamp = headers.get('x-persim-timestamp');
  assert.equal(timestamp,message.timestamp);
  assert.equal(new Date(timestamp!).toISOString(),timestamp);
  assert.equal(headers.get('x-persim-signature'),'sha256=' + createHmac('sha256',secret).update(timestamp + '.' + raw).digest('hex'));
});

it('checks Feishu and DingTalk signed messages for workbench and review member test pushes', async t => {
  const {call,project,password} = await fixture(t);
  const host = 'review.example.test';
  const base = '/api/projects/' + project;
  const member = await call('POST',base + '/members',{username:'reviewer',displayName:'财务',role:'pm',password});
  assert.equal(member.statusCode,201,member.body);
  const login = await call('POST',base + '/review-login',{username:'reviewer',password},'',host);
  assert.equal(login.statusCode,200,login.body);
  const cookie = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find(c => c.startsWith('suria_v2_member='))!.split(';')[0];
  const key = 'synthetic-signature';
  const feishu = 'https://feishu.example.test/open-apis/bot/v2/hook/fixture';
  let receipt: Record<string,unknown> = {code:0,msg:'success'};
  const transport = t.mock.method(outbound,'fetch',async () => Response.json(receipt));
  const personalPath = '/api/notifications/push-channel/test';
  const personal = await call('POST',personalPath,{channelType:'feishu',endpoint:feishu,secret:key});
  assert.equal(personal.statusCode,200,personal.body);
  assert.equal(personal.json().ok,true);
  const [url,init] = transport.mock.calls[0]!.arguments;
  assert.equal(url,feishu);
  assert.equal(init?.method,'POST');
  const body = JSON.parse(String(init.body));
  assert.equal(body.msg_type,'text');
  assert.match(body.content.text,/工作台推送通道测试成功/);
  assert.match(body.timestamp,/^\d{10}$/);
  assert.equal(body.sign,createHmac('sha256',body.timestamp + '\n' + key).digest('base64'));

  receipt = {errcode:0,errmsg:'ok'};
  const reviewPath = base + '/review-push-channel/test';
  const ding = 'https://ding.example.test/robot/send?access_token=fixture';
  const reviewed = await call('POST',reviewPath,{channelType:'dingtalk',endpoint:ding,secret:key},cookie,host);
  assert.equal(reviewed.statusCode,200,reviewed.body);
  assert.equal(reviewed.json().ok,true);
  const [reviewUrl,reviewInit] = transport.mock.calls[1]!.arguments;
  const destination = new URL(reviewUrl);
  assert.equal(destination.origin + destination.pathname,'https://ding.example.test/robot/send');
  assert.equal(destination.searchParams.get('access_token'),'fixture');
  const timestamp = destination.searchParams.get('timestamp');
  assert.match(timestamp!,/^\d{13}$/);
  assert.equal(destination.searchParams.get('sign'),createHmac('sha256',key).update(timestamp + '\n' + key).digest('base64'));
  assert.equal(reviewInit?.method,'POST');
  const reviewBody = JSON.parse(String(reviewInit.body));
  assert.equal(reviewBody.msgtype,'markdown');
  assert.match(reviewBody.markdown.text,/退款核对/);

  receipt = {code:19021,msg:'invalid signature'};
  const denied = await call('POST',personalPath);
  assert.equal(denied.statusCode,400,denied.body);
  assert.equal(denied.json().ok,false);
  receipt = {errcode:310000,errmsg:'keywords missing'};
  const rejected = await call('POST',reviewPath,{},cookie,host);
  assert.equal(rejected.statusCode,400,rejected.body);
  assert.equal(rejected.json().ok,false);
  transport.mock.mockImplementation(async () => new Response('invalid JSON'));
  assert.equal((await call('POST',reviewPath,{},cookie,host)).statusCode,400);
  transport.mock.mockImplementation(async () => Response.json({errcode:0},{status:503}));
  assert.equal((await call('POST',reviewPath,{},cookie,host)).statusCode,400);
  assert.equal(transport.mock.callCount(),6);
});

it('requires the provider-specific success receipt and accepts an empty generic webhook response', async t => {
  for (const [channelType, field, success] of [
    ['feishu','StatusCode',0], ['wecom','errcode',0], ['serverchan','code',0],
    ['pushplus','code',200], ['bark','code',200]
  ] as const) {
    const config = { channelType, enabled:true, endpoint:'https://delivery.example.test/fixture' };
    const message = {title:'通知',body:'检查收据'};
    const transport = t.mock.method(outbound,'fetch',async () => Response.json({[field]:success}));
    assert.equal((await sendPushMessage(config,message)).ok,true,channelType);
    transport.mock.mockImplementation(async () => Response.json({[field]:40001}));
    assert.equal((await sendPushMessage(config,message)).ok,false,channelType);
    transport.mock.mockImplementation(async () => Response.json({}));
    assert.equal((await sendPushMessage(config,message)).ok,false,channelType);
    transport.mock.mockImplementation(async () => Response.json({[field]:String(success)}));
    assert.equal((await sendPushMessage(config,message)).ok,false,channelType);
    transport.mock.mockImplementation(async () => new Response('invalid receipt'));
    assert.equal((await sendPushMessage(config,message)).ok,false,channelType);
    transport.mock.restore();
  }
  t.mock.method(outbound,'fetch',async () => new Response(null,{status:204}));
  const generic = await sendPushMessage({channelType:'webhook',enabled:true,endpoint:'https://delivery.example.test/fixture'},{title:'通知',body:'接收'});
  assert.equal(generic.ok,true);
});

function verifyS3Request(url: URL, init: RequestInit, bytes: Buffer) {
  const headers = new Headers(init.headers);
  const stamp = headers.get('x-amz-date')!;
  assert.match(stamp,/^\d{8}T\d{6}Z$/);
  const date = stamp.slice(0,8);
  const scope = [date,'us-east-1','s3','aws4_request'];
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(headers.get('x-amz-content-sha256'),digest);
  const signed = 'host;x-amz-content-sha256;x-amz-date';
  const canonical = ['PUT',url.pathname,'','host:' + url.host,'x-amz-content-sha256:' + digest,'x-amz-date:' + stamp,'',signed,digest].join('\n');
  const input = ['AWS4-HMAC-SHA256',stamp,scope.join('/'),createHash('sha256').update(canonical).digest('hex')].join('\n');
  let key = Buffer.from('AWS4fixture-secret');
  for (const part of scope) key = createHmac('sha256',key).update(part).digest();
  const signature = createHmac('sha256',key).update(input).digest('hex');
  assert.equal(headers.get('authorization'),'AWS4-HMAC-SHA256 Credential=fixture-key/' + scope.join('/') + ', SignedHeaders=' + signed + ', Signature=' + signature);
}

for (const provider of ['webdav','s3'] as const) {
  it('uploads a probe and readable application SQLite snapshot over the ' + provider + ' contract',async t => {
    const {call,project} = await fixture(t);
    const root = mkdtempSync(join(tmpdir(),'delivery-contract-'));
    t.after(() => rmSync(root,{recursive:true,force:true}));
    const transport = t.mock.method(outbound,'fetch',async () => new Response(null,{status:201}));
    const config = provider === 's3'
      ? {endpoint:'https://s3.example.test',bucket:'refunds',prefix:'nightly',region:'us-east-1',accessKeyId:'fixture-key',secretAccessKey:'fixture-secret'}
      : {webdavUrl:'https://dav.example.test/backups/',username:'fixture',password:'dav-secret'};
    const api = '/api/system/offsite-backup';
    const saved = await call('PUT',api,{provider,...config});
    assert.equal(saved.statusCode,200,saved.body);
    const probe = await call('POST',api + '/test');
    assert.equal(probe.json().ok,true,probe.body);
    const upload = await call('POST',api + '/run');
    assert.equal(upload.json().ok,true,upload.body);
    assert.match(upload.json().filename,/^persim-pm-offsite-.*\.tar\.gz$/);
    assert.equal(transport.mock.callCount(),2);
    for (const [i,request] of transport.mock.calls.entries()) {
      const [target,init,policy] = request.arguments;
      const url = new URL(target);
      const file = i === 0 ? '.persim-probe.txt' : upload.json().filename;
      const base = provider === 's3' ? 'https://s3.example.test/refunds/nightly/' : 'https://dav.example.test/backups/';
      assert.equal(url.href,base + file);
      assert.equal(policy?.httpsOnly,true);
      assert.equal(init?.method,'PUT');
      const headers = new Headers(init.headers);
      assert.equal(headers.get('content-type'),'application/octet-stream');
      assert.ok(init.body instanceof Uint8Array);
      const bytes = Buffer.from(init.body);
      if (provider === 's3') verifyS3Request(url,init,bytes);
      else assert.equal(headers.get('authorization'),'Basic ' + Buffer.from('fixture:dav-secret').toString('base64'));
      if (i === 0) {
        assert.match(bytes.toString(),/^persim-pm-probe:/);
        continue;
      }
      assert.equal(bytes.length,upload.json().sizeBytes);
      const extractDir = join(root,`extracted-${i}`);
      const extracted = extractAndVerifyRecoveryArchive(bytes,extractDir);
      const restored = new DatabaseSync(extracted.sqlitePath,{readOnly:true});
      try {
        assert.equal(restored.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');
        assert.equal(restored.prepare('SELECT name FROM projects WHERE id=?').get(project)?.name,'退款核对');
      } finally { restored.close(); }
    }
  });
}
