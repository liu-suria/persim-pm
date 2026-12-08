import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { commitAtomicPage } from '../src/modules/prototype-v2/commit.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';

const page = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'legacy-guard-'));
  const app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: false, logger: false });
  t.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  async function call(method: 'POST' | 'PUT', url: string, payload?: Record<string, unknown>) {
    const r = await app.inject({ method, url, payload });
    assert.ok(r.statusCode < 300, r.body);
    return r.json();
  }
  const project = (await call('POST', '/api/projects', { name: '守卫', slug: 'legacy-guard' })).id as string;
  const req = (await call('POST', '/api/projects/' + project + '/requirements', { title: '需求' })).id as string;
  const newPage = async (code: string) =>
    (await call('POST', '/api/requirements/' + req + '/pages', { title: code, code })).id as string;
  const v2PageId = await newPage('C-001-v1');
  const prepared = prepareAtomicPage(app.db, {
    projectId: project,
    pageId: v2PageId,
    html: page('<h1>v2 正文</h1>'),
    endpointKind: 'mobile'
  });
  assert.equal(prepared.ok, true, JSON.stringify(prepared.report.errors));
  commitAtomicPage(app.db, prepared, { projectId: project, pageId: v2PageId, actor: 'test', origin: 'editor' });
  const legacyRows = (pageId: string) =>
    Number(
      (
        app.db
          .prepare("SELECT COUNT(*) AS n FROM working_drafts WHERE entity_type='page_html' AND entity_id=?")
          .get(pageId) as { n: number }
      ).n
    );
  const rejections = (pageId: string) =>
    Number(
      (
        app.db
          .prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='legacy.write.rejected' AND entity_id=?")
          .get(pageId) as { n: number }
      ).n
    );
  const folder = (pageId: string) => join(root, 'assets', 'legacy-guard', 'pages', pageId);
  return { app, call, project, req, newPage, v2PageId, legacyRows, rejections, folder };
}

test('legacy draft save and restore are refused on a v2 page and write nothing', async (t) => {
  const f = await fixture(t);
  const headBefore = readHead(f.app.db, f.v2PageId);

  const save = await f.app.inject({
    method: 'PUT',
    url: '/api/drafts/page_html/' + f.v2PageId,
    payload: { content: '<h1>旧版写入</h1>' }
  });
  assert.equal(save.statusCode, 409, save.body);
  assert.equal(save.json().code, 'LEGACY_WRITE_ON_V2_PAGE');
  assert.match(save.json().error, /原子原型 v2/);

  const restore = await f.app.inject({
    method: 'POST',
    url: '/api/drafts/page_html/' + f.v2PageId + '/restore-previous',
    payload: {}
  });
  assert.equal(restore.statusCode, 409, restore.body);
  assert.equal(restore.json().code, 'LEGACY_WRITE_ON_V2_PAGE');

  assert.equal(f.legacyRows(f.v2PageId), 0);
  assert.equal(existsSync(f.folder(f.v2PageId)), false);
  assert.deepEqual(readHead(f.app.db, f.v2PageId), headBefore);
  // The refusal is audited even though the command rolled back.
  assert.equal(f.rejections(f.v2PageId), 2);
});

test('copy replacement on a v2 page is a new head revision that keeps the package, never a legacy draft', async (t) => {
  const f = await fixture(t);
  const before = readHead(f.app.db, f.v2PageId)!;
  const bundle = (await f.app.inject({ url: '/api/ai-governance/pages/' + f.v2PageId + '/copy-bundle' })).json();
  const res = await f.app.inject({
    method: 'POST',
    url: '/api/ai-governance/pages/' + f.v2PageId + '/apply-copy',
    payload: { expectedRevision: bundle.revision, specMd: '改过的旁注', replacements: [{ from: 'v2 正文', to: '新文案' }] }
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().replacedCount, 1);
  const after = readHead(f.app.db, f.v2PageId)!;
  // One new package (the spec update in the same request moves the head revision too).
  assert.ok(after.revision > before.revision);
  assert.notEqual(after.draft_package_id, before.draft_package_id);
  const packages = f.app.db.prepare('SELECT created_by FROM page_packages WHERE page_id=? ORDER BY rowid').all(f.v2PageId) as Array<{ created_by: string }>;
  assert.deepEqual(packages.map((p) => p.created_by), ['test', 'copy-advisor']);
  const draft = await f.app.inject({ method: 'GET', url: '/api/drafts/page_html/' + f.v2PageId });
  assert.match(draft.json().current.content, /新文案/);
  assert.equal((f.app.db.prepare('SELECT spec_md FROM pages WHERE id=?').get(f.v2PageId) as { spec_md: string }).spec_md, '改过的旁注');
  assert.equal(f.legacyRows(f.v2PageId), 0);
  assert.equal(existsSync(f.folder(f.v2PageId)), false);
});

test('pages without a v2 head refuse legacy draft saves, restores and copy edits too, and write nothing', async (t) => {
  const f = await fixture(t);
  const headless = await f.newPage('C-002-v1');
  // An old legacy draft row (migration input) stays readable and is never mutated by a refused write.
  f.app.db
    .prepare(
      `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
       VALUES ('wd_old', ?, 'page_html', ?, 'current', '<h1>旧稿</h1>', 'h1', '', 'test', '2026-01-01T00:00:00Z'),
              ('wd_older', ?, 'page_html', ?, 'previous', '<h1>更旧</h1>', 'h0', '', 'test', '2026-01-01T00:00:00Z')`
    )
    .run(f.project, headless, f.project, headless);
  const before = f.app.db.prepare("SELECT * FROM working_drafts WHERE entity_id=? ORDER BY slot").all(headless);

  const save = await f.app.inject({ method: 'PUT', url: '/api/drafts/page_html/' + headless, payload: { content: '<h1>新稿</h1>' } });
  assert.equal(save.statusCode, 409, save.body);
  assert.equal(save.json().code, 'LEGACY_WRITE_ON_V2_PAGE');
  assert.match(save.json().error, /原子原型 v2/);
  const restore = await f.app.inject({ method: 'POST', url: '/api/drafts/page_html/' + headless + '/restore-previous', payload: {} });
  assert.equal(restore.statusCode, 409, restore.body);
  assert.equal(restore.json().code, 'LEGACY_WRITE_ON_V2_PAGE');
  assert.deepEqual(f.app.db.prepare("SELECT * FROM working_drafts WHERE entity_id=? ORDER BY slot").all(headless), before);
  assert.equal(readHead(f.app.db, headless), null);
  assert.equal(existsSync(f.folder(headless)), false);
  assert.equal(f.rejections(headless), 2);
  // Reading the old content still works.
  const read = await f.app.inject({ method: 'GET', url: '/api/drafts/page_html/' + headless });
  assert.match(read.json().current.content, /旧稿/);

  // A brand-new page without any draft is refused the same way: no first legacy draft.
  const fresh = await f.newPage('C-003-v1');
  const first = await f.app.inject({ method: 'PUT', url: '/api/drafts/page_html/' + fresh, payload: { content: '<h1>第一稿</h1>' } });
  assert.equal(first.statusCode, 409, first.body);
  assert.equal(f.legacyRows(fresh), 0);
  assert.equal(existsSync(f.folder(fresh)), false);

  // PRD drafts are unaffected.
  const prd = await f.app.inject({ method: 'PUT', url: '/api/drafts/requirement_prd/' + f.req, payload: { content: '# PRD' } });
  assert.equal(prd.statusCode, 200, prd.body);
});

test('a page created with initial HTML gets an atomic v2 head; HTML failing the gate creates nothing', async (t) => {
  const f = await fixture(t);
  const created = await f.call('POST', '/api/requirements/' + f.req + '/pages', {
    title: '带初稿', code: 'C-010-v1', initialHtml: page('<h1>初始原型</h1>')
  });
  const head = readHead(f.app.db, created.id);
  assert.ok(head, 'initial HTML is committed as the first v2 head');
  assert.equal(head.revision, 1);
  const pkg = f.app.db.prepare('SELECT origin FROM page_packages WHERE id=?').get(head.draft_package_id) as { origin: string };
  assert.equal(pkg.origin, 'editor');
  assert.equal(f.legacyRows(created.id), 0);
  assert.equal(existsSync(f.folder(created.id)), false);

  const pagesBefore = Number((f.app.db.prepare('SELECT COUNT(*) AS n FROM pages').get() as { n: number }).n);
  for (const url of ['/api/requirements/' + f.req + '/pages', '/api/projects/' + f.project + '/requirements/' + f.req + '/pages']) {
    const refused = await f.app.inject({
      method: 'POST', url, payload: { title: '坏初稿', code: 'C-011-v1', initialHtml: page('<a href="other.html">旧版跳转</a>') }
    });
    assert.equal(refused.statusCode, 422, refused.body);
    assert.equal(refused.json().code, 'ATOMIC_GATE_REJECTED');
    assert.match(refused.json().error, /初始原型未通过原子原型 v2 门禁/);
  }
  assert.equal(Number((f.app.db.prepare('SELECT COUNT(*) AS n FROM pages').get() as { n: number }).n), pagesBefore);
  assert.equal(Number((f.app.db.prepare("SELECT COUNT(*) AS n FROM working_drafts WHERE entity_type='page_html'").get() as { n: number }).n), 0);
});

test('the editable draft of a v2 page is its head package, never a stale legacy draft', async (t) => {
  const f = await fixture(t);
  // A legacy draft row left from before the page moved to v2.
  f.app.db
    .prepare(
      `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
       VALUES ('wd_stale', ?, 'page_html', ?, 'current', '<h1>旧稿</h1>', 'x', '', 'test', '2026-01-01T00:00:00Z'),
              ('wd_prev', ?, 'page_html', ?, 'previous', '<h1>更旧</h1>', 'y', '', 'test', '2026-01-01T00:00:00Z')`
    )
    .run(f.project, f.v2PageId, f.project, f.v2PageId);
  const res = await f.app.inject({ method: 'GET', url: '/api/drafts/page_html/' + f.v2PageId });
  assert.equal(res.statusCode, 200, res.body);
  const draft = res.json();
  assert.equal(draft.revision, 'v2:' + readHead(f.app.db, f.v2PageId)!.revision);
  assert.match(draft.current.content, /v2 正文/);
  assert.equal(draft.previous, null);
});
