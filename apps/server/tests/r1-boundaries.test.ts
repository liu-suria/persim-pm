import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('reads only regular files through verified directory components', async t => {
  const {readRootFile} = await import('../src/utils/safe-file.js');
  const root = mkdtempSync(join(tmpdir(),'read-fixture-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'actual')); writeFileSync(join(root,'actual','note'),'fixture');
  symlinkSync('actual',join(root,'alias'));
  assert.equal(readRootFile(root,'actual/note')?.toString(),'fixture');
  assert.throws(()=>readRootFile(root,'alias/note'));
});

it('temporary attachment access follows the recorded owner', async () => {
  const { mayAccessAttachment } = await import('../src/modules/work-orders/attachments-and-polish.js');
  assert.equal(mayAccessAttachment({uploaded_by:'u',work_order_id:null},'u'),true);
  assert.equal(mayAccessAttachment({uploaded_by:'u',work_order_id:null},'v'),false);
  assert.equal(mayAccessAttachment({uploaded_by:null,work_order_id:null},'v'),false);
  assert.equal(mayAccessAttachment({uploaded_by:null,work_order_id:'w'},'v'),true);
});

it('pins the approved address while retaining the TLS hostname', async () => {
  const {outboundTarget} = await import('../src/utils/outbound.js');
  const target = await outboundTarget('https://fixture.example/path',{addresses:['8.8.8.8']});
  assert.equal(target.address,'8.8.8.8');
  assert.equal(target.url.hostname,'fixture.example');
  await assert.rejects(outboundTarget('https://fixture.example/path',{addresses:['127.0.0.1']}));
});

it('returns a masked personal channel while edits and delivery retain its credentials', async t => {
  const {openDatabase}=await import('../src/db/connection.js');
  const {initSchema}=await import('../src/db/schema.js');
  const {savePersonalPushConfig, getPersonalPushConfig, sendPushMessage}=await import('../src/modules/notifications/push-channels.js');
  const {outbound}=await import('../src/utils/outbound.js');
  const db=openDatabase(':memory:');
  try {
    initSchema(db);
    const endpoint='https://fixture.invalid/channel-key';
    const saved=savePersonalPushConfig(db,null,'user:fixture',{channelType:'webhook',enabled:true,endpoint,secret:'fixture-signature'});
    assert.equal(saved.endpoint,'https://fixture.invalid/***');
    assert.equal(saved.secret,'****');
    const result=savePersonalPushConfig(db,null,'user:fixture',{...saved});
    const transport=t.mock.method(outbound,'fetch', async()=>new Response(''));
    await sendPushMessage(result,{title:'t',body:'b'});
    assert.equal(transport.mock.calls[0].arguments[0],endpoint);
    assert.equal(getPersonalPushConfig(db,null,'user:fixture').endpoint,saved.endpoint);
    const raw=JSON.parse(String(db.prepare("SELECT value FROM system_settings WHERE key='push_channel:user:fixture'").get()?.value));
    assert.equal(raw.secret,'fixture-signature');
  } finally { db.close(); }
});

it('connects to the pinned model with the original Host and rejects a redirect', async t => {
  const {outbound}=await import('../src/utils/outbound.js');
  const {createServer}=await import('node:http');
  const hosts: string[]=[];
  const server=createServer((req,res)=>{
    hosts.push(req.headers.host!);
    if (req.url==='/redirect') res.writeHead(302,{location:'/unused'});
    res.end('ok');
  });
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address();
  assert.ok(address && typeof address === 'object');
  const origin='http://model.invalid:'+address.port;
  const before=process.env.SURIA_V2_MODEL_TARGETS;
  process.env.SURIA_V2_MODEL_TARGETS=JSON.stringify({[origin]:'127.0.0.1'});
  try {
    assert.equal(await (await outbound.fetch(origin+'/health',{}, {model:true})).text(),'ok');
    await assert.rejects(outbound.fetch(origin+'/redirect',{}, {model:true}),/重定向/);
    assert.deepEqual(hosts,[new URL(origin).host,new URL(origin).host]);
  } finally {
    if (before===undefined) delete process.env.SURIA_V2_MODEL_TARGETS; else process.env.SURIA_V2_MODEL_TARGETS=before;
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});
