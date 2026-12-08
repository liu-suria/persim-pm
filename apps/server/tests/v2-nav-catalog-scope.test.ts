import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { prepareAtomicPage } from '../src/modules/prototype-v2/prepare.js';

// A token scoped to some requirements must not learn from save warnings whether pages elsewhere exist.
it('the auto-loaded nav catalog stays inside the caller visible requirements', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const { id: projectId } = await post('/api/projects', { name: 'Scope', slug: 'nav-scope' });
  const project = '/api/projects/' + projectId;
  const { id: endpointId } = await post(project + '/endpoints', { name: 'Mobile', code: 'user', kind: 'mobile', codePrefix: 'C' });
  const { id: reqA } = await post(project + '/requirements', { title: 'A' });
  const { id: reqB } = await post(project + '/requirements', { title: 'B' });
  const source = await post(project + '/requirements/' + reqA + '/pages', { title: 'Source', endpointId });
  const hidden = await post(project + '/requirements/' + reqB + '/pages', { title: 'Hidden', endpointId });
  const hiddenKey = String(hidden.code).replace(/-v\d+$/i, '').toLowerCase();

  const save = (pageKey: string, visible?: Set<string>) => prepareAtomicPage(app.db, {
    projectId, pageId: source.id, endpointKind: 'mobile', visibleRequirementIds: visible,
    html: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>S</title></head>
<body><main><button data-nav="page:${pageKey}">Go</button></main></body></html>`,
  }).report.warnings.filter(w => w.ruleId === 'P2_NAV_RESOLVABLE').map(w => w.message);

  assert.deepEqual(save(hiddenKey), [], 'project-wide callers resolve the page');
  const scoped = new Set([reqA]);
  assert.equal(save(hiddenKey, scoped).length, 1);
  assert.deepEqual(save(hiddenKey, scoped), save('zz-404', scoped).map(m => m.replace('zz-404', hiddenKey)),
    'a scoped caller sees the same warning as for a page that does not exist');
});
