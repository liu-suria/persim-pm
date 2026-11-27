import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { cleanExpiredAttachments, removeDeletedAttachmentFiles } from '../src/modules/work-orders/attachment-files.js';

describe('server review round one', () => {
  let app: FastifyInstance, dir: string, project: string, req: string, pg: string, admin: string;
  const base = () => '/api/projects/' + project;
  const release = () => base() + '/snapshots';
  const all = () => '/api/requirements/' + req + '/confirm-all';
  const assets = () => join(dir, 'assets', 'fixture');
  const pageDir = (id = pg) => join(assets(), 'pages', id);
  const request = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { cookie: admin }, payload });
  const ok = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => {
    const res = await request(method, url, payload);
    assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.body);
    return res.json();
  };
  const page = async (title: string) => (await ok('POST', '/api/requirements/' + req + '/pages', { title, entryFile: 'index.html' })).id as string;
  const order = async (fields = {}) => (await ok('POST', base() + '/work-orders', { title: 'order', ...fields })).workOrder.id as string;
  const write = (path: string, bytes: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); };
  const open = () => createApp({ dbPath: join(dir, 'test.sqlite'), seedDemo: false, requireAuth: true });
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-r1-'));
    app = await open();
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'admin', password: 'Only-A-Fixture-2026' } });
    assert.equal(setup.statusCode, 201, setup.body);
    admin = [setup.headers['set-cookie']].flat().find(s => s?.startsWith('suria_v2_session='))!.split(';')[0];
    project = (await ok('POST', '/api/projects', { name: 'fixture', slug: 'fixture' })).id;
    req = (await ok('POST', base() + '/requirements', { title: 'Requirement' })).id;
    pg = await page('Main');
  });
  afterEach(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

  it('R1 stale clients get the refresh contract and the echoed preview confirms atomically', async () => {
    await ok('PUT', '/api/drafts/requirement_prd/' + req, { content: 'text', expectedRevision: null });
    for (const payload of [{ expectedRevisions: {} }, { checklist: { [req]: 'old' } }]) {
      const res = await request('POST', all(), payload);
      assert.equal(res.statusCode, 409);
      assert.deepEqual(res.json(), { code: 'stale_client', error: '页面已更新，请刷新后重新定稿' });
    }
    assert.equal(app.db.prepare('SELECT count(*) n FROM milestones').get()!.n, 0);
    const result = await ok('POST', all(), await ok('GET', all() + '/preview'));
    assert.deepEqual([result.confirmedCount, result.skippedCount], [1, 1]);
  });

  it('R2 purge only records directories and freeze rejects a dependency owned by a retired page', async () => {
    write(join(pageDir(), 'index.html'), '<main>Main</main>');
    const consumer = await page('Consumer');
    write(join(pageDir(consumer), 'index.html'), '<link rel="stylesheet" href="../'+pg+'/style.css">');
    write(join(pageDir(), 'style.css'), 'body{background:url(pic.png)}');
    write(join(pageDir(), 'pic.png'), 'fixture');
    confirmReleaseFixture(app, project);
    const active = (await ok('POST',release(),{activate:true})).snapshot.id;
    await ok('DELETE', '/api/pages/' + pg);
    await ok('DELETE', '/api/pages/' + pg + '/purge');
    assert.equal(readFileSync(join(pageDir(), 'pic.png'),'utf8'),'fixture');
    const fail = await request('POST',release(),{activate:true});
    assert.equal(fail.statusCode,409,fail.body);
    assert.match(fail.json().error,/资源所属页面已删除/);
    assert.ok(fail.json().error.includes('pages/'+pg+'/'));
    assert.equal(app.db.prepare("SELECT id FROM review_snapshots WHERE status='active'").get()!.id,active);
    assert.ok((await ok('GET','/api/system/manual-cleanup')).items.some((i:{relativePath:string}) => i.relativePath==='fixture/pages/'+pg));
    // An old candidate may already contain a pinned orphan that the formal site cannot serve.
    write(join(pageDir(consumer),'index.html'),'<main>moved</main>');
    confirmReleaseFixture(app, project);
    const candidate = (await ok('POST',release(),{})).snapshot.id;
    app.db.prepare(`INSERT INTO review_snapshot_files(snapshot_id,path,hash)
      SELECT ?, 'assets/pages/' || ? || '/legacy.css', hash FROM review_snapshot_files WHERE snapshot_id=? LIMIT 1`)
      .run(candidate,pg,candidate);
    const activation = await request('POST',release()+'/'+candidate+'/activate',{});
    assert.equal(activation.statusCode,409);
    assert.ok(activation.body.includes('legacy.css'));
  });

  it('R2 a logo-only page directory survives a requirement purge and subsequent restart', async () => {
    const file = join(pageDir(),'brand.svg');
    write(file,'<svg/>');
    const logo = '/project-assets/fixture/pages/'+pg+'/brand.svg';
    app.db.prepare('UPDATE projects SET logo_url=? WHERE id=?').run(logo,project);
    await ok('DELETE','/api/requirements/'+req);
    await ok('DELETE','/api/requirements/'+req+'/purge');
    await app.close(); app = await open();
    assert.equal(app.db.prepare('SELECT logo_url FROM projects WHERE id=?').get(project)!.logo_url,logo);
    assert.equal(readFileSync(file,'utf8'),'<svg/>');
    assert.ok((await ok('GET','/api/system/manual-cleanup')).items.some((item:{sourceId:string})=>item.sourceId===pg));
  });

  it('R2 project purge keeps public files, private attachments and unreferenced directories on disk', async () => {
    const path = 'fixture/work-order-attachments/keep.txt';
    write(join(pageDir(),'unreferenced'),'original');
    const file = join(dir,'assets-private',path);
    write(file,'attachment');
    app.db.prepare(`INSERT INTO work_order_attachments(id,project_id,file_name,mime_type,storage_path,created_at,uploaded_by)
      VALUES('a',?,'a','text/plain',?,'t','known')`).run(project,path);
    await ok('DELETE',base());
    await ok('DELETE',base()+'/purge');
    removeDeletedAttachmentFiles(app.db,join(dir,'assets'));
    assert.equal(readFileSync(join(pageDir(),'unreferenced'),'utf8'),'original');
    assert.equal(readFileSync(file,'utf8'),'attachment');
    const records=(await ok('GET','/api/system/manual-cleanup')).items;
    assert.deepEqual(records.filter((i:{kind:string})=>i.kind==='purge').map((i:{root:string})=>i.root).sort(),['assets','assets-private']);
    assert.ok(records.every((i:{reason:string;recordedAt:string})=>i.reason && Date.parse(i.recordedAt)));
  });

  it('R3 unknown-owner attachments reject every claimant and remain on the manual inventory after expiry', async () => {
    const db = app.db, path = 'fixture/work-order-attachments/shared.txt';
    const add = db.prepare(`INSERT INTO work_order_attachments(id,project_id,file_name,mime_type,storage_path,created_at,legacy_claim_until)
      VALUES(?,?,'shared.txt','text/plain',?,'2001-01-01',1)`);
    add.run('legacy',project,path);
    write(join(dir,'assets-private',path),'original');
    await ok('POST','/api/workbench-users',{username:'colleague',password:'Only-A-Fixture-2026',role:'pm',projectIds:[project]});
    const signed = await app.inject({ method:'POST',url:'/api/auth/login',payload:{username:'colleague',password:'Only-A-Fixture-2026'} });
    const colleague = [signed.headers['set-cookie']].flat().find(s=>s?.startsWith('suria_v2_session='))!.split(';')[0];
    for (const cookie of [admin,colleague]) {
      const res = await app.inject({ method:'POST',url:base()+'/work-orders',headers:{cookie},payload:{title:'attempt',attachmentIds:['legacy']} });
      assert.equal(res.statusCode,409);
      assert.match(res.json().error,/请重新上传该附件/);
    }
    cleanExpiredAttachments(db,join(dir,'assets'),Date.now()+90*86400000);
    assert.equal(db.prepare("SELECT work_order_id FROM work_order_attachments WHERE id='legacy'").get()!.work_order_id,null);
    assert.equal(readFileSync(join(dir,'assets-private',path),'utf8'),'original');
    const items = (await ok('GET','/api/system/manual-cleanup')).items;
    assert.deepEqual(items.filter((i:{sourceId:string})=>i.sourceId==='legacy').map((i:{root:string})=>i.root).sort(),['assets','assets-private']);
  });

  it('R4 sub-screen, image, script and shared CSS edits invalidate acceptance and full finalization', async () => {
    const id = await order({ pageId: pg, requirementId: req });
    const url = '/api/work-orders/' + id;
    await ok('POST', url + '/stage-action', { action: 'confirm_scope' });
    await ok('POST', url + '/stage-action', { action: 'submit_review' });
    write(join(pageDir(),'index.html'), '<link rel="stylesheet" href="../../shared.css">');
    write(join(pageDir(),'entries.json'), JSON.stringify([{ file:'second.html' }]));
    const paths = [join(pageDir(),'second.html'), join(pageDir(),'image.png'), join(pageDir(),'app.js'), join(assets(),'shared.css')];
    paths.forEach(path => write(path,'one'));
    const checklist = () => ok('GET', all() + '/preview');
    const first = await ok('POST', all(), await checklist());
    assert.equal(first.confirmedCount, 1);
    for (const path of paths) {
      const preview = await checklist();
      const scope = await ok('GET',url + '/acceptance-scope');
      assert.equal(scope.targets[0].action,'reuse');
      write(path, 'two');
      const stale = await request('POST', all(), preview);
      assert.equal(stale.statusCode,409);
      assert.deepEqual(stale.json().changes.map((c: {item:{entityId:string}}) => c.item.entityId), [pg]);
      assert.equal((await request('POST', url + '/accept', { revision: scope.revision })).statusCode,409);
      assert.equal((await ok('POST', all(), await checklist())).confirmedCount,1);
    }
    const current = await ok('GET',url + '/acceptance-scope');
    const accepted = await ok('POST',url + '/accept',{ revision:current.revision });
    assert.equal(accepted.confirmedMilestonesCount,0);
    assert.equal(accepted.workOrder.pipeline.acceptanceReceipt[0].resultVersion,5);
  });

  it('R4 literal fetch and XHR plus shared data invalidate both previews; computed paths warn', async () => {
    const id = await order({pageId:pg,requirementId:req});
    const url = '/api/work-orders/'+id;
    await ok('POST',url+'/stage-action',{action:'confirm_scope'});
    await ok('POST',url+'/stage-action',{action:'submit_review'});
    const read = () => ok('GET',all()+'/preview');
    const scope = () => ok('GET',url+'/acceptance-scope');
    write(join(pageDir(),'index.html'),'<script src="js/app.js"></script>');
    write(join(pageDir(),'js/app.js'),"fetch('../../config/quote.json'); const xhr=new XMLHttpRequest(); xhr.open('GET','/project-assets/fixture/catalog/rate.csv');");
    const files = ['config/quote.json','catalog/rate.csv','data/unused.json','shared/data/nested/table.csv'];
    for (const path of files) write(join(assets(),path),'one');
    for (const path of files) {
      const before = await read(), orderBefore = await scope();
      assert.equal(orderBefore.targets[0].resourceWarning,undefined);
      write(join(assets(),path),'two');
      assert.equal((await request('POST',all(),before)).statusCode,409,path);
      assert.equal((await request('POST',url+'/accept',{revision:orderBefore.revision})).statusCode,409,path);
    }
    write(join(pageDir(),'js/app.js'),"const xhr=new XMLHttpRequest(); xhr.open('GET','../../config/'+name); fetch(path);");
    const preview = await read(), message = '含动态加载的资源，无法自动核对';
    assert.equal(preview.checklist.find((i:{entityId:string})=>i.entityId===pg).resourceWarning,message);
    assert.equal((await scope()).targets[0].resourceWarning,message);
    assert.equal((await ok('POST',all(),preview)).confirmedCount,1);
  });

  it('R5 verdicts bind the observed snapshot and keep revised feedback in history', async () => {
    const url = base() + '/verdicts';
    write(join(pageDir(), 'index.html'), '<main>Main</main>');
    const payload = { targetType:'page', targetId:pg, verdict:'changes_requested', note:'one' };
    assert.equal((await request('POST',url,payload)).statusCode,409);
    await ok('POST',url,{...payload,snapshotId:'none'});
    confirmReleaseFixture(app, project);
    const snapshotId = (await ok('POST',release(),{activate:true})).snapshot.id;
    assert.equal((await request('POST',url,{...payload,snapshotId:'none'})).statusCode,409);
    const first = await ok('POST',url,{...payload,snapshotId});
    const second = await ok('POST',url,{...payload,snapshotId,note:'two'});
    assert.notEqual(first.verdict.id,second.verdict.id);
    assert.equal((await ok('POST',url,{...payload,snapshotId,note:'two'})).verdict.id,second.verdict.id);
    assert.deepEqual((await ok('GET',url)).verdicts.map((v:{note:string})=>v.note),['two']);
    assert.deepEqual((await ok('GET',url+'?history=1&snapshotId='+snapshotId)).verdicts.map((v:{note:string})=>v.note).sort(),['one','two']);
  });

  it('R6 same-name legacy verdicts stay independent alongside stable accounts and can be handled individually', async () => {
    const add = app.db.prepare(`INSERT INTO review_verdicts(id,project_id,target_type,target_id,verdict,note,author_name,author_role,created_at,reviewer_id)
      VALUES(?,?,'page',?,'changes_requested',?,'Same name',?,'2026',?)`);
    for (const [id,role,identity] of [['old','pm',null],['new','pm',null],['qa','qa',null],['stable','pm','user:account']]) {
      add.run(id,project,pg,id,role,identity);
    }
    app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_27_legacy_verdict_history'");
    runSchemaMigrations(app.db);
    runSchemaMigrations(app.db);
    const url = base()+'/verdicts';
    const current = (await ok('GET',url)).verdicts;
    assert.deepEqual(current.map((v:{id:string})=>v.id).sort(),['new','old','qa','stable']);
    assert.ok(current.find((v:{id:string})=>v.id==='new').legacyIdentity);
    assert.equal(current.find((v:{id:string})=>v.id==='stable').legacyIdentity,false);
    const history = (await ok('GET',url+'?history=1')).verdicts;
    assert.equal(history.length,4);
    assert.equal(history.find((v:{id:string})=>v.id==='old').handlingStatus,'unhandled');
    assert.equal((await ok('GET','/api/todos')).items.some((v:{id:string})=>v.id==='old'),false);
    assert.equal(current.find((v:{id:string})=>v.id==='old').identityLabel,'身份待核对');
    assert.equal((await ok('POST',url+'/old/handle',{})).verdict.handlingStatus,'handled');
    assert.equal((await ok('GET',url)).verdicts.find((v:{id:string})=>v.id==='new').handlingStatus,'unhandled');
    assert.ok((await ok('POST',url+'/new/to-work-order',{})).verdict.workOrderId);
  });

  it('R6 restores former superseded statuses from processing evidence without merging legacy identities', async () => {
    const db=app.db;
    db.exec('PRAGMA ignore_check_constraints=ON');
    const add=db.prepare(`INSERT INTO review_verdicts(id,project_id,target_type,target_id,verdict,author_name,author_role,created_at,handling_status)
      VALUES(?,?,'page',?,'approved','Alex','pm','2026',?)`);
    for(const [id,status] of [['unknown','superseded'],['ack','superseded'],['linked','superseded'],['untouched','handled']]) add.run(id,project,pg,status);
    db.exec('PRAGMA ignore_check_constraints=OFF');
    for(const [id,action] of [['ack','handled'],['linked','converted']]) {
      db.prepare("INSERT INTO audit_logs(id,project_id,actor,action,entity_type,entity_id,payload_json,created_at) VALUES(?,?,'PM',?,'review_verdict',?,'{}','t')")
        .run('audit-'+id,project,'review_verdict.'+action,id);
    }
    db.exec("DELETE FROM schema_migrations WHERE version IN ('202611_v2_27_legacy_verdict_history','202611_v2_31_restore_legacy_verdict_status')");
    runSchemaMigrations(db); runSchemaMigrations(db);
    const rows=(await ok('GET',base()+'/verdicts')).verdicts;
    assert.deepEqual(Object.fromEntries(rows.map((v:{id:string;handlingStatus:string})=>[v.id,v.handlingStatus])),
      {unknown:'unhandled',ack:'handled',linked:'converted',untouched:'handled'});
    assert.ok(rows.every((v:{legacyIdentity:boolean;identityLabel:string})=>v.legacyIdentity && v.identityLabel==='身份待核对'));
  });

  it('R7 candidate notes become public exactly once after successful activation', async () => {
    write(join(pageDir(), 'index.html'), '<main>Main</main>');
    const notes = 'Visible only after activation';
    confirmReleaseFixture(app, project);
    const draft = (await ok('POST',release(),{ activate:false,publishChangelog:{notes,notifyMembers:true} })).snapshot.id;
    const counts = () => ['review_release_drafts','project_release_logs','notifications'].map(table=>
      Number(app.db.prepare('SELECT count(*) n FROM '+table).get()!.n));
    const before = counts();
    assert.equal(before[0],1);
    assert.equal(before[1],0);
    assert.ok(!JSON.stringify(await ok('GET',base()+'/review-data')).includes(notes));
    const manual = await request('POST',base()+'/release-notify',{ title:'Too early', entityType:'release', entityId:draft });
    assert.equal(manual.statusCode,409);
    const activate = release()+'/'+draft+'/activate';
    app.db.exec("CREATE TRIGGER block_notice BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT,'fixture'); END");
    assert.equal((await request('POST',activate,{})).statusCode,500);
    assert.deepEqual(counts(),before);
    assert.equal(app.db.prepare('SELECT status FROM review_snapshots WHERE id=?').get(draft)!.status,'candidate');
    app.db.exec('DROP TRIGGER block_notice');
    await ok('POST',activate,{});
    await ok('POST',activate,{});
    assert.deepEqual(counts(),[0,1,before[2]+1]);
    assert.ok(JSON.stringify(await ok('GET',base()+'/review-data')).includes(notes));
  });

  it('R8 assignee notifications prefer stable IDs and audit ambiguous display names without delivery', async () => {
    const member = async (username:string,displayName:string) => (await ok('POST',base()+'/members',
      { scopeType: 'project', username, displayName, password: 'Only-A-Fixture-2026', role: 'pm' })).member.id;
    const first = await member('primary','shared');
    await member('secondary','shared');
    await member('third','primary');
    const reopen = async (id:string) => {
      app.db.prepare("UPDATE work_orders SET status='closed' WHERE id=?").run(id);
      await ok('POST','/api/work-orders/'+id+'/reopen',{ reason:'again' });
      return app.db.prepare("SELECT target_member_ids_json FROM notifications WHERE type='work_order.reopened' AND target_id=?").all(id);
    };
    const ambiguous = await order({assignee:'shared'});
    assert.deepEqual(await reopen(ambiguous),[]);
    assert.match(String(app.db.prepare("SELECT payload_json FROM audit_logs WHERE action='work_order.notification_skipped' AND entity_id=?").get(ambiguous)!.payload_json),/ambiguous_assignee/);
    const exact = await order({assignee:'primary'});
    app.db.prepare("UPDATE project_members SET username='renamed' WHERE id=?").run(first);
    await member('primary','other');
    const notices = await reopen(exact);
    assert.deepEqual(notices.map(n=>JSON.parse(String(n.target_member_ids_json))),[[first]]);
  });

  it('R10 restart records orphan packages without deleting bytes and operator resolution only records a decision', async t => {
    const root = join(dir,'assets');
    const crypto = await import('node:crypto');
    const dbFile = String(app.db.prepare('PRAGMA database_list').get()!.file);
    const scope = crypto.createHash('sha256').update(dbFile).digest('hex').slice(0,20);
    const folder = join(root,'.suria-page-transactions',scope,'previous','orphan-package');
    write(join(folder,'old.html'),'old');
    const oldQueue = app.db.prepare("INSERT INTO pending_asset_purges(slug,page_id) VALUES('abandoned','')");
    oldQueue.run();
    app.db.exec("DELETE FROM schema_migrations WHERE version='202611_v2_30_manual_cleanup'");
    write(join(root,'abandoned','only-copy'),'keep');
    await app.close();
    const deletion = () => { throw Object.assign(new Error('read-only fixture'),{code:'EROFS'}); };
    const hooks = [t.mock.method(fs,'rmSync',deletion),t.mock.method(fs,'rmdirSync',deletion),t.mock.method(fs,'unlinkSync',deletion)];
    syncBuiltinESMExports();
    try {
      app = await open();
      await app.ready();
      assert.ok(hooks.every(h => h.mock.callCount() === 0));
    } finally {
      hooks.forEach(h=>h.mock.restore()); syncBuiltinESMExports();
    }
    const url = '/api/system/manual-cleanup';
    const list = await ok('GET',url);
    const row = list.items.find((i:{kind:string})=>i.kind==='previous_package');
    assert.ok(row && row.reason && row.recordedAt);
    assert.ok(list.items.some((i:{relativePath:string})=>i.relativePath==='abandoned'));
    assert.equal((await app.inject({method:'GET',url})).statusCode,401);
    await ok('POST','/api/workbench-users',{username:'reader',role:'pm',password:'Only-A-Fixture-2026',projectIds:[project]});
    const session = await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'reader',password:'Only-A-Fixture-2026'}});
    const cookie = [session.headers['set-cookie']].flat().find(s=>s?.startsWith('suria_v2_session='))!.split(';')[0];
    assert.equal((await app.inject({method:'GET',url,headers:{cookie}})).statusCode,403);
    assert.equal((await app.inject({method:'POST',url:url+'/'+row.id+'/resolve',headers:{cookie},payload:{disposition:'cleaned',note:'denied'}})).statusCode,403);
    const firstPage = await ok('GET',url+'?limit=1');
    assert.equal(firstPage.items.length,1);
    assert.ok((await ok('GET',url+'?after='+firstPage.nextAfter)).items.every((i:{id:number})=>i.id>firstPage.nextAfter));
    const result = await ok('POST',url+'/'+row.id+'/resolve',{disposition:'retained',note:'still needed'});
    assert.equal(result.ok,true);
    await app.close(); app = await open();
    assert.ok(!(await ok('GET',url)).items.some((i:{id:number})=>i.id===row.id));
    assert.equal((await ok('GET',url+'?status=resolved')).items[0].note,'still needed');
    assert.equal(readFileSync(join(folder,'old.html'),'utf8'),'old');
    assert.equal(readFileSync(join(root,'abandoned','only-copy'),'utf8'),'keep');
  });
});
