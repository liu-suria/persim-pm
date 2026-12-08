import { strict as assert } from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runRestoreDrill, runSqliteMaintenance } from '../src/db/maintenance.js';
import { createApp } from '../src/app.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { writePageStaticAsset } from '../src/utils/project-assets.js';
import { writeLegacyBundle } from './fixtures/legacy-bundle.js';

test('page package writes reuse content across names, preserve nested URLs and isolate draft, release and recovery copies', async () => {
  const dir = mkdtempSync(join(tmpdir(),'persim-cas-flow-'));
  const app = await createApp({dbPath:join(dir,'test.sqlite'), requireAuth:false, seedDemo:false});
  const slug = 'cas-contract';
  const root = join(dir,'assets',slug);
  async function post(path: string, payload: Record<string,unknown>) {
    const res = await app.inject({method:'POST',url:path,payload});
    assert.ok(res.statusCode < 300, path + ' ' + res.body);
    return res.json();
  }
  try {
    const project = (await post('/api/projects',{name:'CAS test',slug})).id;
    const base = '/api/projects/' + project;
    // Multi-file bundles belong to older projects; they are written through the file kernel.
    app.db.prepare("UPDATE projects SET prototype_mode='legacy' WHERE id=?").run(project);
    const req = (await post(base + '/requirements',{title:'功能范围'})).id;
    // Older versions left page static files in the private content pool too; seed them the same way.
    const save = async (pageId: string, input: Parameters<typeof writeLegacyBundle>[3]) => {
      writeLegacyBundle(app.db, join(dir,'assets'), {projectId:project,pageId}, input);
      for (const [file, value] of Object.entries(input.assets ?? {})) {
        const bytes = typeof value === 'string' ? value : Buffer.from(value.data, 'base64');
        writePageStaticAsset(root, join(root,'pages',pageId,file), bytes, true);
      }
    };
    const svg='<svg xmlns="http://www.w3.org/2000/svg"><g id="logo"/></svg>';
    const image=Buffer.from([137,80,78,71,13,10,26,10,0,255]);
    const hash=(s:string | Buffer)=>createHash('sha256').update(s).digest('hex');
    async function make(code:string, filename:string) {
      const css = '@import "./theme.css"; .logo{background:url("../media/'+filename+'?rev=2#logo")}';
      const content = '<html><head><link rel="stylesheet" href="styles/view.css?theme=app"></head><body>'+code+'</body></html>';
      const assets = {'media/banner.png':{encoding:'base64',data:image.toString('base64')},'styles/view.css':css,'styles/theme.css':'body { color: blue }',['media/'+filename]:svg};
      const id = String((await post('/api/requirements/'+req+'/pages',{code,title:code,entryFile:'index.html'})).id);
      await save(id,{content,assets});
      return {id,content,css,assets};
    }
    const a=await make('A','first.svg'), b=await make('B','second.svg');
    const pool=join(root,'blobs','.cas');
    assert.deepEqual(readdirSync(pool).filter(name=>name !== 'format').sort(),[hash(image),hash(svg),hash(a.css),hash(b.css),hash('body { color: blue }')].sort());
    const local=(id:string,file:string)=>join(root,'pages',id,file);
    assert.deepEqual(readFileSync(local(a.id,'media/banner.png')),image);
    assert.equal(readFileSync(local(a.id,'styles/view.css'),'utf8'),a.css);
    assert.equal(readFileSync(local(a.id,'index.html'),'utf8'),a.content);
    const publicPrefix='/project-assets/'+slug+'/';
    assert.equal((await app.inject({url:publicPrefix+'blobs/.cas/'+hash(svg)})).statusCode,404);
    const shared = join(root,'shared');
    const mutable = 'module-0123456789abcdef.js';
    const url = publicPrefix+'shared/'+mutable;
    const fixedTime = new Date('2024-02-01T12:00:00Z');
    writeFileSync(join(shared,mutable),'aa');
    utimesSync(join(shared,mutable),fixedTime,fixedTime);
    const old = await app.inject({url});
    assert.equal(old.headers['cache-control'],'private, no-cache');
    writeFileSync(join(shared,mutable),'bb');
    utimesSync(join(shared,mutable),fixedTime,fixedTime);
    const fresh = await app.inject({url,headers:{'if-none-match':String(old.headers.etag)}});
    assert.equal(fresh.statusCode,200);
    assert.equal(fresh.body,'bb');
    assert.notEqual(fresh.headers.etag,old.headers.etag);
    assert.equal((await app.inject({url,headers:{'if-none-match':String(fresh.headers.etag)}})).statusCode,304);
    const immutable = 'project-assets/content/'+hash(image)+'.png';
    mkdirSync(join(root,'project-assets','content'),{recursive:true});
    writeFileSync(join(root,immutable),image);
    const verified = await app.inject({url:publicPrefix+immutable});
    assert.match(String(verified.headers['cache-control']),/immutable/);
    const runtime = (await app.inject({url:base+'/review-pages/'+a.id+'/render?source=draft&bootstrap=1'})).json();
    const assetRoot = new URL(runtime.assetRoot,'http://localhost').pathname;
    const sharedResponse = await app.inject({url:assetRoot+'shared/shared/'+mutable});
    assert.equal(sharedResponse.statusCode,200,sharedResponse.body);
    assert.equal(sharedResponse.headers['cache-control'],'private, no-cache');
    assert.equal((await app.inject({url:assetRoot+'shared/blobs/.cas/'+hash(image)})).statusCode,403);

    confirmReleaseFixture(app,project);
    const release=await post(base+'/snapshots',{versionLabel:'First',activate:true});
    const snapshotId=release.snapshot?.id ?? release.id;
    assert.ok(snapshotId);
    // The old render path marks its v1 messages only for a published snapshot, so the v2-only stage
    // follows released buttons but ignores v1 messages from drafts.
    const formal=await app.inject({url:base+'/review-pages/'+a.id+'/render'});
    assert.equal(formal.statusCode,200,formal.body);
    assert.match(formal.body,/\{release:'snapshot'\}/);
    const draftRender=await app.inject({url:base+'/review-pages/'+a.id+'/render?source=draft'});
    assert.equal(draftRender.statusCode,200,draftRender.body);
    assert.match(draftRender.body,/__SURIA_NAVIGATE__/);
    assert.doesNotMatch(draftRender.body,/release:'snapshot'/);
    const pinned=publicPrefix+'__review/'+snapshotId+'/pages/'+a.id+'/';
    assert.equal((await app.inject({url:pinned+'media/first.svg'})).body,svg);
    assert.deepEqual((await app.inject({url:pinned+'media/banner.png'})).rawPayload,image);
    // Snapshot files revalidate on every request (access is checked again) and answer 304 when unchanged.
    const cached=await app.inject({url:pinned+'media/first.svg'});
    assert.equal(cached.headers['cache-control'],'private, no-cache');
    assert.ok(cached.headers.etag);
    const revalidated=await app.inject({url:pinned+'media/first.svg',headers:{'if-none-match':String(cached.headers.etag)}});
    assert.equal(revalidated.statusCode,304);
    assert.equal(revalidated.body,'');
    assert.equal((await app.inject({url:publicPrefix+'__review/'+snapshotId+'/blobs/.cas/'+hash(svg)})).statusCode,404);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM review_snapshot_files WHERE path LIKE '%/.cas/%'").get()?.n,0);

    const draft=async()=> (await app.inject({url:'/api/drafts/page_html/'+a.id})).json();
    assert.deepEqual(readFileSync(local(a.id,'media/banner.png')),image);
    const replacement='<svg>new</svg>';
    await save(a.id,{expectedRevision:(await draft()).revision,
      content:a.content.replace('>A<','>updated<'),assets:{'media/first.svg':replacement}});
    assert.equal((await app.inject({url:pinned+'media/first.svg'})).body,svg);
    assert.equal(readFileSync(local(b.id,'media/second.svg'),'utf8'),svg);
    writeFileSync(local(b.id,'media/second.svg'),'<svg>external edit</svg>');
    assert.equal(readFileSync(join(pool,hash(svg)),'utf8'),svg);

    // A public URL can be computed at runtime, occur only in SQL, or survive solely in an old release.
    writeFileSync(join(root,'blobs','legacy.svg'),svg);
    writeFileSync(join(root,'shared','dynamic.js'), 'new Image().src = "/project-assets/cas-contract/blobs/" + ["legacy", "svg"].join(".")');
    const staging = '.write-'+randomUUID();
    writeFileSync(join(pool, staging), 'interrupted upload');
    const unowned = join(pool,'.write-unrecognized');
    writeFileSync(unowned,'retain');
    const unsafe = await post(base+'/blobs/gc',{dryRun:false});
    assert.equal(unsafe.ok,false);
    assert.ok(existsSync(unowned) && existsSync(join(pool,staging)));
    rmSync(unowned);
    const pre=await post(base+'/blobs/gc',{dryRun:true});
    assert.equal(pre.retainedPublicCount,1);
    assert.ok(pre.orphanFiles.includes('.cas/'+hash(svg)));
    assert.ok(pre.orphanFiles.includes('.cas/'+staging));
    assert.ok(existsSync(join(pool,hash(svg))));
    const link=local(a.id,'unsafe');
    symlinkSync(dir,link);
    const blocked=await post(base+'/blobs/gc',{dryRun:false});
    assert.equal(blocked.ok,false);
    assert.equal(blocked.reclaimedBytes,0);
    assert.ok(existsSync(join(pool,hash(svg))));
    rmSync(link);
    const clean=await post(base+'/blobs/gc',{dryRun:false});
    assert.ok(clean.reclaimedBytes>0);
    assert.ok(!existsSync(join(pool,staging)));
    assert.ok(existsSync(join(root,'blobs','legacy.svg')));
    assert.ok(!existsSync(join(pool,hash(svg))));
    assert.equal((await app.inject({url:pinned+'media/first.svg'})).body,svg);
    // Legacy restores are refused (atomic v2 only); the page files stay as they were.
    const restore=await app.inject({method:'POST',url:'/api/drafts/page_html/'+a.id+'/restore',payload:{expectedRevision:(await draft()).revision}});
    assert.equal(restore.statusCode,409);
    assert.equal(readFileSync(local(a.id,'media/first.svg'),'utf8'),replacement);
    assert.equal(readFileSync(local(b.id,'media/second.svg'),'utf8'),'<svg>external edit</svg>');
    const backup = runSqliteMaintenance(app.db,join(dir,'test.sqlite'),{createBackup:true});
    assert.ok(backup.backupFile);
    const dbCopy = join(dir,'backups',backup.backupFile);
    const drill = runRestoreDrill(dbCopy);
    assert.ok(drill.ok, drill.error);
    assert.equal(readFileSync(join(dbCopy+'.files','assets',slug,'pages',a.id,'media/first.svg'),'utf8'),replacement);
  } finally {
    await app.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
