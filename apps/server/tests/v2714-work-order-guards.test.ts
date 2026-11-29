import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, HTTPMethods } from 'fastify';
import { createApp } from './fixtures/authenticated-setup.js';
import { PRODUCT_TOOLS } from '../src/modules/mcp/tools.js';

/**
 * v2.7.14 P0 regression: Product MCP project boundary, the work-order status machine, explicit
 * batch acceptance, open annotations at acceptance, and same-project references.
 */
describe('v2.7.14 work-order guards', () => {
  let dir: string;
  let app: FastifyInstance;
  let A: string;
  let B: string;
  let reqA: string;
  let reqB: string;
  let tokenA: string;

  const j = async (method: HTTPMethods, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, payload: payload as Record<string, unknown>, headers });
    return { status: r.statusCode, body: r.json() };
  };
  const mcp = async (name: string, args: Record<string, unknown>) => {
    const r = await j(
      'POST',
      '/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      { authorization: 'Bearer ' + tokenA }
    );
    const text = r.body.result.content[0].text as string;
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      /* plain-text tool output */
    }
    return { isError: r.body.result.isError === true, data: data as Record<string, any>, text };
  };
  const newOrder = async (projectId: string, payload: Record<string, unknown>) => {
    const r = await j('POST', `/api/projects/${projectId}/work-orders`, payload);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.workOrder as { id: string; status: string };
  };
  const status = async (id: string) => (await j('GET', `/api/work-orders/${id}`)).body.workOrder.status as string;
  const submit = async (id: string) => {
    const path = `/api/work-orders/${id}/stage-action`;
    assert.equal((await j('POST', path, { action: 'confirm_scope' })).status, 200);
    assert.equal((await j('POST', path, { action: 'submit_review' })).status, 200);
  };

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'suria-v2714-'));
    app = await createApp({ dbPath: join(dir, 'db.sqlite'), seedDemo: false, logger: false });
    A = (await j('POST', '/api/projects', { name: 'A 项目' })).body.id;
    B = (await j('POST', '/api/projects', { name: 'B 项目' })).body.id;
    reqA = (await j('POST', `/api/projects/${A}/requirements`, { title: 'A 需求' })).body.id;
    reqB = (await j('POST', `/api/projects/${B}/requirements`, { title: 'B 需求' })).body.id;
    tokenA = (await j('POST', `/api/projects/${A}/dev-tokens`, { label: 'A product', track: 'product' })).body.token;
  });

  it('freezes the externally reachable MCP origin when the first scope confirmation arrives over HTTP', async () => {
    const workOrder = await newOrder(A, { goal: '调查门店为什么漏单', requirementId: reqA });
    const args = { workOrderId: workOrder.id, ownerConfirmation: '同意调查' };
    const response = await j('POST', '/mcp', { jsonrpc: '2.0', id: 7, method: 'tools/call',
      params: { name: 'confirm_work_order_scope', arguments: args } }, { authorization: 'Bearer ' + tokenA, host: 'workbench.example.test' });
    assert.ok(!response.body.result?.isError && response.body.result?.content, JSON.stringify(response.body));
    const frozen = (await j('GET', '/api/work-orders/' + workOrder.id + '/brief')).body;
    assert.equal(frozen.version.number, 1);
    assert.match(frozen.relayPrompt, /http:\/\/workbench\.example\.test\/mcp/);
    assert.match(frozen.fullBrief, /http:\/\/workbench\.example\.test\/mcp/);
  });

  after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('P0-1: a project token cannot reach another project through any work-order tool', async () => {
    const woB = await newOrder(B, { title: 'B 工单', requirementId: reqB });
    const annB = (
      await j('POST', `/api/projects/${B}/annotations`, { workOrderId: woB.id, requirementId: reqB, content: 'B 批注' })
    ).body;
    const annId = annB.id ?? annB.annotation?.id;
    const calls: Array<[string, Record<string, unknown>]> = [
      ['list_work_orders', { projectId: B }],
      ['get_work_order_relay', { workOrderId: woB.id }],
      ['get_work_order_brief', { workOrderId: woB.id }],
      ['record_work_order_conversation', { workOrderId: woB.id, summary: 'x' }],
      ['confirm_work_order_scope', { workOrderId: woB.id, goal: 'g' }],
      ['advance_work_order_task', { workOrderId: woB.id, taskId: 'clarify', action: 'start_task' }],
      ['resolve_work_order_annotation', { workOrderId: woB.id, annotationId: annId, resolution: 'x' }],
      ['submit_work_order', { workOrderId: woB.id, summary: 'x' }],
      ['save_prd_draft', { requirementId: reqB, content: '# x' }],
      ['create_or_update_requirement', { projectId: B, title: 'x' }]
    ];
    for (const [name, args] of calls) {
      const res = await mcp(name, args);
      assert.equal(res.isError, true, `${name} must be refused across projects`);
      assert.match(res.text, /项目授权范围|not found/i, name);
    }
    assert.equal(await status(woB.id), 'open');
    const ann = (await j('GET', `/api/projects/${B}/annotations`)).body;
    assert.ok((ann.annotations ?? ann).every((a: { status: string }) => a.status === 'open'));
    // Every Product tool goes through the dispatcher check; keep this list honest when tools are added.
    assert.ok(PRODUCT_TOOLS.length >= 19);
  });

  it('P0-2: submit needs a confirmed scope and a non-final order', async () => {
    const wo = await newOrder(A, { title: 'A 工单', requirementId: reqA });
    const early = await mcp('submit_work_order', { workOrderId: wo.id, summary: 'x' });
    assert.equal(early.isError, true);
    assert.equal(await status(wo.id), 'open');

    const premature = await mcp('confirm_work_order_scope', { workOrderId: wo.id, goal: 'g' });
    assert.equal(premature.isError, true, 'scope confirmation needs an explicit owner response');
    assert.equal((await mcp('confirm_work_order_scope', { workOrderId: wo.id, goal: 'g', ownerConfirmation: '同意按上述范围制作' })).isError, false);
    assert.equal((await mcp('submit_work_order', { workOrderId: wo.id, summary: 'done' })).isError, false);
    assert.equal(await status(wo.id), 'awaiting_review');

    assert.equal((await j('POST', `/api/work-orders/${wo.id}/accept`, {})).status, 200);
    const again = await mcp('submit_work_order', { workOrderId: wo.id, summary: 're' });
    assert.equal(again.isError, true, 'an accepted order cannot be re-submitted');
    assert.equal((await mcp('advance_work_order_task', { workOrderId: wo.id, taskId: 'clarify', action: 'start_task' })).isError, true);
    assert.equal(await status(wo.id), 'accepted');
  });

  it('P0-2: accept / rework only from 待验收, PATCH cannot jump to accepted, final states stay final', async () => {
    const wo = await newOrder(A, { title: '未提交', requirementId: reqA });
    assert.equal((await j('POST', `/api/work-orders/${wo.id}/accept`, {})).status, 409);
    assert.equal((await j('POST', `/api/work-orders/${wo.id}/stage-action`, { action: 'accept' })).status, 409);
    assert.equal((await j('POST', `/api/work-orders/${wo.id}/stage-action`, { action: 'rework' })).status, 409);
    assert.equal((await j('PATCH', `/api/work-orders/${wo.id}`, { status: 'accepted' })).status, 409);
    assert.equal(await status(wo.id), 'open');

    assert.equal((await j('PATCH', `/api/work-orders/${wo.id}`, { status: 'closed' })).status, 200);
    assert.equal((await j('POST', `/api/work-orders/${wo.id}/accept`, {})).status, 409);
    assert.equal((await j('PATCH', `/api/work-orders/${wo.id}`, { status: 'in_progress' })).status, 409);
    assert.equal(await status(wo.id), 'closed');
    // Archived content requires a reasoned reopen, including title-only edits.
    assert.equal((await j('PATCH', `/api/work-orders/${wo.id}`, { title: '已关闭的单' })).status, 409);
  });

  it('P0-3: batch acceptance needs explicit ids and only takes 待验收 orders', async () => {
    const pending = await newOrder(A, { title: '待开工' });
    const ready = await newOrder(A, { title: '已提交' });
    await submit(ready.id);

    assert.equal((await j('POST', `/api/projects/${A}/work-orders/batch-accept`, {})).status, 400);
    assert.equal(
      (await j('POST', `/api/projects/${A}/work-orders/batch-accept`, { workOrderIds: [pending.id, ready.id] })).status,
      409
    );
    assert.equal(await status(pending.id), 'open');
    assert.equal(await status(ready.id), 'awaiting_review');

    const ok = await j('POST', `/api/projects/${A}/work-orders/batch-accept`, { workOrderIds: [ready.id] });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.acceptedCount, 1);
    assert.equal(await status(pending.id), 'open');
  });

  it('P1-1: open annotations block acceptance and are never closed silently', async () => {
    const wo = await newOrder(A, { title: '带批注', requirementId: reqA });
    await j('POST', `/api/projects/${A}/annotations`, {
      workOrderId: wo.id,
      requirementId: reqA,
      content: '按钮无响应',
      category: 'bug'
    });
    await submit(wo.id);
    const blocked = await j('POST', `/api/work-orders/${wo.id}/accept`, {});
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'open_annotations');
    assert.match(blocked.body.error, /Bug 1 条/);

    const accepted = await j('POST', `/api/work-orders/${wo.id}/accept`, { acceptWithOpenAnnotations: true });
    assert.equal(accepted.status, 200);
    const anns = (await j('GET', `/api/projects/${A}/annotations`)).body;
    const mine = (anns.annotations ?? anns).filter((a: { workOrderId: string }) => a.workOrderId === wo.id);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].status, 'open', 'the bug stays open after acceptance');
  });

  it('P1-4 / P2-4: references must belong to the project; priority follows the dictionary', async () => {
    assert.equal((await j('POST', `/api/projects/${A}/work-orders`, { title: 'x', requirementId: reqB })).status, 400);
    assert.equal(
      (
        await j('POST', `/api/projects/${A}/work-orders`, {
          title: 'x',
          requirementMode: 'revise',
          newRequirement: { title: '改版', sourceRequirementId: reqB }
        })
      ).status,
      400
    );
    assert.equal((await j('POST', `/api/projects/${A}/work-orders`, { title: 'x', priority: 'p9' })).status, 400);
    const wo = await newOrder(A, { title: 'y' });
    assert.equal((await j('PATCH', `/api/work-orders/${wo.id}`, { requirementId: reqB })).status, 400);
    assert.equal((await j('PATCH', `/api/work-orders/${wo.id}`, { priority: 'p9' })).status, 400);
  });

  it('P2-5: rework needs open annotations or a note', async () => {
    const wo = await newOrder(A, { title: '空返工' });
    await submit(wo.id);
    assert.equal((await j('POST', `/api/work-orders/${wo.id}/rework-with-annotations`, {})).status, 400);
    assert.equal(
      (await j('POST', `/api/work-orders/${wo.id}/rework-with-annotations`, { note: '按钮颜色不对' })).status,
      200
    );
  });

  it('P1-6: with auth on, work-order audit records the signed-in user, not the body actor', async () => {
    const authApp = await createApp({ dbPath: ':memory:', requireAuth: true, logger: false });
    try {
      const pwd = 'Suria-Test-2026';
      const setup = await authApp.inject({ method: 'POST', url: '/api/auth/setup', payload: { username: 'owner', displayName: '负责人', password: pwd } });
      assert.equal(setup.statusCode, 201, setup.body);
      const raw = setup.headers['set-cookie'];
      const headers = { cookie: String(Array.isArray(raw) ? raw[0] : raw).split(';')[0] };
      const call = async (method: HTTPMethods, url: string, payload?: Record<string, unknown>) => {
        const r = await authApp.inject({ method, url, headers, payload });
        assert.ok(r.statusCode < 300, `${method} ${url} → ${r.statusCode} ${r.body}`);
        return r.json();
      };
      const pid = (await call('POST', '/api/projects', { name: '操作人' })).id;
      const wo = (await call('POST', `/api/projects/${pid}/work-orders`, { title: 'W', createdBy: 'spoofed' })).workOrder;
      assert.equal(wo.createdBy, '负责人');
      await call('POST', `/api/work-orders/${wo.id}/stage-action`, { action: 'confirm_scope' });
      await call('POST', `/api/work-orders/${wo.id}/stage-action`, { action: 'submit_review', actor: 'spoofed' });
      await call('POST', `/api/work-orders/${wo.id}/accept`, { actor: 'spoofed' });
      const actors = authApp.db
        .prepare("SELECT DISTINCT actor FROM audit_logs WHERE entity_id = ? AND action LIKE 'work_order.%'")
        .all(wo.id) as Array<{ actor: string }>;
      assert.ok(actors.length > 0);
      assert.ok(actors.every(a => a.actor === '负责人'), JSON.stringify(actors));
    } finally {
      await authApp.close();
    }
  });
});
