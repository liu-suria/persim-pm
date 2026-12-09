import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { HTTPMethods } from 'fastify';
import { createApp } from '../src/app.js';
import { executeProductTool, type ProductMcpActor } from '../src/modules/mcp/server.js';
import { runRestoreDrill, runSqliteMaintenance } from '../src/db/maintenance.js';

test('cited decisions retain their signed version, follow live permissions and recover on an empty instance', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'persim-material-recovery-'));
  const dbPath = join(dir, 'project.sqlite');
  const app = await createApp({ dbPath, requireAuth: false, seedDemo: false });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const call = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>, error?: number) => {
    const r = await app.inject({ method, url, payload });
    if (error) assert.equal(r.statusCode, error, r.body);
    else assert.ok(r.statusCode < 300, r.body);
    return r.json();
  };
  const project = (await call('POST', '/api/projects', { name: '战略试点' })).id;
  const other = (await call('POST', '/api/projects', { name: '另一个项目' })).id;
  const prefix = '/api/projects/' + project,
    base = prefix + '/materials';
  const req = (await call('POST', prefix + '/requirements', { title: '试点范围' })).id;
  const order = (await call('POST', prefix + '/work-orders', { goal: '确认试点范围', requirementId: req })).workOrder
    .id;
  const raw = '负责人批准仅在南区试行',
    nextRaw = '负责人批准在北区扩展';
  const rights = { visibility: 'requirement', requirementId: req, allowAgent: true };
  const source = base + '/' + (await call('POST', base, { kind: 'strategy', title: '经营会决定', raw, ...rights })).id;
  const createDraft = async (text: string) => {
    const m = await call('GET', source),
      version = source + '/versions/' + m.version.id;
    await call('POST', version + '/candidates', {
      statement: text,
      locator: '第 1 行',
      quote: text,
      scope: '首批门店'
    });
    const id = (await call('GET', source)).findings[0].id;
    return { id, version, review: version + '/review/' + id, versionId: m.version.id };
  };
  const actor: ProductMcpActor = {
    source: 'session',
    workbenchRole: 'pm',
    actor: 'reviewer',
    projectScope: new Set([project]),
    allowedRequirementIds: new Set([req])
  };
  const tool = (name: string, args: Record<string, unknown>, overrides: Partial<ProductMcpActor> = {}) =>
    executeProductTool(app.db, name, ['search_project_knowledge', 'get_project_evidence'].includes(name) ? { projectId: project, ...args } : args, { ...actor, ...overrides }, '');
  const first = await createDraft(raw);
  const evidence = (overrides: Partial<ProductMcpActor> = {}) =>
    tool('get_project_evidence', { findingId: first.id }, overrides);
  assert.equal(evidence().isError, true);
  const decision = {
    action: 'confirm',
    classification: 'decision',
    decisionMaker: '运营负责人',
    effectiveOn: '2026-11-01'
  };
  await call('POST', first.review, { action: 'confirm' }, 422);
  await call('POST', first.review, { ...decision, effectiveOn: '2026-02-31' }, 400);
  await call('POST', first.review, decision);
  const cited = JSON.parse(evidence().content[0].text);
  assert.equal(cited.decisionMaker, decision.decisionMaker);
  assert.equal(cited.locator, '第 1 行');
  assert.equal(JSON.parse(tool('search_project_knowledge', { query: '南区' }).content[0].text).items[0].id, first.id);
  for (const denied of [
    { allowedRequirementIds: new Set<string>() },
    { canViewPrd: false },
    { projectScope: new Set([other]) }
  ])
    assert.equal(evidence(denied).isError, true);
  assert.equal(
    tool('get_project_evidence', { projectId: other, findingId: first.id }, { projectScope: null }).isError,
    true
  );
  const pin = (type: string, target: string, findingId: string) =>
    call('POST', base + '/references', { type, target, findingId });
  await pin('work_order', order, first.id);
  await pin('requirement', req, first.id);
  assert.deepEqual(new Set((await call('GET', source)).usedBy.map((r: { id: string }) => r.id)), new Set([order, req]));
  const orderPath = '/api/work-orders/' + order;
  const confirm = () =>
    call('POST', orderPath + '/stage-action', { action: 'confirm_scope', scope: { acceptance: ['复核首批门店'] } });
  await confirm();
  const original = await call('GET', orderPath + '/brief');
  const historical = orderPath + '/brief?briefVersionId=' + original.version.id;
  assert.ok(original.fullBrief.includes(raw));
  assert.ok(original.fullBrief.includes(decision.effectiveOn));
  assert.ok(
    tool('get_work_order_brief', { workOrderId: order, briefVersionId: original.version.id }).content[0].text.includes(
      raw
    )
  );
  await call('POST', source + '/versions', { base: 1, format: 'text', raw: nextRaw });
  const second = await createDraft(nextRaw);
  await call('POST', second.review, { ...decision, supersedes: first.id });
  await pin('work_order', order, second.id);
  const old = await call('GET', historical);
  assert.ok(old.fullBrief.includes(raw) && !old.fullBrief.includes(nextRaw));
  assert.ok(old.fullBrief.includes('后续已有替代结论'));
  await confirm();
  const current = await call('GET', orderPath + '/brief');
  assert.ok(current.version.number > original.version.number);
  assert.ok(current.fullBrief.includes(nextRaw) && !current.fullBrief.includes(raw));

  const backupFile = runSqliteMaintenance(app.db, dbPath, { createBackup: true }).backupFile;
  assert.ok(backupFile);
  const backup = join(dir, 'backups', backupFile);
  assert.equal(runRestoreDrill(backup).ok, true);
  const restore = join(dir, 'empty');
  mkdirSync(restore);
  const recovered = join(restore, 'restored.sqlite');
  copyFileSync(backup, recovered);
  const restored = await createApp({ dbPath: recovered, requireAuth: false, seedDemo: false });
  try {
    const m = (await restored.inject({ url: source + '?version=' + first.versionId })).json();
    assert.equal(m.version.digest, createHash('sha256').update(raw).digest('hex'));
    assert.equal(m.raw, raw);
    assert.deepEqual(m.usedBy, (await call('GET', source + '?version=' + first.versionId)).usedBy);
    assert.equal(m.findings[0].decisionMaker, decision.decisionMaker);
    assert.equal(m.findings[0].locator, cited.locator);
    assert.equal(m.source.requirementId, req);
    assert.equal(m.findings[0].reviewedBy, cited.reviewedBy);
    assert.equal((await restored.inject({ url: historical })).json().fullBrief, old.fullBrief);
  } finally {
    await restored.close();
  }

  await call('PATCH', source + '/policy', { ...rights, allowAgent: false, revision: 1 });
  assert.equal(evidence().isError, true);
  for (const path of [historical, orderPath + '/brief']) {
    const r = await call('GET', path);
    assert.ok(!JSON.stringify(r).includes(raw) && !JSON.stringify(r).includes(nextRaw));
  }
  const relay = tool('get_work_order_relay', { workOrderId: order });
  assert.ok(!relay.isError, relay.content[0].text);
  assert.ok(!relay.content[0].text.includes(nextRaw));
  assert.equal((await call('GET', source)).raw, nextRaw);
  const redacted = await app.inject({ url: '/api/system/database-backup' });
  assert.equal(redacted.statusCode, 200);
  assert.equal(redacted.rawPayload.includes(Buffer.from(raw)), false);
  assert.equal(redacted.rawPayload.includes(Buffer.from(nextRaw)), false);
});

test('materials, search, references and MCP use workbench access when both cookies are sent', async (t) => {
  const { createApp: authenticatedApp } = await import('./fixtures/authenticated-setup.js');
  const app = await authenticatedApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Materials-Trial-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  assert.ok(setup.statusCode < 300, setup.body);
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  const req = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>, session = cookie) => {
    return app.inject({ method, url, payload, headers: { cookie: session } });
  };
  const post = async (url: string, body: Record<string, unknown>) => {
    const result = await req('POST', url, body);
    assert.ok(result.statusCode < 300, result.body);
    return result.json();
  };
  const reviewHost = 'materials.example.test';
  const project = (await post('/api/projects', { name: '权限试点', publicDomain: reviewHost })).id;
  const prefix = '/api/projects/' + project,
    base = prefix + '/materials';
  const visible = (await post(prefix + '/requirements', { title: '授权需求' })).id;
  const hidden = (await post(prefix + '/requirements', { title: '隐藏需求' })).id;
  const rows = [];
  for (const [title, visibility, requirementId] of [
    ['可见证据', 'requirement', visible],
    ['隐私证据', 'private', visible],
    ['其他范围证据', 'requirement', hidden],
    ['项目全量证据', 'project', null]
  ]) {
    const raw = title + '独立客户原话';
    const { id } = await post(base, {
      title,
      kind: 'research',
      raw,
      visibility,
      requirementId,
      allowAgent: visibility !== 'private'
    });
    const source = base + '/' + id;
    const v = source + '/versions/' + (await req('GET', source)).json().version.id;
    await post(v + '/candidates', { statement: raw, quote: raw, scope: '访谈', locator: '第 1 行' });
    const f = (await req('GET', source)).json().findings[0].id;
    await post(v + '/review/' + f, { action: 'confirm' });
    await post(base + '/references', { type: 'requirement', target: visible, findingId: f });
    rows.push({ id, f, title });
  }
  await post(prefix + '/members', {
    username: 'partial',
    password,
    role: 'pm',
    scopeType: 'requirement',
    scopeIds: [visible]
  });
  const login = await app.inject({
    method: 'POST',
    url: prefix + '/review-login',
    headers: { host: reviewHost },
    payload: { username: 'partial', password }
  });
  const token = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)?.[0];
  assert.ok(token, login.body);
  const session = cookie + '; ' + token;
  const get = async (url: string) => await req('GET', url, undefined, session);
  for (const url of [
    base,
    base + '/knowledge',
    '/api/search?q=证据&kind=knowledge',
    base + '/references?type=requirement&target=' + visible
  ]) {
    const result = await get(url);
    assert.equal(result.statusCode, 200, result.body);
    assert.match(result.body, /可见证据/);
    const workbench = await req('GET', url);
    assert.deepEqual(result.json(), workbench.json());
    assert.match(result.body, /其他范围证据/);
  }
  for (const item of rows) {
    const detail = await get(base + '/' + item.id);
    assert.equal(detail.statusCode, 200, detail.body);
    const mcp = await req(
      'POST',
      '/mcp',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_project_evidence', arguments: { projectId: project, findingId: item.f } }
      },
      session
    );
    assert.equal(mcp.statusCode, 200, mcp.body);
    assert.equal(!!mcp.json().result.isError, item.title === '隐私证据', mcp.body);
  }
  app.db.prepare("UPDATE project_members SET can_view_prd=0 WHERE project_id=? AND username='partial'").run(project);
  const knowledge = await get(base + '/knowledge');
  assert.deepEqual(knowledge.json().items, (await req('GET', base + '/knowledge')).json().items);
  assert.equal((await req('GET', base + '/knowledge', undefined, token)).statusCode, 401);
});

test('a reviewer must verify operational model numbers in both the finding and its scope against the quote', async (t) => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const post = async (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload });
  const project = (await post('/api/projects', { name: '数值验证' })).json().id,
    base = '/api/projects/' + project + '/materials';
  const raw = '南区门店试点率９％';
  const id = (await post(base, { title: '试点', kind: 'operations', raw })).json().id;
  const v = (await app.inject({ url: base + '/' + id })).json().version.id;
  const review = base + '/' + id + '/versions/' + v + '/review/';
  for (const [i, scope] of ['覆盖90%门店', '覆盖９％门店'].entries()) {
    app.db
      .prepare(
        "INSERT INTO material_findings(id,version_id,statement,locator,quote,scope,method) VALUES (?,?,?,'第 1 行',?,?,'ai')"
      )
      .run('numeric-' + i, v, '范围有限', raw, scope);
    const check = (checkedNumbers: boolean) => post(review + 'numeric-' + i, { action: 'confirm', checkedNumbers });
    assert.equal((await check(false)).statusCode, 422);
    const result = await check(true);
    assert.equal(result.statusCode, i === 0 ? 422 : 200, result.body);
  }
});
