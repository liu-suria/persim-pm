import { CommandError, commandTransaction } from '../../utils/command.js';
import { assertNoActiveProposal, confirmedScopePipeline } from './confirm-scope.js';
import { recordDecisionProgress } from './decision-progress.js';
import { checkExecutionWrite } from './step-executions.js';
import { requestOrigin } from '../../utils/request-origin.js';
import { freezeBrief } from './brief/brief-versions.js';
import { type WorkOrderDeliveryReport } from '@persim/shared';
import type { WorkOrderBatchAcceptResponse, WorkOrderResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor } from '../../utils/actor.js';
import { createId, nowIso } from '../../utils/ids.js';
import { transitionError } from '../work-order-model/status-machine.js';
import { REVIEWABLE_WORK_ORDER_STATUSES } from '@persim/shared';
import { WORK_ORDER_SELECT, type WorkOrderRow, type WorkOrderScope, type WorkOrderStatus, type WorkOrderTaskStatus, ensureWorkOrderPipeline, mapOrderForReader } from '../work-order-model/work-order-pipeline.js';
import { acceptancePreview, assertAcceptanceAccess, acceptOrder, prepareAcceptance, reopenOrder, returnOrder, submitOrder } from './work-order-commands.js';
import { orderAccess, assertOrderAccess, readOrder } from '../work-order-model/order-access.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export function registerWorkflowActions(app: FastifyInstance) {
  // 1.9-style Stage & Baseline Task Action Endpoint
  app.post<{
    Params: { id: string };
    Body: {
      action:
        | 'confirm_scope'
        | 'authorize_delivery'
        | 'toggle_task'
        | 'start_task'
        | 'complete_task'
        | 'submit_review'
        | 'rework'
        | 'accept';
      revision?: string;
      confirmMilestones?: boolean;
      confirmLintErrors?:boolean;
      lintExceptionReason?:string;
      acceptWithOpenAnnotations?: boolean;
      taskId?: string;
      status?: WorkOrderTaskStatus;
      briefVersionId?: string;
      criterionEvidence?: unknown;
      deliveryReport?: WorkOrderDeliveryReport;
      summary?: string;
      evidence?: string;
      scope?: Partial<WorkOrderScope>;
      note?: string;
      actor?: string;
    };
  }>('/api/work-orders/:id/stage-action', async (request, reply) => commandTransaction(app.db, reply, () => {
    const existing = readOrder(app.db, request.params.id);
    const access = orderAccess(app.db, request, existing.project_id);
    assertOrderAccess(app.db, existing, access);

    const body = request.body;
    if (!body || !['accept', 'submit_review', 'rework', 'confirm_scope', 'authorize_delivery', 'toggle_task', 'start_task', 'complete_task'].includes(body.action)) {
      throw new CommandError('不支持的工单阶段动作', 400);
    }
    const ts = nowIso();
    const actor = workbenchActor(request, body.actor);
    if (body.action === 'accept') return acceptOrder(app.db, existing, actor, body, access);
    if (body.action === 'submit_review') return submitOrder(app.db, existing,
      { summary: body.summary ?? body.note, deliveryReport: body.deliveryReport, briefVersionId: body.briefVersionId, criterionEvidence: body.criterionEvidence }, actor, 'pm', access);
    if (body.action === 'rework') return returnOrder(app.db, existing, actor, body.note?.trim() ?? '', access);
    if (REVIEWABLE_WORK_ORDER_STATUSES.has(existing.status)) throw new CommandError('工单已提交验收，请先申请返工');
    const stageBlocked = transitionError(existing.status, 'progress');
    if (stageBlocked) {
      return reply.code(409).send({ error: stageBlocked });
    }
    const pipeline = ensureWorkOrderPipeline(app.db, existing);
    let nextStatus: WorkOrderStatus = existing.status;
    let commentText = '';

    if (body.action === 'confirm_scope' || body.action === 'authorize_delivery') {
      if (pipeline.scopeConfirmed && body.scope?.acceptance!==undefined && JSON.stringify(body.scope.acceptance)!==JSON.stringify(pipeline.scope.acceptance) &&
          app.db.prepare("SELECT 1 FROM work_order_decisions WHERE source_order_id=? AND scope_question=1 AND answered_at=''").get(existing.id))
        throw new CommandError('请在待拍板的验收问题中核对原话并签发新条件');
      assertNoActiveProposal(app.db,existing.id);
      Object.assign(pipeline,confirmedScopePipeline(app.db,existing,body.scope,ts));
      if (nextStatus === 'open') {
        nextStatus = 'in_progress';
      }
      commentText =
        body.note?.trim() ||
        '【阶段确认】已确认本阶段目标范围、交付物与验收标准。';
    } else if (
      body.action === 'toggle_task' ||
      body.action === 'start_task' ||
      body.action === 'complete_task'
    ) {
      const taskId = String(body.taskId ?? '').trim();
      checkExecutionWrite(app.db,existing,'advance_work_order_task',{taskId},{key:'',actor,source:'manual',human:true});
      const targetIdx = pipeline.tasks.findIndex(t => t.id === taskId);
      if (targetIdx < 0) {
        return reply.code(400).send({ error: `Unknown baseline task: ${taskId}` });
      }
      const curr = pipeline.tasks[targetIdx];
      let nextTaskStatus: WorkOrderTaskStatus;
      if (body.status && ['pending', 'working', 'completed'].includes(body.status)) {
        nextTaskStatus = body.status;
      } else if (body.action === 'start_task') {
        nextTaskStatus = 'working';
      } else if (body.action === 'complete_task') {
        nextTaskStatus = 'completed';
      } else {
        nextTaskStatus =
          curr.status === 'pending'
            ? 'working'
            : curr.status === 'working'
              ? 'completed'
              : 'pending';
      }

      if ((body.summary?.trim() || body.evidence?.trim()) && ((body.summary && body.summary!==curr.summary) || (body.evidence && body.evidence!==curr.evidence)))
        recordDecisionProgress(app.db,existing,access,{at:ts,taskId,kind:'task_report',actor,source:'manual',attemptId:null,evidence:[body.summary,body.evidence].filter(Boolean).join(' · ')});
      pipeline.tasks[targetIdx] = {
        ...curr,
        status: nextTaskStatus,
        ...(body.summary !== undefined ? { summary: body.summary } : {}),
        ...(body.evidence !== undefined ? { evidence: body.evidence } : {}),
        updatedAt: ts
      };

      const discoveryDone = pipeline.tasks
        .filter(t => t.phase === 'discovery')
        .every(t => t.status === 'completed');
      const allDone = pipeline.tasks.every(t => t.status === 'completed');
      const isAuthorized = Boolean(pipeline.scopeConfirmed || pipeline.lane === 'quick_fix');

      if (allDone && isAuthorized) {
        pipeline.phase = 'review';
      } else if (discoveryDone && isAuthorized) {
        pipeline.phase = 'delivery';
        const protoIdx = pipeline.tasks.findIndex(t => t.id === 'prototype');
        if (protoIdx >= 0 && pipeline.tasks[protoIdx].status === 'pending') {
          pipeline.tasks[protoIdx] = { ...pipeline.tasks[protoIdx], status: 'working', updatedAt: ts };
        }
      } else {
        const hasDeliveryActive = pipeline.tasks.some(
          t => t.phase === 'delivery' && (t.status === 'working' || t.status === 'completed')
        );
        if (!hasDeliveryActive || !isAuthorized) {
          pipeline.phase = 'discovery';
        }
      }

      if ((nextStatus === 'open' || nextStatus === 'rework') && nextTaskStatus !== 'pending') {
        nextStatus = 'in_progress';
      }
      if (body.summary?.trim()) {
        const statusLabel =
          nextTaskStatus === 'completed'
            ? '已完成'
            : nextTaskStatus === 'working'
              ? '进行中'
              : '待开始';
        commentText = `【任务进展 · ${curr.name}（${statusLabel}）】${body.summary.trim()}`;
      }
    }
    app.db.prepare('UPDATE work_orders SET status = ?, pipeline_json = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, JSON.stringify(pipeline), ts, existing.id);

    if (body.action === 'confirm_scope' || body.action === 'authorize_delivery') freezeBrief(app.db, existing.id, requestOrigin(request));
    if (commentText) {
      app.db
        .prepare(
          `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
           VALUES (?, ?, ?, 'pm', ?, ?)`
        )
        .run(createId('woc'), existing.id, actor, commentText, ts);
    }

    logAudit(app.db, {
      projectId: existing.project_id,
      actor,
      action: `work_order.stage.${body.action}`,
      entityType: 'work_order',
      entityId: existing.id,
      payload: {
        action: body.action,
        taskId: body.taskId ?? null,
        phase: pipeline.phase,
        status: nextStatus
      }
    });

    const row = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
      .get(existing.id) as unknown as WorkOrderRow;
    assertOrderAccess(app.db, row, access);
    return { workOrder: mapOrderForReader(row, access) } satisfies WorkOrderResponse;
  }));
  app.post<{
    Params: { id: string };
    Body: { note?: string; actor?: string } | undefined;
  }>('/api/work-orders/:id/rework-with-annotations', async (request, reply) => commandTransaction(app.db, reply, () => {
    const body = request.body ?? {};
    const order = readOrder(app.db, request.params.id);
    return returnOrder(app.db, order, workbenchActor(request, body.actor), body.note?.trim() ?? '', orderAccess(app.db, request, order.project_id), true);
  }));

  app.post<{ Params: { id: string }; Body: { reason?: string } }>('/api/work-orders/:id/reopen', async (request, reply) =>
    commandTransaction(app.db, reply, () => {
      const order = readOrder(app.db, request.params.id);
      return reopenOrder(app.db, order, workbenchActor(request), request.body?.reason, orderAccess(app.db, request, order.project_id));
    })
  );

  app.get<{ Params: { id: string };Querystring:{confirmMilestones?:string} }>('/api/work-orders/:id/acceptance-scope', async (request, reply) => {
    const wo = app.db
      .prepare('SELECT * FROM work_orders WHERE id=?')
      .get(request.params.id) as unknown as WorkOrderRow;
    if (!wo) return reply.code(404).send({ error: 'Work order not found' });
    const access = orderAccess(app.db, request, wo.project_id);
    assertAcceptanceAccess(app.db, wo, access);
    return acceptancePreview(app.db,wo,access,request.query.confirmMilestones!=='false');
  });

  app.post<{
    Params: { id: string };
    Body: { actor?: string; note?: string; confirmMilestones?: boolean; confirmLintErrors?:boolean; lintExceptionReason?:string; revision?: string; acceptWithOpenAnnotations?: boolean };
  }>('/api/work-orders/:id/accept', async (request, reply) =>
    commandTransaction(app.db, reply, () => {
      const order = readOrder(app.db, request.params.id);
      return acceptOrder(app.db, order, workbenchActor(request, request.body?.actor), request.body ?? {},
        orderAccess(app.db, request, order.project_id));
    })
  );

  // Batch 2B: Batch Accept Work Orders in a Project
  app.post<{
    Params: { id: string };
    Body:
      | {
          workOrderIds?: string[];
          note?: string;
          actor?: string;
          confirmMilestones?: boolean;
          acceptWithOpenAnnotations?: boolean;
          revisions?: Record<string, string>;
          lintExceptionReasons?: Record<string,string>;
        }
      | undefined;
  }>('/api/projects/:id/work-orders/batch-accept', async (request, reply) =>
    commandTransaction(app.db, reply, () => {
      const project = app.db.prepare('SELECT id FROM projects WHERE id = ?').get(request.params.id) as
        { id: string } | undefined;
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }

      const body = request.body ?? {};
      const actor = workbenchActor(request, body.actor);
      const note = String(body.note ?? '').trim();

      // v2.7.14: batch acceptance is an explicit list of orders the PM reviewed. Without ids the old
      // code accepted every open / in-progress order in the project and froze their drafts.
      const requestedIds = Array.isArray(body.workOrderIds)
        ? [...new Set(body.workOrderIds.map((id) => String(id).trim()).filter(Boolean))]
        : [];
      if (requestedIds.length === 0) {
        return reply.code(400).send({ error: '请勾选要验收的协作单（workOrderIds 不能为空）' });
      }
      const targets = app.db
        .prepare(
          `SELECT * FROM work_orders WHERE project_id = ? AND id IN (${requestedIds.map(() => '?').join(', ')})
           ORDER BY updated_at DESC, id DESC`
        )
        .all(project.id, ...requestedIds) as unknown as WorkOrderRow[];
      if (targets.length !== requestedIds.length) {
        return reply.code(404).send({ error: '部分协作单不存在或不属于当前项目' });
      }
      const access = orderAccess(app.db, request, project.id);
      for (const order of targets) assertAcceptanceAccess(app.db, order, access);
      const notReviewable = targets.filter((wo) => !REVIEWABLE_WORK_ORDER_STATUSES.has(wo.status));
      if (notReviewable.length > 0) {
        return reply.code(409).send({
          error: `只有待验收的协作单才能批量验收：${notReviewable.map((wo) => wo.title).join('、')}`
        });
      }

      // Capture every reviewed revision before confirming shared targets changes their versions.
      const exceptionFor=(id:string)=>({confirmLintErrors:typeof body.lintExceptionReasons?.[id]==='string',lintExceptionReason:body.lintExceptionReasons?.[id]});
      const scopes = targets.map(wo => prepareAcceptance(app.db, wo, {
        ...body, ...exceptionFor(wo.id), revision: body.revisions && (body.revisions[wo.id] ?? '')
      }, access));
      const confirmed = new Set<string>();
      const results = targets.map((wo, i) => ({
        workOrderId: wo.id,
        title: wo.title,
        previousStatus: wo.status,
        status: 'accepted' as const,
        confirmedMilestonesCount: acceptOrder(app.db, wo, actor, { ...body, ...exceptionFor(wo.id), note, revision: body.revisions?.[wo.id] }, access, { scope: scopes[i], confirmed }).confirmedMilestonesCount
      }));
      return { ok: true, acceptedCount: results.length, results } satisfies WorkOrderBatchAcceptResponse;
    })
  );
}
