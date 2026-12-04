import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp as authenticatedApp } from './fixtures/authenticated-setup.js';
import { createApp } from '../src/app.js';

test('requirement observations lock the expectation at the review date and detect stale writers', async t => {
  const app = await createApp({ dbPath: ':memory:', requireAuth: false, seedDemo: false });
  t.after(() => app.close());
  const create = async (url: string, payload: Record<string, unknown>) => (await app.inject({ method: 'POST', url, payload })).json();
  const project = (await create('/api/projects', { name: '签收', slug: 'receipts' })).id;
  const other = (await create('/api/projects', { name: '发货', slug: 'shipping' })).id;
  const prefix = '/api/projects/' + project;
  const { id } = await create(prefix + '/requirements', { title: '凭证' });
  const url = prefix + '/requirements/' + id + '/outcome';
  const put = (payload: Record<string, unknown>, target = url) => app.inject({ method: 'PUT', url: target, payload });
  const before = (await app.inject({ url })).json();
  assert.equal(before.outcome, null);
  const future = new Date(Date.parse(before.today) + 86400000).toISOString().slice(0,10);
  const plan = { action: 'plan', revision: 0, expectation: '工单有凭证', observeOn: future };
  assert.equal((await put({ ...plan, observeOn: '2028-02-31' })).statusCode, 400);
  const foreign = url.replace(project, other);
  assert.equal((await app.inject({ url: foreign })).statusCode, 404);
  assert.equal((await put(plan, foreign)).statusCode, 404);
  assert.equal((await put(plan)).json().outcome.revision, 1);
  const review = { action: 'review', revision: 1, actual: '十单里九单有凭证', evidenceUrl: 'https://example.org/receipts', decision: 'adjust' };
  assert.equal((await put(review)).statusCode, 409);
  assert.equal((await put(plan)).statusCode, 409);
  assert.equal((await put({ ...plan, observeOn: before.today, revision: 1 })).json().outcome.revision, 2);
  assert.equal((await put({ ...plan, revision: 2 })).statusCode, 409);
  assert.equal((await put({ ...review, revision: 2, evidenceUrl: 'file:///tmp/report' })).statusCode, 400);
  const saved = await put({ ...review, revision: 2 });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().outcome.decision, 'adjust');
  assert.equal((await put({ ...review, revision: 2, decision: 'stop' })).statusCode, 409);
  assert.equal((await app.inject({ url })).json().outcome.revision, 3);

  app.db.prepare(`INSERT INTO project_versions(id,project_id,code,title,created_at,updated_at)
    VALUES ('receipt-v1',?,'v1','签收版本','now','now')`).run(project);
  app.db.prepare("INSERT INTO project_version_requirements VALUES ('receipt-v1',?)").run(id);
  app.db.prepare(`INSERT INTO version_retrospectives(id,project_id,version_id,summary,created_at,updated_at)
    VALUES ('receipt-retro',?,'receipt-v1','优化签收入口','now','now')`).run(project);
  assert.deepEqual((await app.inject({ url })).json().versions, [{ id: 'receipt-v1', code: 'v1', title: '签收版本', retrospective: '优化签收入口' }]);

  const bundle = (await app.inject({ url: prefix + '/export/portable' })).json();
  const futureBundle = { ...bundle, outcomes: bundle.outcomes.map((o: object) => ({ ...o, observeOn: future })) };
  const invalidCopy = await app.inject({ method: 'POST', url: '/api/projects/import-portable',
    payload: { bundle: futureBundle, newSlug: 'premature-report' } });
  assert.equal(invalidCopy.statusCode, 400);
  assert.equal(app.db.prepare("SELECT id FROM projects WHERE slug='premature-report'").get(), undefined);
  const plannedBundle = { ...futureBundle, outcomes: futureBundle.outcomes.map((o: object) => ({
    ...o, actual: null, evidenceUrl: null, decision: null,
  })) };
  const plannedCopy = await create('/api/projects/import-portable', { bundle: plannedBundle, newSlug: 'planned-receipts' });
  const [plannedReq] = (await app.inject({ url: '/api/projects/' + plannedCopy.projectId + '/requirements' })).json().requirements;
  const planned = (await app.inject({ url: '/api/projects/' + plannedCopy.projectId + '/requirements/' + plannedReq.id + '/outcome' })).json().outcome;
  assert.equal(planned.expectation, plan.expectation);
  assert.equal(planned.observeOn, future);
  assert.equal(planned.actual, null);
  const imported = await create('/api/projects/import-portable', { bundle, newSlug: 'receipt-copy' });
  const copied = (await app.inject({ url: '/api/projects/' + imported.projectId + '/requirements' })).json().requirements[0];
  const copiedUrl = '/api/projects/' + imported.projectId + '/requirements/' + copied.id + '/outcome';
  assert.notEqual(copied.id, id);
  assert.deepEqual((await app.inject({ url: copiedUrl })).json().outcome, { ...saved.json().outcome, revision: 1 });
  app.db.prepare('UPDATE requirements SET deleted_at=? WHERE id=?').run(before.today, id);
  assert.equal((await app.inject({ url })).statusCode, 404);
  assert.equal((await put({ ...review, revision: 3 })).statusCode, 404);
});

test('a project-scoped reader can see assigned outcomes and cannot modify them', async t => {
  const app = await authenticatedApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Suria-Test-2026';
  const auth = (cookie: string | string[] | undefined) => ({ cookie: String(cookie).split(';')[0] });
  const owner = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  assert.equal(owner.statusCode, 201, owner.body);
  const create = async (url: string, payload: Record<string, unknown>) => (await app.inject({
    method: 'POST', url, payload, headers: auth(owner.headers['set-cookie']),
  })).json();
  const routes = [];
  for (const slug of ['our-receipts', 'other-receipts']) {
    const project = await create('/api/projects', { name: slug, slug });
    const prefix = '/api/projects/' + project.id + '/requirements';
    const req = await create(prefix, { title: '签收观察' });
    routes.push({ id: project.id, url: prefix + '/' + req.id + '/outcome' });
  }
  await create('/api/workbench-users', { username: 'outcome-reader', password, role: 'reviewer', projectIds: [routes[0].id] });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'outcome-reader', password } });
  const headers = auth(login.headers['set-cookie']);
  assert.equal((await app.inject({ url: routes[0].url, headers })).statusCode, 200);
  assert.equal((await app.inject({ url: routes[1].url, headers })).statusCode, 403);
  assert.equal((await app.inject({ method: 'PUT', url: routes[0].url, headers, payload: {
    action: 'plan', revision: 0, expectation: '检查签收', observeOn: '2099-01-01',
  } })).statusCode, 403);
});

test('workbench access to exports, outcomes, retrospectives and follow-ups is independent of member grants', async t => {
  const app = await authenticatedApp({ dbPath: ':memory:', requireAuth: true, seedDemo: false });
  t.after(() => app.close());
  const password = 'Receipt-Test-2026';
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', password } });
  const cookie = String(setup.headers['set-cookie']).split(';')[0];
  const post = async (url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url, headers: { cookie }, payload });
    assert.ok(res.statusCode < 300, res.body);
    return res.json();
  };
  const reviewHost = 'receipts.example.test';
  const project = (await post('/api/projects', { name: '签收项目', slug: 'dual-receipts', publicDomain: reviewHost })).id;
  const base = '/api/projects/' + project;
  const visible = (await post(base + '/requirements', { title: '可见需求' })).id;
  const hidden = (await post(base + '/requirements', { title: '未授权需求' })).id;
  for (const version of ['visible', 'mixed']) {
    app.db.prepare('INSERT INTO project_versions(id,project_id,code,title,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(version, project, version, version, 'now', 'now');
    app.db.prepare('INSERT INTO project_version_requirements VALUES (?,?)').run(version, visible);
    app.db.prepare('INSERT INTO version_retrospectives(id,project_id,version_id,summary,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(version, project, version, version + ' summary', 'now', 'now');
  }
  app.db.prepare("INSERT INTO project_version_requirements VALUES ('mixed',?)").run(hidden);
  await post(base + '/members', { username: 'partial', password, role: 'pm', scopeType: 'requirement', scopeIds: [visible] });
  const login = await app.inject({ method: 'POST', url: base + '/review-login', headers: { host: reviewHost }, payload: { username: 'partial', password } });
  const pair = String(login.headers['set-cookie']).match(/suria_v2_member=[^;,]+/)?.[0];
  assert.ok(pair, login.body);
  await post(base + '/requirements/' + hidden + '/acceptance-items', { title:'受限验收条目' });
  await post(base + '/requirements/' + visible + '/acceptance-items', { title:'获准验收条目' });
  confirmReleaseFixture(app, project);
  const active = (await post(base + '/snapshots', {versionLabel:'公开版', activate:true})).snapshot;
  const headers = { cookie: cookie + '; ' + pair };
  const allPack = base + '/export/spec-pack';
  app.db.prepare("UPDATE project_members SET can_download_prd=0 WHERE project_id=? AND username='partial'").run(project);
  assert.equal((await app.inject({ url:allPack, headers: { cookie: pair } })).statusCode, 401);
  assert.equal((await app.inject({ url:allPack, headers })).statusCode, 200);
  app.db.prepare("UPDATE project_members SET can_view_prd=1,can_download_prd=1 WHERE project_id=? AND username='partial'").run(project);
  app.db.prepare(`INSERT INTO api_contracts(id,project_id,requirement_id,title,spec_text,created_at,updated_at)
    VALUES ('published-spec',?,?,'已发布契约','接口定义试点正文','now','now')`).run(project,visible);
  app.db.prepare("UPDATE project_members SET role='customer' WHERE project_id=? AND username='partial'").run(project);
  const authorized = await app.inject({ url:allPack, headers });
  assert.equal(authorized.statusCode, 200, authorized.body);
  assert.match(authorized.body, /获准验收条目/);
  assert.match(authorized.body, /受限验收条目/);
  assert.match(authorized.body, /接口定义试点正文/);
  app.db.prepare("UPDATE project_members SET role='pm' WHERE project_id=? AND username='partial'").run(project);
  assert.match((await app.inject({ url:allPack, headers })).body, /接口定义试点正文/);
  const exportUrl = allPack + '?requirementId=' + hidden;
  assert.equal((await app.inject({ url:exportUrl, headers })).statusCode, 200);
  assert.equal((await app.inject({ url:exportUrl + '&archivedSnapshot=' + active.id, headers })).statusCode, 200);
  const endpoint = (id: string) => base + '/requirements/' + id + '/outcome';
  const payload = { revision: 0, action: 'plan', observeOn: '2099-01-01', expectation: '检查签收' };
  for (const method of ['GET', 'PUT'] as const) {
    const body = method === 'PUT' ? { payload } : {};
    const forbidden = await app.inject({ method, url: endpoint(hidden), headers: { cookie: pair }, ...body });
    assert.equal(forbidden.statusCode, 401, forbidden.body);
    const ok = await app.inject({ method, url: endpoint(visible), headers, ...body });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().reviewPublication.id, active.id);
    assert.deepEqual(ok.json().reviewPublication.audience, { members: [{ name: 'partial', prd: true }], guestLinks: [] });
    assert.deepEqual(ok.json().versions.map((v: {retrospective:string}) => v.retrospective).sort(), ['mixed summary', 'visible summary']);
  }
  assert.equal(app.db.prepare('SELECT 1 FROM requirement_outcomes WHERE requirement_id=?').get(hidden), undefined);
  const unrestricted = await app.inject({ url: endpoint(visible), headers: { cookie } });
  assert.equal(unrestricted.json().versions.length, 2);
  const orderPath = base + '/work-orders';
  const followUp = { requirementId: visible, outcomeRevision: 2, goal: '核对签收时间' };
  const createFollowUp = (payload: typeof followUp, auth = headers) => app.inject({ method: 'POST', url: orderPath, headers: auth, payload });
  assert.equal((await createFollowUp({ ...followUp, requirementId: hidden }, { cookie: pair })).statusCode, 401);
  // Bring the previously created fixture plan to its observation date.
  app.db.prepare('UPDATE requirement_outcomes SET observe_on=? WHERE requirement_id=?').run(unrestricted.json().today, visible);
  await app.inject({ method:'PUT', url:endpoint(hidden), headers:{cookie}, payload:{ ...payload, observeOn:unrestricted.json().today } });
  const inbox = await app.inject({url:'/api/todos?projectId=' + project,headers});
  assert.deepEqual(inbox.json().items.filter((i:{kind:string}) => i.kind === 'outcome_review').map((i:{requirementId:string}) => i.requirementId).sort(),[visible, hidden].sort());
  const reviewed = await app.inject({ method: 'PUT', url: endpoint(visible), headers, payload: {
    revision: 1, action: 'review', decision: 'adjust', actual: '存在缺签', evidenceUrl: 'https://example.org/check',
  } });
  assert.equal(reviewed.statusCode, 200, reviewed.body);
  const created = await createFollowUp(followUp);
  assert.equal(created.statusCode, 201, created.body);
  const orderId = created.json().workOrder.id;
  assert.equal((await app.inject({ url: endpoint(visible), headers })).json().followUps[0].workOrderId, orderId);
  const expand = await app.inject({ method: 'PATCH', url: '/api/work-orders/' + orderId, headers: { cookie },
    payload: { linkedRequirementIds: [hidden] } });
  assert.equal(expand.statusCode, 200, expand.body);
  assert.equal((await app.inject({ url: endpoint(visible), headers })).json().followUps[0].workOrderId, orderId);
  assert.equal((await createFollowUp(followUp, { cookie: pair })).statusCode, 401);
  assert.equal((await app.inject({ url: endpoint(visible), headers: { cookie } })).json().followUps[0].workOrderId, orderId);
});
