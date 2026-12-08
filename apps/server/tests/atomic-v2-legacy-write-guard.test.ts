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

test('copy replacement is refused on a v2 page before touching the spec or the draft', async (t) => {
  const f = await fixture(t);
  const res = await f.app.inject({
    method: 'POST',
    url: '/api/ai-governance/pages/' + f.v2PageId + '/apply-copy',
    payload: { specMd: '改过的旁注', replacements: [{ from: 'v2 正文', to: '新文案' }] }
  });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().code, 'LEGACY_WRITE_ON_V2_PAGE');
  const spec = f.app.db.prepare('SELECT spec_md FROM pages WHERE id=?').get(f.v2PageId) as { spec_md: string };
  assert.notEqual(spec.spec_md, '改过的旁注');
  assert.equal(f.legacyRows(f.v2PageId), 0);
  assert.equal(existsSync(f.folder(f.v2PageId)), false);
});

test('pages without a v2 head still save and restore legacy drafts', async (t) => {
  const f = await fixture(t);
  const legacy = await f.newPage('C-002-v1');
  const first = await f.call('PUT', '/api/drafts/page_html/' + legacy, { content: '<h1>第一稿</h1>' });
  const second = await f.call('PUT', '/api/drafts/page_html/' + legacy, { content: '<h1>第二稿</h1>', expectedRevision: first.revision });
  const restored = await f.call('POST', '/api/drafts/page_html/' + legacy + '/restore-previous', { expectedRevision: second.revision });
  assert.match(restored.current.content, /第一稿/);
  assert.equal(existsSync(f.folder(legacy)), true);
  assert.equal(f.rejections(legacy), 0);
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
