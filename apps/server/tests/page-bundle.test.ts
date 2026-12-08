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
import { writeLegacyBundle, type LegacyBundleInput } from './fixtures/legacy-bundle.js';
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
function legacySave(pageId: string, input: LegacyBundleInput) {
  return writeLegacyBundle(app.db, join(root, 'assets'), { projectId: project, pageId }, input);
}
async function legacyPage(code: string, title: string, entryFile: string) {
  const res = await app.inject({
    method: 'POST', url: '/api/requirements/' + req + '/pages', payload: { code, title, entryFile }
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json().id as string;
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
  // Bundles on disk belong to older projects that predate pure v2.
  app.db.prepare("UPDATE projects SET prototype_mode='legacy' WHERE id=?").run(project);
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
  id = await legacyPage('A', '测试页', 'main.html');
  legacySave(id, packageContent('A'));
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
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

it('product tools refuse page HTML outside save_page_draft and leave no record or files', async () => {
  const pageIds = () => app.db.prepare('SELECT id FROM pages WHERE requirement_id=? ORDER BY id').all(req);
  const before = pageIds(),
    onDisk = readdirSync(join(root, 'assets/bundle/pages')).sort();
  for (const extra of [{ htmlContent: 'new index' }, { entries: [{ file: 'x.html', html: 'x' }] }, { entryFile: 'new.html' }]) {
    const fail = await mcp('create_or_update_page', { requirementId: req, code: 'NEW', title: 'new', ...extra });
    assert.equal(fail.result.isError, true, JSON.stringify(fail));
    assert.match(fail.result.content[0].text, /USE_SAVE_PAGE_DRAFT/);
  }
  const legacy = await mcp('save_page_draft', { pageId: id, content: '<html>B</html>', expectedRevision: (await current()).revision });
  assert.match(legacy.result.content[0].text, /LEGACY_PAGE_READ_ONLY/);
  const entries = await mcp('save_page_draft', { pageId: id, ...packageContent('B') });
  assert.match(entries.result.content[0].text, /ATOMIC_ENTRY_REQUIRED/);
  assert.deepEqual(pageIds(), before);
  assert.deepEqual(readdirSync(join(root, 'assets/bundle/pages')).sort(), onDisk);
  assert.equal(readFileSync(join(dir(), 'main.html'), 'utf8'), packageContent('A').content);
});




it('reads shared project data once per batch and detects edits at commit', async t => {
  const {syncBuiltinESMExports}=await import('node:module');
  const fs=(await import('node:fs')).default;
  const {requirementChecklist,batchConfirmRequirementMilestones}=await import('../src/modules/drafts/requirement-finalization.js');
  legacySave(await legacyPage('B','Another','index.html'), packageContent('B'));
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
