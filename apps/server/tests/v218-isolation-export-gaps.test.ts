import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import { outbound } from '../src/utils/outbound.js';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { withPageFileTransaction } from '../src/modules/drafts/page-files.js';
import { resolveReviewSiteProject } from '../src/modules/isolation/host-guard.js';
import { isMainEntryFile } from '../src/modules/review-access/review-actor.js';
import { snapshotRows } from '../src/modules/review-access/snapshot-store.js';

describe('v2.18 isolation and exports', () => {
  let app: FastifyInstance, root: string;
  let admin: string, pm: string, dev: string, designer: string;
  let alpha: string, beta: string, requirementId: string;
  const password = 'Test-only-pass-218';
  const host = 'alpha.review.example';
  const guardUrl = '/api/ai-governance/lint-guards';
  const request = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) =>
    app.inject({ method, url, payload, headers: { cookie } });

  async function post(url: string, payload: Record<string, unknown>) {
    const res = await request('POST', url, payload);
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  }
  async function login(url: string, username: string) {
    const res = await app.inject({ method: 'POST', url, payload: { username, password } });
    assert.ok(res.statusCode < 300, res.body);
    const cookie = res.cookies.find(c => c.name === 'suria_v2_session');
    assert.ok(cookie);
    return cookie.name + '=' + cookie.value;
  }
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'suria-v218-gaps-'));
    app = await createApp({ dbPath: join(root, 'fixture.sqlite'), seedDemo: false, requireAuth: true });
    admin = await login('/api/auth/setup', 'admin');
    alpha = (await post('/api/projects', { name: 'Alpha', slug: 'alpha', publicDomain: host })).id;
    beta = (await post('/api/projects', { name: 'Beta', slug: 'beta' })).id;
    requirementId = (await post('/api/projects/' + alpha + '/requirements', { title: '需求' })).id;
    for (const role of ['pm', 'dev', 'designer']) {
      await post('/api/workbench-users', { username: role + '218', password, role, projectIds: [alpha] });
    }
    pm = await login('/api/auth/login', 'pm218');
    dev = await login('/api/auth/login', 'dev218');
    designer = await login('/api/auth/login', 'designer218');
  });
  after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('keeps dotted and mixed-case review hosts bound after archiving', async () => {
    const domain = 'archive.review.example';
    const id = (await post('/api/projects', { name: 'Archive', slug: 'archive', publicDomain: domain })).id;
    const own = await post('/api/projects/' + id + '/guest-links', { scopeType: 'project', label: '本项目' });
    const foreign = await post('/api/projects/' + beta + '/guest-links', { scopeType: 'project', label: '其他项目' });
    const hosts = [domain, domain.toUpperCase(), domain + '.', domain.toUpperCase() + '.:443'];
    for (const name of hosts) assert.equal(resolveReviewSiteProject(app.db, name)?.id, id);
    const archive = await request('PATCH', '/api/projects/' + id, { status: 'archived' });
    assert.equal(archive.statusCode, 200, archive.body);
    for (const name of hosts) {
      assert.equal(resolveReviewSiteProject(app.db, name)?.id, id);
      const context = await app.inject({ url: '/api/site-context?mode=formal-review&project=' + beta, headers: { host: name } });
      assert.equal(context.statusCode, 200);
      assert.equal(context.json().project.id, id);
      for (const link of [own, foreign]) {
        for (const method of ['GET', 'HEAD', 'POST'] as const) {
          const url = link.sharePath + (method === 'POST' ? '/verify' : '');
          const res = await app.inject({ method, url, headers: { host: name } });
          assert.equal(res.statusCode, 404);
          assert.equal(res.headers['set-cookie'], undefined);
        }
      }
    }
  });

  for (const method of ['POST', 'PATCH'] as const) {
    it(method + ' validates rule and lesson ownership before mutating lint guards', async () => {
      const base = { scope: 'project', projectId: alpha, title: '检查', pattern: 'sample', fixHint: '修正', scanBaselineNow: false };
      const rule = (project: string | null) => {
        const id = method + '-rule-' + project;
        app.db.prepare('INSERT INTO knowledge_rules(id, project_id, scope, title, content, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, project, project ? 'project' : 'global', '规则', '内容', '2026-01-01');
        return id;
      };
      const lesson = (project: string) => {
        const id = method + '-lesson-' + project;
        app.db.prepare('INSERT INTO work_order_lessons(id, project_id, title, summary, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, project, '经验', '摘要', '2026-01-01');
        return id;
      };
      const local = rule(alpha), other = rule(beta), global = rule(null);
      const localLesson = lesson(alpha), otherLesson = lesson(beta);
      const url = method === 'POST' ? guardUrl : guardUrl + '/' + (await post(guardUrl, base)).guard.id;
      const send = (refs: Record<string, unknown>, cookie = pm) => request(method, url, { ...base, ...refs }, cookie);
      const beforeCount = app.db.prepare('SELECT count(*) AS n FROM custom_lint_guards').get()?.n;
      for (const refs of [{ linkedRuleId: other }, { lessonId: otherLesson }, { linkedRuleId: global },
        { linkedRuleId: 'missing' }, { lessonId: 'missing' }, { linkedRuleId: local, lessonId: otherLesson }]) {
        const res = await send(refs);
        assert.ok([400, 403].includes(res.statusCode), res.body);
      }
      assert.equal(app.db.prepare('SELECT count(*) AS n FROM custom_lint_guards').get()?.n, beforeCount);
      assert.equal(app.db.prepare('SELECT enforced_by_guard_id FROM knowledge_rules WHERE id=?').get(local)?.enforced_by_guard_id, null);
      assert.equal(app.db.prepare('SELECT status FROM work_order_lessons WHERE id=?').get(otherLesson)?.status, 'candidate');
      assert.ok([400, 403].includes((await send({ linkedRuleId: other }, admin)).statusCode));
      const own = await send({ linkedRuleId: local, lessonId: localLesson });
      assert.equal(own.statusCode, method === 'POST' ? 201 : 200, own.body);
      assert.equal(app.db.prepare('SELECT status FROM work_order_lessons WHERE id=?').get(localLesson)?.status, 'adopted');
      const globalAllowed = await send({ linkedRuleId: global }, admin);
      assert.equal(globalAllowed.statusCode, method === 'POST' ? 201 : 200, globalAllowed.body);
      if (method === 'PATCH') {
        assert.equal((await send({ linkedRuleId: null })).statusCode, 403, 'unlinking also writes to the global rule');
      }
    });
  }

  it('HEAD on a guest link preserves visit state and issues no cookie', async () => {
    const link = await post('/api/projects/' + alpha + '/guest-links', { scopeType: 'project', label: '访客' });
    const state = () => app.db.prepare('SELECT access_count, last_accessed_at FROM guest_links WHERE id=?').get(link.link.id);
    const before = state();
    const head = await app.inject({ method: 'HEAD', url: link.sharePath, headers: { host } });
    assert.equal(head.statusCode, 302);
    assert.equal(head.headers['set-cookie'], undefined);
    assert.equal(head.body, '');
    assert.deepEqual(state(), before);
    const get = await app.inject({ method: 'GET', url: link.sharePath, headers: { host } });
    assert.equal(get.headers.location, head.headers.location);
    assert.ok(get.cookies.some(c => c.name === 'suria_v2_guest'));
    assert.equal(state()?.access_count, 1);
  });

  it('refreshes a newly listed index mirror until an explicit screen replaces it', async () => {
    const page = await post('/api/requirements/' + requirementId + '/pages', { code: 'M-1', title: '页', entryFile: 'main.html' });
    const assets = join(root, 'assets');
    const save = (html: string, entries?: Array<{ file: string; html?: string }>) =>
      withPageFileTransaction(app.db, assets, stage => stage({ pageId: page.id, projectId: alpha, entryFile: 'main.html', html, entries, mirrorIndex: true }));
    const index = () => readFileSync(join(assets, 'alpha', 'pages', page.id, 'index.html'), 'utf8');
    save('旧主入口');
    save('新主入口', [{ file: 'index.html' }]);
    assert.equal(index(), '新主入口');
    assert.equal(isMainEntryFile(app.db, assets, alpha, page.id, 'index.html'), true);
    save('第三版');
    assert.equal(index(), '第三版');
    save('第四版', [{ file: 'index.html', html: '独立分屏' }]);
    save('第五版', [{ file: 'index.html' }]);
    assert.equal(index(), '独立分屏');
    assert.equal(isMainEntryFile(app.db, assets, alpha, page.id, 'index.html'), false);
  });

  it('advertises PATCH in the developer gateway preflight', async () => {
    const res = await app.inject({ method: 'OPTIONS', url: '/api/dev/issues/example', headers: {
      origin: 'https://client.example', 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization,content-type'
    } });
    assert.equal(res.statusCode, 204, res.body);
    assert.ok(String(res.headers['access-control-allow-methods']).split(/,\s*/).includes('PATCH'));
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.equal(res.headers['access-control-allow-credentials'], undefined);
  });

  it('pins menu exports to the displayed snapshot ID across same-name releases', async () => {
    const url = '/api/projects/' + alpha;
    const publish = async () => (await post(url + '/snapshots', { versionLabel: '同名版本', activate: true })).snapshot.id;
    const graph = async () => (await request('GET', url + '/page-graph?source=published')).json();
    const download = (id: string) => request('GET', url + '/menu-blueprint?format=json&source=published&versionId=' + encodeURIComponent(id));
    confirmReleaseFixture(app, alpha);
    const first = await publish();
    assert.equal((await graph()).publishedVersionId, first);
    const second = await publish();
    assert.notEqual(first, second);
    assert.equal((await download(first)).statusCode, 409);
    assert.equal((await graph()).publishedVersionId, second);
    assert.equal((await download(second)).statusCode, 200);
  });

  it('indexes only the selected requirement when merging frozen pages', () => {
    const other = { requirementId: 'b', get id() { assert.fail('indexed an unrelated manifest page'); } };
    const manifest = { pages: [{ id: 'p1', requirement_id: 'a', title: '冻结页' }, other], catalog: {
      pages: [{ id: 'p1' }, { id: 'p2', requirement_id: 'b' }]
    } };
    const rows = snapshotRows({ manifest } as unknown as Parameters<typeof snapshotRows>[0], 'pages', 'a');
    assert.deepEqual(rows.map(r => [r.id, r.title]), [['p1', '冻结页']]);
  });

  it('returns Chinese scope errors for endpoint references made with a project token', async () => {
    const token = (await post('/api/projects/' + alpha + '/dev-tokens', { track: 'product', label: 'fixture' })).token;
    const endpoint = (await post('/api/projects/' + beta + '/endpoints', { code: 'B', name: '端', kind: 'desktop' })).id;
    for (const args of [{ projectId: alpha, endpointId: endpoint }, { projectId: alpha, endpoint }, { projectId: beta, endpoint }]) {
      const res = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ui_library', arguments: args } } });
      const result = res.json().result;
      assert.equal(result.isError, true);
      assert.match(JSON.parse(result.content[0].text).error, /授权|权限|业务端/);
    }
  });

  it('restricts requirement polishing and keeps upstream error bodies private', async (t) => {
    const url = '/api/projects/' + alpha + '/requirements/polish-definition';
    const cfg = JSON.stringify({ baseUrl: 'https://llm.invalid', apiKey: 'test', model: 'mock' });
    app.db.prepare("INSERT INTO integrations(id, project_id, provider, name, config_json, updated_at) VALUES ('mock', ?, 'llm', 'mock', ?, '2026-01-01')").run(alpha, cfg);
    const fetch = t.mock.method(outbound, 'fetch', async () => Response.json({ choices: [{ message: { content: '{"goal":"确认范围"}' } }] }));
    const foreign = (await post('/api/projects/' + beta + '/requirements', { title: '其他需求' })).id;
    assert.equal((await request('POST', url, { title: '题目' }, dev)).statusCode, 403);
    for (const id of ['unknown', foreign]) assert.equal((await request('POST', url, { requirementId: id })).statusCode, 404);
    assert.equal(fetch.mock.callCount(), 0);
    for (const cookie of [admin, pm, designer]) {
      const res = await request('POST', url, { requirementId }, cookie);
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.json().definition.goal, '确认范围');
    }
    fetch.mock.mockImplementation(async () => new Response('private-upstream-marker', { status: 429 }));
    const failure = await request('POST', url, { title: '题目' });
    assert.equal(failure.statusCode, 502);
    assert.match(failure.json().error, /429/);
    assert.doesNotMatch(failure.body, /private-upstream-marker/);
    fetch.mock.mockImplementation(async () => new Response('private-upstream-marker'));
    const malformed = await request('POST', url, { title: '题目' });
    assert.equal(malformed.statusCode, 502);
    assert.doesNotMatch(malformed.body, /private-upstream-marker/);
  });
});
