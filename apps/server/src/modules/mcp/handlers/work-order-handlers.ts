import { CommandError } from '../../../utils/command.js';
import { assertNoActiveProposal } from '../../work-orders/confirm-scope.js';
import {
  executionActor,
  workOrderEditError,
  canAcceptWorkOrder,
  toolResult,
  type ProductToolContext,
  type ProductToolResult
} from './shared.js';
import { conversationStepOwner, recordDecisionProgress } from '../../work-orders/decision-progress.js';
import { selectDeliveryKind, mapOrderForReader, WORK_ORDER_SELECT, ensureWorkOrderPipeline, type AnnotationAnchorRow, type WorkOrderRow, type WorkOrderTaskStatus } from '../../work-order-model/work-order-pipeline.js';
import { activeOrder, answerDecision, askDecision, assertNoPendingDecision, requireDecision, textValue } from '../../work-orders/owner-decisions.js';
import { ensureStepsClosed } from '../../work-orders/step-executions.js';
import { freezeBrief, readBrief } from '../../work-orders/brief/brief-versions.js';
import { logAudit } from '../../../utils/crypto.js';
import { workOrderInScope } from '../../auth/content-scope.js';
import { acceptOrder, prepareAcceptance, submitOrder } from '../../work-orders/work-order-commands.js';
import { readOrder } from '../../work-order-model/order-access.js';
import { createId, nowIso, sha256 } from '../../../utils/ids.js';
import { transitionError } from '../../work-order-model/status-machine.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../../utils/primitives.js';

export function handleRecordWorkOrderConversation(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const workOrderId = String(args.workOrderId ?? '').trim();
  const summary = String(args.summary ?? '').trim();
  if (!workOrderId || (!summary && !args.decisionQuestion && !args.questionId)) {
    return toolResult({ error: 'workOrderId and summary are required' }, true);
  }
  const wo = db
    .prepare('SELECT * FROM work_orders WHERE id = ?')
    .get(workOrderId) as unknown as WorkOrderRow | undefined;
  if (!wo) {
    return toolResult({ error: `Work order not found: ${workOrderId}` }, true);
  }
  try {
    if(args.questionId!==undefined || args.decisionQuestion!==undefined) {
      if(args.questionId!==undefined && args.decisionQuestion!==undefined) throw new CommandError('一次操作只能提问或答复',400);
      if(args.questionId!==undefined) {
        if(args.acceptance!==undefined || args.targetIds!==undefined || args.confirmShare || args.confirmAcceptance) throw new CommandError('验收变更与跨单共享须由负责人在工作台确认',403);
        const decision=requireDecision(db,textValue(args.questionId,120,true),wo.project_id,auth);
        if(!decision.answeredAt) activeOrder(wo);
        textValue(args.ownerReply,8000,true);
        const rawAnswer=args.ownerReply as string;
        if (args.scopeQuestion !== undefined && typeof args.scopeQuestion !== 'boolean')
          throw new CommandError('范围变更标记无效', 400);
        const applied = answerDecision(db, wo, decision, rawAnswer, auth.actor, auth, {
          credential: executionActor(auth).key,
          messageId: textValue(args.externalMessageId, 240, true),
          scopeQuestion: args.scopeQuestion === true
        });
        if(applied && ensureWorkOrderPipeline(db,wo).scopeConfirmed) freezeBrief(db,wo.id,ctx.origin);
        return toolResult({ok:true,questionId:decision.id,transcribed:true,awaitingOwnerConfirmation:(!!decision.scope_question || args.scopeQuestion === true) && !decision.answeredAt});
      }
      return toolResult({ok:true,questionId:askDecision(db,wo,{...args,question:args.decisionQuestion},auth.actor,auth)});
    }
    if(args.taskId) assertNoPendingDecision(db,wo.id,[String(args.taskId)]);
  } catch(error) {
    if(error instanceof CommandError) return toolResult({error:error.message,status:error.statusCode},true);
    throw error;
  }
  const blockedByStatus = ['awaiting_review', 'submitted'].includes(wo.status)
    ? '工单已提交验收，请先申请返工' : transitionError(wo.status, 'progress');
  if (blockedByStatus) {
    return toolResult({ error: blockedByStatus }, true);
  }

  const decisions = Array.isArray(args.decisions)
    ? args.decisions.map(String).filter(Boolean)
    : [];
  const openQuestions = Array.isArray(args.openQuestions)
    ? args.openQuestions.map(String).filter(Boolean)
    : [];
  const nextStep = typeof args.nextStep === 'string' ? args.nextStep.trim() : '';
  const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';

  const commentId = createId('woc');
  const ts = nowIso();
  const pipeline = ensureWorkOrderPipeline(db, wo);
  if(taskId && !pipeline.tasks.some(t=>t.id===taskId)) return toolResult({error:'工单中没有该步骤',status:400},true);
  const ownership=taskId ? conversationStepOwner(db,wo.id,taskId,executionActor(auth).key,auth) : {ok:true,attemptId:null} as const;
  if(!ownership.ok) return toolResult({error:'请由当前认领步骤的凭据上报进展；一般沟通请不要填写 taskId',status:409},true);
  pipeline.scope.understanding = summary;
  if (openQuestions.length > 0) {
    pipeline.scope.openQuestions = openQuestions;
  }
  if (taskId) {
    const idx = pipeline.tasks.findIndex(t => t.id === taskId);
    if (idx >= 0) {
      if (summary && summary!==pipeline.tasks[idx].summary) recordDecisionProgress(db,wo,auth,{at:ts,taskId,kind:'conversation',
        actor:auth.actor,source:'mcp:'+auth.source,attemptId:ownership.attemptId,evidence:summary,referenceId:commentId});
      pipeline.tasks[idx] = {
        ...pipeline.tasks[idx],
        status: pipeline.tasks[idx].status === 'pending' ? 'working' : pipeline.tasks[idx].status,
        summary,
        updatedAt: ts
      };
    }
  }

  const commentLines = [`【AI 沟通同步】${summary}`];
  if (decisions.length > 0) {
    commentLines.push(`已确认结论：\n${decisions.map(d => `- ${d}`).join('\n')}`);
  }
  if (openQuestions.length > 0) {
    commentLines.push(`待确认问题：\n${openQuestions.map(q => `- ${q}`).join('\n')}`);
  }
  if (nextStep) {
    commentLines.push(`下一步：${nextStep}`);
  }


  db.prepare(
    `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
     VALUES (?, ?, ?, 'ai', ?, ?)`
  ).run(commentId, wo.id, auth.actor, commentLines.join('\n\n'), ts);

  const nextStatus = wo.status === 'open' ? 'in_progress' : wo.status;
  db.prepare(
    'UPDATE work_orders SET status = ?, pipeline_json = ?, updated_at = ? WHERE id = ?'
  ).run(nextStatus, JSON.stringify(pipeline), ts, wo.id);

  return toolResult({
    ok: true,
    workOrderId: wo.id,
    commentId,
    status: nextStatus,
    pipeline
  });
}

export function handleConfirmWorkOrderScope(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const workOrderId = String(args.workOrderId ?? '').trim();
  if (!workOrderId) {
    return toolResult({ error: 'workOrderId is required' }, true);
  }
  const wo = db
    .prepare('SELECT * FROM work_orders WHERE id = ?')
    .get(workOrderId) as unknown as WorkOrderRow | undefined;
  if (!wo) {
    return toolResult({ error: `Work order not found: ${workOrderId}` }, true);
  }
  const blockedByStatus = ['awaiting_review', 'submitted'].includes(wo.status)
    ? '工单已提交验收，请先申请返工' : transitionError(wo.status, 'progress');
  if (blockedByStatus) {
    return toolResult({ error: blockedByStatus }, true);
  }

  const ownerConfirmation = typeof args.ownerConfirmation === 'string' ? args.ownerConfirmation.trim() : '';
  if (!ownerConfirmation) return toolResult({ error: '请先向负责人展示本次制作范围，取得明确答复后填写 ownerConfirmation 原文' }, true);

  assertNoActiveProposal(db,wo.id);
  const ts = nowIso();
  const pipeline = ensureWorkOrderPipeline(db, wo);
  if (pipeline.scopeConfirmed && args.acceptance!==undefined && JSON.stringify(args.acceptance)!==JSON.stringify(pipeline.scope.acceptance)) return toolResult({error:'改变已签发的验收条件须由负责人在工作台确认'},true);
  assertNoPendingDecision(db,wo.id,pipeline.tasks.filter(t=>t.phase==='discovery' || (args.deliveryKind && args.deliveryKind!==pipeline.deliveryKind)).map(t=>t.id));
  ensureStepsClosed(db,wo.id,pipeline.tasks.filter(t=>t.phase==='discovery' || (args.deliveryKind && args.deliveryKind!==pipeline.deliveryKind)).map(t=>t.id));
  selectDeliveryKind(pipeline, args.deliveryKind);
  if (typeof args.understanding === 'string' && args.understanding.trim()) {
    pipeline.scope.understanding = args.understanding.trim();
  }
  if (typeof args.goal === 'string' && args.goal.trim()) {
    pipeline.scope.goal = args.goal.trim();
  }
  if (typeof args.inScope === 'string' && args.inScope.trim()) {
    pipeline.scope.inScope = args.inScope.trim();
  }
  if (typeof args.outOfScope === 'string' && args.outOfScope.trim()) {
    pipeline.scope.outOfScope = args.outOfScope.trim();
  }
  if (Array.isArray(args.deliverables)) {
    pipeline.scope.deliverables = args.deliverables.map(String).filter(Boolean);
  }
  if (Array.isArray(args.acceptance)) {
    pipeline.scope.acceptance = args.acceptance.map(String).filter(Boolean);
  }
  pipeline.scopeConfirmed = true;
  pipeline.deliveryAuthorized = true;
  pipeline.phase = 'delivery';

  pipeline.tasks = pipeline.tasks.map(t => {
    if (t.phase === 'discovery') {
      return { ...t, status: 'completed', updatedAt: ts };
    }
    if ((t.id === 'prototype' || t.id === 'tidy_calibrate') && t.status === 'pending') {
      return { ...t, status: 'working', updatedAt: ts };
    }
    return t;
  });

  const nextGoal = pipeline.scope.goal || wo.goal;
  const nextStatus = wo.status === 'open' ? 'in_progress' : wo.status;

  db.prepare(
    'UPDATE work_orders SET goal = ?, description = ?, status = ?, pipeline_json = ?, updated_at = ? WHERE id = ?'
  ).run(nextGoal, nextGoal, nextStatus, JSON.stringify(pipeline), ts, wo.id);

  freezeBrief(db, wo.id, ctx.origin);
  const commentSummary = [
    '【范围与业务定义已确认 → 进入 ② 制作完善阶段】',
    `负责人答复（由 ${auth.actor} 转录）：${ownerConfirmation}`,
    pipeline.scope.understanding ? `理解与目标：${pipeline.scope.understanding}` : '',
    pipeline.scope.inScope ? `本次范围：${pipeline.scope.inScope}` : '',
    pipeline.scope.deliverables?.length
      ? `交付成果：${pipeline.scope.deliverables.join('、')}`
      : '',
    pipeline.scope.acceptance?.length
      ? `验收标准：${pipeline.scope.acceptance.join('；')}`
      : ''
  ]
    .filter(Boolean)
    .join('\n');

  db.prepare(
    `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
     VALUES (?, ?, ?, 'ai', ?, ?)`
  ).run(createId('woc'), wo.id, auth.actor, commentSummary, ts);
  logAudit(db, { projectId: wo.project_id, actor: auth.actor, action: 'mcp.work_order.scope_approved',
    entityType: 'work_order', entityId: wo.id, payload: { scope: pipeline.scope,
      scopeRevision: sha256(JSON.stringify(pipeline.scope)), ownerConfirmation } });


  const updated = readOrder(db, wo.id);

  return toolResult({
    ok: true,
    workOrder: mapOrderForReader(updated, ctx.auth)
  });
}

export function handleAdvanceWorkOrderTask(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const workOrderId = String(args.workOrderId ?? '').trim();
  const taskId = String(args.taskId ?? '').trim();
  if (!workOrderId || !taskId) {
    return toolResult({ error: 'workOrderId and taskId are required' }, true);
  }
  const wo = db
    .prepare('SELECT * FROM work_orders WHERE id = ?')
    .get(workOrderId) as unknown as WorkOrderRow | undefined;
  if (!wo) {
    return toolResult({ error: `Work order not found: ${workOrderId}` }, true);
  }
  const blockedByStatus = ['awaiting_review', 'submitted'].includes(wo.status)
    ? '工单已提交验收，请先申请返工' : transitionError(wo.status, 'progress');
  if (blockedByStatus) {
    return toolResult({ error: blockedByStatus }, true);
  }

  const pipeline = ensureWorkOrderPipeline(db, wo);
  const idx = pipeline.tasks.findIndex(t => t.id === taskId);
  if (idx < 0) {
    return toolResult({ error: `Unknown baseline taskId: ${taskId}` }, true);
  }

  const action = String(args.action ?? '').trim();
  const rawStatus = String(args.status ?? '').trim();
  let nextTaskStatus: WorkOrderTaskStatus = 'working';
  if (rawStatus === 'working' || rawStatus === 'completed' || rawStatus === 'pending') {
    nextTaskStatus = rawStatus;
  } else if (action === 'complete_task') {
    nextTaskStatus = 'completed';
  } else if (action === 'reset_task') {
    nextTaskStatus = 'pending';
  } else {
    nextTaskStatus = 'working';
  }

  const ts = nowIso();
  const summary = typeof args.summary === 'string' ? args.summary.trim() : undefined;
  const evidence = typeof args.evidence === 'string' ? args.evidence.trim() : undefined;

  if ((summary || evidence) && ((summary && summary!==pipeline.tasks[idx].summary) || (evidence && evidence!==pipeline.tasks[idx].evidence)))
    recordDecisionProgress(db,wo,auth,{at:ts,taskId,kind:'task_report',actor:auth.actor,source:'mcp:'+auth.source,attemptId:null,evidence:[summary,evidence].filter(Boolean).join(' · ')});
  pipeline.tasks[idx] = {
    ...pipeline.tasks[idx],
    status: nextTaskStatus,
    ...(summary ? { summary } : {}),
    ...(evidence ? { evidence } : {}),
    updatedAt: ts
  };

  if (pipeline.deliveryAuthorized) {
    pipeline.phase = pipeline.tasks.every(t => t.status === 'completed') ? 'review' : 'delivery';
  }

  const nextOrderStatus = wo.status === 'open' || wo.status === 'rework' ? 'in_progress' : wo.status;
  db.prepare(
    'UPDATE work_orders SET status = ?, pipeline_json = ?, updated_at = ? WHERE id = ?'
  ).run(nextOrderStatus, JSON.stringify(pipeline), ts, wo.id);

  if (summary) {
    const taskLabel = pipeline.tasks[idx].name;
    const stLabel =
      nextTaskStatus === 'completed'
        ? '已完成'
        : nextTaskStatus === 'working'
          ? '进行中'
          : '待处理';
    db.prepare(
      `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
       VALUES (?, ?, ?, 'ai', ?, ?)`
    ).run(
      createId('woc'),
      wo.id,
      auth.actor,
      `【基线任务 · ${taskLabel}（${stLabel}）】${summary}${evidence ? `\n证据：${evidence}` : ''}`,
      ts
    );
  }

  const updated = readOrder(db, wo.id);

  return toolResult({
    ok: true,
    task: pipeline.tasks[idx],
    workOrder: mapOrderForReader(updated, ctx.auth)
  });
}

export function handleResolveWorkOrderAnnotation(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const annotationId = String(args.annotationId ?? '').trim();
  if (!annotationId) {
    return toolResult({ error: 'annotationId is required' }, true);
  }
  const ann = db
    .prepare('SELECT * FROM annotations WHERE id = ?')
    .get(annotationId) as unknown as AnnotationAnchorRow | undefined;
  if (!ann) {
    return toolResult({ error: `Annotation not found: ${annotationId}` }, true);
  }

  const suppliedOrder = typeof args.workOrderId === 'string' ? args.workOrderId.trim() : '';
  if (ann.work_order_id && suppliedOrder && suppliedOrder !== ann.work_order_id) {
    return toolResult({ error: '批注不属于当前工单' }, true);
  }
  const editError = workOrderEditError(db, ann.work_order_id || suppliedOrder);
  if (editError) return toolResult({ error: editError }, true);
  const ts = nowIso();
  db.prepare("UPDATE annotations SET status = 'resolved', updated_at = ? WHERE id = ?").run(
    ts,
    ann.id
  );

  const workOrderId =
    (typeof args.workOrderId === 'string' && args.workOrderId.trim()) ||
    ann.work_order_id ||
    '';
  const resolutionNote =
    typeof args.resolutionNote === 'string' ? args.resolutionNote.trim() : '';

  if (resolutionNote) {
    db.prepare(
      `INSERT INTO annotation_comments (id, annotation_id, project_id, author_name, author_role, content, created_at)
       VALUES (?, ?, ?, ?, 'ai', ?, ?)`
    ).run(
      createId('annc'),
      ann.id,
      ann.project_id,
      'AI 协作助手',
      `已按批注修订：${resolutionNote}`,
      ts
    );
  }

  if (workOrderId && resolutionNote) {
    db.prepare(
      `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
       VALUES (?, ?, ?, 'ai', ?, ?)`
    ).run(
      createId('woc'),
      workOrderId,
      auth.actor,
      `【4D 画布批注已修复 · ${ann.id}】原批注：${ann.content}\n修复说明：${resolutionNote}`,
      ts
    );
  }

  return toolResult({
    ok: true,
    annotationId: ann.id,
    status: 'resolved'
  });
}

export function handleListWorkOrders(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db } = ctx;
  const projectIdOrSlug = String(args.projectId ?? '').trim();
  if (!projectIdOrSlug) {
    return toolResult({ error: 'projectId is required' }, true);
  }
  const project = resolveActiveProject(db, projectIdOrSlug);
  if (!project) {
    return toolResult({ error: `${PROJECT_NOT_FOUND}：${projectIdOrSlug}` }, true);
  }

  const clauses = ['wo.project_id = ?'];
  const params: string[] = [project.id];
  const status = typeof args.status === 'string' ? args.status.trim() : '';
  if (status) {
    clauses.push('wo.status = ?');
    params.push(status);
  }

  const rows = db
    .prepare(
      `${WORK_ORDER_SELECT}
       WHERE ${clauses.join(' AND ')}
       ORDER BY wo.updated_at DESC, wo.id DESC`
    )
    .all(...params) as unknown as WorkOrderRow[];

  const visible = rows.filter(row => workOrderInScope(db, ctx.auth, row));
  for (const row of visible) {
    ensureWorkOrderPipeline(db, row);
  }

  return toolResult({
    project: { id: project.id, slug: project.slug, name: project.name },
    workOrders: visible.map(row => mapOrderForReader(row, ctx.auth))
  });
}

export function handleGetWorkOrderBrief(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db } = ctx;
  const workOrderId = String(args.workOrderId ?? '').trim();
  if (!workOrderId) {
    return toolResult({ error: 'workOrderId is required' }, true);
  }
  const assembled = readBrief(db, workOrderId, { access: ctx.auth, origin: ctx.origin }, args.briefVersionId as string | undefined);
  if (!assembled) {
    return toolResult({ error: `Work order not found: ${workOrderId}` }, true);
  }
  const mode = typeof args.mode === 'string' ? args.mode.trim() : 'full';
  return toolResult(mode === 'relay' ? assembled.relayPrompt : assembled.fullBrief);
}

export function handleSubmitWorkOrder(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const workOrderId = String(args.workOrderId ?? '').trim();
  if (!workOrderId) {
    return toolResult({ error: 'workOrderId is required' }, true);
  }

  const result = submitOrder(db, readOrder(db, workOrderId), args, auth.actor, 'ai', auth);
  return toolResult({ ok: true, ...result });
}

export function handleAcceptWorkOrder({ db, auth }: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  if (!canAcceptWorkOrder(auth)) return toolResult({ error: '验收需要工作台用户身份，设备须由管理员或产品经理授权' }, true);
  if (typeof args.workOrderId !== 'string' || !args.workOrderId.trim()) return toolResult({ error: 'workOrderId is required' }, true);
  const id = args.workOrderId.trim();
  if ((args.note !== undefined && typeof args.note !== 'string')
    || (args.revision !== undefined && typeof args.revision !== 'string')
    || (args.confirmMilestones !== undefined && typeof args.confirmMilestones !== 'boolean')
    || (args.acceptWithOpenAnnotations !== undefined && typeof args.acceptWithOpenAnnotations !== 'boolean')) {
    return toolResult({ error: '验收参数类型错误' }, true);
  }
  const order = readOrder(db, id);
  if (args.preview !== true && (typeof args.revision !== 'string' || !args.revision.trim())) {
    return toolResult({ error: '请先 preview 并向负责人展示交付范围，获得明确验收答复后传入同一 revision' }, true);
  }
  const ownerConfirmation = typeof args.ownerConfirmation === 'string' ? args.ownerConfirmation.trim() : '';
  if (args.preview !== true && !ownerConfirmation) {
    return toolResult({ error: '请用 ownerConfirmation 转录负责人对本次版本的明确验收答复' }, true);
  }
  if (args.preview === true) return toolResult(prepareAcceptance(db,order,{
    confirmMilestones:args.confirmMilestones!==false,acceptWithOpenAnnotations:args.acceptWithOpenAnnotations===true
  },auth,true));
  return toolResult(acceptOrder(db, order, auth.actor, {
    note: [args.note, '负责人验收答复：' + ownerConfirmation, '交付版本：' + args.revision].filter(Boolean).join('\n'),
    confirmLintErrors:args.confirmLintErrors===true,
    lintExceptionReason:typeof args.lintExceptionReason==='string' ? args.lintExceptionReason : undefined,
    revision: typeof args.revision === 'string' ? args.revision : undefined,
    confirmMilestones: args.confirmMilestones !== false,
    acceptWithOpenAnnotations: args.acceptWithOpenAnnotations === true
  }, auth));
}
