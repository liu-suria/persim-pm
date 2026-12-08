import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createApp } from '../src/app.js';
import { executeProductTool } from '../src/modules/mcp/server.js';

// Audit 2026-12-08 (red line): an agent accepting a work order through the product MCP confirms the
// delivered content but never moves requirements.status or review_status; people do that in the workbench.
it('MCP acceptance confirms milestones without promoting status; workbench acceptance still promotes', async t => {
  const app = await createApp({ dbPath: ':memory:', seedDemo: false, requireAuth: false });
  t.after(() => app.close());
  const send = async (method: 'POST' | 'PUT', url: string, payload: Record<string, unknown>) => {
    const res = await app.inject({ method, url, payload });
    assert.ok(res.statusCode < 300, url + ' ' + res.body);
    return res.json();
  };
  const project = (await send('POST', '/api/projects', { name: '验收', slug: 'accept-lock' })).id as string;
  const setup = async (title: string) => {
    const req = (await send('POST', '/api/projects/' + project + '/requirements', { title })).id as string;
    app.db.prepare("UPDATE requirements SET status = 'draft', review_status = 'organizing' WHERE id = ?").run(req);
    const wo = (await send('POST', '/api/projects/' + project + '/work-orders', { goal: '整理 ' + title + ' 的 PRD', workflowType: 'product', requirementId: req })).workOrder;
    await send('PUT', '/api/drafts/requirement_prd/' + req, { content: '# ' + title + '\n\n## 背景\n\n门店需要。\n', expectedRevision: null });
    // Delivered and waiting for the owner's acceptance.
    app.db.prepare("UPDATE work_orders SET status = 'submitted' WHERE id = ?").run(wo.id);
    return { req, wo };
  };
  const state = (req: string) => ({ ...(app.db.prepare('SELECT status, review_status, confirmed_version FROM requirements WHERE id = ?').get(req) as
    { status: string; review_status: string; confirmed_version: number }) });

  const viaMcp = await setup('经 MCP 验收');
  const tool = (name: string, args: Record<string, unknown>) => {
    const result = executeProductTool(app.db, name, { workOrderId: viaMcp.wo.id, ...args }, { actor: 'pm-demo', source: 'session', workbenchRole: 'pm' }, '');
    assert.ok(!result.isError, result.content[0]!.text);
    return JSON.parse(result.content[0]!.text);
  };
  const scope = tool('accept_work_order', { preview: true });
  const accepted = tool('accept_work_order', { revision: scope.revision, ownerConfirmation: '负责人：同意定稿' });
  assert.equal(accepted.workOrder.status, 'accepted');
  assert.deepEqual(state(viaMcp.req), { status: 'draft', review_status: 'organizing', confirmed_version: 1 });

  const viaWorkbench = await setup('经工作台验收');
  const preview = (await app.inject({ url: '/api/work-orders/' + viaWorkbench.wo.id + '/acceptance' })).json();
  await send('POST', '/api/work-orders/' + viaWorkbench.wo.id + '/accept', { revision: preview.revision });
  const promoted = state(viaWorkbench.req);
  assert.equal(promoted.status, 'confirmed');
  assert.equal(promoted.review_status, 'ready');
});
