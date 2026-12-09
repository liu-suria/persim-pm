import { atomicPagePut, saveAtomicPage } from './fixtures/atomic-page.js';
import { confirmReleaseFixture } from './fixtures/confirmed-release.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { runSchemaMigrations } from '../src/db/migrations.js';
import { backfillSnapshotSummaries } from '../src/db/snapshot-summaries.js';
import { snapshotFile } from '../src/modules/review-access/snapshot-store.js';
import { activeReviewSnapshot } from '../src/modules/review-access/snapshot-store.js';
import { computeReviewDataEtag } from '../src/modules/review/review-etag.js';

describe('v2.14.5 performance and merge regressions', () => {
  let app: FastifyInstance, dir: string, project: string, req: string, page: string, admin: string;
  const password = 'PerfFixture-2026';
  const base = () => '/api/projects/' + project;
  const releases = () => base() + '/snapshots';
  const count = (table: string) => Number(app.db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n);
  const request = (method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin, host = 'localhost') =>
    app.inject({ method, url, payload, headers: { cookie, host } });
  async function ok(method: HTTPMethods, url: string, payload?: Record<string, unknown>, cookie = admin) {
    const atomic = atomicPagePut(app.db, method, url, payload as Record<string, unknown> | undefined);
    if (atomic) return atomic;
    const response = await request(method, url, payload, cookie);
    assert.ok(response.statusCode < 300, url + ' ' + response.body);
    return response.json();
  }
  async function login(url: string, username: string, host = 'localhost') {
    const response = await request('POST', url, { username, password }, '', host);
    assert.ok(response.statusCode < 300, response.body);
    return [response.headers['set-cookie']].flat().find(c => c?.includes('suria_v2_'))!.split(';')[0];
  }
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-perf-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false });
    admin = await login('/api/auth/setup', 'admin');
    project = (await ok('POST', '/api/projects', { slug: 'perf', name: 'Project', publicDomain: 'perf.example.test' })).id;
    req = (await ok('POST', base() + '/requirements', { title: 'Requirement' })).id;
    page = (await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Page' })).id;
  });
  afterEach(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

  it('P1 freezes by hash outside the writer lock and rejects concurrent metadata, page and asset edits', async t => {
    saveAtomicPage(app.db, page, 'v1');
    const publish = () => ok('POST', releases(), { activate: true });
    confirmReleaseFixture(app, project);
    const first = (await publish()).snapshot.id;
    const secondDb = new DatabaseSync(join(dir, 'fixture.sqlite'));
    t.after(() => secondDb.close());
    secondDb.exec('PRAGMA busy_timeout=0');
    let interrupt: (() => void) | undefined;
    const db = app.db, prepare = db.prepare.bind(db);
    t.mock.method(db, 'prepare', (sql: string) => {
      const stmt = prepare(sql);
      if (sql.startsWith('INSERT OR IGNORE INTO review_content_blobs')) {
        const run = stmt.run.bind(stmt);
        t.mock.method(stmt, 'run', (hash: string, bytes: Buffer) => {
          assert.equal(db.isTransaction, false);
          secondDb.exec('BEGIN IMMEDIATE');
          secondDb.exec('COMMIT');
          const result = run(hash, bytes);
          const once = interrupt;
          interrupt = undefined;
          once?.();
          return result;
        });
      }
      if (sql.startsWith('INSERT INTO review_snapshot_files')) assert.ok(db.isTransaction);
      return stmt;
    });

    saveAtomicPage(app.db, page, 'v2');
    const icon = Buffer.from('<svg/>');
    for (const change of [
      () => secondDb.prepare('UPDATE pages SET title=? WHERE id=?').run('new title', page),
      () => saveAtomicPage(secondDb, page, 'v3'),
      () => saveAtomicPage(secondDb, page, 'v3', { assets: { 'assets/a.svg': icon, 'assets/b.svg': icon } }),
    ]) {
      // Confirm the intended package before injecting a concurrent edit during publication.
      confirmReleaseFixture(app, project);
      interrupt = change;
      const res = await request('POST', releases(), { activate: true });
      assert.equal(res.statusCode, 409, res.body);
      assert.equal(interrupt, undefined);
      assert.equal(count('review_snapshots'), 1);
      assert.equal(activeReviewSnapshot(db, project)?.id, first);
      assert.equal(snapshotFile(db, first, 'documents/pages/' + page)?.toString(), '<html><head></head><body>v1</body></html>');
      assert.equal(db.prepare('SELECT 1 FROM review_content_blobs b WHERE NOT EXISTS (SELECT 1 FROM review_snapshot_files f WHERE f.hash=b.hash)').get(), undefined);
    }
    confirmReleaseFixture(app, project);
    const next = (await publish()).snapshot.id;
    assert.equal(snapshotFile(db, next, 'documents/pages/' + page)?.toString(), '<html><head></head><body>v3</body></html>');
    const manifest = activeReviewSnapshot(db, project)!.manifest;
    const packageId = manifest.pages.find(p => p.id === page)?.packageId;
    assert.ok(packageId);
    assert.equal(packageId, db.prepare('SELECT draft_package_id FROM page_heads WHERE page_id=?').get(page)?.draft_package_id);
    const assets = db.prepare("SELECT path, blob_hash FROM page_package_files WHERE package_id=? AND path LIKE 'assets/%' ORDER BY path").all(packageId);
    assert.deepEqual(assets.map(row => row.path), ['assets/a.svg', 'assets/b.svg']);
    assert.equal(assets[0]!.blob_hash, assets[1]!.blob_hash, 'identical asset bytes share one stored blob');
  });

  it('P2 lists only authorized live pages and includes the screen selector metadata', async () => {
    const hidden = (await ok('POST', base() + '/requirements', { title: 'Hidden' })).id;
    const otherPage = (await ok('POST', '/api/requirements/' + hidden + '/pages', { title: 'Hidden page' })).id;
    saveAtomicPage(app.db, page, '<div data-view-outlet></div><template data-view="main" data-view-title="Main" data-default>Main</template>');
    const entries = [{ code: 'main', file: 'main', title: 'Main' }];
    const list = async (cookie = admin) => (await ok('GET', base() + '/pages', undefined, cookie)).pages;
    assert.deepEqual((await list()).map((p: { id: string }) => p.id).sort(), [page, otherPage].sort());
    await ok('POST', base() + '/members', { username: 'scoped', password, role: 'pm', scopeType: 'requirement', scopeIds: [req] });
    const member = await login(base() + '/review-login', 'scoped', 'perf.example.test');
    const visible = await list(admin + '; ' + member);
    assert.deepEqual(visible, await list(admin));
    const main = visible.find((p: { id: string }) => p.id === page);
    assert.deepEqual(main.entries, entries);
    assert.ok(!('specMd' in main));
    const other = (await ok('POST', '/api/projects', { name: 'Other project' })).id;
    await ok('POST', '/api/workbench-users', { username: 'other', password, role: 'pm', projectIds: [other] });
    const denied = await login('/api/auth/login', 'other');
    assert.equal((await request('GET', base() + '/pages', undefined, denied)).statusCode, 403);
    assert.equal((await request('GET', base() + '/pages', undefined, '')).statusCode, 401);
    app.db.prepare("UPDATE requirements SET deleted_at='t' WHERE id=?").run(hidden);
    await ok('DELETE', '/api/pages/' + page);
    assert.deepEqual(await list(), []);
  });

  it('P3 lists only persisted summary columns and retries legacy rows independently of activation', async t => {
    await ok('PUT', '/api/drafts/page_html/' + page, { content: '<main>Page</main>', expectedRevision: null });
    confirmReleaseFixture(app, project);
    const older = (await ok('POST', releases(), { activate: true, acknowledgeUnconfirmed:true })).snapshot.id;
    const newer = (await ok('POST', releases(), { activate: true, acknowledgeUnconfirmed:true })).snapshot.id;
    const db = app.db;
    // Fixture: make the rows look like pre-summary legacy rows. A computed list diff is frozen by
    // review_snapshot_frozen_diff, so lift it only while faking that past state, then restore it.
    const frozenTrigger = (db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='review_snapshot_frozen_diff'").get() as { sql: string }).sql;
    db.exec(`DROP TRIGGER review_snapshot_frozen_diff;
      UPDATE review_snapshots SET requirement_count=NULL,page_count=NULL,list_diff_json=NULL;
      ${frozenTrigger};
      CREATE TRIGGER block_backfill BEFORE UPDATE OF list_diff_json ON review_snapshots
      WHEN NEW.id='${older}' BEGIN SELECT RAISE(ABORT,'fixture failure'); END`);
    backfillSnapshotSummaries(db);
    const summary = (id: string) => db.prepare('SELECT list_diff_json FROM review_snapshots WHERE id=?').get(id)!.list_diff_json;
    assert.equal(summary(older), null);
    assert.ok(summary(newer));
    const rollback = await ok('POST', releases() + '/' + older + '/activate');
    assert.equal(rollback.snapshot.status, 'active');
    assert.deepEqual([rollback.snapshot.requirementCount, rollback.snapshot.pageCount], [1, 1]);
    db.exec('DROP TRIGGER block_backfill');
    backfillSnapshotSummaries(db);
    const data = String(summary(older));
    backfillSnapshotSummaries(db);
    assert.equal(summary(older), data);
    const prepare = db.prepare.bind(db);
    const projections: string[] = [];
    t.mock.method(db, 'prepare', (sql: string) => {
      if (/FROM review_snapshots/i.test(sql)) projections.push(sql);
      return prepare(sql);
    });
    const list = (await ok('GET', releases())).snapshots;
    assert.equal(projections.length, 1);
    assert.doesNotMatch(projections[0], /\*|manifest_json|diff_summary_json/i);
    assert.deepEqual(list.map((s: { requirementCount: number; pageCount: number }) => [s.requirementCount, s.pageCount]), [[1, 1], [1, 1]]);
    assert.deepEqual(list.find((s: { id: string }) => s.id === older).diffSummary, { added: 2, changed: 0, removed: 0 });
  });

  it('P4 lists pages without a slug lookup and evicts the least recently used of 16 manifests', async t => {
    await ok('POST', '/api/requirements/' + req + '/pages', { title: 'Second page' });
    const db = app.db, prepare = db.prepare.bind(db);
    let slugs = 0, manifests = 0;
    t.mock.method(db, 'prepare', (sql: string) => {
      if (sql === 'SELECT slug FROM projects WHERE id = ?') slugs++;
      if (sql === 'SELECT manifest_json FROM review_snapshots WHERE id=?') manifests++;
      return prepare(sql);
    });
    assert.equal((await ok('GET', '/api/requirements/' + req + '/pages')).pages.length, 2);
    assert.equal(slugs, 0);
    for (let i = 0; i < 17; i++) {
      const id = 'lru' + i;
      db.prepare("INSERT INTO projects(id,slug,name,created_at,updated_at) VALUES (?,?,?,'t','t')").run(id,id,id);
      db.prepare("INSERT INTO review_snapshots(id,project_id,version_label,status,manifest_json,created_at) VALUES (?,?,?,'active','{}','t')").run(id,id,id);
      if (i === 16) activeReviewSnapshot(db, 'lru0');
      activeReviewSnapshot(db, id);
    }
    assert.equal(manifests, 17);
    activeReviewSnapshot(db, 'lru0');
    assert.equal(manifests, 17);
    activeReviewSnapshot(db, 'lru1');
    assert.equal(manifests, 18);
  });

  it('P4 changes the scoped ETag on review writes, ownership moves and global standards', async () => {
    const db = app.db;
    const other = (await ok('POST', '/api/projects', { name: 'Other' })).id;
    const etag = (id: string) => computeReviewDataEtag(db, id);
    const otherTag = etag(other);
    const rev = () => Number(db.prepare('SELECT review_rev FROM projects WHERE id=?').get(project)!.review_rev);
    const changed = async (write: () => unknown) => {
      const before = rev(), tag = etag(project);
      await write();
      assert.ok(rev() > before);
      assert.notEqual(etag(project), tag);
    };
    await changed(() => db.prepare('UPDATE projects SET name=? WHERE id=?').run('Renamed', project));
    await changed(() => db.prepare('UPDATE requirements SET summary=? WHERE id=?').run('Edited', req));
    await changed(() => db.prepare('UPDATE pages SET title=? WHERE id=?').run('Screen', page));
    await changed(() => ok('POST', base() + '/endpoints', { code: 'APP', name: 'App', kind: 'mobile' }));
    await changed(() => ok('PUT', '/api/drafts/page_html/' + page, { content: 'draft' }));
    await changed(() => ok('POST', '/api/drafts/page_html/' + page + '/confirm', {}));
    await changed(() => ok('POST', base() + '/flow-rules', { pageId: page, triggerLabel: 'Tap' }));
    await changed(() => ok('POST', base() + '/pages/' + page + '/notifications', { title: 'Notice' }));
    await changed(() => ok('POST', base() + '/versions', { code: 'V1', title: 'Version', requirementIds: [req] }));
    await changed(() => db.prepare('DELETE FROM project_version_requirements WHERE requirement_id=?').run(req));
    await changed(() => db.prepare("INSERT INTO api_contracts(id,project_id,title,spec_text,created_at,updated_at) VALUES ('doc',?,'API','{}','t','t')").run(project));
    await changed(() => ok('POST', releases(), { activate: true, acknowledgeUnconfirmed: true, publishChangelog: { notes: 'Release' } }));
    assert.equal(etag(other), otherTag);
    await changed(() => db.prepare("UPDATE api_contracts SET project_id=? WHERE id='doc'").run(other));
    assert.notEqual(etag(other), otherTag);
    const beforeGlobal = etag(other);
    await changed(() => db.prepare("UPDATE workbench_standards SET markdown='new' WHERE dimension='workflow_ai'").run());
    assert.notEqual(etag(other), beforeGlobal);
  });

  it('P5 rolls back page clone, issue conversion, stage progress and rescope on a late failure', async () => {
    const db = app.db;
    await ok('PUT', '/api/drafts/page_html/' + page, { content: 'source' });
    const order = (await ok('POST', base() + '/work-orders', { title: 'Original', requirementId: req })).workOrder.id;
    db.prepare("INSERT INTO dev_issues(id,project_id,title,created_at,updated_at) VALUES ('issue',?,'Issue','t','t')").run(project);
    db.exec(`CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'audit failure'); END`);
    const snapshot = () => ['pages','page_heads','page_packages','page_package_files','working_drafts','page_links','projects','work_orders','work_order_comments','dev_issues']
      .map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
    for (const [url, payload] of [
      ['/api/requirements/' + req + '/pages/clone', { sourcePageId: page }],
      [base() + '/work-orders', { title: 'Rejected' }],
      ['/api/dev-issues/issue/to-work-order', {}],
      ['/api/work-orders/' + order + '/stage-action', { action: 'confirm_scope' }],
      ['/api/work-orders/' + order + '/rescope', { title: 'Changed', reason: 'Reason' }]
    ] as const) {
      const before = snapshot();
      const res = await request('POST', url, payload);
      assert.equal(res.statusCode, 500, url + ' ' + res.body);
      assert.deepEqual(snapshot(), before);
    }
    db.exec(`CREATE TRIGGER reject_stage_comment BEFORE INSERT ON work_order_comments
      BEGIN SELECT RAISE(ABORT,'comment failure'); END`);
    const before = snapshot();
    const mcp = await request('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'confirm_work_order_scope', arguments: { workOrderId: order, ownerConfirmation: 'Approved for this scope', goal: 'Changed' } } });
    assert.equal(mcp.statusCode, 500, mcp.body);
    assert.deepEqual(snapshot(), before);
  });

  it('merge replays the two independent 21 migrations and the 22 purge migration in order', () => {
    const db = app.db;
    const versions = ['202611_v2_21_verdict_history', '202611_v2_21_work_order_commands_and_attachments',
      '202611_v2_22_pending_asset_purges'];
    for (const version of versions) db.prepare('DELETE FROM schema_migrations WHERE version=?').run(version);
    runSchemaMigrations(db);
    runSchemaMigrations(db);
    const receipts = db.prepare('SELECT version FROM schema_migrations WHERE version IN (?,?,?) ORDER BY rowid').all(...versions);
    assert.deepEqual(receipts.map(r => r.version), versions);
    assert.ok(db.prepare("SELECT 1 FROM pragma_table_info('work_orders') WHERE name='submission_json'").get());
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='current_review_verdicts' AND type='view'").get());
    assert.equal(count('pending_asset_purges'), 0);
  });

  it('MCP milestone acceptance requires explicit confirmation of lint errors', async () => {
    const id = (await ok('POST', base() + '/work-orders', { title: '体检验收', requirementId: req, pageId: page })).workOrder.id;
    const path = '/api/work-orders/' + id;
    await ok('POST', path + '/stage-action', { action: 'confirm_scope' });
    await ok('POST', path + '/stage-action', { action: 'submit_review' });
    await ok('PUT', '/api/drafts/page_html/' + page, { content: '<div class="screen-phone">正文</div>' });
    const revision = (await ok('GET', path + '/acceptance-scope')).revision;
    const accept = async (args: Record<string, unknown>) => (await ok('POST', '/mcp', {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'accept_work_order',
        arguments: { workOrderId: id, revision, ownerConfirmation: '同意验收所列版本', ...args } } })).result;
    assert.ok((await accept({})).isError);
    assert.equal(app.db.prepare('SELECT status FROM work_orders WHERE id=?').get(id)?.status, 'awaiting_review');
    assert.ok((await accept({ confirmLintErrors: true })).isError);
    assert.ok(!(await accept({ confirmLintErrors: true, lintExceptionReason:'负责人核对后同意此版先用于内部评审' })).isError);
  });

  it('binds each batch exception to its actual PRD or page findings and keeps failed batches atomic',async()=>{
    const orderFor=async (title:string,pageId?:string)=>{
      const id=(await ok('POST',base()+'/work-orders',{title,requirementId:req,pageId})).workOrder.id;
      const w='/api/work-orders/'+id;
      await ok('POST',w+'/stage-action',{action:'confirm_scope'});
      await ok('POST',w+'/stage-action',{action:'submit_review'});
      return {id,w};
    };
    const prd=await orderFor('正文检查'), html=await orderFor('原型检查',page);
    await ok('PUT','/api/drafts/requirement_prd/'+req,{content:'# 背景\n【待核验】'});
    await ok('PUT','/api/drafts/page_html/'+page,{content:'<main>当前预览尚未接入</main>'});
    const preview=async(w:string)=>ok('GET',w+'/acceptance-scope');
    const first=await preview(prd.w), second=await preview(html.w);
    assert.ok(first.lintErrors.some((e:{code:string})=>e.code==='PRD_FORBIDDEN_META_TRACE'));
    assert.ok(second.lintErrors.some((e:{code:string})=>e.code==='FORBIDDEN_META_PREVIEW_STUB'));
    const mcp=await ok('POST','/mcp',{jsonrpc:'2.0',id:12,method:'tools/call',
      params:{name:'accept_work_order',arguments:{workOrderId:html.id,preview:true}}});
    assert.deepEqual(JSON.parse(mcp.result.content[0].text).lintErrors,second.lintErrors);
    for (const [method,url,body] of [
      ['POST',prd.w+'/accept',{revision:first.revision}],
      ['POST',prd.w+'/stage-action',{action:'accept',revision:first.revision}],
      ['PATCH',prd.w,{status:'accepted',revision:first.revision}],
    ] as const) assert.equal((await request(method,url,body)).statusCode,409);
    const batch=base()+'/work-orders/batch-accept';
    const review={workOrderIds:[prd.id,html.id],revisions:{[prd.id]:first.revision,[html.id]:second.revision}};
    assert.equal((await request('POST',batch,{...review,lintExceptionReasons:{[prd.id]:'产品负责人核准占位符'}})).statusCode,409);
    assert.equal(app.db.prepare("SELECT count(*) n FROM work_orders WHERE status='accepted'").get()?.n,0);
    const reasons={[prd.id]:'内部联调，负责人批准占位说明',[html.id]:'试点原型由负责人批准展示模拟数据'};
    await ok('PUT','/api/drafts/requirement_prd/'+req,{content:'# 背景\n【待核验】新修订',expectedRevision:(await ok('GET','/api/drafts/requirement_prd/'+req)).revision});
    assert.equal((await request('POST',batch,{...review,lintExceptionReasons:reasons})).statusCode,409);
    review.revisions[prd.id]=(await preview(prd.w)).revision;
    assert.equal((await ok('POST',batch,{...review,lintExceptionReasons:reasons})).acceptedCount,2);
    for (const id of [prd.id,html.id]) {
      const audit=app.db.prepare("SELECT payload_json FROM audit_logs WHERE action='work_order.acceptance_lint_exception' AND entity_id=?").get(id)!;
      const data=JSON.parse(String(audit.payload_json));
      assert.equal(data.reason,reasons[id]);assert.equal(data.revision,review.revisions[id]);assert.ok(data.findings.length);
      const receipt=app.db.prepare("SELECT note FROM work_order_replay_receipts WHERE work_order_id=? AND kind='accept'").get(id)!;
      assert.ok(String(receipt.note).includes(reasons[id]));
    }
    const reuse=await orderFor('复用原里程碑',page);
    const reused=await preview(reuse.w);assert.deepEqual(reused.lintErrors,[]);
    await ok('POST',reuse.w+'/accept',{revision:reused.revision});
    const keep=await orderFor('只验收不定稿',page);
    await ok('PUT','/api/drafts/page_html/'+page,{content:'<main>【待核验】再补一项</main>',expectedRevision:(await ok('GET','/api/drafts/page_html/'+page)).revision});
    const kept=await ok('GET',keep.w+'/acceptance-scope?confirmMilestones=false');assert.deepEqual(kept.lintErrors,[]);
    await ok('POST',keep.w+'/accept',{revision:kept.revision,confirmMilestones:false});
  });

  it('merge uses the same four-outcome receipt for session MCP and HTTP acceptance', async () => {
    const orders = base() + '/work-orders';
    const id = (await ok('POST', orders, { title: 'Accept', pageId: page, requirementId: req })).workOrder.id;
    const path = '/api/work-orders/' + id;
    await ok('POST', path + '/stage-action', { action: 'confirm_scope' });
    await ok('POST', path + '/stage-action', { action: 'submit_review' });
    await ok('PUT', '/api/drafts/page_html/' + page, { content: 'delivery' });
    const call = (args: Record<string, unknown>) => ok('POST', '/mcp', { jsonrpc: '2.0', id: 1,
      method: 'tools/call', params: { name: 'accept_work_order', arguments: { workOrderId: id, ...args } } });
    assert.ok((await call({})).result.isError, 'requires the revision reviewed by the owner');
    const preview = JSON.parse((await call({ preview: true })).result.content[0].text);
    assert.equal(preview.revision, (await ok('GET', path + '/acceptance-scope')).revision);
    const revision = (await ok('GET', path + '/acceptance-scope')).revision;
    assert.ok((await call({ revision })).result.isError, 'acceptance needs the explicit owner response');
    const args = { workOrderId: id, revision, ownerConfirmation: '同意验收所列版本' };
    const payload = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'accept_work_order', arguments: args } };
    const token = (await ok('POST', base() + '/dev-tokens', { label: 'Agent', track: 'product' })).token;
    const denied = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token }, payload });
    assert.ok(denied.json().result.isError);
    const accepted = JSON.parse((await ok('POST', '/mcp', payload)).result.content[0].text);
    assert.equal(accepted.confirmedMilestonesCount, 1);
    assert.equal(accepted.workOrder.pipeline.acceptanceReceipt[0].actionLabel, '新建 v1');
    const retry = await ok('PATCH', path, { status: 'accepted' });
    assert.equal(retry.confirmedMilestonesCount, 0);
    assert.deepEqual(retry.workOrder.pipeline.acceptanceReceipt, accepted.workOrder.pipeline.acceptanceReceipt);
  });
});

it('P2 keeps the open work-order detail on failed refresh and clears it only after a successful empty list', async t => {
  const { act, createElement, useState } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { useWorkOrdersState } = await import('../../web/src/pages/work-orders/useWorkOrdersState.js');

  // A null-rendering component only needs a root event target and its owner document.
  const window = Object.assign(new EventTarget(), { location: new URL('http://localhost/?wo=order'),
    history: { replaceState() {} }, HTMLIFrameElement: class {} });
  const document = Object.assign(new EventTarget(), { nodeType: 9, defaultView: window });
  const container = Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document });
  Object.assign(globalThis, { window, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container as unknown as HTMLElement);
  t.after(async () => {
    await act(() => root.unmount());
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  });

  let mode: 'ok' | 'fail' | 'empty' = 'ok';
  const errors: string[] = [], states: string[] = [], paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url);
    if (url.endsWith('/work-orders')) return Response.json({ workOrders: mode === 'empty' ? [] : [{ id: 'order' }] });
    if (url.endsWith('/requirements')) return Response.json({ requirements: [{ id: 'r1' }, { id: 'r2' }] });
    if (url.endsWith('/endpoints')) return Response.json({ endpoints: [] });
    if (url === '/api/projects/project/pages') {
      if (mode === 'fail') return Response.json({ error: 'offline fixture' }, { status: 503 });
      return Response.json({ pages: mode === 'empty' ? [] : [{ id: 'page', requirementId: 'r1' }] });
    }
    if (url.includes('/annotations')) return Response.json({ annotations: [] });
    if (url.endsWith('/comments')) return Response.json({ comments: [] });
    throw new Error('unexpected request ' + url);
  });
  let state!: ReturnType<typeof useWorkOrdersState>;
  function Probe() {
    const [selected, setSelected] = useState<string | null>('order');
    state = useWorkOrdersState({
      project: { id: 'project' } as Parameters<typeof useWorkOrdersState>[0]['project'],
      initialWorkOrderId: selected ?? undefined, onSelectWorkOrder: setSelected, onCloseCreate() {},
      onNotify: message => errors.push(message), onProjectStatsChanged() {}
    });
    states.push(state.loadStatus);
    return null;
  }
  await act(() => root.render(createElement(Probe)));
  assert.ok(states.includes('unloaded'));
  assert.equal(state.loadStatus, 'ready');
  assert.equal(state.selectedOrder?.id, 'order');
  assert.deepEqual(state.allPages.map(p => p.id), ['page']);
  assert.equal(paths.filter(path => path.endsWith('/pages')).length, 1);
  mode = 'fail';
  await act(() => state.loadData());
  assert.equal(state.loadStatus, 'failed');
  assert.equal(state.activeDetailId, 'order');
  assert.equal(state.selectedOrder?.id, 'order');
  assert.deepEqual(state.allPages.map(p => p.id), ['page']);
  assert.deepEqual(errors, ['offline fixture']);
  mode = 'empty';
  await act(() => state.loadData());
  assert.equal(state.loadStatus, 'ready');
  assert.equal(state.activeDetailId, null);
  assert.deepEqual(state.allPages, []);
  assert.deepEqual(paths.filter(path => path.endsWith('/pages')), Array(3).fill('/api/projects/project/pages'));
});
