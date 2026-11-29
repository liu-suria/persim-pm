import { linkMeetingAction, meetingActionForOrder, targetAccess } from '../materials/library.js';
import { assertNoActiveProposal, confirmedScopePipeline } from './confirm-scope.js';
import { recordDecisionProgress } from './decision-progress.js';
import { registerProposalRoutes } from './proposal-routes.js';
import { registerDecisionRoutes } from './decision-routes.js';
import { assertNoPendingDecision } from './owner-decisions.js';
import { bind as bindIntake, context as intakeContext, checkRecovery, intake } from '../intake/service.js';
import { registerExecutionRoutes } from './execution-routes.js';
import { checkExecutionWrite, ensureStepsClosed, initialDelegation } from './step-executions.js';
import type { StepDelegation } from '@persim/shared';
import { requestOrigin } from '../../utils/request-origin.js';
import { freezeBrief } from '../prompts/brief-versions.js';
import { proposeWorkOrderDelivery, type WorkOrderDeliveryReport } from '@persim/shared';
import { isTaskRuleScene, type TaskRuleScene } from '@persim/shared';
import { annotationRequirementId, isAnnotationWithinActorScope } from '../review/target-scope.js';
import { workOrderInScope } from '../dev-collab/content-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import type { OkIdResponse, WorkOrderBatchAcceptResponse, WorkOrderCommentResponse, WorkOrderCommentsListResponse, WorkOrderRescopeResponse, WorkOrderResponse, WorkOrdersListResponse } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { workbenchActor } from '../../utils/actor.js';
import { allocateNextRequirementCode, createId, nowIso, sha256 } from '../../utils/ids.js';
import { saveWorkingDraft } from '../drafts/service.js';
import { runTransaction } from '../../db/connection.js';
import type { ModelPersonaDialect, RiskFlagKey } from '@persim/shared';
import { sanitizeProjectRiskFlags } from '../ai-governance/risk-flags.js';
import { notifyWorkOrder } from './assignee-notification.js';
import { getDefaultProjectStatus, isValidProjectStatus } from '../project-config/status-config.js';
import { getDefaultProjectPriority, isValidProjectPriority } from '../project-config/dictionaries.js';
import { actionBlock, eventForManualStatus, REVIEWABLE_WORK_ORDER_STATUSES, transitionError } from './status-machine.js';
import { attachmentOwner, mayAccessAttachment, registerWorkOrderAttachmentsAndPolishRoutes } from './attachments-and-polish.js';
import { resolveAssetsRootDir } from '../../utils/assets-root.js';
import {
  type AnnotationAnchorRow,
  VALID_WORK_ORDER_STATUSES,
  WORK_ORDER_SELECT,
  type WorkOrderOutputItem,
  type WorkOrderPipeline,
  type WorkOrderRow,
  type WorkOrderScope,
  type WorkOrderStatus,
  type WorkOrderTaskStatus,
  assertOutputProject,
  foreignWorkOrderReferences,
  normalizeWorkOrderLane,
  selectDeliveryKind,
  scopePageBaseline,
  buildDefaultPipeline,
  ensureWorkOrderPipeline,
  mapOrderForReader,
  syncPipelinePhase,
} from './work-order-pipeline.js';

import { acceptancePreview, commandTransaction, CommandError, orderAccess, assertAcceptanceAccess, assertOrderAccess, acceptOrder, prepareAcceptance, readOrder, reopenOrder, returnOrder, submitOrder } from './work-order-commands.js';
import { prepareOutcomeFollowUp } from '../requirements/outcome-follow-ups.js';
import { removeDeletedAttachmentFiles } from './attachment-files.js';


function pageScope(db: DatabaseSync, wo: WorkOrderRow) {
  const pages = db.prepare(`SELECT id, code, title FROM pages WHERE project_id = ? AND requirement_id = ?
    AND deleted_at IS NULL AND review_status != 'deprecated' ORDER BY id`).all(wo.project_id, wo.requirement_id) as Array<{
      id: string; code: string; title: string;
    }>;
  const scopeRevision = sha256(JSON.stringify([wo.requirement_id, pages.map(p => p.id)]));
  return { pages, scopeRevision };
}

/** v2.7.14: true when `id` is a row of `table` that belongs to `projectId`. */
function belongsToProject(db: DatabaseSync, table: 'requirements' | 'pages' | 'endpoints', id: string, projectId: string): boolean {
  const row = db.prepare(`SELECT project_id FROM ${table} WHERE id = ? ${table === 'endpoints' ? '' : 'AND deleted_at IS NULL'}`).get(id) as { project_id: string } | undefined;
  return row?.project_id === projectId;
}

function assertPrimaryTargets(db: DatabaseSync, projectId: string, requirementId: string | null, pageId: string | null) {
  if (requirementId && !belongsToProject(db, 'requirements', requirementId, projectId)) {
    throw new CommandError('主需求不存在或已回收', 400);
  }
  if (pageId) {
    const parent = db.prepare(`SELECT r.id FROM pages p JOIN requirements r ON r.id=p.requirement_id
      WHERE p.id=? AND p.project_id=? AND r.project_id=p.project_id AND p.deleted_at IS NULL AND r.deleted_at IS NULL`).get(pageId, projectId);
    if (!parent || (requirementId && parent.id !== requirementId)) {
      throw new CommandError('主页面不存在或不属于所选需求', 400);
    }
  }
}

export async function registerWorkOrderRoutes(
  app: FastifyInstance,
  options?: { dbPath?: string }
): Promise<void> {
  const assetsRootDir = resolveAssetsRootDir(options?.dbPath ?? process.env.DB_PATH ?? 'data/suria-v2.db');
  registerDecisionRoutes(app);
  registerProposalRoutes(app);
  registerExecutionRoutes(app);
  registerWorkOrderAttachmentsAndPolishRoutes(app, assetsRootDir);
  app.get<{
    Params: { id: string };
    Querystring: { status?: string; requirementId?: string };
  }>('/api/projects/:id/work-orders', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const clauses = ['wo.project_id = ?'];
    const params: string[] = [project.id];
    if (request.query.status) {
      clauses.push('wo.status = ?');
      params.push(request.query.status);
    }
    if (request.query.requirementId) {
      clauses.push('wo.requirement_id = ?');
      params.push(request.query.requirementId);
    }

    const rows = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY wo.updated_at DESC, wo.id DESC`)
      .all(...params) as unknown as WorkOrderRow[];

    const access = orderAccess(app.db, request, project.id);
    const foreign = foreignWorkOrderReferences(app.db, project.id, rows);
    const visible = rows.filter(row => !foreign.has(row.id) && workOrderInScope(app.db, access, row));
    for (const row of visible) {
      ensureWorkOrderPipeline(app.db, row);
    }

    return { workOrders: visible.map(row => mapOrderForReader(row, access)) } satisfies WorkOrdersListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      goal?: string;
      requirementId?: string | null;
      delegation?: StepDelegation;
      intakeId?: string;
      materialActionId?: string;
      recoveryRevision?:number;
      outcomeRevision?: number;
      requirementMode?: 'existing' | 'new' | 'revise' | 'none';
      newRequirement?: {
        title?: string;
        endpointId?: string | null;
        endpointIds?: string[];
        priority?: 'p0' | 'p1' | 'p2';
        summary?: string;
        sourceRequirementId?: string | null;
      } | null;
      pageId?: string | null;
      linkedRequirementIds?: string[];
      linkedPageIds?: string[];
      attachmentIds?: string[];
      workflowType?: string;
      ruleScene?: TaskRuleScene | null;
      brief?: string;
      priority?: 'p0' | 'p1' | 'p2';
      assignee?: string;
      createdBy?: string;
      modelPersona?: ModelPersonaDialect;
      riskFlags?: RiskFlagKey[];
      styleProbeMode?: boolean;
    };
  }>('/api/projects/:id/work-orders', async (request, reply) => runTransaction(app.db, () => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const goal = String(body.goal ?? '').trim();
    const rawTitle = String(body.title ?? '').trim();
    const title = rawTitle || (goal ? goal.split(/[。；;！!？?\n]/)[0].slice(0, 60) : '');
    if (!title) {
      return reply.code(400).send({ error: 'Work order title is required' });
    }

    const id = createId('wo');
    const ts = nowIso();
    if (body.ruleScene != null && !isTaskRuleScene(body.ruleScene)) return reply.code(400).send({ error: '未知的规则场景' });
    const workflowType = String(body.workflowType ?? 'product').trim() || 'product';
    let brief = String(body.brief ?? '');
    const priority = typeof body.priority === 'string' && body.priority.trim() ? body.priority.trim() : getDefaultProjectPriority(app.db, project.id);
    if (!isValidProjectPriority(app.db, project.id, priority)) {
      return reply.code(400).send({ error: `无效的优先级：${priority}` });
    }
    const linkedRequirementIds = Array.isArray(body.linkedRequirementIds)
      ? Array.from(new Set(body.linkedRequirementIds.map(x => String(x ?? '').trim()).filter(Boolean)))
      : [];
    const linkedPageIds = Array.isArray(body.linkedPageIds)
      ? Array.from(new Set(body.linkedPageIds.map(x => String(x ?? '').trim()).filter(Boolean)))
      : [];
    const newReqEndpointIds: string[] = Array.isArray(body.newRequirement?.endpointIds)
      ? Array.from(new Set(body.newRequirement.endpointIds.map(x => String(x ?? '').trim()).filter(Boolean)))
      : body.newRequirement?.endpointId
        ? [body.newRequirement.endpointId]
        : [];
    // v2.7.14+: every referenced entity must live in this project (no cross-project binding / PRD copy).
    const crossRefs: Array<[string | null | undefined, 'requirements' | 'pages' | 'endpoints']> = [
      [body.requirementId, 'requirements'],
      [body.pageId, 'pages'],
      [body.newRequirement?.sourceRequirementId, 'requirements'],
      [body.newRequirement?.endpointId, 'endpoints'],
      ...newReqEndpointIds.map((epId): [string, 'endpoints'] => [epId, 'endpoints']),
      ...linkedRequirementIds.map((rid): [string, 'requirements'] => [rid, 'requirements']),
      ...linkedPageIds.map((pid): [string, 'pages'] => [pid, 'pages'])
    ];
    for (const [refId, table] of crossRefs) {
      if (refId && !belongsToProject(app.db, table, String(refId), project.id)) {
        return reply.code(400).send({ error: '关联的需求 / 页面 / 端不属于当前项目' });
      }
    }
    const access = orderAccess(app.db, request, project.id);
    let meetingAction: ReturnType<typeof meetingActionForOrder> | undefined;
    if (body.materialActionId !== undefined) {
      const extraFields = Object.keys(body).some(key => !['materialActionId', 'goal', 'assignee'].includes(key));
      if (extraFields || typeof body.goal !== 'string' || !goal || goal.length > 1000 ||
          typeof body.assignee !== 'string' || !body.assignee.trim() || body.assignee.trim().length > 120) {
        throw new CommandError('请填写工单目标及跟进人，关联需求继承自纪要', 400);
      }
      const ctx = intakeContext(app.db, request, project.id);
      meetingAction = meetingActionForOrder(app.db, { ...ctx, manager: ctx.all }, body.materialActionId);
      if (meetingAction.orderId) {
        targetAccess(app.db, ctx, 'work_order', meetingAction.orderId);
        const existing = readOrder(app.db, meetingAction.orderId);
        assertOrderAccess(app.db, existing, access);
        if (existing.goal !== goal || existing.assignee !== body.assignee.trim())
          throw new CommandError('此待办已有跟进单，请刷新查看', 409);
        return { workOrder: mapOrderForReader(existing, access) };
      }
    }
    const voiceContext=body.intakeId!==undefined ? intakeContext(app.db,request,project.id) : null;
    const intakeIntent=JSON.stringify([goal,body.requirementId ?? null]);
    if(voiceContext) {
      if (Object.keys(body).some(k=>!['intakeId','goal','workflowType','requirementId','recoveryRevision'].includes(k)))
        throw new CommandError('从原话创建调查仅接受调查目标与关联需求；其他设置请在建单后调整',400);
      const voice=intake(app.db,body.intakeId,voiceContext);
      checkRecovery(app.db,voice.id,body.recoveryRevision);
      if(!voiceContext.manage)throw new CommandError('创建调查需要项目管理权限',403);
      if(workflowType!=='research' || body.outcomeRevision!==undefined || body.newRequirement)throw new CommandError('请选择调查工单',400);
      if(voice.kind) {
        if(voice.action!=='investigate' || !voice.target)throw new CommandError('原话已补充到其他目标',409);
        const existing=readOrder(app.db,voice.target);
        assertOrderAccess(app.db,existing,access);
        if(voice.create_intent ? voice.create_intent!==intakeIntent : existing.goal!==goal || (existing.requirement_id ?? null)!==(body.requirementId ?? null))throw new CommandError('这条原话已创建调查，请刷新核对',409);
        return {workOrder:mapOrderForReader(existing,access)};
      }
    }
    const fromOutcome = body.outcomeRevision !== undefined;
    if (fromOutcome) {
      if (body.newRequirement || (body.requirementMode && body.requirementMode !== 'existing')) throw new CommandError('后续工单须绑定原有需求', 400);
      const origin = prepareOutcomeFollowUp(app.db, project.id, body.requirementId, body.outcomeRevision, goal, access);
      if ('existing' in origin) return { workOrder: mapOrderForReader(origin.existing, access) };
      brief = origin.note;
    }
    if (body.newRequirement?.sourceRequirementId && (access.canViewPrd === false ||
      (access.allowedRequirementIds && !access.allowedRequirementIds.has(body.newRequirement.sourceRequirementId)))) {
      return reply.code(403).send({ error: '无权复用此需求的 PRD' });
    }
    const assignee = String(body.assignee ?? 'ai-agent').trim() || 'ai-agent';
    const createdBy = workbenchActor(request, body.createdBy);

    const owner = attachmentOwner(request);
    if (body.attachmentIds !== undefined && !Array.isArray(body.attachmentIds))
      return reply.code(400).send({ error: 'attachmentIds 必须为数组' });
    const attachmentIds = [...new Set(body.attachmentIds ?? [])];
    const attachment = app.db.prepare('SELECT uploaded_by,work_order_id FROM work_order_attachments WHERE id=? AND project_id=?');
    for (const attId of attachmentIds) {
      const row = typeof attId === 'string' ? attachment.get(attId, project.id) as { uploaded_by: string | null; work_order_id: string | null } | undefined : undefined;
      if (row?.uploaded_by === null) return reply.code(409).send({ error: '历史附件无法核实上传人，请重新上传该附件' });
      if (!row || row.work_order_id !== null || !mayAccessAttachment(row, owner))
        return reply.code(409).send({ error: '附件不存在、已绑定或不属于当前上传人' });
    }

    let resolvedRequirementId: string | null = meetingAction?.requirementId ?? body.requirementId ?? null;
    let createdReqOutput: WorkOrderOutputItem | null = null;

    // 1.9-style inline requirement creation ("随单新建需求" / "基于原需求改版")
    const newReqTitle = String(body.newRequirement?.title ?? '').trim();
    if ((body.requirementMode === 'new' || body.requirementMode === 'revise' || body.newRequirement) && newReqTitle) {
      const reqId = createId('req');
      const reqCode = allocateNextRequirementCode(app.db, project.id);
      const reqPriority =
        body.newRequirement?.priority && isValidProjectPriority(app.db, project.id, body.newRequirement.priority)
          ? body.newRequirement.priority
          : priority;
      const reqSummary = String(body.newRequirement?.summary ?? goal ?? '').trim();
      const reqEndpointId = newReqEndpointIds[0] ?? body.newRequirement?.endpointId ?? null;
      const defaultReqStatus = getDefaultProjectStatus(app.db, project.id, 'requirement');

      app.db
        .prepare(
          `INSERT INTO requirements (
             id, project_id, endpoint_id, endpoint_ids_json, code, title, status, review_status, priority,
             jtbd_json, summary, confirmed_version, confirmed_at, prd_score, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, NULL, NULL, ?, ?)`
        )
        .run(
          reqId,
          project.id,
          reqEndpointId,
          JSON.stringify(newReqEndpointIds),
          reqCode,
          newReqTitle,
          defaultReqStatus,
          defaultReqStatus,
          reqPriority,
          reqSummary,
          ts,
          ts
        );

      // If revising an existing requirement, seed its PRD draft from the source requirement
      if (body.newRequirement?.sourceRequirementId) {
        const sourceDraft = app.db
          .prepare(
            `SELECT content FROM working_drafts
             WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'`
          )
          .get(body.newRequirement.sourceRequirementId) as { content: string } | undefined;
        if (sourceDraft?.content) {
          saveWorkingDraft(app.db, {
            projectId: project.id,
            entityType: 'requirement_prd',
            entityId: reqId,
            content: sourceDraft.content,
            note: `基于原需求 ${body.newRequirement.sourceRequirementId} 改版基线`,
            updatedBy: createdBy
          });
        }
      }

      resolvedRequirementId = reqId;
      createdReqOutput = {
        type: 'requirement',
        id: reqId,
        code: reqCode,
        title: newReqTitle,
        updatedAt: ts
      };
    }

    assertPrimaryTargets(app.db, project.id, resolvedRequirementId, body.pageId ?? null);
    const pipeline = buildDefaultPipeline('open', workflowType);
    selectDeliveryKind(pipeline, voiceContext ? 'research' : proposeWorkOrderDelivery(goal || title, workflowType));
    if (resolvedRequirementId && pipeline.scopeConfirmed) pipeline.pageBaseline = scopePageBaseline(app.db, project.id, resolvedRequirementId);
    if (goal) {
      pipeline.scope.goal = goal;
    }
    if (createdReqOutput) {
      pipeline.outputs.push(createdReqOutput);
    }

    const modelPersona: ModelPersonaDialect =
      body.modelPersona && ['auto', 'claude', 'codex', 'gemini'].includes(body.modelPersona)
        ? body.modelPersona
        : 'auto';
    const riskFlags = sanitizeProjectRiskFlags(app.db, project.id, body.riskFlags);
    const styleProbeMode = body.styleProbeMode ? 1 : 0;

    app.db
      .prepare(
        `INSERT INTO work_orders (
           id, project_id, requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json,
           title, goal, workflow_type, task_stage,
           brief, description, status, priority, assignee, created_by, pipeline_json,
           model_persona, risk_flags_json, style_probe_mode, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        project.id,
        resolvedRequirementId,
        body.pageId ?? null,
        JSON.stringify(linkedRequirementIds),
        JSON.stringify(linkedPageIds),
        title,
        goal,
        workflowType,
        body.ruleScene ?? null,
        brief,
        goal,
        priority,
        assignee,
        createdBy,
        JSON.stringify(pipeline),
        modelPersona,
        JSON.stringify(riskFlags),
        styleProbeMode,
        ts,
        ts
      );

    if (meetingAction) linkMeetingAction(app.db, meetingAction.id, id);
    if (voiceContext) {
      bindIntake(app.db,voiceContext,body.intakeId,'work_order',id,'investigate',body.recoveryRevision);
      app.db.prepare('UPDATE project_intake SET create_intent=? WHERE id=?').run(intakeIntent,body.intakeId!);
    }
    if (fromOutcome) {
      app.db.prepare('INSERT INTO requirement_outcome_followups(requirement_id,outcome_revision,work_order_id,action) VALUES (?,?,?,?)')
        .run(resolvedRequirementId, body.outcomeRevision!, id, goal);
      app.db.prepare(`INSERT INTO work_order_comments(id,work_order_id,author_name,author_role,content,created_at)
        VALUES (?,?,?,'pm',?,?)`).run(createId('woc'), id, createdBy, brief, ts);
    }
    const bind = app.db.prepare(`UPDATE work_order_attachments SET work_order_id=?
      WHERE id=? AND project_id=? AND uploaded_by=? AND work_order_id IS NULL`);
    for (const attId of attachmentIds) bind.run(id, attId, project.id, owner);

    logAudit(app.db, {
      projectId: project.id,
      actor: createdBy,
      action: 'work_order.created',
      entityType: 'work_order',
      entityId: id,
      payload: {
        title,
        workflowType,
        requirementId: resolvedRequirementId,
        createdDraftRequirement: Boolean(createdReqOutput)
      }
    });

    notifyWorkOrder(app.db, {
      projectId: project.id,
      type: 'work_order.created',
      title: `新工单已创建：${title}`,
      body: goal || '有新的工单待处理',
      targetTab: 'work-orders',
      targetId: id
    }, createdBy);

    const row = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
      .get(id) as unknown as WorkOrderRow;
    assertOrderAccess(app.db, row, access);
    initialDelegation(app.db,id,project.id,pipeline,body.delegation);
    if (pipeline.scopeConfirmed) freezeBrief(app.db, id, requestOrigin(request));
    reply.code(201);
    return { workOrder: mapOrderForReader(row, access) } satisfies WorkOrderResponse;
  }));

  app.get<{ Params: { id: string } }>('/api/work-orders/:id', async (request, reply) => {
    const row = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
      .get(request.params.id) as unknown as WorkOrderRow | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Work order not found' });
    }

    const access = orderAccess(app.db, request, row.project_id);
    assertOrderAccess(app.db, row, access);
    ensureWorkOrderPipeline(app.db, row);

    const annRows = app.db
      .prepare(
        `SELECT * FROM annotations WHERE work_order_id = ? AND project_id = ? ORDER BY created_at ASC, id ASC`
      )
      .all(row.id, row.project_id) as unknown as AnnotationAnchorRow[];

    const scope = pageScope(app.db, row);
    return {
      workOrder: { ...mapOrderForReader(row, access), scopeRevision: scope.scopeRevision, scopePages: scope.pages },
      annotations: annRows.filter(a => !access.allowedRequirementIds || isAnnotationWithinActorScope(app.db, row.project_id, a,
        { allowedRequirementIds: access.allowedRequirementIds, publishedPageIds: null })).map(a => ({
        id: a.id,
        projectId: a.project_id,
        pageId: a.page_id,
        workOrderId: a.work_order_id,
        milestoneId: a.milestone_id,
        targetType: a.target_type,
        category: a.category,
        xPct: Number(a.x_pct),
        yPct: Number(a.y_pct),
        cssSelector: a.css_selector,
        elementTag: a.element_tag,
        entryName: a.entry_name,
        viewport: a.viewport,
        anchorText: access.canViewPrd === false && a.target_type === 'requirement' ? annotationRequirementId(app.db, row.project_id, a) ?? '' : a.anchor_text,
        content: a.content,
        status: a.status,
        authorName: a.author_name,
        authorRole: a.author_role,
        createdAt: a.created_at,
        updatedAt: a.updated_at
      }))
    };
  });

  app.patch<{
    Params: { id: string };
    Body: {
      status?: WorkOrderStatus;
      note?: string;
      revision?: string;
      confirmMilestones?: boolean;
      confirmLintErrors?:boolean;
      lintExceptionReason?:string;
      acceptWithOpenAnnotations?: boolean;
      title?: string;
      goal?: string;
      briefVersionId?: string;
      criterionEvidence?: unknown;
      deliveryReport?: WorkOrderDeliveryReport;
      summary?: string;
      brief?: string;
      workflowType?: string;
      priority?: 'p0' | 'p1' | 'p2';
      assignee?: string;
      targetId?: string | null;
      requirementId?: string | null;
      pageId?: string | null;
      linkedRequirementIds?: string[];
      linkedPageIds?: string[];
      pipeline?: Partial<WorkOrderPipeline>;
    };
  }>('/api/work-orders/:id', async (request, reply) => commandTransaction(app.db, reply, () => {
    const existing = readOrder(app.db, request.params.id);
    const access = orderAccess(app.db, request, existing.project_id);
    assertOrderAccess(app.db, existing, access);

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | null> = [];

    if (Object.keys(body).some(key => !['status', 'revision', 'confirmMilestones', 'note', 'acceptWithOpenAnnotations'].includes(key))) {
      const blocked = transitionError(existing.status, 'progress');
      if (blocked) throw new CommandError(blocked);
    }
    if (body.pageId !== undefined || body.requirementId !== undefined || body.targetId !== undefined) {
      const requirementId = body.targetId?.startsWith('req_') ? body.targetId :
        body.requirementId === undefined ? existing.requirement_id : body.requirementId;
      const pageId = body.targetId !== undefined && !body.targetId?.startsWith('req_') ? body.targetId :
        body.pageId === undefined ? existing.page_id : body.pageId;
      if (requirementId !== existing.requirement_id &&
          app.db.prepare('SELECT 1 FROM requirement_outcome_followups WHERE work_order_id=?').get(existing.id)) {
        throw new CommandError('这张后续工单绑定了原需求的回看证据，请保留其来源需求');
      }
      assertPrimaryTargets(app.db, existing.project_id, requirementId, pageId);
    }
    const event = body.status && eventForManualStatus(body.status);
    const command = event === 'submit' || event === 'accept' || event === 'rework' ? event : null;
    if (command === 'accept') assertAcceptanceAccess(app.db, existing, access);
    // Combined PATCH requests must qualify using the currently confirmed scope.
    if (command === 'submit') {
      if (existing.status === 'awaiting_review') {
        // Replay before applying editable fields again (e.g. the original pre-submission brief).
        return submitOrder(app.db, existing, { summary: body.summary ?? body.note, deliveryReport: body.deliveryReport, briefVersionId: body.briefVersionId, criterionEvidence: body.criterionEvidence }, workbenchActor(request), 'pm', access);
      }
      const blocked = actionBlock(existing.status, 'submit', ensureWorkOrderPipeline(app.db, existing));
      if (blocked) throw new CommandError(blocked);
    }
    if (REVIEWABLE_WORK_ORDER_STATUSES.has(existing.status) && ensureWorkOrderPipeline(app.db, existing).deliveryKind !== 'product') {
      const scopeFields = ['title', 'goal', 'summary', 'brief', 'workflowType', 'requirementId', 'pageId', 'targetId',
        'linkedRequirementIds', 'linkedPageIds', 'pipeline'];
      if (event === 'resume' || scopeFields.some(key => Object.hasOwn(body, key))) {
        throw new CommandError('报告已提交，请先退回返工，再调整目标或范围');
      }
    }
    let nextStatus = existing.status;
    if (!command && body.status !== undefined && body.status !== existing.status) {
      if (!VALID_WORK_ORDER_STATUSES.includes(body.status)) {
        return reply.code(400).send({ error: `Invalid work order status: ${body.status}` });
      }

      if (!event) {
        return reply.code(400).send({ error: '不支持手动切换到该工单状态' });
      }
      const blocked = transitionError(existing.status, event);
      if (blocked) {
        return reply.code(409).send({ error: blocked });
      }
      nextStatus = body.status;
      updates.push('status = ?');
      params.push(body.status);
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      updates.push('title = ?');
      params.push(body.title.trim());
    }
    const nextGoal =
      command !== 'submit' && typeof body.summary === 'string'
        ? body.summary
        : typeof body.goal === 'string'
          ? body.goal
          : undefined;
    if (nextGoal !== undefined) {
      updates.push('goal = ?', 'description = ?');
      params.push(nextGoal.trim(), nextGoal.trim());
    }
    if (typeof body.brief === 'string') {
      updates.push('brief = ?');
      params.push(body.brief);
    }
    if (typeof body.workflowType === 'string' && body.workflowType.trim()) {
      updates.push('workflow_type = ?');
      params.push(body.workflowType.trim());
    }
    if (body.priority !== undefined) {
      if (!isValidProjectPriority(app.db, existing.project_id, String(body.priority))) {
        return reply.code(400).send({ error: `无效的优先级：${body.priority}` });
      }
      updates.push('priority = ?');
      params.push(String(body.priority).trim());
    }
    for (const [refId, table] of [
      [body.requirementId, 'requirements'],
      [body.pageId, 'pages'],
      [body.targetId, body.targetId?.startsWith('req_') ? 'requirements' : 'pages']
    ] as Array<[string | null | undefined, 'requirements' | 'pages']>) {
      if (refId && !belongsToProject(app.db, table, refId, existing.project_id)) {
        return reply.code(400).send({ error: '关联的需求 / 页面不属于当前项目' });
      }
    }
    if (typeof body.assignee === 'string' && body.assignee.trim()) {
      updates.push('assignee = ?');
      params.push(body.assignee.trim());
    }
    if (body.requirementId !== undefined) {
      updates.push('requirement_id = ?');
      params.push(body.requirementId);
    }
    if (body.pageId !== undefined) {
      updates.push('page_id = ?');
      params.push(body.pageId);
    }
    if (Array.isArray(body.linkedRequirementIds)) {
      const cleaned = Array.from(new Set(body.linkedRequirementIds.map(x => String(x ?? '').trim()).filter(Boolean)));
      for (const rid of cleaned) {
        if (!belongsToProject(app.db, 'requirements', rid, existing.project_id)) {
          return reply.code(400).send({ error: '关联的参考需求不属于当前项目' });
        }
      }
      updates.push('linked_requirement_ids_json = ?');
      params.push(JSON.stringify(cleaned));
    }
    if (Array.isArray(body.linkedPageIds)) {
      const cleaned = Array.from(new Set(body.linkedPageIds.map(x => String(x ?? '').trim()).filter(Boolean)));
      for (const pid of cleaned) {
        if (!belongsToProject(app.db, 'pages', pid, existing.project_id)) {
          return reply.code(400).send({ error: '关联的参考页面不属于当前项目' });
        }
      }
      updates.push('linked_page_ids_json = ?');
      params.push(JSON.stringify(cleaned));
    }
    if (body.targetId !== undefined) {
      if (!body.targetId) {
        updates.push('page_id = ?');
        params.push(null);
      } else if (body.targetId.startsWith('req_')) {
        updates.push('requirement_id = ?');
        params.push(body.targetId);
      } else {
        updates.push('page_id = ?');
        params.push(body.targetId);
      }
    }

    if (body.pipeline?.tasks) {
      const currentTasks=ensureWorkOrderPipeline(app.db,existing).tasks;
      assertNoPendingDecision(app.db,existing.id,currentTasks.filter(t=>JSON.stringify(t)!==JSON.stringify(body.pipeline?.tasks?.find(next=>next.id===t.id))).map(t=>t.id));
    }
    if (body.workflowType && body.workflowType!==existing.workflow_type) assertNoPendingDecision(app.db,existing.id);
    if (body.pipeline?.tasks || body.workflowType || (body.status && ['closed','resolved'].includes(body.status))) ensureStepsClosed(app.db,existing.id);
    const laneChanged = Boolean(body.workflowType?.trim()) && normalizeWorkOrderLane(body.workflowType) !== normalizeWorkOrderLane(existing.workflow_type);
    if (body.pipeline || laneChanged || (!command && body.status !== undefined)) {
      let currentPipeline = ensureWorkOrderPipeline(app.db, existing);
      if (laneChanged) {
        if (existing.status !== 'open' || nextStatus !== 'open' || body.pipeline || command ||
            (currentPipeline.scopeConfirmed && currentPipeline.lane !== 'quick_fix') ||
            currentPipeline.tasks.some(task => task.status === 'completed' || task.updatedAt || task.summary || task.evidence)) {
          throw new CommandError('工单已推进或同时提交了旧流程，不能切换流程类型');
        }
        currentPipeline = { ...buildDefaultPipeline(nextStatus, body.workflowType),
          scope: currentPipeline.scope, outputs: currentPipeline.outputs, pageBaseline: currentPipeline.pageBaseline };
      }
      if (body.pipeline && ('deliveryReport' in body.pipeline || 'deliveryKind' in body.pipeline || body.pipeline.scope?.deliveryKind !== undefined)) {
        if ((body.pipeline.deliveryKind !== undefined && body.pipeline.deliveryKind !== currentPipeline.deliveryKind) ||
          JSON.stringify(body.pipeline.deliveryReport) !== JSON.stringify(currentPipeline.deliveryReport) ||
          (body.pipeline.scope?.deliveryKind !== undefined && body.pipeline.scope.deliveryKind !== currentPipeline.scope.deliveryKind))
          throw new CommandError('请通过范围确认选择交付物，通过提交验收保存报告', 400);
      }
      if (currentPipeline.scopeConfirmed && body.pipeline?.scope?.acceptance !== undefined &&
          JSON.stringify(body.pipeline.scope.acceptance) !== JSON.stringify(currentPipeline.scope.acceptance))
        throw new CommandError('修改已确认的验收条件须通过范围确认显式签发新简报');
      if (body.pipeline?.outputs) {
        for (const output of body.pipeline.outputs) assertOutputProject(app.db, existing.project_id, output);
      }
      const merged: WorkOrderPipeline = {
        ...currentPipeline,
        ...(body.pipeline ?? {}),
        deliveryKind: currentPipeline.deliveryKind,
        deliveryReport: currentPipeline.deliveryReport,
        lane: currentPipeline.lane,
        // Approval flags are strictly server-owned and may only change via the scope-confirmation action
        scopeConfirmed: currentPipeline.scopeConfirmed,
        deliveryAuthorized: currentPipeline.deliveryAuthorized,
        pageBaseline: currentPipeline.pageBaseline,
        scope: { ...currentPipeline.scope, ...(body.pipeline?.scope ?? {}) },
        tasks: Array.isArray(body.pipeline?.tasks) ? body.pipeline.tasks : currentPipeline.tasks,
        outputs: Array.isArray(body.pipeline?.outputs) ? body.pipeline.outputs : currentPipeline.outputs
      };
      // Closing is archival, so retain the actual scope decision for a later reopen.
      if (nextStatus !== 'closed') syncPipelinePhase(merged, nextStatus);
      updates.push('pipeline_json = ?');
      params.push(JSON.stringify(merged));
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE work_orders SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);
    }
    const actor = workbenchActor(request);
    if (command) {
      const order = readOrder(app.db, existing.id);
      if (command === 'submit') return submitOrder(app.db, order, { summary: body.summary ?? body.note, deliveryReport: body.deliveryReport, briefVersionId: body.briefVersionId, criterionEvidence: body.criterionEvidence }, actor, 'pm', access);
      if (command === 'accept') return acceptOrder(app.db, order, actor, body, access);
      return returnOrder(app.db, order, actor, body.note?.trim() ?? '', access);
    }

    const row = app.db
      .prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`)
      .get(existing.id) as unknown as WorkOrderRow;
    assertOrderAccess(app.db, row, access);
    return { workOrder: mapOrderForReader(row, access) } satisfies WorkOrderResponse;
  }));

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

  app.delete<{ Params: { id: string } }>('/api/work-orders/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id, title FROM work_orders WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string; title: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Work order not found' });
    }

    runTransaction(app.db, () => {
      app.db.prepare('DELETE FROM work_orders WHERE id = ?').run(existing.id);
      logAudit(app.db, {
        projectId: existing.project_id, actor: workbenchActor(request), action: 'work_order.deleted',
        entityType: 'work_order', entityId: existing.id, payload: { title: existing.title }
      });
    });
    removeDeletedAttachmentFiles(app.db, assetsRootDir);
    return { ok: true, id: existing.id } satisfies OkIdResponse;
  });

  app.get<{ Params: { id: string } }>('/api/work-orders/:id/comments', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id FROM work_orders WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Work order not found' });
    }

    const rows = app.db
      .prepare(
        `SELECT id, work_order_id, author_name, author_role, content, created_at
         FROM work_order_comments
         WHERE work_order_id = ?
         ORDER BY created_at ASC, id ASC`
      )
      .all(existing.id) as Array<{
      id: string;
      work_order_id: string;
      author_name: string;
      author_role: string;
      content: string;
      created_at: string;
    }>;

    return {
      comments: rows.map(r => ({
        id: r.id,
        workOrderId: r.work_order_id,
        authorName: r.author_name,
        authorRole: r.author_role,
        content: r.content,
        createdAt: r.created_at
      }))
    } satisfies WorkOrderCommentsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { authorName?: string; authorRole?: string; content?: string };
  }>('/api/work-orders/:id/comments', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id FROM work_orders WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Work order not found' });
    }

    const body = request.body ?? {};
    const content = String(body.content ?? '').trim();
    if (!content) {
      return reply.code(400).send({ error: 'Comment content is required' });
    }

    const id = createId('woc');
    const ts = nowIso();
    const authorName = workbenchActor(request, body.authorName);
    const authorRole = String(body.authorRole ?? 'pm').trim() || 'pm';

    app.db
      .prepare(
        `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, existing.id, authorName, authorRole, content, ts);
    app.db.prepare('UPDATE work_orders SET updated_at = ? WHERE id = ?').run(ts, existing.id);

    return reply.code(201).send({
      comment: {
        id,
        workOrderId: existing.id,
        authorName,
        authorRole,
        content,
        createdAt: ts
      }
    } satisfies WorkOrderCommentResponse);
  });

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
    const existing = app.db
      .prepare('SELECT * FROM work_orders WHERE id = ?')
      .get(request.params.id) as unknown as WorkOrderRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Work order not found' });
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
      const deprecate = app.db.prepare("UPDATE pages SET review_status = 'deprecated' WHERE id = ?");
      for (const page of current.pages) {
        if (body.keepPageIds !== undefined ? !selected.has(page.id) : selected.has(page.id)) {
          deprecate.run(page.id);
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
        return reply.code(404).send({ error: 'Project not found' });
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
