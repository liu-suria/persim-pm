import { CommandError } from '../../utils/command.js';
import { requestOrigin } from '../../utils/request-origin.js';
import { freezeBrief } from './brief/brief-versions.js';
import type { WorkOrderRescopeResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor } from '../../utils/actor.js';
import { createId, nowIso } from '../../utils/ids.js';
import { runTransaction } from '../../db/connection.js';
import { isValidProjectStatus } from '../project-config/status-config.js';
import { transitionError } from '../work-order-model/status-machine.js';
import { REVIEWABLE_WORK_ORDER_STATUSES } from '@persim/shared';
import { WORK_ORDER_SELECT, type WorkOrderRow, ensureWorkOrderPipeline, mapOrderForReader, loadWorkOrder } from '../work-order-model/work-order-pipeline.js';
import { orderAccess, assertOrderAccess } from '../work-order-model/order-access.js';
import { pageScope } from './page-scope.js';
import { applyReviewStatusChange } from '../requirements/status-service.js';
import { resolveReviewActor } from '../review-access/review-actor.js';

export function registerOrderRescope(app: FastifyInstance) {
  // Batch 2B: Work Order Rescope (Scope Slimming / Direction Adjustment)
  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      goal?: string;
      keepPageIds?: string[];
      removePageIds?: string[];
      scopeRevision?: string;
      reason?: string;
      actor?: string;
    };
  }>('/api/work-orders/:id/rescope', async (request, reply) => runTransaction(app.db, () => {
    const existing = loadWorkOrder(app.db, request.params.id);
    if (!existing) {
      return reply.code(404).send({ error: '工单不存在' });
    }

    const access = orderAccess(app.db, request, existing.project_id);
    assertOrderAccess(app.db, existing, access);
    const body = request.body ?? {};
    const ts = nowIso();
    const actor = workbenchActor(request, body.actor, '产品经理');
    const reason = String(body.reason ?? '').trim();
    const blocked = transitionError(existing.status, 'progress');
    if (blocked) return reply.code(409).send({ error: blocked });

    const selection = body.removePageIds ?? body.keepPageIds;
    const hasSelection = body.removePageIds !== undefined || body.keepPageIds !== undefined;
    if (ensureWorkOrderPipeline(app.db, existing).deliveryKind !== 'product') {
      if (REVIEWABLE_WORK_ORDER_STATUSES.has(existing.status)) throw new CommandError('报告已提交，请先退回返工，再调整目标或范围');
      if (hasSelection) throw new CommandError('报告工单的参考页面不能通过范围调整废弃');
    }
    if (hasSelection && (!Array.isArray(selection) || selection.some(id => typeof id !== 'string' || !id.trim()) ||
      !body.scopeRevision || (body.removePageIds !== undefined && body.keepPageIds !== undefined))) {
      return reply.code(400).send({ error: '调整页面须提供 scopeRevision，并且只传 removePageIds 或 keepPageIds 之一' });
    }
    const current = pageScope(app.db, existing);
    if (body.scopeRevision !== undefined && body.scopeRevision !== current.scopeRevision)
      return reply.code(409).send({ error: '页面范围已变更，请重新核对', ...current });
    const selected = new Set(selection);
    if (selection?.some(id => !current.pages.some(page => page.id === id)))
      return reply.code(400).send({ error: '所选页面不在当前工单的活跃范围内' });

    const retiring = current.pages.some(page => body.keepPageIds !== undefined ? !selected.has(page.id) : selected.has(page.id));
    if (hasSelection && retiring && !isValidProjectStatus(app.db, existing.project_id, 'page', 'deprecated')) {
      return reply.code(409).send({ error: '项目未启用页面废弃状态，请先配置后再移出范围' });
    }
    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title;
    const hasGoalUpdate = typeof body.goal === 'string';
    const nextGoal = hasGoalUpdate ? body.goal!.trim() : existing.goal;

    const updates: string[] = [];
    const params: Array<string | null> = [];
    if (nextTitle !== existing.title) {
      updates.push('title = ?');
      params.push(nextTitle);
    }
    if (hasGoalUpdate) {
      updates.push('goal = ?', 'description = ?');
      params.push(nextGoal, nextGoal);
      const pipeline = ensureWorkOrderPipeline(app.db, existing);
      pipeline.scope = { ...pipeline.scope, goal: nextGoal };
      updates.push('pipeline_json = ?');
      params.push(JSON.stringify(pipeline));
    }
    updates.push('updated_at = ?');
    params.push(ts, existing.id);

    app.db
      .prepare(`UPDATE work_orders SET ${updates.join(', ')} WHERE id = ?`)
      .run(...params);

    const deferredPageIds: string[] = [];
    const deferredPageLabels: string[] = [];
    if (hasSelection) {
      // Page review status moves only through the status kernel, as the signed-in workbench user
      // (the route policy admits admin/pm sessions only; never a token or an MCP call).
      const human = request.workbenchUser ? resolveReviewActor(app.db, request, existing.project_id) : null;
      if (retiring && app.authRequired && !human?.workbenchSession) throw new CommandError('只有登录工作台的管理员或产品经理可以把页面移出范围', 403);
      const readStatus = app.db.prepare('SELECT review_status FROM pages WHERE id = ? AND project_id = ?');
      for (const page of current.pages) {
        if (body.keepPageIds !== undefined ? !selected.has(page.id) : selected.has(page.id)) {
          const row = readStatus.get(page.id, existing.project_id) as { review_status: string | null } | undefined;
          applyReviewStatusChange(app.db, {
            projectId: existing.project_id,
            kind: 'page',
            target: { id: page.id, code: page.code, title: page.title, review_status: row?.review_status ?? null },
            status: 'deprecated',
            origin: 'review',
            note: reason ? `范围调整：${reason}` : '范围调整：移出本期范围',
            actor: human?.notificationActor ?? { readerKey: null, name: 'system', displayName: null, memberId: null }
          });
          deferredPageIds.push(page.id);
          deferredPageLabels.push(`${page.code} ${page.title}`);
        }
      }
    }

    if (ensureWorkOrderPipeline(app.db, existing).scopeConfirmed && (nextTitle !== existing.title || nextGoal !== existing.goal || deferredPageIds.length)) {
      freezeBrief(app.db, existing.id, requestOrigin(request));
    }
    const commentLines: string[] = ['【范围瘦身 / 方向调整】'];
    if (nextTitle !== existing.title) {
      commentLines.push(`- 标题调整：「${existing.title}」→「${nextTitle}」`);
    }
    if (hasGoalUpdate && nextGoal !== existing.goal) {
      commentLines.push(`- 目标更新：${nextGoal || '（已清空）'}`);
    }
    if (hasSelection) {
      commentLines.push(
        deferredPageIds.length > 0
          ? `- 移出本期范围页面（${deferredPageIds.length} 个，已标记 deprecated）：${deferredPageLabels.join('、')}`
          : `- 保留活跃范围页面（${current.pages.length} 个），无页面移出`
      );
    }
    if (reason) {
      commentLines.push(`- 调整原因：${reason}`);
    }

    app.db
      .prepare(
        `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
         VALUES (?, ?, ?, 'pm', ?, ?)`
      )
      .run(createId('woc'), existing.id, actor, commentLines.join('\n'), ts);

    logAudit(app.db, {
      projectId: existing.project_id,
      actor,
      action: 'work_order.rescoped',
      entityType: 'work_order',
      entityId: existing.id,
      payload: {
        previousTitle: existing.title,
        nextTitle,
        previousGoal: existing.goal,
        nextGoal,
        reason,
        keepPageIds: body.keepPageIds,
        removePageIds: body.removePageIds,
        deferredPageIds
      }
    });

    const row = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
      .get(existing.id) as unknown as WorkOrderRow;
    return {
      ok: true,
      workOrder: { ...mapOrderForReader(row, access), scopeRevision: pageScope(app.db, row).scopeRevision },
      deferredPageIds
    } satisfies WorkOrderRescopeResponse;
  }));
}
