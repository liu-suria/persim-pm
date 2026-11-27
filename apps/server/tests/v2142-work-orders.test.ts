import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { cleanExpiredAttachments } from '../src/modules/work-orders/attachment-files.js';

describe('v2.14.2 工单流程闭环', () => {
  let app: FastifyInstance;
  let dir: string, admin: string, colleague: string, project: string, other: string, token: string;
  const password = 'Fixture-Only-2142';
  type Body = Record<string, unknown>;
  const path = (id: string) => '/api/work-orders/' + id;
  const orders = () => `/api/projects/${project}/work-orders`;
  const request = (method: HTTPMethods, url: string, payload?: Body, cookie = admin) =>
    app.inject({ method, url, payload, headers: { cookie } });
  async function call(method: HTTPMethods, url: string, payload?: Body, cookie = admin) {
    const r = await request(method, url, payload, cookie);
    assert.ok(r.statusCode < 300, `${method} ${url} → ${r.statusCode} ${r.body}`);
    return r.json();
  }
  async function login(url: string, username: string) {
    const r = await request('POST', url, { username, password }, '');
    assert.ok(r.statusCode < 300, r.body);
    return String([r.headers['set-cookie']].flat().find(v => v?.startsWith('suria_v2_session='))).split(';')[0];
  }
  const order = async (fields: Body = {}) => (await call('POST', orders(), { title: '工单', ...fields })).workOrder;
  const stage = (id: string, action: string, fields: Body = {}) => call('POST', path(id) + '/stage-action', { action, ...fields });
  const detail = async (id: string) => (await call('GET', path(id))).workOrder;
  const count = (sql: string, ...args: string[]) => Number(app.db.prepare(sql).get(...args)?.n);
  async function mcpSubmit(id: string, summary: string) {
    const r = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'submit_work_order', arguments: { workOrderId: id, summary }
      } } });
    assert.equal(r.statusCode, 200, r.body);
    return JSON.parse(r.json().result.content[0].text);
  }
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-2142-'));
    app = await createApp({ dbPath: join(dir, 'fixture.sqlite'), requireAuth: true, seedDemo: false, logger: false });
    admin = await login('/api/auth/setup', 'admin');
    project = (await call('POST', '/api/projects', { name: '工单测试' })).id;
    other = (await call('POST', '/api/projects', { name: '隔离项目' })).id;
    await call('POST', '/api/workbench-users', { username: 'colleague', role: 'pm', password, projectIds: [project] });
    colleague = await login('/api/auth/login', 'colleague');
    token = (await call('POST', `/api/projects/${project}/dev-tokens`, { label: 'fixture', track: 'product' })).token;
  });
  after(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('W1 三个入口同判状态和范围，重试复用回执', async () => {
    for (const source of ['PATCH', 'stage', 'MCP']) {
      const { id } = await order();
      async function submit(summary: string) {
        if (source === 'MCP') return mcpSubmit(id, summary);
        const r = source === 'PATCH'
          ? await request('PATCH', path(id), { status: 'awaiting_review', summary })
          : await request('POST', path(id) + '/stage-action', { action: 'submit_review', summary });
        assert.equal(r.statusCode, r.json().error ? 409 : 200, r.body);
        return r.json();
      }
      const open = await detail(id);
      assert.equal((await submit('交付')).error, open.blockedReasons.submit);
      await call('PATCH', path(id), { status: 'in_progress' });
      const unconfirmed = await detail(id);
      assert.match(unconfirmed.blockedReasons.submit, /范围尚未确认/);
      assert.equal((await submit('交付')).error, unconfirmed.blockedReasons.submit);
      await stage(id, 'confirm_scope');
      const [first, retry] = await Promise.all([submit('交付'), submit('交付')]);
      assert.ok(first.receipt.id);
      assert.deepEqual(retry.receipt, first.receipt);
      assert.equal(first.receipt.summary, '交付');
      assert.deepEqual(first.workOrder.allowedActions, ['return', 'accept']);
      assert.equal((await submit('另一份交付')).error, first.workOrder.blockedReasons.submit);
      assert.equal((await detail(id)).brief.match(/### Delivery Summary/g)?.length, 1);
      assert.equal(count("SELECT count(*) n FROM work_order_comments WHERE work_order_id=? AND content LIKE '【提交验收】%'", id), 1);
    }
  });

  it('W1 全部任务完成仍待提交，兼容快修及旧 submitted', async () => {
    for (const workflowType of ['product', 'quick_fix']) {
      const wo = await order({ workflowType });
      const status = await request('PATCH', path(wo.id), { status: 'submitted' });
      assert.equal(status.statusCode, 409);
      if (workflowType === 'product') await stage(wo.id, 'confirm_scope');
      for (const task of wo.pipeline.tasks) await stage(wo.id, 'complete_task', { taskId: task.id });
      const ready = await detail(wo.id);
      assert.equal(ready.pipeline.phase, 'review');
      assert.equal(ready.status, 'in_progress');
      assert.deepEqual(ready.allowedActions, ['submit']);
      const list = (await call('GET', orders())).workOrders.find((w: { id: string }) => w.id === wo.id);
      assert.deepEqual(list.allowedActions, ready.allowedActions);
      if (workflowType === 'product')
        app.db.prepare("UPDATE work_orders SET status='submitted' WHERE id=?").run(wo.id);
      const submitted = await stage(wo.id, 'submit_review');
      assert.equal(submitted.workOrder.status, 'awaiting_review');
    }
    const legacy = await order();
    app.db.prepare("UPDATE work_orders SET status='awaiting_review', submission_json=NULL WHERE id=?").run(legacy.id);
    assert.match((await mcpSubmit(legacy.id, '')).error, /待验收/);
    const quick = await order({ workflowType: 'quick_fix' });
    await call('PATCH', path(quick.id), { status: 'in_progress' });
    assert.ok((await mcpSubmit(quick.id, '快速修正')).receipt.id);
  });

  it('W1 返工后可再次提交，验收重试只发一条通知', async () => {
    const wo = await order();
    await stage(wo.id, 'confirm_scope');
    let receipt = (await stage(wo.id, 'submit_review')).receipt;
    for (const via of ['PATCH', 'stage', 'annotations']) {
      const res = via === 'PATCH' ? await call('PATCH', path(wo.id), { status: 'rework' })
        : via === 'stage' ? await stage(wo.id, 'rework')
        : await call('POST', path(wo.id) + '/rework-with-annotations', { note: '补充说明' });
      assert.equal(res.workOrder.status, 'rework');
      assert.equal((await request('POST', path(wo.id) + '/stage-action', { action: 'submit_review' })).statusCode, 409);
      await stage(wo.id, 'start_task', { taskId: 'prototype' });
      const next = await stage(wo.id, 'submit_review');
      assert.notEqual(next.receipt.id, receipt.id);
      receipt = next.receipt;
    }
    const stale = await request('PATCH', path(wo.id), { status: 'accepted', revision: '旧版本', title: '不应写入' });
    assert.equal(stale.statusCode, 409);
    assert.equal((await detail(wo.id)).title, wo.title);
    const accepted = await call('PATCH', path(wo.id), { status: 'accepted' });
    assert.deepEqual(accepted.workOrder.allowedActions, ['reopen']);
    await stage(wo.id, 'accept');
    await call('POST', path(wo.id) + '/accept', {});
    assert.equal(count("SELECT count(*) n FROM notifications WHERE type='work_order.accepted' AND target_id=?", wo.id), 1);
    assert.equal(count("SELECT count(*) n FROM audit_logs WHERE action='work_order.accepted' AND entity_id=?", wo.id), 1);
  });

  it('W1 混合 PATCH 重试保留摘要，共享交付物按同一批次版本验收', async () => {
    const rid = (await call('POST', `/api/projects/${project}/requirements`, { title: '共同验收' })).id;
    const draft = '/api/drafts/requirement_prd/' + rid;
    await call('PUT', draft, { content: '# 共同内容', expectedRevision: (await call('GET', draft)).revision });
    const revisions: Record<string, string> = {};
    for (const title of ['第一张单', '第二张单']) {
      const { id } = await order({ title, requirementId: rid });
      await stage(id, 'confirm_scope');
      const payload = { status: 'awaiting_review', brief: '交付前说明', summary: '已更新' };
      const first = await call('PATCH', path(id), payload);
      const retry = await call('PATCH', path(id), payload);
      assert.deepEqual(first.receipt, retry.receipt);
      assert.equal(first.workOrder.brief, retry.workOrder.brief);
      assert.match(retry.workOrder.brief, /### Delivery Summary/);
      revisions[id] = (await call('GET', path(id) + '/acceptance-scope')).revision;
    }
    const accepted = await call('POST', orders() + '/batch-accept', { workOrderIds: Object.keys(revisions), revisions });
    assert.equal(accepted.acceptedCount, 2);
    assert.equal(count('SELECT count(*) n FROM milestones WHERE entity_id=?', rid), 1);
  });

  it('W2 三种终态按项目权限重开，校验原因并通知负责人', async () => {
    const member = await call('POST', `/api/projects/${project}/members`, { scopeType: 'project', username: 'recipient', displayName: '交付负责人', password, role: 'pm' });
    for (const status of ['accepted', 'resolved', 'closed']) {
      const { id } = await order({ assignee: 'recipient' });
      app.db.prepare('UPDATE work_orders SET status=? WHERE id=?').run(status, id);
      const url = path(id) + '/reopen';
      for (const reason of [null, '  ', '字'.repeat(501)])
        assert.equal((await request('POST', url, { reason })).statusCode, 400);
      assert.equal((await request('POST', url, { reason: '原因' }, '')).statusCode, 401);
      const reason = '改'.repeat(499) + '📝';
      const result = await call('POST', url, { reason }, colleague);
      assert.equal(result.workOrder.status, 'in_progress');
      assert.equal((await request('POST', url, { reason })).statusCode, 409);
      const audit = app.db.prepare("SELECT payload_json, actor FROM audit_logs WHERE entity_id=? AND action='work_order.reopened'").get(id)!;
      assert.equal(audit.actor, 'colleague');
      assert.deepEqual(JSON.parse(String(audit.payload_json)), { from: status, to: 'in_progress', reason });
      const comments = (await call('GET', path(id) + '/comments')).comments;
      assert.ok(comments.some((c: { content: string }) => c.content.includes(reason)));
      const notices = app.db.prepare("SELECT target_member_ids_json FROM notifications WHERE target_id=? AND type='work_order.reopened'").all(id);
      assert.equal(notices.length, 1);
      assert.deepEqual(JSON.parse(String(notices[0].target_member_ids_json)), [member.member.id]);
    }
    const unstarted = await order();
    await call('PATCH', path(unstarted.id), { status: 'closed' });
    const resumed = await call('POST', path(unstarted.id) + '/reopen', { reason: '继续澄清目标' });
    assert.match(resumed.workOrder.blockedReasons.submit, /范围尚未确认/);
    const foreign = (await call('POST', `/api/projects/${other}/work-orders`, { title: '外部工单' })).workOrder;
    await call('PATCH', path(foreign.id), { status: 'closed' });
    const reopen = await request('POST', path(foreign.id) + '/reopen', { reason: '越界' }, colleague);
    const rework = await request('POST', path(foreign.id) + '/rework-with-annotations', { note: '越界' }, colleague);
    assert.equal(reopen.statusCode, rework.statusCode);
    assert.ok([403, 404].includes(reopen.statusCode));
  });

  it('W3 混合归属返回冲突，显式转移可追溯且原子回滚', async () => {
    async function annotation(projectId = project) {
      const req = (await call('POST', `/api/projects/${projectId}/requirements`, { title: '批注需求' })).id;
      const page = (await call('POST', `/api/requirements/${req}/pages`, { title: '目标页' })).id;
      return (await call('POST', '/api/annotations', { projectId, pageId: page, content: '调整', xPct: 20, yPct: 20 })).annotation.id as string;
    }
    const [a, b, c, fresh, foreign] = [await annotation(), await annotation(), await annotation(), await annotation(), await annotation(other)];
    const convert = (ids: string[], transfer = false) =>
      request('POST', '/api/annotations/to-work-order', { projectId: project, annotationIds: ids, transfer });
    const left = (await convert([a, b])).json().workOrder.id;
    const right = (await convert([c])).json().workOrder.id;
    const ownership = (id: string) => app.db.prepare('SELECT work_order_id FROM annotations WHERE id=?').get(id)?.work_order_id;
    const selected = [a, b, c, fresh];
    const total = () => count('SELECT count(*) n FROM work_orders');
    const before = total();
    for (const bad of [foreign, 'absent', '']) assert.equal((await convert([fresh, bad], true)).statusCode, 404);
    const conflict = await convert(selected);
    assert.equal(conflict.statusCode, 409);
    assert.deepEqual(Object.fromEntries(conflict.json().conflicts.map((v: { annotationId: string; workOrderId: string }) => [v.annotationId, v.workOrderId])),
      { [a]: left, [b]: left, [c]: right });
    assert.equal(ownership(fresh), null);
    app.db.exec("CREATE TRIGGER fail_transfer BEFORE INSERT ON audit_logs WHEN NEW.action='annotations.transferred' BEGIN SELECT RAISE(ABORT,'rollback fixture'); END");
    try {
      assert.equal((await convert(selected, true)).statusCode, 500);
      assert.equal(total(), before);
      assert.deepEqual(selected.map(ownership), [left, left, right, null]);
    } finally { app.db.exec('DROP TRIGGER fail_transfer'); }
    const created = await convert(selected, true);
    assert.equal(created.statusCode, 201, created.body);
    const target = created.json().workOrder.id;
    assert.deepEqual(selected.map(ownership), selected.map(() => target));
    const audit = app.db.prepare("SELECT payload_json FROM audit_logs WHERE entity_id=? AND action='annotations.to_work_order'").get(target)!;
    const payload = JSON.parse(String(audit.payload_json));
    assert.equal(payload.boundCount, 4);
    assert.deepEqual(Object.fromEntries(payload.transferredFrom.map((s: {workOrderId: string; count: number}) => [s.workOrderId, s.count])), { [left]: 2, [right]: 1 });
    for (const id of [left, right]) assert.equal(count("SELECT count(*) n FROM audit_logs WHERE entity_id=? AND action='annotations.transferred'", id), 1);
    const retry = await convert(selected);
    assert.equal(retry.statusCode, 200);
    assert.equal(retry.json().created, false);
    assert.equal(retry.json().workOrder.id, target);
    assert.equal(total(), before + 1);
  });

  it('W4 并发加页返回当前范围，改标题、显式移出与旧保留列表各自生效', async () => {
    const rid = (await call('POST', `/api/projects/${project}/requirements`, { title: '范围' })).id;
    const add = async (title: string) => (await call('POST', `/api/requirements/${rid}/pages`, { title })).id;
    const a = await add('A'), b = await add('B');
    const { id } = await order({ requirementId: rid });
    const url = path(id) + '/rescope';
    const { scopeRevision } = await detail(id);
    const c = await add('C');
    for (const body of [{ removePageIds: [b] }, { keepPageIds: [a] }]) {
      assert.equal((await request('POST', url, body)).statusCode, 400);
      const stale = await request('POST', url, { ...body, scopeRevision, title: '过期修改' });
      assert.equal(stale.statusCode, 409);
      assert.notEqual(stale.json().scopeRevision, scopeRevision);
      assert.deepEqual(stale.json().pages.map((p: {id: string}) => p.id).sort(), [a, b, c].sort());
    }
    assert.equal((await detail(id)).title, '工单');
    const renamed = await call('POST', url, { title: '新标题' });
    assert.deepEqual(renamed.deferredPageIds, []);
    const revision = renamed.workOrder.scopeRevision;
    const remove = await call('POST', url, { removePageIds: [b], scopeRevision: revision });
    assert.deepEqual(remove.deferredPageIds, [b]);
    const keep = await call('POST', url, { keepPageIds: [c], scopeRevision: remove.workOrder.scopeRevision });
    assert.deepEqual(keep.deferredPageIds, [a]);
    assert.deepEqual((await detail(id)).scopePages.map((p: {id: string}) => p.id), [c]);
  });

  const upload = (size: number, workOrderId?: string, cookie = admin) => request('POST', orders() + '/attachments', {
    fileName: 'fixture.bin', dataBase64: Buffer.alloc(size, 1).toString('base64'), workOrderId
  }, cookie);
  it('W5 上传校验 8 MiB 前后一字节，其他路由保持原上限', async () => {
    const max = 8 * 1024 * 1024;
    for (const bytes of [max - 1, max]) {
      const r = await upload(bytes);
      assert.equal(r.statusCode, 201, r.body);
      assert.equal(r.json().attachment.sizeBytes, bytes);
    }
    for (const bytes of [max + 1, max + 64 * 1024]) {
      const r = await upload(bytes);
      assert.equal(r.statusCode, 413);
      assert.equal(r.json().error, '单个附件不能超过 8 MB');
    }
    assert.equal((await request('POST', orders(), { title: '大正文', brief: 'x'.repeat(2 * 1024 * 1024) })).statusCode, 413);
  });

  it('W5 只认领本人的未绑定附件，24 小时清理与彻底删除覆盖两个目录', async () => {
    const mine = (await upload(8)).json().attachment;
    const theirs = (await upload(8, undefined, colleague)).json().attachment;
    assert.notEqual(mine.uploadedBy, theirs.uploadedBy);
    assert.ok(mine.uploadedBy && theirs.uploadedBy && Date.parse(mine.createdAt));
    const before = count('SELECT count(*) n FROM work_orders');
    const denied = await request('POST', orders(), { title: '冒领', attachmentIds: [mine.id, theirs.id], createdBy: 'colleague' });
    assert.equal(denied.statusCode, 409);
    assert.equal(count('SELECT count(*) n FROM work_orders'), before);
    const wo = await order({ attachmentIds: [mine.id] });
    assert.equal((await request('POST', orders(), { title: '重复绑定', attachmentIds: [mine.id] })).statusCode, 409);
    const bound = (await upload(8, wo.id)).json().attachment;
    const expired = (await upload(8)).json().attachment;
    const paths = (id: string) => {
      const stored = String(app.db.prepare('SELECT storage_path FROM work_order_attachments WHERE id=?').get(id)?.storage_path);
      return { legacy: join(dir, 'assets', stored), current: join(dir, 'assets-private', stored) };
    };
    const old = paths(expired.id), both = paths(mine.id), currentOnly = paths(bound.id);
    mkdirSync(dirname(old.legacy), { recursive: true });
    renameSync(old.current, old.legacy);
    copyFileSync(both.current, both.legacy);
    const boundary = Date.parse(theirs.createdAt);
    const age = app.db.prepare('UPDATE work_order_attachments SET created_at=? WHERE id=?');
    for (const id of [expired.id, mine.id]) age.run(new Date(boundary - 1).toISOString(), id);
    cleanExpiredAttachments(app.db, join(dir, 'assets'), boundary + 24 * 3600 * 1000);
    assert.equal(existsSync(old.legacy), false);
    assert.equal(count('SELECT count(*) n FROM work_order_attachments WHERE id=?', expired.id), 0);
    assert.equal(existsSync(paths(theirs.id).current), true);
    assert.equal(existsSync(both.current) && existsSync(both.legacy), true);
    await call('DELETE', path(wo.id));
    assert.equal(count('SELECT count(*) n FROM work_order_attachments WHERE work_order_id=?', wo.id), 0);
    for (const file of [both.current, both.legacy, currentOnly.current]) assert.equal(existsSync(file), false);
    assert.equal(existsSync(paths(theirs.id).current), true);
  });
});
