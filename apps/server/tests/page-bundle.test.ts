import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import {
  readFileSync,
  mkdtempSync,
  rmSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  readdirSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../src/app.js';
import { pageResourceValidator } from '../src/modules/drafts/page-resources.js';
import { createHash, randomUUID } from 'node:crypto';

let root: string,
  dbPath: string,
  app: FastifyInstance,
  project: string,
  req: string,
  token: string,
  id: string;
async function mcp(name: string, args: Record<string, unknown>) {
  const res = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { authorization: 'Bearer ' + token },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { projectId: project, ...args } }
    }
  });
  return res.json();
}
async function obj(name: string, args: Record<string, unknown>) {
  const r = await mcp(name, args);
  assert.ok(r.result && !r.result.isError, JSON.stringify(r));
  return JSON.parse(r.result.content[0].text);
}
const packageContent = (key: string) => ({
  content: '<html><link rel="stylesheet" href="view.css"><body>' + key + '</body></html>',
  entries: [
    {
      code: 'SECOND',
      file: 'second.html',
      title: 'screen ' + key,
      html: `<script src="state.js"></script>${key}`
    }
  ],
  assets: {
    'view.css': '.x{background:url("icon.svg")}',
    'icon.svg': '<svg/>',
    'state.js': `window.demo="${key}"`
  }
});
const dir = () => join(root, 'assets', 'bundle', 'pages', id);
const slots = () => app.db.prepare('SELECT * FROM working_drafts WHERE entity_id=? ORDER BY slot').all(id);
async function current() {
  return (await app.inject({ url: '/api/drafts/page_html/' + id })).json();
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'suria-page-bundle-'));
  dbPath = join(root, 'data.sqlite');
  app = await createApp({ dbPath, seedDemo: false, requireAuth: false });
  project = (
    await app.inject({ method: 'POST', url: '/api/projects', payload: { name: '测试', slug: 'bundle' } })
  ).json().id;
  req = (
    await app.inject({
      method: 'POST',
      url: '/api/projects/' + project + '/requirements',
      payload: { title: '范围' }
    })
  ).json().id;
  token = (
    await app.inject({
      method: 'POST',
      url: '/api/projects/' + project + '/dev-tokens',
      payload: { track: 'product', label: 'fixture' }
    })
  ).json().token;
  const first = await obj('create_or_update_page', {
    requirementId: req,
    code: 'A',
    title: '测试页',
    entryFile: 'main.html',
    ...packageContent('A')
  });
  id = first.page?.id ?? first.pageId;
  assert.ok(id);
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

it('rejects absent declared screens, missing nested CSS media and duplicate files before changing either store', async () => {
  const before = slots(),
    manifest = readFileSync(join(dir(), 'entries.json'), 'utf8');
  const revision = (await current()).revision;
  for (const changes of [
    { entries: [{ code: 'MISSING', file: 'no.html' }] },
    { entries: [{ file: 'x.html', html: '<link rel="stylesheet" href="absent.css">' }] },
    { assets: { 'view.css': 'body{background:url("absent.png")}' } },
    {
      entries: [
        { file: 'x.html', html: 'one' },
        { file: 'x.html', html: 'two' }
      ]
    }
  ]) {
    const r = await mcp('create_or_update_page', {
      pageId: id,
      expectedRevision: revision,
      title: '不应保留',
      ...packageContent('B'),
      ...changes
    });
    assert.equal(r.result?.isError, true, JSON.stringify(r));
    assert.deepEqual(slots(), before);
    assert.equal(app.db.prepare('SELECT title FROM pages WHERE id=?').get(id)?.title, '测试页');
    assert.equal(readFileSync(join(dir(), 'entries.json'), 'utf8'), manifest);
    assert.equal(readFileSync(join(dir(), 'state.js'), 'utf8'), 'window.demo="A"');
    assert.equal(existsSync(join(dir(), 'x.html')), false);
  }
  await obj('save_page_draft', { pageId: id, expectedRevision: revision, ...packageContent('B') });
  assert.equal(readFileSync(join(dir(), 'state.js'), 'utf8'), 'window.demo="B"');
});

it('rolls back draft slots, metadata and all swapped files on a database failure and supports retry', async () => {
  const before = slots(),
    rev = (await current()).revision;
  app.db.exec(
    "CREATE TRIGGER abort_commit BEFORE INSERT ON page_file_commits BEGIN SELECT RAISE(ABORT,'fixture commit failure');END"
  );
  const response = await app.inject({
    method: 'PUT',
    url: '/api/drafts/page_html/' + id,
    payload: { expectedRevision: rev, content: 'restore me' }
  });
  assert.ok(response.statusCode >= 400);
  assert.deepEqual(slots(), before);
  assert.equal(readFileSync(join(dir(), 'main.html'), 'utf8'), packageContent('A').content);
  app.db.exec('DROP TRIGGER abort_commit');
  const ok = await app.inject({
    method: 'PUT',
    url: '/api/drafts/page_html/' + id,
    payload: { expectedRevision: rev, content: 'retried' }
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(readFileSync(join(dir(), 'main.html'), 'utf8'), 'retried');
});

it('restores the exact previous screen, main file, manifest and JS as a unit; restoration is reversible', async () => {
  await obj('save_page_draft', {
    pageId: id,
    ...packageContent('B'),
    expectedRevision: (await current()).revision
  });
  // This auxiliary file is identical across both saves. Even an in-place edit
  // outside the write route must not change the retained historical inode.
  writeFileSync(join(dir(), 'icon.svg'), '<svg>external edit</svg>');
  for (const [url, key] of [
    ['restore', 'A'],
    ['restore-previous', 'B']
  ]) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/drafts/page_html/' + id + '/' + url,
      payload: { expectedRevision: (await current()).revision }
    });
    assert.equal(res.statusCode, 200, res.body);
    if (key === 'A') assert.equal(readFileSync(join(dir(), 'icon.svg'), 'utf8'), '<svg/>');
    assert.equal(res.json().current.content, packageContent(key).content);
    assert.equal(readFileSync(join(dir(), 'main.html'), 'utf8'), packageContent(key).content);
    assert.equal(readFileSync(join(dir(), 'second.html'), 'utf8'), packageContent(key).entries[0].html);
    assert.equal(readFileSync(join(dir(), 'state.js'), 'utf8'), packageContent(key).assets['state.js']);
    assert.equal(JSON.parse(readFileSync(join(dir(), 'entries.json'), 'utf8'))[0].title, 'screen ' + key);
  }
});

it('fails a missing or whitespace-only non-default screen on the live render route', async () => {
  for (const source of ['', '&source=draft']) {
    const url = '/api/projects/' + project + '/review-pages/' + id + '/render?entry=missing.html' + source;
    const res = await app.inject({ url });
    assert.equal(res.statusCode, 404);
    assert.doesNotMatch(res.body, /window.demo/);
  }
  writeFileSync(join(dir(), 'second.html'), '  ');
  assert.equal(
    (
      await app.inject({
        url: '/api/projects/' + project + '/review-pages/' + id + '/render?entry=second.html'
      })
    ).statusCode,
    404
  );
  assert.equal(
    (await app.inject({ url: '/api/projects/' + project + '/review-pages/' + id + '/render' })).statusCode,
    200
  );
});

it('rejects legacy multi-phone boards on writes and freeze without rejecting dialogs, templates, or script strings', async () => {
  const tag = '<script data-suria-single-screen-init="1"></script>';
  const card = '<article class="item"><div class="phone">业务页面</div></article>';
  const combined = tag + card + card;
  const check = pageResourceValidator('bundle', id, () => undefined);
  assert.throws(() => check('second.html', combined), /second.html.*2.*画板/);
  check(
    'single.html',
    tag +
      card +
      '<script>const example=' +
      JSON.stringify(card) +
      '</script><style>body:after{content:' +
      JSON.stringify(card) +
      '}</style><dialog>' +
      card +
      '</dialog><div role="dialog">' +
      card +
      '</div><template>' +
      card +
      '</template><article class="item"><div class="product-card">A</div></article>'
  );
  check('desk.html', '<article class="item">订单1</article><article class="item">订单2</article>');
  confirmReleaseFixture(app, project);
  const first = await app.inject({
    method: 'POST',
    url: '/api/projects/' + project + '/snapshots',
    payload: { versionLabel: 'A', activate: true }
  });
  assert.equal(first.statusCode, 201, first.body);
  const rev = (await current()).revision;
  const r = await mcp('save_page_draft', {
    pageId: id,
    expectedRevision: rev,
    ...packageContent('B'),
    entries: [{ file: 'second.html', html: combined }]
  });
  assert.equal(r.result.isError, true);
  assert.equal((await current()).revision, rev);
  writeFileSync(join(dir(), 'second.html'), combined);
  const next = await app.inject({
    method: 'POST',
    url: '/api/projects/' + project + '/snapshots',
    payload: { versionLabel: 'B', activate: true }
  });
  assert.ok(next.statusCode >= 400, next.body);
  assert.equal(
    (await app.inject({ url: '/api/projects/' + project + '/review-data?lite=1' })).json().activeSnapshot
      .versionLabel,
    'A'
  );
});

it('recovers filesystem state after interruption before or after a committed swap', async () => {
  const journalBase = join(root, 'assets', '.suria-page-transactions');
  const dbFolder = join(journalBase, readdirSync(journalBase)[0]);
  for (const committed of [false, true]) {
    const tx = randomUUID(),
      folder = join(dbFolder, tx);
    mkdirSync(folder);
    renameSync(dir(), join(folder, 'prior-0'));
    mkdirSync(dir());
    writeFileSync(join(dir(), 'main.html'), 'interrupted B');
    writeFileSync(
      join(folder, 'swaps.json'),
      JSON.stringify([{ relativePath: 'bundle/pages/' + id, hadPrevious: true }])
    );
    if (committed) app.db.prepare('INSERT INTO page_file_commits(id) VALUES(?)').run(tx);
    await app.close();
    app = await createApp({ dbPath, requireAuth: false, seedDemo: false });
    assert.equal(
      readFileSync(join(dir(), 'main.html'), 'utf8'),
      committed ? 'interrupted B' : packageContent('A').content
    );
    assert.equal(existsSync(folder), true);
    assert.ok(app.db.prepare("SELECT id FROM manual_cleanup_items WHERE kind='page_journal' AND source_id=?").get(tx));
  }
});

it('validates hash-named project media against content before accepting a legacy alias', () => {
  const img = Buffer.from('image contents');
  const name = createHash('sha256').update(img).digest('hex') + '.png';
  const resolver = (bytes: Buffer) =>
    pageResourceValidator('bundle', id, (p) => (p === 'project-assets/content/' + name ? bytes : undefined));
  resolver(img)('screen.html', '<img src="__project-assets__/content/' + name + '">');
  assert.throws(
    () => resolver(Buffer.from('truncated'))('screen.html', '<img src="' + name + '">'),
    /缺少静态资源/
  );
});

it('a failed MCP page creation leaves no new record or live package and a corrected request can create it', async () => {
  const arg = { requirementId: req, code: 'NEW', title: 'new', htmlContent: 'new index' };
  const pageIds = () => app.db.prepare('SELECT id FROM pages WHERE requirement_id=? ORDER BY id').all(req);
  const before = pageIds(),
    onDisk = readdirSync(join(root, 'assets/bundle/pages')).sort();
  const fail = await mcp('create_or_update_page', { ...arg, entries: [{ file: 'unwritten.html' }] });
  assert.equal(fail.result.isError, true);
  assert.deepEqual(pageIds(), before);
  assert.deepEqual(readdirSync(join(root, 'assets/bundle/pages')).sort(), onDisk);
  await obj('create_or_update_page', {
    ...arg,
    entries: [{ file: 'unwritten.html', html: 'created second' }]
  });
  assert.equal(pageIds().length, before.length + 1);
});

it('changing the default entry honors the disk-only draft revision and restores its previous entry path', async () => {
  const page = (
    await app.inject({
      method: 'POST',
      url: '/api/requirements/' + req + '/pages',
      payload: { code: 'LEGACY', title: 'legacy', entryFile: 'old.html' }
    })
  ).json();
  const folder = join(root, 'assets/bundle/pages', page.id);
  mkdirSync(folder);
  writeFileSync(join(folder, 'old.html'), 'legacy A');
  const draftUrl = '/api/drafts/page_html/' + page.id;
  const base = (await app.inject({ url: draftUrl })).json().revision;
  const res = await obj('create_or_update_page', {
    pageId: page.id,
    entryFile: 'new.html',
    htmlContent: 'new B',
    expectedRevision: base
  });
  assert.equal(res.page.entry_file, 'new.html');
  assert.equal(readFileSync(join(folder, 'new.html'), 'utf8'), 'new B');
  const restore = await app.inject({
    method: 'POST',
    url: draftUrl + '/restore',
    payload: { expectedRevision: res.revision }
  });
  assert.equal(restore.statusCode, 200, restore.body);
  assert.equal(restore.json().current.content, 'legacy A');
  assert.equal(
    app.db.prepare('select entry_file from pages where id=?').get(page.id)?.entry_file,
    'old.html'
  );
  assert.equal(existsSync(join(folder, 'new.html')), false);
});

it('recovers a process terminated between the directory swap and SQLite commit', async () => {
  const { spawnSync } = await import('node:child_process');
  const before = slots();
  const script = `
    import { createApp } from './apps/server/src/app.ts';
    const [dbPath,id]=process.argv.slice(1);
    const app=await createApp({dbPath,seedDemo:false,requireAuth:false});
    app.db.function('interrupt_test_transaction',()=>process.exit(77));
    app.db.exec("CREATE TRIGGER interrupt_disk_swap BEFORE INSERT ON page_file_commits BEGIN SELECT interrupt_test_transaction(); END");
    const url='/api/drafts/page_html/'+id;
    const current=(await app.inject({url})).json();
    await app.inject({method:'PUT',url,payload:{expectedRevision:current.revision,content:'uncommitted'}});
  `;
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script, dbPath, id],
    {
      cwd: new URL('../../../', import.meta.url),
      encoding: 'utf8',
      timeout: 15000
    }
  );
  assert.equal(child.status, 77, child.stderr);
  await app.close();
  app = await createApp({ dbPath, seedDemo: false, requireAuth: false });
  assert.deepEqual(slots(), before);
  assert.equal(readFileSync(join(dir(), 'main.html'), 'utf8'), packageContent('A').content);
  assert.equal(readFileSync(join(dir(), 'second.html'), 'utf8'), packageContent('A').entries[0].html);
});

it('preserves the previous package across an identical save', async () => {
  for (const key of ['B','B']) {
    await obj('save_page_draft', {pageId:id,expectedRevision:(await current()).revision,...packageContent(key)});
  }
  const r = await app.inject({method:'POST',url:'/api/drafts/page_html/'+id+'/restore',payload:{expectedRevision:(await current()).revision}});
  assert.equal(r.statusCode,200,r.body);
  assert.equal(readFileSync(join(dir(),'second.html'),'utf8'),packageContent('A').entries[0].html);
});

it('rotates the package when only an auxiliary file changes', async () => {
  await obj('save_page_draft', {pageId:id,expectedRevision:(await current()).revision,
    ...packageContent('A'),assets:{'state.js':'window.changed=true'}});
  const r = await app.inject({method:'POST',url:'/api/drafts/page_html/'+id+'/restore',payload:{expectedRevision:(await current()).revision}});
  assert.equal(r.statusCode,200,r.body);
  assert.equal(readFileSync(join(dir(),'state.js'),'utf8'),packageContent('A').assets['state.js']);
});

it('reads shared project data once per batch and detects edits at commit', async t => {
  const {syncBuiltinESMExports}=await import('node:module');
  const fs=(await import('node:fs')).default;
  const {requirementChecklist,batchConfirmRequirementMilestones}=await import('../src/modules/drafts/requirement-finalization.js');
  await obj('create_or_update_page',{requirementId:req,code:'B',title:'Another',...packageContent('B')});
  const assetsRoot=join(root,'assets'), shared=join(assetsRoot,'bundle','data');
  mkdirSync(shared,{recursive:true});
  const path=join(shared,'common.json');
  writeFileSync(path,'{}');
  let reads=0;
  const actualPath=fs.realpathSync(path);
  const original=fs.openSync;
  t.mock.method(fs,'openSync',(...args: Parameters<typeof original>)=>{
    if (args[0]===actualPath) reads++;
    return original(...args);
  });
  syncBuiltinESMExports();
  try {
    const checklist=requirementChecklist(app.db,req,assetsRoot);
    assert.equal(reads,1);
    writeFileSync(path,'[]');
    const before=reads;
    assert.throws(()=>batchConfirmRequirementMilestones(app.db,{requirementId:req,assetsRootDir:assetsRoot,checklist}),/清单已变化/);
    assert.equal(reads-before,1);
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

it('retains the imported disk package on its first auxiliary-only edit', async () => {
  app.db.prepare("DELETE FROM working_drafts WHERE entity_type='page_html' AND entity_id=?").run(id);
  await obj('save_page_draft', {pageId:id,expectedRevision:(await current()).revision,
    ...packageContent('A'),assets:{'state.js':'window.imported=true'}});
  const r = await app.inject({method:'POST',url:'/api/drafts/page_html/'+id+'/restore',payload:{expectedRevision:(await current()).revision}});
  assert.equal(r.statusCode,200,r.body);
  assert.equal(readFileSync(join(dir(),'state.js'),'utf8'),packageContent('A').assets['state.js']);
});

it('requires fresh authorization for each live review asset read', async () => {
  const res = await app.inject({ url:'/api/projects/'+project+'/review-pages/'+id+'/state.js' });
  assert.equal(res.statusCode,200,res.body);
  // Every use revalidates with the server, which re-runs the authorization above; an unchanged
  // asset costs a 304. A max-age would let a revoked reader keep using the cached copy.
  assert.match(String(res.headers['cache-control']),/no-store|no-cache/);
  assert.doesNotMatch(String(res.headers['cache-control']),/max-age/);
  const etag = String(res.headers.etag);
  const again = await app.inject({ url:'/api/projects/'+project+'/review-pages/'+id+'/state.js', headers:{'if-none-match':etag} });
  assert.equal(again.statusCode,304);
});
