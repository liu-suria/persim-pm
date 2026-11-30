import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';

test('创建项目的磁盘故障和提交失败可重试，保留已存在的资源', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-create-'));
  const app = await createApp({ dbPath: join(dir, 'db.sqlite'), seedDemo: false, requireAuth: false });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const create = (slug: string) =>
    app.inject({ method: 'POST', url: '/api/projects', payload: { name: '新项目', slug } });
  const assets = join(dir, 'assets');
  if (existsSync(assets)) renameSync(assets, join(dir, 'saved'));
  writeFileSync(assets, 'retain');
  assert.equal((await create('retry')).statusCode, 500);
  assert.equal(app.db.prepare("SELECT id FROM projects WHERE slug='retry'").get(), undefined);
  assert.equal(readFileSync(assets, 'utf8'), 'retain');
  rmSync(assets);
  if (existsSync(join(dir, 'saved'))) renameSync(join(dir, 'saved'), assets);
  const success = await create('retry');
  assert.equal(success.statusCode, 201, success.body);
  assert.equal(success.json().slug, 'retry');
  assert.deepEqual(readdirSync(join(assets, 'retry')).sort(), ['blobs', 'materials', 'pages', 'shared']);
  app.db
    .exec(`CREATE TEMP TABLE broken_project_commit(id TEXT REFERENCES projects(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TEMP TRIGGER fail_commit AFTER INSERT ON main.projects BEGIN INSERT INTO broken_project_commit VALUES ('missing'); END;`);
  const failure = await create('db-retry');
  assert.equal(failure.statusCode, 500, failure.body);
  assert.equal(existsSync(join(assets, 'db-retry')), false);
  app.db.exec('DROP TRIGGER fail_commit');
  assert.equal((await create('db-retry')).json().slug, 'db-retry');
  for (const [root, slug] of [
    [assets, 'owned-public'],
    [join(dir, 'assets-private'), 'owned-private'],
  ]) {
    mkdirSync(join(root, slug), { recursive: true });
    writeFileSync(join(root, slug, 'keep'), 'previous project');
    const response = await create(slug);
    assert.equal(response.statusCode, 201, response.body);
    assert.notEqual(response.json().slug, slug);
    assert.deepEqual(readdirSync(join(root, slug)), ['keep']);
    assert.equal(readFileSync(join(root, slug, 'keep'), 'utf8'), 'previous project');
  }
});

test('独立服务进程同时创建同名项目时分别获得自己的目录', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-create-process-'));
  const file = join(dir, 'db.sqlite');
  const app = await createApp({ dbPath: file, seedDemo: false, requireAuth: false });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const code = `
    import {createApp} from ${JSON.stringify(new URL('../src/app.ts', import.meta.url).href)};
    void (async()=>{
      const app=await createApp({dbPath:process.env.TEST_PROJECT_DATABASE,seedDemo:false,requireAuth:false});
      process.send('ready');
      process.once('message',async()=>{
        const res=await app.inject({method:'POST',url:'/api/projects',payload:{name:'Concurrent',slug:'same-name'}});
        await app.close();
        process.send({status:res.statusCode,slug:res.json().slug},()=>process.disconnect());
      });
    })();`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
    env: { ...process.env, TEST_PROJECT_DATABASE: file },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  t.after(() => {
    child.kill();
  });
  async function nextMessage(): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const onExit = (code: number | null) => reject(new Error('Child exited ' + code));
      child.once('exit', onExit);
      child.once('error', reject);
      child.once('message', (value) => {
        child.off('exit', onExit);
        child.off('error', reject);
        resolve(value);
      });
    });
  }
  assert.equal(await nextMessage(), 'ready');
  const pending = nextMessage();
  child.send('start');
  const local = await app.inject({
    method: 'POST',
    url: '/api/projects',
    payload: { name: 'Concurrent', slug: 'same-name' },
  });
  const peer = (await pending) as { status: number; slug: string };
  assert.equal(local.statusCode, 201, local.body);
  assert.equal(peer.status, 201);
  const slugs = [local.json().slug, peer.slug];
  assert.notEqual(slugs[0], slugs[1]);
  assert.ok(slugs.includes('same-name'));
  for (const slug of slugs)
    assert.deepEqual(readdirSync(join(dir, 'assets', slug)).sort(), [
      'blobs',
      'materials',
      'pages',
      'shared',
    ]);
});

test('项目创建回执跨重启可找回原项目，永久删除后不能重建', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-project-receipt-'));
  const options = { dbPath: join(dir, 'db.sqlite'), seedDemo: false, requireAuth: false };
  let app = await createApp(options);
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const input = { name: '运营回访', requestId: 'ab'.repeat(16) };
  const post = (payload: typeof input) => app.inject({ method: 'POST', url: '/api/projects', payload });
  const created = await post(input);
  assert.equal(created.statusCode, 201);
  const id = created.json().id;
  await app.close();
  app = await createApp(options);
  const receipt = await post(input);
  assert.equal(receipt.statusCode, 200);
  assert.equal(receipt.json().id, id);
  assert.equal((await post({ ...input, name: '另一项目' })).statusCode, 409);
  app.db.prepare('DELETE FROM projects WHERE id=?').run(id);
  assert.equal((await post(input)).statusCode, 410);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM projects').get()?.n, 0);
});
