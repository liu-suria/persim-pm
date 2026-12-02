import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { outbound } from '../src/utils/outbound.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { recordWorkOrderOutput } from '../src/modules/work-order-model/work-order-pipeline.js';
import { saveProjectStatusConfigs, loadProjectStatusConfigs } from '../src/modules/project-config/status-config.js';
import { getOpenDevIssueStatuses } from '../src/modules/project-config/dictionaries.js';
import { runTransaction } from '../src/db/connection.js';
import { fillEndpointSlots } from '@persim/shared';

let projectNumber = 0;
let app: FastifyInstance, root: string, cookie: string, project: string, base: string, req: string;
const send = (method: HTTPMethods, url: string, payload?: Record<string, unknown>) =>
  app.inject({ method, url, payload, headers: { cookie } });
async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>) {
  const res = await send(method, url, payload);
  assert.ok(res.statusCode < 300, res.statusCode + ' ' + url + ' ' + res.body);
  return res.json();
}
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'r1-flow-'));
  app = await createApp({ dbPath: join(root, 'app.sqlite'), seedDemo: false, requireAuth: true, logger: false });
  const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'operator', password: 'Test-only-r1-flow' } });
  const session = setup.cookies.find(c => c.name === 'suria_v2_session')!;
  cookie = session.name + '=' + session.value;
});
beforeEach(async () => {
  project = (await ok('POST', '/api/projects', { name: 'Flow ' + ++projectNumber })).id;
  base = '/api/projects/' + project;
  req = (await ok('POST', base + '/requirements', { title: 'Requirement' })).id;
});
after(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });
const page = async (initialHtml?: string) => (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Main', initialHtml })).id;
const order = async () => (await ok('POST', base + '/work-orders', { title: 'Delivery', requirementId: req })).workOrder;
it('B4 freezes requirement page references through later edits', async () => {
  const pid = await page('<main>A</main>');
  const other = (await ok('POST', base + '/requirements', { title: 'Other' })).id;
  const original = (await ok('POST', '/api/requirements/' + other + '/page-refs', { pageId: pid, note: 'Frozen' })).ref;
  confirmReleaseFixture(app, project);
  await ok('POST', base + '/snapshots', { activate: true });
  await ok('DELETE', '/api/requirements/' + other + '/page-refs/' + original.id);
  await ok('POST', '/api/requirements/' + other + '/page-refs', { pageId: pid, note: 'Working copy' });
  const refs = (await ok('GET', base + '/review-data?lite=1')).requirementPageRefs;
  assert.deepEqual(refs.map((r: {id: string; note: string}) => [r.id, r.note]), [[original.id, 'Frozen']]);
});
it('B5 refuses an empty main document on direct and candidate activation', async () => {
  confirmReleaseFixture(app, project);
  const snap = base + '/snapshots';
  const active = (await ok('POST', snap, { activate: true })).snapshot;
  const empty = await page(' ');
  // Legacy/imported empty confirmed documents are rejected on activation.
  app.db.prepare("INSERT INTO milestones(id,project_id,entity_type,entity_id,version,label,content,content_hash,confirmed_at) VALUES('empty',?,'page_html',?,1,'v1','','','now')").run(project,empty);
  app.db.prepare("INSERT INTO milestone_page_packages VALUES('empty','index.html')").run();
  const candidate = (await ok('POST', snap, {acknowledgeUnconfirmed:true})).snapshot;
  for (const [url, payload] of [[snap, { activate: true, acknowledgeUnconfirmed:true }], [snap + '/' + candidate.id + '/activate', {acknowledgeUnconfirmed:true}]] as const) {
    const res = await send('POST', url, payload);
    assert.equal(res.statusCode, 409, res.body);
    assert.match(res.body, /入口/);
  }
  assert.equal(app.db.prepare("SELECT id FROM review_snapshots WHERE project_id=? AND status='active'").get(project)?.id, active.id);
});
it('A18 B20 rejects foreign secondary endpoints and work order outputs', async () => {
  const other = (await ok('POST', '/api/projects', { name: 'Other project' })).id;
  const foreign = (await ok('POST', '/api/projects/' + other + '/endpoints', { name: 'Foreign' })).id;
  const local = (await ok('POST', base + '/endpoints', { name: 'Local' })).id;
  assert.equal((await send('POST', base + '/requirements', { title: 'Invalid', endpointIds: [local, foreign] })).statusCode, 400);
  const wo = await order();
  const foreignReq = (await ok('POST', '/api/projects/' + other + '/requirements', { title: 'Foreign' })).id;
  const rpc = await ok('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'save_prd_draft', arguments: { requirementId: foreignReq, workOrderId: wo.id, content: 'Wrong target', expectedRevision: null }
  } });
  assert.ok(rpc.result.isError);
  assert.equal(app.db.prepare('SELECT 1 FROM working_drafts WHERE entity_id=?').get(foreignReq), undefined);
  assert.throws(() => recordWorkOrderOutput(app.db, wo.id, { id: foreignReq, type: 'prd', title: 'Foreign', updatedAt: 'now' }));
});
it('B11 rejects stale version bindings without changing version metadata', async () => {
  const version = (await ok('POST', base + '/versions', { code: 'V1', title: 'Before', requirementIds: [req] })).version;
  await ok('DELETE', '/api/requirements/' + req);
  const res = await send('PATCH', base + '/versions/' + version.id, { title: 'After', requirementIds: [req] });
  assert.equal(res.statusCode, 409);
  const saved = (await ok('GET', base + '/versions')).versions[0];
  assert.equal(saved.title, 'Before');
  assert.deepEqual(saved.requirementIds, [req]);
});
it('B12 counts all open todos before applying list limits', async () => {
  const issue = app.db.prepare('INSERT INTO dev_issues(id,project_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?)');
  issue.run('old', project, 'old', 'open', '2020', '2020');
  for (let i = 0; i < 300; i++) issue.run('closed' + i, project, 'closed', 'resolved', '2026', '2026');
  const annotation = app.db.prepare("INSERT INTO annotations(id,project_id,content,created_at,updated_at) VALUES(?,?,?,'2026','2026')");
  for (let i = 0; i < 32; i++) annotation.run('note' + i, project, 'note');
  const res = await ok('GET', '/api/todos?projectId=' + project);
  assert.equal(res.summary.openDevIssues, 1);
  assert.equal(res.summary.openAnnotations, 32);
  assert.equal(res.summary.total, 33);
  assert.equal(res.items.length, 31);
});
it('keeps an old blocker ahead of later issues, preserves its priority on conversion and pages tied timestamps once', async () => {
  const insert = app.db.prepare('INSERT INTO dev_issues(id,project_id,title,category,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)');
  insert.run('flow-blocker', project, '阻塞项', 'blocker', 'open', '2024', '2024');
  for (let i=0;i<30;i++) insert.run('flow-question-'+i, project, '问题', 'clarification','open','2026','2026');
  const annotation = app.db.prepare("INSERT INTO annotations(id,project_id,content,category,created_at,updated_at) VALUES(?,?,?,'bug','2020','2020')");
  annotation.run('flow-annotation', project, '评审阻塞');
  const url = '/api/todos?projectId=' + project + '&limit=30';
  const all = await ok('GET',url);
  assert.deepEqual(all.items.slice(0,2).map((i:{id:string})=>i.id), ['flow-blocker','flow-annotation']);
  const first = await ok('GET',url + '&kind=open_dev_issue');
  assert.equal(first.items.length,30);
  assert.equal(first.summary.total,32);
  assert.equal(first.items[0].priority,'p0');
  const next = await ok('GET',url + '&kind=open_dev_issue&cursor=' + first.nextCursor);
  assert.equal(next.nextCursor,null);
  assert.equal(next.items.length,1);
  assert.equal(new Set([...first.items,...next.items].map(i=>i.id)).size,31);
  const converted = await ok('POST','/api/dev-issues/flow-blocker/to-work-order',{});
  assert.equal(converted.workOrder.priority, 'p0');
  assert.equal((await ok('POST','/api/dev-issues/flow-blocker/to-work-order',{})).workOrder.id,converted.workOrder.id);
  assert.equal((await send('GET',url+'&cursor=oops')).statusCode,400);
  const normal = (await ok('POST','/api/annotations',{projectId:project,content:'普通建议'})).annotation;
  const convert = () => ok('POST','/api/annotations/to-work-order',{projectId:project,annotationIds:[normal.id,'flow-annotation']});
  const batch = await convert();
  assert.equal(batch.workOrder.priority,'p0');
  assert.equal((await convert()).workOrder.id,batch.workOrder.id);

});
it('finds legacy requirement annotations by work order, milestone or requirement code', async () => {
  const wo = await order();
  app.db.prepare(`INSERT INTO milestones(id,project_id,entity_type,entity_id,version,label,content,content_hash,confirmed_at)
    VALUES('old-doc',?,'requirement_prd',?,1,'旧定稿','','','2025')`).run(project, req);
  const insert = app.db.prepare(`INSERT INTO annotations(id,project_id,target_type,anchor_text,work_order_id,milestone_id,content,created_at,updated_at)
    VALUES(?,?,'requirement',?,?,?,'请核对','2025','2025')`);
  const code = String(app.db.prepare('SELECT code FROM requirements WHERE id=?').get(req)!.code);
  insert.run('by-work',project,'早期文段',wo.id,null);
  insert.run('by-milestone',project,'早期文段',null,'old-doc');
  insert.run('by-code',project,'requirement:'+code,null,null);
  const feed = await ok('GET','/api/todos?projectId='+project+'&kind=open_annotation');
  assert.equal(feed.items.length,3);
  assert.ok(feed.items.every((item: {requirementId:string}) => item.requirementId === req));
  await ok('DELETE','/api/requirements/'+req);
  assert.equal((await ok('GET','/api/todos?projectId='+project+'&kind=open_annotation')).summary.openAnnotations,0);
});
it('B21 B22 B24 reject inconsistent targets, unknown actions and archived edits', async () => {
  const pid = await page();
  const other = (await ok('POST', base + '/requirements', { title: 'Other' })).id;
  assert.equal((await send('POST', base + '/work-orders', { title: 'Conflict', requirementId: other, pageId: pid })).statusCode, 400);
  const wo = '/api/work-orders/' + (await order()).id;
  assert.equal((await send('POST', wo + '/stage-action', { action: 'unknown' })).statusCode, 400);
  await ok('PATCH', wo, { status: 'closed' });
  assert.equal((await send('PATCH', wo, { title: 'changed' })).statusCode, 409);
  assert.equal((await send('POST', wo + '/rescope', { title: 'changed' })).statusCode, 409);
});
it('B25 warns about recycled pages in confirmed scope', async () => {
  const pid = await page('<p>Confirmed</p>');
  await ok('POST', '/api/milestones', { entityType: 'page_html', entityId: pid });
  const stage = '/api/work-orders/' + (await order()).id + '/stage-action';
  await ok('POST', stage, { action: 'confirm_scope' });
  await ok('DELETE', '/api/pages/' + pid);
  const res = await ok('POST', stage, { action: 'submit_review' });
  assert.equal(res.pageDropWarning?.droppedPages[0]?.pageId, pid);
});
it('B30 persists the lifecycle for a workbench review status edit', async () => {
  await ok('PATCH', '/api/requirements/' + req, { reviewStatus: 'done' });
  assert.equal(app.db.prepare('SELECT status FROM requirements WHERE id=?').get(req)?.status, 'shipped');
  const result = (await ok('GET', '/api/search?projectId=' + project + '&kind=requirement')).requirements[0];
  assert.deepEqual([result.status, result.reviewStatus], ['shipped', 'done']);
});
it('B44 preserves Unicode HTML around a slot', () => {
  const html = 'İ<span data-slot="endpoint.name">old</SPAN>';
  assert.equal(fillEndpointSlots(html, { endpointName: '端', projectName: '项目', logoUrl: null }), 'İ<span data-slot="endpoint.name">端</SPAN>');
});
it('B26 compares frozen endpoint themes and secondary requirement bindings', async () => {
  const first = (await ok('POST', base + '/endpoints', { name: 'First' })).id;
  const second = (await ok('POST', base + '/endpoints', { name: 'Second' })).id;
  await ok('PATCH', '/api/requirements/' + req, { endpointIds: [first] });
  confirmReleaseFixture(app, project);
  await ok('POST', base + '/snapshots', { activate: true });
  await ok('PUT', base + '/endpoints/' + first + '/style-kit', { tokens: { primary: '#123456' } });
  await ok('PATCH', '/api/requirements/' + req, { endpointIds: [first, second] });
  const preview = await ok('GET', base + '/snapshots/changelog-suggestions');
  const frozen = (await ok('POST', base + '/snapshots', {})).snapshot;
  for (const diff of [preview.diff, frozen.diffSummary]) {
    assert.deepEqual(diff.changedRequirements.map((r: {id: string}) => r.id), [req]);
    assert.deepEqual(diff.changedEndpointStyles, [first]);
  }
  assert.match(preview.suggestedContent, /主题/);
});
it('C11 returns the live lifecycle and review status together for a frozen requirement', async () => {
  confirmReleaseFixture(app, project);
  await ok('POST', base + '/snapshots', { activate: true });
  const changed = await ok('PATCH', base + '/review-status', { kind: 'requirement', id: req, status: 'done' });
  assert.equal(changed.reviewStatus, 'done');
  const row = (await ok('GET', base + '/review-data')).requirements[0];
  assert.deepEqual([row.status, row.reviewStatus], ['shipped', 'done']);
});
it('B18 B19 restores all link parameters and variants with the page draft', async () => {
  const pid = await page();
  const draft = '/api/drafts/page_html/' + pid;
  async function save(content: string) {
    await ok('PUT', draft, { content, expectedRevision: (await ok('GET', draft)).revision });
  }
  await save('<a data-page="S1?mode=edit&tab=price">Go</a><a data-page="S1?mode=edit&tab=stock">Go</a>');
  await save('<a data-page="S2">Go</a>');
  await ok('POST', draft + '/restore', { expectedRevision: (await ok('GET', draft)).revision });
  const rows = app.db.prepare('SELECT target_code, params_note FROM page_links WHERE source_page_id=? ORDER BY params_note').all(pid);
  assert.deepEqual(rows.map(r => [r.target_code, r.params_note]), [['S1', 'mode=edit&tab=price'], ['S1', 'mode=edit&tab=stock']]);
});
it('B20 promotes a remaining endpoint when its primary is deleted', async () => {
  const first = (await ok('POST', base + '/endpoints', { name: 'A' })).id;
  const second = (await ok('POST', base + '/endpoints', { name: 'B' })).id;
  await ok('PATCH', '/api/requirements/' + req, { endpointIds: [first, second] });
  await ok('DELETE', base + '/endpoints/' + first);
  const row = app.db.prepare('SELECT endpoint_id, endpoint_ids_json FROM requirements WHERE id=?').get(req)!;
  assert.deepEqual([row.endpoint_id, JSON.parse(String(row.endpoint_ids_json))], [second, [second]]);
});
it('B23 switches an untouched order to its new lane and protects work in progress', async () => {
  const url = '/api/work-orders/' + (await order()).id;
  const updated = (await ok('PATCH', url, { workflowType: 'quick_fix' })).workOrder;
  assert.equal(updated.pipeline.lane, 'quick_fix');
  assert.deepEqual(updated.pipeline.tasks.map((t: {id: string}) => t.id), ['apply_fix', 'self_check']);
  await ok('POST', url + '/stage-action', { action: 'start_task', taskId: 'apply_fix' });
  assert.equal((await send('PATCH', url, { workflowType: 'product' })).statusCode, 409);
});
it('B27 allocates past the highest surviving release number', async () => {
  confirmReleaseFixture(app, project);
  const url = base + '/snapshots';
  await ok('POST', url, {});
  const middle = (await ok('POST', url, {})).snapshot.id;
  await ok('POST', url, {});
  await ok('DELETE', url + '/' + middle);
  assert.equal((await ok('POST', url, {})).snapshot.versionLabel, 'R4');
});
it('B28 hides recycled milestones and requirement annotations from current work', async () => {
  const pid = await page('<main>Target</main>');
  await ok('POST', '/api/milestones', { entityType: 'page_html', entityId: pid, label: 'milestone-target' });
  const ann = (await ok('POST', base + '/annotations', { content: 'Discuss', targetType: 'requirement', targetId: req })).annotation.id;
  const todos = async () => (await ok('GET', '/api/todos?projectId=' + project)).items.find((i: { id: string }) => i.id === ann);
  assert.equal((await todos()).requirementId, req);
  await ok('DELETE', '/api/requirements/' + req);
  assert.equal(await todos(), undefined);
  assert.deepEqual((await ok('GET', '/api/milestones?projectId=' + project)).milestones, []);
  assert.deepEqual((await ok('GET', '/api/search?kind=milestone&projectId=' + project)).milestones, []);
  await ok('DELETE', '/api/requirements/' + req + '/purge');
  assert.equal(await todos(), undefined);
});
it('B29 automated changes respect the target page status dictionary', async () => {
  await ok('PUT', base + '/status-configs', {
    page: [{ key: 'organizing', label: '整理', isDefault: true }],
    requirement: [{ key: 'organizing', label: '整理', isDefault: true }, { key: 'ownercheck', label: '核对' }]
  });
  const pid = await page('<main>Target</main>');
  app.db.prepare("UPDATE requirements SET review_status='organizing' WHERE id=?").run(req);
  await ok('PATCH', base + '/review-status', { kind: 'requirement', id: req, status: 'ownercheck', syncMatchingPages: true });
  await ok('POST', '/api/milestones', { entityType: 'page_html', entityId: pid });
  assert.equal(app.db.prepare('SELECT review_status FROM pages WHERE id=?').get(pid)?.review_status, 'organizing');
});
it('B32 rolled back configuration cannot populate the committed revision cache', () => {
  const config = (key: string) => ({ page: [{ key, label: key }] });
  assert.throws(() => runTransaction(app.db, () => {
    saveProjectStatusConfigs(app.db, project, config('rolledback'), { manageTransaction: false });
    loadProjectStatusConfigs(app.db, project);
    throw new Error('rollback');
  }), /rollback/);
  saveProjectStatusConfigs(app.db, project, config('committed'));
  assert.deepEqual(loadProjectStatusConfigs(app.db, project).page.map(s => s.key), ['committed']);
});
it('B33 B36 migrates notification rules and retains enabled custom roles', async () => {
  await ok('PUT', base + '/dictionaries', { memberRoles: [{ key: 'design_lead', label: '设计主管' }] });
  await ok('PUT', base + '/status-configs', { page: [{ key: 'check1', label: '核对' }] });
  await ok('PUT', base + '/notification-rules', { statusRules: { check1: ['design_lead'] }, eventRules: { page_updated: ['design_lead'] } });
  await ok('POST', base + '/status-configs/rename', { kind: 'page', from: 'check1', to: 'check2' });
  const rules = (await ok('GET', base + '/notification-rules')).rules;
  assert.deepEqual(rules.statusRules.check2, ['design_lead']);
  assert.equal(rules.statusRules.check1, undefined);
  assert.deepEqual(rules.eventRules.page_updated, ['design_lead']);
  assert.equal((await send('PUT', base + '/notification-rules', { eventRules: { page_updated: ['unknown-role'] } })).statusCode, 400);
});
it('B34 B35 honors the default work order priority and an empty open issue set', async () => {
  await ok('PUT', base + '/dictionaries', { priorities: [{ key: 'urgent', label: '急', isDefault: true }],
    devIssueStatuses: [{ key: 'open', label: '已处理', isOpen: false }] });
  assert.equal((await order()).priority, 'urgent');
  assert.deepEqual(getOpenDevIssueStatuses(app.db, project), []);
});
it('B38 only a new milestone batch sends a completion notification', async t => {
  await page('<main>Main</main>');
  app.db.prepare("INSERT INTO integrations (id,project_id,provider,name,enabled,config_json,updated_at) VALUES(?,?,'feishu','Fixture',1,?,'t')")
    .run('batch-test', project, JSON.stringify({ url: 'https://example.invalid/test' }));
  const delivery = t.mock.method(outbound, 'fetch', async () => Response.json({}));
  const url = '/api/requirements/' + req + '/confirm-all';
  for (const expected of [1, 0]) {
    const preview = await ok('GET', url + '/preview');
    assert.equal((await ok('POST', url, preview)).confirmedCount, expected);
  }
  assert.equal(delivery.mock.callCount(), 1);
});
it('B39 B40 B41 keeps theme and brand in sync and preserves built-in template bindings', async () => {
  const ep = (await ok('POST', base + '/endpoints', { name: 'Styled' })).id;
  const url = base + '/endpoints/' + ep;
  const template = app.db.prepare('SELECT id FROM prototype_templates WHERE is_builtin=1 LIMIT 1').get()!.id;
  await ok('PUT', url + '/style-kit', { tokens: { primary: '#123456' } });
  await ok('PATCH', url, { brandColor: '#abcdef', templateId: template });
  const kit = (await ok('GET', base + '/style-kit')).endpoints.find((e: {endpoint: {id: string}}) => e.endpoint.id === ep);
  assert.deepEqual([kit.endpoint.brandColor, kit.styleKit.tokens.primary], ['#abcdef', '#abcdef']);
  const visual = (await ok('GET', base + '/effective-standards')).standards.find((s: {dimension: string}) => s.dimension === 'visual_components');
  assert.equal(visual.projectOverrideCount, 1);
  assert.equal((await send('DELETE', '/api/prototype-templates/' + template)).statusCode, 409);
  assert.equal(app.db.prepare('SELECT template_id FROM endpoints WHERE id=?').get(ep)?.template_id, template);
  await ok('DELETE', url);
  assert.equal((await ok('GET', base + '/effective-standards')).standards.find((s: {dimension: string}) => s.dimension === 'visual_components').projectOverrideCount, 0);
});
it('B43 matches literal wildcard characters and visible Markdown text', async () => {
  await ok('PATCH', '/api/requirements/' + req, { summary: '目标 **确认** 后交付，完成 50%' });
  await ok('POST', base + '/requirements', { title: 'Other' });
  for (const q of ['目标 确认 后交付', '%']) {
    const rows = (await ok('GET', '/api/search?kind=requirement&projectId=' + project + '&q=' + encodeURIComponent(q))).requirements;
    assert.deepEqual(rows.map((r: {id: string}) => r.id), [req]);
  }
});
it('A18 work order reads exclude historical outputs owned by a different project', async () => {
  const other = (await ok('POST', '/api/projects', { name: 'Previous import' })).id;
  const foreign = (await ok('POST', '/api/projects/' + other + '/requirements', { title: 'Foreign requirement' })).id;
  const wo = await order();
  app.db.prepare("UPDATE work_orders SET pipeline_json=json_set(pipeline_json,'$.outputs',json(?)) WHERE id=?")
    .run(JSON.stringify([{ type: 'requirement', id: foreign, title: 'Imported title' }]), wo.id);
  assert.equal((await send('GET', '/api/work-orders/' + wo.id)).statusCode, 403);
  assert.ok(!(await ok('GET', base + '/work-orders')).workOrders.some((w: {id: string}) => w.id === wo.id));
});
