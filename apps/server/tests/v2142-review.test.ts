import { legacyPagePut } from './fixtures/legacy-bundle.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FinalizationItem, TodoItem } from '@persim/shared';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { runRestoreDrill } from '../src/db/maintenance.js';
import { allocateNextVersionNum } from '../src/utils/page-code.js';

describe('v2.14.2 review and data hygiene', () => {
  let app: FastifyInstance, dir: string, project: string, req: string, page: string, admin: string;
  const password = 'Fixture-Only-2026';
  const base = () => '/api/projects/' + project;
  const pages = () => '/api/requirements/' + req + '/pages';
  const pageDir = () => join(dir, 'assets', 'review-fixture', 'pages', page);
  const verdicts = () => base() + '/verdicts';
  const snapshots = () => base() + '/snapshots';
  function request(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, host = 'localhost') {
    return app.inject({ method, url, headers: { cookie, host }, payload });
  }
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, host = 'localhost') {
    // This file is about old legacy pages: a legacy page draft "save" seeds old data (nothing writes it any more).
    const legacy = legacyPagePut(app.db, join(dir, 'assets'), method, url, payload as Record<string, unknown> | undefined);
    if (legacy) return legacy;
    const res = await request(method, url, payload, cookie, host);
    assert.ok(res.statusCode < 300, method + ' ' + url + ' ' + res.statusCode + ' ' + res.body);
    return res.json();
  }
  async function login(url: string, username: string, host = 'localhost') {
    const res = await request('POST', url, { username, password }, '', host);
    assert.ok(res.statusCode < 300, res.body);
    return [res.headers['set-cookie']].flat().find(c => c?.includes('suria_v2_'))!.split(';')[0];
  }
  const count = (table: string) => Number(app.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n);
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-v2142-'));
    app = await createApp({ dbPath: join(dir, 'fixture.db'), requireAuth: true });
    admin = await login('/api/auth/setup', 'admin');
    project = (await ok('POST', '/api/projects', { slug: 'review-fixture', name: 'Review', publicDomain: 'review.fixture.test' })).id;
    req = (await ok('POST', base() + '/requirements', { title: '需求' })).id;
    page = (await ok('POST', pages(), { title: '首页', endpointId: null, entryFile: 'index.html' })).id;
  });
  afterEach(async () => {
    await app.close();
    rmSync(dir, { force: true, recursive: true });
  });

  it('R1 rejects only added, removed and revised checklist items atomically', async () => {
    const url = '/api/requirements/' + req + '/confirm-all';
    const preview = () => ok('GET', url + '/preview');
    const draft = '/api/drafts/requirement_prd/' + req;
    const revision = (await ok('PUT', draft, { content: 'PRD' })).revision;
    const first = await preview();
    assert.deepEqual(first.checklist.map((i: FinalizationItem) => [i.entityId, i.revision, i.action]), [[req, revision, 'new'], [page, null, 'skip']]);
    assert.equal((await request('POST', url, {})).statusCode, 400);
    const added = (await ok('POST', pages(), { title: '详情' })).id;
    const conflict = async (expected: { checklist: FinalizationItem[] }, id: string, kind: string) => {
      const res = await request('POST', url, expected);
      assert.equal(res.statusCode, 409, res.body);
      assert.deepEqual(res.json().changes.map((c: { item: FinalizationItem; change: string }) => [c.item.entityId, c.change]), [[id, kind]]);
      assert.equal(count('milestones'), 0);
    };
    await conflict(first, added, 'added');
    const second = await preview();
    await ok('DELETE', '/api/pages/' + page);
    await conflict(second, page, 'removed');
    const third = await preview();
    await ok('PUT', draft, { content: 'new PRD', expectedRevision: revision });
    await conflict(third, req, 'changed');
    const result = await ok('POST', url, await preview());
    assert.equal(result.confirmedCount, 1);
    assert.equal((await preview()).checklist[0].action, 'reuse');
  });

  it('R2 previews all four outcomes and counts a shared new milestone once', async () => {
    async function order(title: string) {
      const wo = (await ok('POST', base() + '/work-orders', { title, goal: title, requirementId: req, pageId: page })).workOrder;
      const url = '/api/work-orders/' + wo.id;
      await ok('POST', url + '/stage-action', { action: 'confirm_scope' });
      await ok('POST', url + '/stage-action', { action: 'submit_review' });
      return { id: wo.id, url, scope: async () => (await ok('GET', url + '/acceptance-scope')).targets[0] };
    }
    const a = await order('首单'), b = await order('共享交付');
    assert.equal((await a.scope()).actionLabel, '无草稿');
    await ok('PUT', '/api/drafts/page_html/' + page, { content: '<main>1</main>' });
    assert.equal((await a.scope()).actionLabel, '新建 v1');
    const keep = await order('仅验收');
    const option = (await keep.scope()).whenUnconfirmed;
    const kept = await ok('POST', keep.url + '/accept', { confirmMilestones: false });
    assert.deepEqual([kept.workOrder.pipeline.acceptanceReceipt[0].actionLabel, kept.confirmedMilestonesCount], [option.actionLabel, 0]);
    const batch = await ok('POST', base() + '/work-orders/batch-accept', { workOrderIds: [a.id, b.id] });
    assert.deepEqual(batch.results.map((r: { confirmedMilestonesCount: number }) => r.confirmedMilestonesCount).sort(), [0, 1]);
    assert.equal(count('milestones'), 1);
    const c = await order('另一次验收');
    assert.equal((await c.scope()).actionLabel, '复用 v1');
    const accepted = await ok('POST', c.url + '/accept', {});
    assert.equal(accepted.confirmedMilestonesCount, 0);
    assert.equal(accepted.workOrder.pipeline.acceptanceReceipt[0].actionLabel, '复用 v1');
    app.db.prepare('DELETE FROM working_drafts WHERE entity_id=?').run(page);
    rmSync(pageDir(), { recursive: true });
    assert.equal((await c.scope()).actionLabel, '保持版本');
  });

  it('R3 confirms disk revisions through both milestone routes and the checklist', async () => {
    mkdirSync(pageDir(), { recursive: true });
    const file = join(pageDir(), 'index.html');
    const url = '/api/drafts/page_html/' + page;
    writeFileSync(file, '<p>one</p>');
    const { revision } = await ok('GET', url);
    assert.match(revision, /^file:[a-f0-9]{64}$/);
    const first = await ok('POST', url + '/confirm', { expectedRevision: revision });
    assert.equal(first.content, '<p>one</p>');
    const reused = await ok('POST', '/api/milestones', { entityId: page, entityType: 'page_html', expectedRevision: revision });
    assert.equal(reused.id, first.id);
    writeFileSync(file, '<p>two</p>');
    assert.equal((await request('POST', url + '/confirm', { expectedRevision: revision })).statusCode, 409);
    const all = '/api/requirements/' + req + '/confirm-all';
    const result = await ok('POST', all, await ok('GET', all + '/preview'));
    assert.equal(result.milestones[0].version, 2);
    assert.equal(result.milestones[0].content, '<p>two</p>');
    assert.equal(count('working_drafts'), 0);
  });

  it('R4 keeps identity, history, personal verdicts and scoped processing todos consistent', async () => {
    mkdirSync(pageDir(), { recursive: true });
    writeFileSync(join(pageDir(), 'index.html'), '<main>首页</main>');
    const host = 'review.fixture.test';
    await ok('POST', base() + '/members', { scopeType: 'project', username: 'reader', password, role: 'customer' });
    const member = await login(base() + '/review-login', 'reader', host);
    confirmReleaseFixture(app, project);
    const snap = (await ok('POST', snapshots(), { activate: true })).snapshot.id;
    const body = { targetType: 'page', targetId: page, snapshotId: snap, verdict: 'changes_requested', note: '补充空状态' };
    const submit = async (verdict: string) => (await ok('POST', verdicts(), { ...body, verdict }, member, host)).verdict;
    const original = await submit('changes_requested');
    assert.equal((await submit('changes_requested')).id, original.id);
    await submit('approved');
    const current = await submit('changes_requested');
    await ok('POST', verdicts(), { ...body, verdict: 'approved' });
    const mine = await ok('GET', verdicts() + '?mine=true&targetType=page&targetId=' + page, undefined, member, host);
    assert.deepEqual(mine.verdicts.map((v: { id: string }) => v.id), [current.id]);
    for (const id of ['legacy-a', 'legacy-b']) {
      app.db.prepare(`INSERT INTO review_verdicts(id,project_id,snapshot_id,target_type,target_id,verdict,author_name,created_at)
        VALUES(?,?,?,'page',?,'approved','同名','2020')`).run(id, project, snap, page);
    }
    const history = await ok('GET', verdicts() + '?history=true');
    assert.equal(history.verdicts.length, 6);
    assert.deepEqual(history.summary, { approved: 3, changesRequested: 1 });
    assert.equal(history.verdicts.filter((v: {handlingStatus: string}) => v.handlingStatus === 'superseded').length, 0);
    assert.equal((await ok('GET', verdicts())).verdicts.length, 4);
    const todos = async (cookie = admin): Promise<TodoItem[]> => (await ok('GET', '/api/todos', undefined, cookie)).items.filter((i: TodoItem) => i.kind === 'review_verdict');
    assert.deepEqual(await todos(), []);
    await ok('POST', '/api/workbench-users', { username: 'scoped', password, role: 'pm', projectIds: [], projectScopeMode: 'selected' });
    assert.deepEqual(await todos(await login('/api/auth/login', 'scoped')), []);
    const target = verdicts() + '/' + current.id;
    assert.ok((await request('POST', target + '/handle', {}, member, host)).statusCode >= 400);
    assert.equal((await ok('POST', target + '/handle')).verdict.handlingStatus, 'handled');
    assert.deepEqual(await todos(), []);
    const converted = (await ok('POST', target + '/to-work-order')).verdict;
    assert.equal(converted.handlingStatus, 'converted');
    assert.equal((await ok('POST', target + '/to-work-order')).verdict.workOrderId, converted.workOrderId);
    const wo = app.db.prepare('SELECT goal,page_id,requirement_id FROM work_orders WHERE id=?').get(converted.workOrderId)!;
    assert.deepEqual([wo.goal, wo.page_id, wo.requirement_id], [body.note, page, req]);
    await ok('POST', snapshots(), { activate: true });
    assert.deepEqual((await ok('GET', verdicts())).verdicts, []);
    assert.equal((await request('POST', verdicts(), body)).statusCode, 409);
    assert.equal((await ok('GET', verdicts() + '?history=true')).verdicts.length, 6);
  });

  it('R5 reports individual placement changes and unknown legacy fields', async () => {
    mkdirSync(pageDir(), { recursive: true });
    writeFileSync(join(pageDir(), 'index.html'), '<main>首页</main>');
    confirmReleaseFixture(app, project);
    const active = (await ok('POST', snapshots(), { activate: true })).snapshot.id;
    const child = (await ok('POST', base() + '/requirements', { title: '另一个需求' })).id;
    const ep = app.db.prepare('SELECT id, name FROM endpoints WHERE project_id=? LIMIT 1').get(project);
    const endpoint = ep ?? (await ok('POST', base() + '/endpoints', { code: 'test', name: '测试端', kind: 'mobile' }));
    const fields = [
      ['endpoint_id', endpoint.id, '移动到' + endpoint.name],
      ['entry_file', 'home.html', '入口文件调整'],
      ['sort_order', 99, '顺序调整'],
      ['menu_path', '/menu/new', '菜单入口调整']
    ] as const;
    for (const [field, value, description] of fields) {
      const previous = app.db.prepare(`SELECT ${field} AS old FROM pages WHERE id=?`).get(page)!.old;
      const update = app.db.prepare(`UPDATE pages SET ${field}=? WHERE id=?`);
      update.run(value, page);
      const suggestions = await ok('GET', snapshots() + '/changelog-suggestions');
      if (field === 'entry_file') {
        assert.deepEqual(suggestions.diff.changedPages, []);
        assert.ok((await ok('GET', snapshots() + '/preflight')).unconfirmed.some((item: {id:string}) => item.id === page));
        update.run(previous, page);
        continue;
      }
      assert.deepEqual(suggestions.diff.changedPages.map((p: { id: string }) => p.id), [page]);
      assert.ok(suggestions.suggestedContent.includes(description), suggestions.suggestedContent);
      assert.ok(!suggestions.diff.changedPages[0].relationsOnly);
      update.run(previous, page);
    }
    // Ownership is immutable today. A release produced by an older importer can still disagree.
    const manifest = app.db.prepare('SELECT manifest_json FROM review_snapshots WHERE id=?').get(active)!.manifest_json;
    app.db.prepare("UPDATE review_snapshots SET manifest_json=json_set(manifest_json,'$.pages[0].requirementId',?) WHERE id=?").run(child, active);
    const moved = await ok('GET', snapshots() + '/changelog-suggestions');
    assert.deepEqual(moved.diff.changedPages.map((p: { id: string }) => p.id), [page]);
    assert.match(moved.suggestedContent, /所属需求调整/);
    app.db.prepare('UPDATE review_snapshots SET manifest_json=? WHERE id=?').run(manifest, active);
    app.db.prepare("UPDATE review_snapshots SET manifest_json=json_remove(manifest_json,'$.pages[0].sortOrder') WHERE id=?").run(active);
    const legacy = await ok('GET', snapshots() + '/changelog-suggestions');
    assert.equal(legacy.diff.changedPages.length, 0);
    assert.deepEqual(legacy.diff.incomparablePages, [{ id: page, fields: ['sortOrder'] }]);
    assert.match(legacy.suggestedContent, /无法比较/);
  });

  it('R6 publishes the log and authorized notifications in one transaction', async () => {
    mkdirSync(pageDir(), { recursive: true });
    writeFileSync(join(pageDir(), 'index.html'), '<main>首页</main>');
    const addMember = async (url: string, username: string) =>
      (await ok('POST', url + '/members', { scopeType: 'project', username, role: 'customer', password })).member.id;
    const enabled = await addMember(base(), 'active');
    const disabled = await addMember(base(), 'disabled');
    app.db.prepare('UPDATE project_members SET enabled=0 WHERE id=?').run(disabled);
    const other = (await ok('POST', '/api/projects', { name: 'Other' })).id;
    await addMember('/api/projects/' + other, 'other');
    const publishChangelog = { notes: '本次发布说明', notifyMembers: true };
    confirmReleaseFixture(app, project);
    const result = await ok('POST', snapshots(), { versionLabel: '评审二版', activate: true, publishChangelog });
    const id = result.snapshot.id;
    const log = app.db.prepare('SELECT label,value_json FROM project_release_logs WHERE project_id=? AND log_key=?').get(project, id)!;
    assert.equal(log.label, '评审二版');
    assert.equal(JSON.parse(String(log.value_json)).content, publishChangelog.notes);
    const notice = app.db.prepare('SELECT target_member_ids_json FROM notifications WHERE entity_id=?').get(id)!;
    assert.deepEqual(JSON.parse(String(notice.target_member_ids_json)), [enabled]);
    const quiet = (await ok('POST', snapshots(), { publishChangelog: { title: '静默', notes: '说明' } })).snapshot.id;
    assert.equal(app.db.prepare('SELECT 1 FROM notifications WHERE entity_id=?').get(quiet), undefined);
    assert.equal(app.db.prepare('SELECT 1 FROM project_release_logs WHERE log_key=?').get(quiet), undefined);
    await ok('POST', snapshots() + '/' + quiet + '/activate');
    await ok('POST', snapshots() + '/' + id + '/activate');
    const before = count('review_snapshots');
    app.db.exec("CREATE TRIGGER reject_notice BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT,'fixture'); END");
    assert.equal((await request('POST', snapshots(), { activate: true, publishChangelog })).statusCode, 500);
    assert.equal(count('review_snapshots'), before);
    assert.equal(count('project_release_logs'), 2);
    assert.equal(app.db.prepare("SELECT id FROM review_snapshots WHERE status='active'").get()!.id, id);
  });

  it('R7 isolates null-endpoint codes and purges only unreferenced data after commit', async () => {
    const other = (await ok('POST', '/api/projects', { name: 'Other', slug: 'other-fixture' })).id;
    const otherReq = (await ok('POST', '/api/projects/' + other + '/requirements', { title: 'Other' })).id;
    await ok('POST', '/api/requirements/' + otherReq + '/pages', { title: 'Other', code: 'PG-999-v88', endpointId: null });
    const next = await ok('POST', pages(), { title: '第二页', endpointId: null, initialHtml: '<main>第二页</main>' });
    assert.equal(next.code, 'PG-002-v1');
    assert.equal(allocateNextVersionNum(app.db, project, null, 'PG-999'), 1);
    mkdirSync(pageDir(), { recursive: true });
    writeFileSync(join(pageDir(), 'index.html'), 'frozen');
    confirmReleaseFixture(app, project);
    const active = (await ok('POST', snapshots(), { activate: true })).snapshot.id;
    const annotation = (await ok('POST', '/api/annotations', { projectId: project, pageId: page, content: '批注' })).annotation.id;
    const hasTodo = async () => (await ok('GET', '/api/todos')).items.some((i: TodoItem) => i.id === annotation);
    assert.ok(await hasTodo());
    const url = '/api/pages/' + page;
    await ok('DELETE', url);
    assert.ok(existsSync(pageDir()));
    assert.equal(await hasTodo(), false);
    app.db.exec("CREATE TRIGGER reject_purge BEFORE DELETE ON pages BEGIN SELECT RAISE(ABORT,'fixture'); END");
    assert.equal((await request('DELETE', url + '/purge')).statusCode, 500);
    assert.ok(existsSync(pageDir()));
    app.db.exec('DROP TRIGGER reject_purge');
    app.db.prepare("INSERT INTO review_content_blobs VALUES('orphan',x'00')").run();
    await ok('DELETE', url + '/purge');
    assert.ok(existsSync(pageDir()), 'published snapshot retains the referenced directory');
    assert.equal(app.db.prepare('SELECT status FROM annotations WHERE id=?').get(annotation)!.status, 'dismissed');
    assert.equal(await hasTodo(), false);
    assert.equal(app.db.prepare("SELECT 1 FROM review_content_blobs WHERE hash='orphan'").get(), undefined);
    assert.ok(app.db.prepare('SELECT 1 FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash WHERE f.snapshot_id=?').get(active));
    for (const id of [project, other]) app.db.prepare('INSERT OR IGNORE INTO runtime_revisions VALUES(?,1)').run('page_links:' + id);
    const otherDir = join(dir, 'assets', 'other-fixture');
    mkdirSync(otherDir, { recursive: true });
    await ok('DELETE', base());
    await ok('DELETE', base() + '/purge');
    assert.equal(existsSync(join(dir, 'assets', 'review-fixture')), true);
    assert.ok(existsSync(otherDir));
    assert.equal(count('review_content_blobs'), 0);
    assert.equal(app.db.prepare('SELECT 1 FROM runtime_revisions WHERE key=?').get('page_links:' + project), undefined);
    assert.ok(app.db.prepare('SELECT 1 FROM runtime_revisions WHERE key=?').get('page_links:' + other));
  });

  it('R8 identifies every missing required table and labels database-only backups', async () => {
    const backup = await request('GET', '/api/system/database-backup');
    assert.equal(backup.statusCode, 200);
    assert.match(String(backup.headers['x-backup-scope']), /database-only.*page-files,attachments/);
    const path = join(dir, 'drill.db');
    writeFileSync(path, backup.rawPayload);
    assert.match(runRestoreDrill(path).error ?? '', /脱敏数据导出/);
    const damaged = new DatabaseSync(path);
    damaged.exec('PRAGMA foreign_keys=OFF; DROP TABLE work_orders; DROP TABLE dev_issues');
    damaged.close();
    const drill = runRestoreDrill(path);
    assert.equal(drill.ok, false);
    assert.deepEqual(drill.missingTables.sort(), ['dev_issues', 'work_orders']);
    for (const result of [drill, await ok('GET', '/api/system/db-health'), await ok('POST', '/api/system/db-maintenance', {})]) {
      assert.equal(result.backupLabel, '数据库备份');
      assert.match(result.backupScope, /不含页面文件与附件/);
    }
  });
});
