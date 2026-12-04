import assert from 'node:assert/strict';
import test from 'node:test';
import type { HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';

test('import previews Markdown, validates each selected section and replays the committed batch within its project', async () => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  let cookie = '';
  const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { cookie }, payload });
  const password = 'P@ss_temporary-82!';
  const login = async (url: string, username: string) => {
    const res = await send('POST', url, { username, password });
    assert.ok(res.statusCode < 300, res.body);
    cookie = res.cookies[0]!.name + '=' + res.cookies[0]!.value;
  };
  try {
    await login('/api/auth/setup', 'import-owner');
    const project = (await send('POST', '/api/projects', { name: '采购', slug: 'procurement' })).json().id;
    const other = (await send('POST', '/api/projects', { name: '结算', slug: 'settlement' })).json().id;
    const url = '/api/projects/' + project + '/requirements/import-document';
    const endpoint = (
      await send('POST', '/api/projects/' + other + '/endpoints', { name: 'iOS', kind: 'mobile' })
    ).json().id;
    assert.ok(endpoint);
    const body = {
      filename: '采购.md',
      content: '\ufeff# 采购单\r\n\u0060\u0060\u0060md\n## 示例\n\u0060\u0060\u0060\n## 验收\n签收\n### 回款',
    };
    const preview = await send('POST', url, { ...body, preview: true });
    assert.equal(preview.statusCode, 200, preview.body);
    assert.deepEqual(
      preview.json().sections.map((s: { title: string }) => s.title),
      ['采购单', '验收', '回款'],
    );
    const count = () => app.db.prepare('SELECT count(*) n FROM requirements WHERE project_id=?').get(project)!.n;
    assert.equal(count(), 0);
    for (const extra of [
      { selectedSections: [1, 3] },
      { selectedSections: [1, 1] },
      { selectedSections: [] },
      { endpointId: endpoint },
    ]) {
      const failed = await send('POST', url, { ...body, ...extra });
      assert.equal(failed.statusCode, 400, failed.body);
      assert.equal(count(), 0);
    }
    assert.equal(
      (await send('POST', url, { content: Array.from({ length: 51 }, (_, n) => '# 第' + n + '段').join('\n') }))
        .statusCode,
      400,
    );
    assert.equal((await send('POST', url, { content: 'a'.repeat(1024 * 1024 + 1) })).statusCode, 413);
    const data = { ...body, selectedSections: [2, 0], requestId: 'integration-test-retry' };
    const [first, retry] = await Promise.all([send('POST', url, data), send('POST', url, data)]);
    assert.equal(first.statusCode, 201, first.body);
    assert.deepEqual(first.json(), retry.json());
    assert.equal(count(), 2);
    assert.equal(first.json().importedCount, 2);
    const [req1, req2] = first.json().requirements;
    assert.notEqual(req1.code, req2.code);
    assert.equal(req2.title, '回款');
    assert.match((await send('GET', '/api/drafts/requirement_prd/' + req1.id)).json().current.content, /## 示例/);
    assert.equal((await send('POST', url, { ...data, selectedSections: [1] })).statusCode, 409);
    assert.equal(count(), 2);

    const cases = '/api/projects/' + project + '/requirements/' + req1.id + '/qa-cases';
    const criteria = '/api/projects/' + project + '/requirements/' + req1.id + '/acceptance-items';
    assert.equal(
      (await send('POST', criteria, { title: '入库必须核对数量', thenText: '生成回单' })).statusCode,
      201,
    );
    const generate = () => send('POST', cases.replace('/qa-cases', '/generate-qa-cases'), {});
    const generated = await generate();
    assert.equal(generated.statusCode, 200, generated.body);
    assert.match(generated.body, /入库必须核对数量/);
    assert.equal((await generate()).json().generatedCount, 0);
    const qa = await send('POST', cases, { title: '验证采购单' });
    assert.equal(qa.statusCode, 201, qa.body);
    const caseUrl = cases + '/' + qa.json().qaCase.id;
    assert.equal((await send('DELETE', '/api/requirements/' + req1.id)).statusCode, 200);
    assert.equal((await send('PATCH', caseUrl, { status: 'passed' })).statusCode, 404);
    assert.equal((await send('DELETE', caseUrl)).statusCode, 404);

    const account = await send('POST', '/api/workbench-users', {
      username: 'limited-pm',
      password,
      role: 'pm',
      projectIds: [other],
    });
    assert.equal(account.statusCode, 201, account.body);
    await login('/api/auth/login', 'limited-pm');
    assert.equal((await send('GET', '/api/auth/me')).json().user.projectScopeMode, 'selected');
    assert.equal((await send('POST', url, { ...data, preview: true })).statusCode, 403);
    assert.equal((await send('POST', url, data)).statusCode, 403);
    assert.equal((await send('GET', cases)).statusCode, 403);
    for (const path of [
      '/api/system/command-search?q=' + encodeURIComponent('回款'),
      '/api/search?q=' + encodeURIComponent('回款'),
    ]) {
      const res = await send('GET', path);
      assert.equal(res.statusCode, 200, res.body);
      assert.ok(!res.body.includes(req2.id));
    }
  } finally {
    await app.close();
  }
});
