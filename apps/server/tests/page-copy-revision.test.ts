import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { readHead } from '../src/modules/prototype-v2/heads.js';
import { saveAtomicPage } from './fixtures/atomic-page.js';

/**
 * The copy dialog sends the whole page note back. It must say which revision of the page (HTML and note) it
 * read, so a note someone else saved meanwhile is never overwritten: a stale revision is 409, a missing one 428.
 */
async function fixture() {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, logger: false });
  const post = async (url: string, payload: Record<string, unknown>) => (await app.inject({ method: 'POST', url, payload })).json();
  const project = await post('/api/projects', { name: '文案并发', slug: 'copy-revision' });
  const req = await post('/api/projects/' + project.id + '/requirements', { title: '需求' });
  const page = await post('/api/requirements/' + req.id + '/pages', { title: '页面' });
  saveAtomicPage(app.db, page.id, '<main><h1>旧标题</h1></main>');
  app.db.prepare('UPDATE pages SET spec_md = ? WHERE id = ?').run('A 读到的旁注', page.id);
  const route = '/api/ai-governance/pages/' + page.id;
  const spec = () => String(app.db.prepare('SELECT spec_md FROM pages WHERE id=?').get(page.id)?.spec_md);
  return { app, pageId: page.id as string, route, spec };
}

test('a copy apply against a revision read before someone else saved the note is refused and keeps their note', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  // A opens the dialog.
  const bundle = (await f.app.inject({ url: f.route + '/copy-bundle' })).json();
  assert.equal(typeof bundle.revision, 'string');
  // B saves the note (a note save moves the head revision too).
  f.app.db.prepare('UPDATE pages SET spec_md = ? WHERE id = ?').run('B 刚保存的旁注', f.pageId);
  const headBefore = readHead(f.app.db, f.pageId)!;
  // A applies one replacement with its old note and revision.
  const res = await f.app.inject({
    method: 'POST',
    url: f.route + '/apply-copy',
    payload: { expectedRevision: bundle.revision, specMd: bundle.specMd, replacements: [{ from: '旧标题', to: '新标题' }] }
  });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(f.spec(), 'B 刚保存的旁注');
  assert.equal(readHead(f.app.db, f.pageId)!.revision, headBefore.revision);
});

test('sending the page note without the revision it was read at is refused with 428', async (t) => {
  const f = await fixture();
  t.after(() => f.app.close());
  const res = await f.app.inject({
    method: 'POST',
    url: f.route + '/apply-copy',
    payload: { specMd: '覆盖', replacements: [{ from: '旧标题', to: '新标题' }] }
  });
  assert.equal(res.statusCode, 428, res.body);
  assert.equal(f.spec(), 'A 读到的旁注');

  // With the current revision the same request saves both the replacement and the note.
  const bundle = (await f.app.inject({ url: f.route + '/copy-bundle' })).json();
  const ok = await f.app.inject({
    method: 'POST',
    url: f.route + '/apply-copy',
    payload: { expectedRevision: bundle.revision, specMd: '新的旁注', replacements: [{ from: '旧标题', to: '新标题' }] }
  });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().replacedCount, 1);
  assert.equal(f.spec(), '新的旁注');
});
