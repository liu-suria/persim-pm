import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

test('offline report briefs carry selected evidence and respect document and order visibility', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'report-brief-'));
  const app = await createApp({ dbPath: join(dir, 'db.sqlite'), requireAuth: false, seedDemo: false });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });
  const post = async (url: string, payload: Record<string, unknown>) => {
    const result = await app.inject({ method: 'POST', url, payload });
    assert.ok(result.statusCode < 300, result.body);
    return result.json();
  };
  const project = (await post('/api/projects', { name: '交接班', slug: 'evidence-test' })).id;
  const prefix = '/api/projects/' + project;
  const base = (await post(prefix + '/requirements', { title: '漏单调研', summary: '盘点未签收订单' })).id;
  const linked = (await post(prefix + '/requirements', { title: '班次规则', summary: '跨班单先核对登记时间' })).id;
  const unselected = (await post(prefix + '/requirements', { title: '未选材料', summary: '未选的样本数据' })).id;
  const page = (await post('/api/requirements/' + linked + '/pages', { title: '交接登记' })).id;
  app.db.prepare('UPDATE pages SET spec_md=? WHERE id=?').run('页面说明：交接点以签收人为准', page);
  for (const [id, content] of [[base, '主需求内部原文'], [linked, '参考需求内部原文']]) {
    const response = await app.inject({ method: 'PUT', url: '/api/drafts/requirement_prd/' + id, payload: { content, expectedRevision: null } });
    assert.equal(response.statusCode, 200, response.body);
  }
  const toolArgs = { goal: '调查门店为什么漏单', requirementId: base, linkedRequirementIds: [linked], linkedPageIds: [page] };
  const wo = (await post(prefix + '/work-orders', toolArgs)).workOrder;
  const other = (await post(prefix + '/work-orders', { goal: '独立样本', requirementId: unselected })).workOrder;
  const upload = (id: string, name: string, data: string) => post(prefix + '/work-orders/attachments', {
    fileName: name, mimeType: 'text/plain', workOrderId: id, dataBase64: Buffer.from(data).toString('base64'),
  });
  await upload(wo.id, '抽样清单.txt', '工单 123 在晚班漏签\n' + '交接单据。'.repeat(610) + '\n末尾抽样凭据');
  await upload(other.id, '其他附件.txt', '其他工单的私有凭据');
  const response = await app.inject({ url: '/api/work-orders/' + wo.id + '/brief' });
  assert.equal(response.statusCode, 200, response.body);
  const full = response.json().fullBrief;
  for (const fragment of ['漏单调研', '盘点未签收订单', '班次规则', '跨班单先核对登记时间', '主需求内部原文', '参考需求内部原文',
    '交接登记', '页面说明：交接点以签收人为准', '抽样清单.txt', '工单 123 在晚班漏签', '末尾抽样凭据']) assert.ok(full.includes(fragment), fragment);
  assert.doesNotMatch(full, /其他工单的私有凭据|未选的样本数据|同步唯一 PRD/);
  const session = { actor: 'reviewer', source: 'session' as const, workbenchRole: 'pm', canViewPrd: false, allowedRequirementIds: new Set([base, linked]) };
  const redacted = executeProductTool(app.db, 'get_work_order_brief', { workOrderId: wo.id }, session, '');
  assert.ok(!redacted.isError);
  assert.doesNotMatch(redacted.content[0].text, /内部原文/);
  assert.match(redacted.content[0].text, /末尾抽样凭据/);
  const denied = executeProductTool(app.db, 'get_work_order_brief', { workOrderId: wo.id }, { ...session, allowedRequirementIds: new Set([base]) }, '');
  assert.equal(denied.isError, true);
  for (const value of [wo.id, '  ' + wo.id + '  ']) {
    const attempt = executeProductTool(app.db, 'save_prd_draft', { workOrderId: value, projectId: project, requirementId: base,
      content: '试写参考文档' }, { actor: 'owner', source: 'session', workbenchRole: 'pm' }, '');
    assert.equal(attempt.isError, true);
    assert.match(attempt.content[0].text, /独立报告/);
  }
  assert.equal(app.db.prepare("SELECT content FROM working_drafts WHERE entity_id=? AND slot='current'").get(base)?.content, '主需求内部原文');
});
