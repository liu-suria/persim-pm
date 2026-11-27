import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { buildPageDirectory } from '../../web/src/review-site/page-directory.js';
import type { ReviewPage, ReviewRequirement } from '../../web/src/review-site/types.js';

let app: FastifyInstance, root: string, project: string, req: string, page: string, token: string;
async function call(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const r = await app.inject({ method, url, payload });
  assert.ok(r.statusCode < 300, r.statusCode + ' ' + url + ' ' + r.body.slice(0, 160));
  return r.json();
}
async function product(name: string, args: Record<string, unknown>) {
  const r = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: { authorization: 'Bearer ' + token },
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args }
    }
  });
  assert.equal(r.statusCode, 200);
  return JSON.parse(r.json().result.content[0].text);
}
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'suria-draft-'));
  app = await createApp({ dbPath: join(root, 'local.sqlite'), requireAuth: false, logger: false });
  project = (await call('POST', '/api/projects', { slug: 'draft-test', name: '草稿验证' })).id;
  req = (await call('POST', '/api/projects/' + project + '/requirements', { code: 'REQ-001', title: '编辑' }))
    .id;
  page = (
    await call('POST', '/api/requirements/' + req + '/pages', {
      code: 'PAGE-A',
      entryFile: 'index.html',
      title: '页面 A'
    })
  ).id;
  token = (
    await call('POST', '/api/projects/' + project + '/dev-tokens', { label: '草稿测试', track: 'product' })
  ).token;
});
afterEach(async () => {
  await app.close();
  rmSync(root, { recursive: true, force: true });
});

it('prevents simultaneous edits, stale milestone confirmation, and a stale restore, retaining both slots', async () => {
  const url = '/api/drafts/requirement_prd/' + req;
  const empty = await call('GET', url);
  assert.equal(empty.revision, null);
  const first = await call('PUT', url, { content: '第一稿', expectedRevision: empty.revision });
  const staleMcp = await product('get_working_draft', { entityType: 'requirement_prd', entityId: req });
  assert.equal(staleMcp.revision, first.revision);
  const second = await call('PUT', url, { content: '负责人新稿', expectedRevision: first.revision });
  const mcpLost = await product('create_or_update_requirement', {
    requirementId: req,
    title: '并发元数据',
    prdMarkdown: 'AI 稿',
    expectedRevision: staleMcp.revision
  });
  assert.equal(mcpLost.status, 409);
  assert.equal(app.db.prepare('SELECT title FROM requirements WHERE id=?').get(req)?.title, '编辑');
  const latest = await product('get_working_draft', { entityType: 'requirement_prd', entityId: req });
  const ai = await product('save_prd_draft', {
    requirementId: req,
    content: '合并后的 AI 稿',
    expectedRevision: latest.revision
  });
  const afterAI = await call('GET', url);
  assert.equal(afterAI.revision, ai.revision);
  assert.equal(afterAI.current.content, '合并后的 AI 稿');
  assert.equal(afterAI.previous.content, '负责人新稿');
  for (const [method, path, payload] of [
    ['PUT', url, { content: '旧窗口内容', expectedRevision: second.revision }],
    ['POST', url + '/restore-previous', { expectedRevision: first.revision }],
    ['POST', url + '/confirm', { expectedRevision: second.revision }],
    ['PUT', url, { content: '盲覆盖' }]
  ] as const) {
    assert.equal((await app.inject({ method, url: path, payload })).statusCode, 409);
    assert.deepEqual(await call('GET', url), afterAI);
  }
  const restored = await call('POST', url + '/restore', { expectedRevision: afterAI.revision });
  assert.equal(restored.current.content, '负责人新稿');
  assert.equal(restored.previous.content, '合并后的 AI 稿');
  assert.notEqual(restored.revision, second.revision);
  assert.equal(
    (
      await app.inject({
        method: 'PUT',
        url,
        payload: { content: 'ABA 旧稿', expectedRevision: second.revision }
      })
    ).statusCode,
    409
  );
});

it('compares the base of a migrated file, and rejects an MCP stale update before it writes page metadata or assets', async () => {
  const dir = join(root, 'assets', 'draft-test', 'pages', page);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), '迁移稿');
  const url = '/api/drafts/page_html/' + page;
  const base = await call('GET', url);
  assert.equal(base.current.content, '迁移稿');
  writeFileSync(join(dir, 'index.html'), '另一次迁移');
  assert.equal(
    (
      await app.inject({
        method: 'PUT',
        url,
        payload: { content: '旧页面', expectedRevision: base.revision }
      })
    ).statusCode,
    409
  );
  const remote = await product('get_working_draft', { entityType: 'page_html', entityId: page });
  const human = await call('PUT', url, { content: '人工修改', expectedRevision: remote.revision });
  assert.equal(human.previous.content, '另一次迁移');
  const ai = await product('create_or_update_page', {
    requirementId: req,
    pageId: page,
    title: '失效更新',
    htmlContent: '过期 AI 稿',
    assets: { 'page.css': 'obsolete' },
    expectedRevision: remote.revision
  });
  assert.equal(ai.status, 409);
  assert.equal(app.db.prepare('SELECT title FROM pages WHERE id=?').get(page)?.title, '页面 A');
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), '人工修改');
  const saved = await product('create_or_update_page', {
    requirementId: req,
    pageId: page,
    assets: { 'page.css': 'A' },
    expectedRevision: human.revision
  });
  assert.notEqual(saved.revision, human.revision);
  assert.equal((await call('GET', url)).current.content, '人工修改');
  assert.equal(readFileSync(join(dir, 'page.css'), 'utf8'), 'A');
});

it('filters the current logical page while historical requirement searches resolve to its newest instance', () => {
  const page = (
    id: string,
    requirementId: string,
    status: string,
    updatedAt: string,
    confirmedVersion: number
  ) =>
    ({
      id,
      requirementId,
      status,
      updatedAt,
      confirmedVersion,
      endpointId: 'mobile',
      code: 'M-C03',
      title: '我的'
    }) as ReviewPage;
  const old = page('old', 'r16', 'done', '2026-09-01', 1);
  const current = page('new', 'r23', 'organizing', '2026-11-20', 2);
  const historicalTie = page('tie', 'r99', 'done', '2026-11-20', 1);
  const reqs = [
    { id: 'r16', code: 'GM-016', title: '历史' },
    { id: 'r23', code: 'GM-023', title: '当前' },
    { id: 'r99', code: 'GM-099', title: '其他' }
  ] as ReviewRequirement[];
  const filter = (status: string, search = '') =>
    buildPageDirectory([old, current, historicalTie], reqs, [], {
      status,
      search,
      endpointId: 'all',
      priority: 'all',
      version: 'all'
    }).flatMap((group) => group.items);
  assert.deepEqual(filter('done'), []);
  assert.equal(filter('organizing', 'GM-016')[0].latest.id, 'new');
  assert.deepEqual(
    filter('all')[0].allInstances.map((p) => p.id),
    ['old', 'new', 'tie']
  );
});
