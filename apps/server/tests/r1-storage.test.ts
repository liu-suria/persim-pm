import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { copyFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { openDatabase } from '../src/db/connection.js';
import { hashPassword } from '../src/utils/crypto.js';
import { initSchema } from '../src/db/schema.js';
import { seedDemoIfEmpty } from '../src/db/seed.js';
import { listRollingBackups, runRestoreDrill, runSqliteMaintenance } from '../src/db/maintenance.js';
import { buildProtoSyncScript } from '../src/modules/review/proto-sync-script.js';
import { maskSecretsDeep, preserveMaskedSecrets } from '../src/modules/knowledge/knowledge-service.js';
import { createApp } from '../src/app.js';

function root(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'suria-r1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Fixtures are the sqlite_schema DDL emitted after running each indicated commit's initSchema
// against a fresh SQLite database. Keeping that output also supports shallow source checkouts.
for (const revision of ['f8858ab', 'a3d2f48', 'e01fc2f', 'f757c3f']) {
  it('direct upgrade from ' + revision, async t => {
    const path = join(root(t), 'workbench.sqlite');
    const old = openDatabase(path);
    old.exec(gunzipSync(readFileSync(new URL('./fixtures/r1-schema/' + revision + '.sql.gz', import.meta.url))).toString());
    old.exec("INSERT INTO users(id, username, display_name, role, password_hash, created_at) VALUES('legacy','old','old','admin','existing-hash','2025-01-01')");
    old.exec("INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES('session','legacy','2099-01-01','2025-01-01')");
    const hasTokens = !!old.prepare("SELECT 1 FROM sqlite_schema WHERE name='dev_tokens'").get();
    if (hasTokens) old.exec(`INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('project','project','P','t','t');
      INSERT INTO dev_tokens(id,project_id,label,token_hash,token_prefix,created_at) VALUES('key','project','dev','previous-token-hash','fixture','t')`);
    old.close();
    for (let boot = 0; boot < 2; boot++) {
      const app = await createApp({ dbPath: path, requireAuth: true, seedDemo: false });
      try {
        assert.equal(app.db.prepare("SELECT password_hash FROM users WHERE id='legacy'").get()?.password_hash, 'existing-hash');
        assert.ok(app.db.prepare("SELECT 1 FROM sessions WHERE id='session' AND user_id='legacy'").get());
        if (hasTokens) assert.ok(app.db.prepare("SELECT 1 FROM dev_tokens WHERE token_hash='previous-token-hash' AND revoked_at IS NULL").get());
        assert.deepEqual(app.db.prepare('PRAGMA foreign_key_check').all(), []);
      } finally { await app.close(); }
    }
  });
}

it('keeps the newest same-second recovery point locally and off-site', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-01-01') });
  const dir = root(t), path = join(dir, 'db.sqlite'), copyDir = join(dir, 'offsite');
  const db = openDatabase(path);
  try {
    db.exec('CREATE TABLE seq(value INTEGER)');
    for (let n = 1; n <= 4; n++) {
      db.prepare('INSERT INTO seq VALUES(?)').run(n);
      const r = runSqliteMaintenance(db, path, { createBackup: true, maxBackups: 1, copyDir });
      for (const folder of [copyDir, join(dir, 'backups')]) {
        assert.deepEqual(listRollingBackups(folder).map(x => x.filename), [r.backupFile]);
        const copy = openDatabase(join(folder, r.backupFile!));
        try { assert.equal(copy.prepare('SELECT MAX(value) AS latest FROM seq').get()?.latest, n); }
        finally { copy.close(); }
      }
    }
  } finally { db.close(); }
});

it('restricts SQLite and both backup locations', t => {
  const parent = root(t), dir = join(parent, 'data'), path = join(dir,'db'), copyDir = join(parent,'remote');
  mkdirSync(dir); chmodSync(dir, 0o755);
  const db = openDatabase(path);
  try {
    initSchema(db);
    const { backupFile } = runSqliteMaintenance(db,path,{ createBackup:true,copyDir });
    for (const folder of [dir,join(dir,'backups'),copyDir]) assert.equal(statSync(folder).mode & 0o777,0o700);
    for (const p of [path,path+'-wal',path+'-shm',join(dir,'backups',backupFile!),join(copyDir,backupFile!)])
      assert.equal(statSync(p).mode & 0o777,0o600);
  } finally { db.close(); }
});

it('retries a failed remote copy without creating another backup', t => {
  const dir = root(t), path = join(dir,'db'), copyDir = join(dir,'remote');
  const db = openDatabase(path);
  try {
    writeFileSync(copyDir,'temporarily unavailable');
    let latest;
    for (let i=0;i<3;i++) latest = runSqliteMaintenance(db,path,{createBackup:true,copyDir,maxBackups:1}).backupFile!;
    assert.equal(listRollingBackups(join(dir,'backups')).length,1);
    rmSync(copyDir);
    runSqliteMaintenance(db,path,{copyDir,maxBackups:1});
    assert.ok(existsSync(join(copyDir,latest!)));
  } finally { db.close(); }
});

it('keeps edited global rules and their history when seeding a project', async t => {
  const app = await createApp({dbPath:join(root(t),'db'),requireAuth:true,seedDemo:false});
  try {
    app.db.exec("UPDATE knowledge_rules SET enabled=0,content='custom' WHERE id='task_prototype_table_filters'");
    app.db.exec("INSERT INTO rule_versions(id,rule_id,version,title,content,category,created_at) VALUES('history','task_prototype_table_filters',1,'old','old','rule','t')");
    assert.ok(seedDemoIfEmpty(app.db));
    assert.equal(app.db.prepare("SELECT content FROM knowledge_rules WHERE id='task_prototype_table_filters'").get()?.content,'custom');
    assert.ok(app.db.prepare("SELECT 1 FROM rule_versions WHERE id='history'").get());
  } finally { await app.close(); }
});

it('masks notification credentials and preserves a masked edit', () => {
  const original = { deviceKey:'fixture-device', webhookUrl:'https://example.test/fixture-hook' };
  const masked = maskSecretsDeep(original) as typeof original;
  for (const k of ['deviceKey','webhookUrl'] as const) assert.notEqual(masked[k],original[k]);
  assert.deepEqual(preserveMaskedSecrets(masked, original),original);
});

function syncFixture(t: TestContext) {
  const dir = root(t), script = join(dir,'sync.mjs'), mock = join(dir,'mock.mjs'), out=join(dir,'export');
  writeFileSync(script,buildProtoSyncScript('https://fixture.invalid',{name:'Test',slug:'test'}));
  writeFileSync(mock,"globalThis.fetch = async url => url.includes('/api/dev/handoff') ? Response.json(JSON.parse(process.env.FIXTURE)) : new Response(null,{status:404});");
  return {out, run(reqs:string[], contracts:object[] = []) {
    const fixture = {confirmedRequirements:reqs.map(code=>({code,id:code,milestone:{prdMarkdown:code}})),publishedContracts:contracts};
    execFileSync(process.execPath,['--import',mock,script,'--out',out],{env:{...process.env,SURIA_DEV_TOKEN:'fixture',FIXTURE:JSON.stringify(fixture)}});
  }};
}

it('replaces the managed offline handoff and keeps user files', t => {
  const {run,out} = syncFixture(t);
  run(['A','B']);
  writeFileSync(join(out,'notes.txt'),'mine');
  run(['A']);
  assert.equal(readFileSync(join(out,'notes.txt'),'utf8'),'mine');
  assert.equal(existsSync(join(out,'requirements/B')),false);
});

it('stores each contract under its stable identity', t => {
  const {run,out} = syncFixture(t);
  run([],['订单','结算'].map((title,i)=>({title,id:'contract-'+i,version:'1',specText:title})));
  const folder=join(out,'contracts');
  assert.deepEqual(readdirSync(folder).map(f=>readFileSync(join(folder,f),'utf8')).sort(),['结算','订单'].sort());
});

it('initSchema creates the feature tables before any routes are registered', () => {
  const db = openDatabase(':memory:');
  try {
    initSchema(db);
    const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name));
    const required = [
      'used_setup_tokens', 'revoked_review_sessions', 'login_failures', 'ops_exchange_codes',
      'project_trash_history', 'project_trash_views', 'method_replay_samples', 'method_replay_runs',
      'method_replay_origins', 'method_replay_assessments', 'snapshot_publish_requests',
      'milestone_page_packages', 'milestone_asset_blobs', 'milestone_asset_files', 'workbench_standards'
    ];
    assert.deepEqual(required.filter(table => !tables.has(table)), []);
  } finally { db.close(); }
});

it('restore drill reports a missing replay assessments table', t => {
  const path = join(root(t), 'backup.sqlite');
  const db = openDatabase(path);
  try {
    initSchema(db);
    const complete = runRestoreDrill(path);
    assert.equal(complete.ok, true, complete.error);
    db.exec('DROP TABLE IF EXISTS method_replay_assessments');
    const incomplete = runRestoreDrill(path);
    assert.equal(incomplete.ok, false);
    assert.deepEqual(incomplete.missingTables, ['method_replay_assessments']);
  } finally { db.close(); }
});

it('upgrades existing members and replay runs in place on repeated initialization', () => {
  const db = openDatabase(':memory:');
  try {
    initSchema(db);
    // An old database has neither the column nor the trigger that maintains it.
    db.exec(`DROP TRIGGER rotate_member_session;
      ALTER TABLE project_members DROP COLUMN session_version;
      ALTER TABLE method_replay_runs DROP COLUMN temperature;
      INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES ('p','demo','Demo','t','t');
      INSERT INTO project_members(id,project_id,username,display_name,password_hash,created_at,updated_at)
        VALUES ('m','p','member','Member','hash','t','t');
      INSERT INTO method_replay_samples(id,project_id,work_order_id,title,brief,criteria,instructions,
        user_input,created_by,created_at,family_id,version,layout,messages)
        VALUES ('s','p','w','title','brief','[]','prompt','input','pm','t','f',1,'{}','[]');
      INSERT INTO method_replay_runs(id,sample_id,source,model,status,delivery,created_by,created_at)
        VALUES ('r','s','external','model','done','original','pm','t')`);
    initSchema(db);
    const member = db.prepare("SELECT session_version FROM project_members WHERE id='m'");
    const replay = db.prepare("SELECT temperature, delivery FROM method_replay_runs WHERE id='r'");
    assert.equal(member.get()?.session_version, 0);
    assert.equal(replay.get()?.temperature, null);
    db.exec("UPDATE project_members SET session_version=7 WHERE id='m'; UPDATE method_replay_runs SET temperature=0.5 WHERE id='r'");
    initSchema(db);
    assert.equal(member.get()?.session_version, 7);
    assert.deepEqual({ ...replay.get() }, { temperature: 0.5, delivery: 'original' });
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});

it('restore drill rejects an inaccessible administrator and incomplete business schema', async t => {
  const path=join(root(t),'db');
  const app=await createApp({dbPath:path,requireAuth:true,seedDemo:false});
  try {
    app.db.exec("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES('admin','a','a','admin','','t')");
    assert.equal(runRestoreDrill(path).ok,false);
    app.db.exec('DELETE FROM users; DROP TABLE workbench_standards; DROP TABLE ui_library_archives');
    assert.deepEqual(runRestoreDrill(path).missingTables.sort(), ['ui_library_archives', 'workbench_standards']);
  } finally { await app.close(); }
});

it('REST create rolls back a failed draft and reports scoped duplicate codes', async t => {
  const app = await createApp({ dbPath:join(root(t),'db'), seedDemo:false, requireAuth:false });
  try {
    const post = (url:string, payload:object) => app.inject({method:'POST',url,payload});
    const project=(await post('/api/projects',{name:'Project',slug:'commands'})).json().id;
    const requirements='/api/projects/'+project+'/requirements';
    const req=(await post(requirements,{title:'Parent',code:'R'})).json().id;
    const pages='/api/requirements/'+req+'/pages';
    assert.equal((await post(pages,{title:'Page',code:'P'})).statusCode,201);
    for (const [url,code] of [[requirements,'R'],[pages,'P']]) {
      const response=await post(url,{title:'Duplicate',code});
      assert.equal(response.statusCode,409,response.body);
      assert.ok(response.json().error.includes(code));
    }
    app.db.exec("CREATE TRIGGER fail_initial BEFORE INSERT ON working_drafts BEGIN SELECT RAISE(ABORT,'draft unavailable'); END");
    app.db.exec("CREATE TRIGGER fail_initial_head BEFORE INSERT ON page_heads BEGIN SELECT RAISE(ABORT,'head unavailable'); END");
    for (const [url,table,draft] of [[requirements,'requirements','initialPrdMarkdown'],[pages,'pages','initialHtml']]) {
      assert.equal((await post(url,{title:'Retry',code:'RETRY',[draft]:'content'})).statusCode,500);
      assert.equal(app.db.prepare("SELECT 1 FROM "+table+" WHERE code='RETRY'").get(),undefined);
    }
  } finally { await app.close(); }
});

it('restores only its own deletion batch when timestamps coincide', async t => {
  const app = await createApp({dbPath:join(root(t),'db'),seedDemo:false,requireAuth:false});
  try {
    const post = (url:string,payload:object={})=>app.inject({method:'POST',url,payload});
    const project=(await post('/api/projects',{name:'Project',slug:'trash'})).json().id;
    const req=(await post('/api/projects/'+project+'/requirements',{title:'Parent'})).json().id;
    const first=(await post('/api/requirements/'+req+'/pages',{title:'First'})).json().id;
    await post('/api/requirements/'+req+'/pages',{title:'Second'});
    t.mock.timers.enable({apis:['Date'],now:new Date('2026-01-01')});
    for (const url of ['/api/pages/'+first,'/api/requirements/'+req]) assert.equal((await app.inject({method:'DELETE',url})).statusCode,200);
    assert.equal((await app.inject({url:'/api/projects/'+project+'/trash'})).json().pages[0].id,first);
    assert.equal((await post('/api/requirements/'+req+'/restore')).json().restoredPages,1);
  } finally { await app.close(); }
});

it('verifies recovery files, signing key and foreign keys on an independent copy', async t => {
  const dir=root(t), path=join(dir,'db'), copyDir=join(dir,'offsite');
  const app=await createApp({dbPath:path,requireAuth:true,seedDemo:false});
  const prior=process.env.PERSIM_SECRET;
  try {
    process.env.PERSIM_SECRET='restore-drill-fixture-secret';
    app.db.prepare(`INSERT INTO users(id,username,display_name,role,password_hash,created_at)
      VALUES('admin','admin','A','admin',?,'t')`).run(hashPassword('fixture-login-password'));
    app.db.exec(`INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','fixture','P','t','t');
      INSERT INTO requirements(id,project_id,code,title,created_at,updated_at) VALUES('r','p','R','R','t','t');
      INSERT INTO pages(id,project_id,requirement_id,code,title,entry_file,created_at,updated_at) VALUES('pg','p','r','P','P','main.html','t','t');
      INSERT INTO work_order_attachments(id,project_id,file_name,size_bytes,storage_path,uploaded_by,created_at)
        VALUES('att','p','spec.txt',4,'fixture/work-order-attachments/spec.txt','admin','t')`);
    const page=join(dir,'assets','fixture','pages','pg'), uploads=join(dir,'assets-private','fixture','work-order-attachments');
    mkdirSync(page,{recursive:true}); mkdirSync(uploads,{recursive:true});
    writeFileSync(join(page,'main.html'),'main'); writeFileSync(join(page,'screen.html'),'screen');
    writeFileSync(join(page,'entries.json'),JSON.stringify([{file:'screen.html'}]));
    writeFileSync(join(uploads,'spec.txt'),'spec');
    const files=join(dir,'assets','fixture','data'); mkdirSync(files,{recursive:true});
    writeFileSync(join(files,'rules.json'),'{}');
    const {backupFile}=runSqliteMaintenance(app.db,path,{createBackup:true,copyDir});
    const backup=join(copyDir,backupFile!);
    const artifact=join(backup+'.files','assets','fixture','data','rules.json');
    const drill=runRestoreDrill(backup);
    assert.ok(drill.ok,drill.error);
    const restoredDir=join(dir,'restored');
    mkdirSync(restoredDir);
    const restoredPath=join(restoredDir,'db');
    copyFileSync(backup,restoredPath);
    const restored=await createApp({dbPath:restoredPath,seedDemo:false,requireAuth:true});
    try {
      const login=await restored.inject({method:'POST',url:'/api/auth/login',payload:{username:'admin',password:'fixture-login-password'}});
      assert.equal(login.statusCode,200,login.body);
    } finally { await restored.close(); }
    assert.equal(readFileSync(join(backup+'.files','assets-private','fixture','work-order-attachments','spec.txt'),'utf8'),'spec');
    process.env.PERSIM_SECRET='a-different-signing-key';
    assert.match(runRestoreDrill(backup).error!,/签名/);
    process.env.PERSIM_SECRET='restore-drill-fixture-secret';
    writeFileSync(artifact,'[]'); assert.match(runRestoreDrill(backup).error!,/校验/);
    writeFileSync(artifact,'{}');
    const copy=openDatabase(backup);
    try { copy.exec("PRAGMA foreign_keys=OFF; INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES('bad','unknown','t','t')"); }
    finally { copy.close(); }
    assert.match(runRestoreDrill(backup).error!,/外键/);
  } finally {
    if (prior === undefined) delete process.env.PERSIM_SECRET; else process.env.PERSIM_SECRET=prior;
    await app.close();
  }
});

it('documents environment-based CLI authentication', () => {
  const script=buildProtoSyncScript('https://fixture.invalid',{name:'S',slug:'s'});
  assert.match(script,/SURIA_DEV_TOKEN/);
  assert.doesNotMatch(script,/node proto-sync\.mjs[^\n]*--token/);
});

it('keeps the prior handoff intact if generating the replacement fails', t => {
  const {run,out}=syncFixture(t);
  run(['original']);
  const before=readFileSync(join(out,'handoff.json'),'utf8');
  assert.throws(()=>run(['A','A']));
  assert.equal(readFileSync(join(out,'handoff.json'),'utf8'),before);
  assert.equal(readFileSync(join(out,'requirements/original/PRD.md'),'utf8'),'original');
});

it('hardens pre-existing rolling backups when opening the data directory', t => {
  const dir = root(t), folder = join(dir,'backups');
  mkdirSync(folder);
  const backup = join(folder,'suria-v2-auto-20250601-123456.sqlite');
  writeFileSync(backup,'old'); chmodSync(backup,0o644); chmodSync(folder,0o755);
  const db = openDatabase(join(dir,'db'));
  try {
    assert.equal(statSync(folder).mode & 0o777,0o700);
    assert.equal(statSync(backup).mode & 0o777,0o600);
  } finally { db.close(); }
});

it('a backup from before the archive table drills as incomplete but restores and gains the table', async t => {
  const path = join(root(t), 'before-upgrade.sqlite');
  const db = openDatabase(path);
  try {
    initSchema(db);
    db.exec("DELETE FROM schema_migrations WHERE version='202612_v1_2_31_ui_library_archives'");
    db.exec("DROP TABLE ui_library_archives; INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES('p','p','Project','t','t')");
  } finally { db.close(); }
  const original = readFileSync(path);
  // The drill checks a backup against the running schema exactly as 1.2.30 did: it never excuses or
  // repairs a missing table, so damage cannot hide behind a pending upgrade.
  const report = runRestoreDrill(path);
  assert.deepEqual([report.ok, report.missingTables], [false, ['ui_library_archives']]);
  assert.deepEqual(readFileSync(path), original);
  const target = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => target.close());
  const res = await target.inject({ method: 'POST', url: '/api/system/database-restore', payload: { sqliteBase64: original.toString('base64') } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(target.db.prepare('SELECT count(*) AS n FROM ui_library_archives').get()?.n, 0);
  assert.equal(target.db.prepare("SELECT name FROM projects WHERE id='p'").get()?.name, 'Project');
});

it('restores a v1.2.0 backup from before the request and publication tables', async t => {
  const path = join(root(t), 'v1.2.0.sqlite');
  const db = openDatabase(path);
  // SQLite dump of v1.2.0 initSchema plus one project, including the original migration ledger.
  const fixture = new URL('./fixtures/r1-schema/v1.2.0.sql.gz', import.meta.url);
  try { db.exec(gunzipSync(readFileSync(fixture)).toString()); } finally { db.close(); }
  const original = readFileSync(path);
  const target = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => target.close());
  const res = await target.inject({ method: 'POST', url: '/api/system/database-restore',
    payload: { sqliteBase64: original.toString('base64') } });
  assert.equal(res.statusCode, 200, res.body);
  for (const table of ['project_create_requests', 'release_log_publications', 'work_order_create_requests']) {
    assert.equal(target.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n, 0);
  }
  assert.equal(target.db.prepare("SELECT name FROM projects WHERE id='legacy'").get()?.name, 'Legacy project');
  assert.deepEqual(readFileSync(path), original);
});

// The drill reports damage and never repairs it: a missing table or column fails it (1.2.31 release review).
for (const [damage, expected] of [
  ['DROP TABLE project_charters', 'project_charters'],
  ['DROP TABLE workbench_standards', 'workbench_standards'],
  ['ALTER TABLE ui_libraries DROP COLUMN shell_contract_json', 'ui_libraries'],
] as const) {
  it(`restore drill reports ${expected} damage`, t => {
    const path = join(root(t), 'damaged.sqlite');
    const db = openDatabase(path);
    try {
      initSchema(db);
      db.exec(damage);
    } finally { db.close(); }
    const before = readFileSync(path);
    const report = runRestoreDrill(path);
    assert.deepEqual([report.ok, report.missingTables], [false, [expected]], report.error);
    assert.deepEqual(readFileSync(path), before);
  });
}
