import { CommandError } from '../../utils/command.js';
import { lintPageHtmlDraft, lintPrdMarkdownDraft } from '../drafts/lint.js';
import { recordDecisionProgress } from './decision-progress.js';
import { checkCriterionAcceptance, recordCriterionSubmission } from './criterion-review.js';
import { ensureReadyForSubmission } from './step-executions.js';
import { recordReplayDecision, recordReplaySubmission } from './replay-receipts.js';
import { briefAlignment, declaredBrief } from './brief/brief-versions.js';
import { annotationRequirementId, isAnnotationWithinActorScope } from '../review-access/target-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import { queueTransactionalWebhook } from '../system/webhooks-and-updates.js';
import { RESEARCH_DECISION_LABELS } from '@persim/shared';
import type { WorkOrderDeliveryKind, WorkOrderDeliveryReport, AcceptanceReceiptItem, HumanDeliveryCard, SubmissionReceipt, WorkOrderAction } from '@persim/shared';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { logAudit } from '../../utils/crypto.js';
import { notifyWorkOrder } from './assignee-notification.js';
import { pageInScope } from '../auth/content-scope.js';
import { computeWorkOrderSiblingChecklist, updateWorkOrderSiblingChecks } from '../ai-governance/sibling-impact.js';
import { assertOrderAccess, readOrder, type OrderAccess } from '../work-order-model/order-access.js';
import { actionBlock } from '../work-order-model/status-machine.js';
import { acceptanceScope, buildDefaultPipeline, ensureWorkOrderPipeline, formatAnnotationsChecklist, mapOrderForReader, openAnnotationsBlockingAccept, type AnnotationAnchorRow, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import { confirmMilestoneInTx } from '../drafts/milestones.js';
import { readEditableDraft } from '../drafts/service.js';
import { parseJsonStringArray } from '../../utils/primitives.js';
import { deliveryEndpointIds } from './brief/work-order-brief.js';
import { evaluateArchitectureCompliance } from '../architecture/compliance.js';


function assertAction(db: DatabaseSync, wo: WorkOrderRow, action: WorkOrderAction) {
  const pipeline = ensureWorkOrderPipeline(db, wo);
  const error = actionBlock(wo.status, action, pipeline);
  if (error) throw new CommandError(error);
  return pipeline;
}

export function assertAcceptanceAccess(db: DatabaseSync, wo: WorkOrderRow, access: OrderAccess) {
  assertOrderAccess(db, wo, access);
  if (access.canViewPrd === false) {
    const pipeline = ensureWorkOrderPipeline(db, wo);
    if (pipeline.deliveryKind !== 'product') return;
    if (pipeline.outputs.some(o => o.type === 'prd' || o.type === 'requirement') ||
        (!pipeline.outputs.length && !wo.page_id && wo.requirement_id) ||
        pipeline.acceptanceReceipt?.some(r => r.entityType === 'requirement_prd')) {
      throw new CommandError('验收 PRD 交付物需要文档权限', 403);
    }
  }
}

interface PageDropWarning {
  message: string;
  droppedPages: Array<{ pageId: string; lastConfirmedVersion: number; label: string }>;
  activePageCount: number;
  confirmedPageCount: number;
  allowPageDrop: boolean;
}

export function assertSiblingCheckAccess(db: DatabaseSync, orderId: string, access: OrderAccess, checks: unknown) {
  if (access.allowedRequirementIds && Array.isArray(checks) && checks.length) {
    const visible = new Set(computeWorkOrderSiblingChecklist(db, orderId)
      .filter(i => !i.pageId || pageInScope(db, access, i.pageId)).map(i => i.id));
    if (!checks.every(check => visible.has(check?.id))) throw new CommandError('关联项超出当前令牌的授权范围', 403);
  }
}

function readReport(kind: WorkOrderDeliveryKind, input: unknown): WorkOrderDeliveryReport | undefined {
  if (kind === 'product') {
    if (input != null) throw new CommandError('当前范围未选择独立报告', 400);
    return;
  }
  const data = (input ?? {}) as Partial<WorkOrderDeliveryReport>;
  const required = (value: unknown, field: string) => {
    if (typeof value !== 'string' || !value.trim()) throw new CommandError('请填写' + field, 400);
    return value;
  };
  const content = required(data.content, '交付正文');
  const evidence = required(data.evidence, '可核对的证据');
  if (kind !== 'research') return { content, evidence };
  const counterEvidence = required(data.counterEvidence, '反例或证据局限');
  if (data.decision !== 'continue' && data.decision !== 'pause' && data.decision !== 'stop') throw new CommandError('请选择继续、暂缓或停止', 400);
  if (data.reopenCondition !== undefined && (typeof data.reopenCondition !== 'string' ||
      data.reopenCondition.length > 500 || (data.reopenCondition.trim() && data.decision !== 'pause'))) {
    throw new CommandError('暂缓研究时可填写 500 字以内的重开条件', 400);
  }
  const reopenCondition = data.reopenCondition?.trim();
  return { content, evidence, counterEvidence, decision: data.decision, ...(reopenCondition ? { reopenCondition } : {}) };
}

// Callers hold a write transaction from the initial order read through the receipt and audit writes.
export function submitOrder(db: DatabaseSync, existing: WorkOrderRow, args: Record<string, unknown>, actor: string, role: 'pm' | 'ai', access: OrderAccess) {
  assertOrderAccess(db, existing, access);
  assertSiblingCheckAccess(db, existing.id, access, args.siblingChecks);
  const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
  const visibleChanges =
    typeof args.visibleChanges === 'string' ? args.visibleChanges.trim() : '';
  const alignedSiblings =
    typeof args.alignedSiblings === 'string' ? args.alignedSiblings.trim() : '';
  const pendingDecisions =
    typeof args.pendingDecisions === 'string' ? args.pendingDecisions.trim() : '';

  const currentPipeline = ensureWorkOrderPipeline(db, existing);
  const report = readReport(currentPipeline.deliveryKind, args.deliveryReport);
  const briefVersion = declaredBrief(db, existing.id, args.briefVersionId, access);
  const fingerprint = sha256(JSON.stringify([actor, summary, visibleChanges, alignedSiblings, pendingDecisions,
    args.siblingChecks ?? [], args.allowPageDrop === true, ...(report ? [report] : []), ...(briefVersion ? [briefVersion.id] : []), ...(args.criterionEvidence !== undefined ? [args.criterionEvidence] : [])]));
  if (existing.status === 'awaiting_review' && existing.submission_json) {
    const saved = JSON.parse(existing.submission_json) as {
      fingerprint: string; receipt: SubmissionReceipt; pageDropWarning?: PageDropWarning
    };
    if (fingerprint === saved.fingerprint) {
      return { workOrder: mapOrderForReader(existing, access), receipt: saved.receipt,
        ...(!access.allowedRequirementIds && saved.pageDropWarning ? { pageDropWarning: saved.pageDropWarning } : {}) };
    }
  }
  assertAction(db, existing, 'submit');
  ensureReadyForSubmission(db,existing);
  if (report) currentPipeline.deliveryReport = report;
  const ts = nowIso();
  const humanCard: HumanDeliveryCard | null = report ? {
    visibleChanges: report.content, alignedSiblings: report.evidence, submittedBy: actor, submittedAt: ts,
  } : visibleChanges || alignedSiblings || summary
      ? {
          visibleChanges: visibleChanges || summary || '已完成本期原型与文档交付更新',
          alignedSiblings: alignedSiblings || '已核对当前关联页面与基础状态',
          ...(pendingDecisions ? { pendingDecisions } : {}),
          submittedBy: actor,
          submittedAt: ts
        }
      : null;

  if (Array.isArray(args.siblingChecks) && args.siblingChecks.length > 0) {
    updateWorkOrderSiblingChecks(
      db,
      existing.id,
      args.siblingChecks as Array<{
        id: string;
        status: 'pending' | 'checked' | 'not_applicable';
        note?: string;
      }>
    );
  }

  const effectiveSummary = report
    ? [summary, report.content, '证据：' + report.evidence, report.counterEvidence && '反例或局限：' + report.counterEvidence,
      report.decision && '判断：' + RESEARCH_DECISION_LABELS[report.decision], report.reopenCondition && '重开条件：' + report.reopenCondition].filter(Boolean).join('\n')
    : summary ||
    (humanCard
      ? `用户可见变化：${humanCard.visibleChanges}｜连带核对：${humanCard.alignedSiblings}${
          humanCard.pendingDecisions ? `｜待拍板：${humanCard.pendingDecisions}` : ''
        }`
      : '');

  const nextBrief = effectiveSummary
    ? existing.brief.trim()
      ? `${existing.brief.trimEnd()}\n\n---\n\n### Delivery Summary (${ts})\n${effectiveSummary}`
      : `### Delivery Summary (${ts})\n${effectiveSummary}`
    : existing.brief;

  {
    const targetReqIds = new Set<string>(parseJsonStringArray(existing.linked_requirement_ids_json));
    if (existing.requirement_id) targetReqIds.add(existing.requirement_id);
    const targetPageIds = new Set<string>(parseJsonStringArray(existing.linked_page_ids_json));
    if (existing.page_id) targetPageIds.add(existing.page_id);
    if (!report && existing.requirement_id) {
      for (const p of db.prepare('SELECT id FROM pages WHERE requirement_id = ? AND deleted_at IS NULL').all(existing.requirement_id) as Array<{ id: string }>) {
        targetPageIds.add(p.id);
      }
    }
    const woEndpoints = [...deliveryEndpointIds(db, existing)];
    const compliance = evaluateArchitectureCompliance(db, existing.project_id, {
      requirementIds: [...targetReqIds],
      pageIds: [...targetPageIds],
      workOrderIds: [existing.id],
      extraArtifacts: effectiveSummary
        ? [{ sourceKind: 'workOrder', sourceId: existing.id, sourceTitle: existing.title, text: effectiveSummary, endpointIds: woEndpoints }]
        : [],
      includeStrategyGaps: false,
    });
    if (compliance.errorCount > 0) {
      const restricted = Boolean(access.allowedRequirementIds != null || access.canViewPrd === false);
      const first = compliance.findings.find(f => f.severity === 'error') ?? compliance.findings[0];
      throw new CommandError(
        restricted
          ? '当前交付未通过项目架构合规校验，请联系项目负责人核对架构规范后重试'
          : `架构合规校验未通过（${compliance.errorCount} 项阻塞）：${first.observed} — ${first.remediation}`,
        409,
        'architecture_noncompliant',
        restricted ? undefined : { findings: compliance.findings }
      );
    }
  }

  const pipeline = currentPipeline;
  pipeline.deliveryAuthorized = true;
  pipeline.phase = 'review';
  pipeline.tasks = pipeline.tasks.map(t => ({ ...t, status: 'completed', updatedAt: ts }));

  const humanJson = humanCard ? JSON.stringify(humanCard) : existing.human_delivery_json || '';

  db.prepare(
    `UPDATE work_orders SET status = 'awaiting_review', brief = ?, pipeline_json = ?, human_delivery_json = ?, updated_at = ? WHERE id = ?`
  ).run(nextBrief, JSON.stringify(pipeline), humanJson, ts, existing.id);

  db.prepare(
      `INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(createId('woc'), existing.id, actor, role, `【提交验收】${effectiveSummary || "已提交负责人验收"}${briefVersion ? "\n使用简报 v" + briefVersion.number + " · " + briefVersion.id : ""}`, ts);

  logAudit(db, {
    projectId: existing.project_id,
    actor,
    action: role === 'ai' ? 'mcp.submit_work_order' : 'work_order.stage.submit_review',
    entityType: 'work_order',
    entityId: existing.id,
    payload: { summary, briefVersion, ...(report ? { deliveryKind: currentPipeline.deliveryKind, deliveryReport: report } : {}) }
  });

  let pageDropWarning: PageDropWarning | undefined;
  if (!report && existing.requirement_id) {
    const activePages = db
      .prepare('SELECT id, confirmed_version FROM pages WHERE requirement_id = ? AND deleted_at IS NULL')
      .all(existing.requirement_id) as Array<{ id: string; confirmed_version: number }>;
    const baseline = currentPipeline.pageBaseline;
    const present = new Set(activePages.map(page => page.id));
    const lookup = db.prepare('SELECT deleted_at FROM pages WHERE id=? AND project_id=?');
    const droppedPages = (baseline?.requirementId === existing.requirement_id ? baseline.pages : [])
      .filter(page => !present.has(page.pageId))
      .map(page => {
        const row = lookup.get(page.pageId, existing.project_id);
        return { ...page, state: !row ? 'purged' : row.deleted_at ? 'recycled' : 'reassigned' };
      });
    const confirmedExistingCount = activePages.filter(
      p => Number(p.confirmed_version ?? 0) > 0
    ).length;
    const activePageCount = activePages.length;
    const confirmedPageCount = confirmedExistingCount + droppedPages.filter(p => p.lastConfirmedVersion > 0).length;
    const allowPageDrop = Boolean(args.allowPageDrop);

    if (droppedPages.length > 0 || activePageCount < confirmedPageCount) {
      pageDropWarning = {
        message: allowPageDrop
          ? `已显式允许删减页面（allowPageDrop=true）：检测到 ${droppedPages.length} 个已纳入范围的页面已不在当前页面列表中（当前有效页面 ${activePageCount} 个，历史已确认页面 ${confirmedPageCount} 个）。`
          : `页面防丢预警：检测到 ${droppedPages.length} 个已纳入范围的原型页面已缺失或被删除（当前有效页面 ${activePageCount} 个，历史已确认页面 ${confirmedPageCount} 个）。请核对是否为误删并补回页面，如确需删减请在调用时显式传入 allowPageDrop=true。`,
        droppedPages,
        activePageCount,
        confirmedPageCount,
        allowPageDrop
      };
    }
  }

  const receipt: SubmissionReceipt = { ...(briefVersion ? { briefVersion } : {}), id: createId('submission'), submittedAt: ts, submittedBy: actor, summary: effectiveSummary };
  db.prepare('UPDATE work_orders SET submission_json = ? WHERE id = ?')
    .run(JSON.stringify({ receipt, fingerprint, pageDropWarning }), existing.id);
  recordCriterionSubmission(db, existing, receipt, args.criterionEvidence, access);
  const submittedTasks = new Set<string>();
  if (report) submittedTasks.add('report');
  else for (const output of currentPipeline.outputs) {
    const task = currentPipeline.lane==='quick_fix' ? 'apply_fix' : currentPipeline.lane==='project_tidy' ? 'tidy_calibrate' : ['page','requirement_flow'].includes(output.type) ? 'prototype' : 'prd';
    submittedTasks.add(task);
  }
  for (const taskId of submittedTasks) recordDecisionProgress(db,existing,access,{at:ts,taskId,kind:'delivery',actor,source:role==='pm'?'manual':'mcp',
    attemptId:null,referenceId:receipt.id,evidence:report?.evidence || effectiveSummary});
  recordReplaySubmission(db, existing, receipt, access, { summary, visibleChanges, alignedSiblings, pendingDecisions, deliveryReport: report ?? undefined, siblingChecks: args.siblingChecks });
  return { workOrder: mapOrderForReader(readOrder(db, existing.id), access), receipt, ...(pageDropWarning ? { pageDropWarning } : {}) };
}

export function returnOrder(db: DatabaseSync, wo: WorkOrderRow, actor: string, note: string, access: OrderAccess, withAnnotations = false, receiptNote?:string) {
  assertOrderAccess(db, wo, access);
  const pipeline = assertAction(db, wo, 'return');
  const ts = nowIso();
  const annotations = withAnnotations ? db.prepare(
    "SELECT * FROM annotations WHERE work_order_id = ? AND status = 'open' ORDER BY created_at, id"
  ).all(wo.id) as unknown as AnnotationAnchorRow[] : [];
  if (access.allowedRequirementIds && !annotations.every(row => isAnnotationWithinActorScope(db, wo.project_id, row,
    { allowedRequirementIds: new Set(access.allowedRequirementIds), publishedPageIds: null }))) {
    throw new CommandError('批注不在授权范围内', 403);
  }
  if (withAnnotations && !annotations.length && !note) throw new CommandError('没有未处理的批注，请填写返工说明后再发起返工', 400);
  const checklistRows = access.canViewPrd === false ? annotations.map(a => a.target_type === 'requirement'
    ? { ...a, anchor_text: annotationRequirementId(db, wo.project_id, a) ?? '' } : a) : annotations;
  const checklist = withAnnotations ? formatAnnotationsChecklist(checklistRows, {
    heading: '返工修改清单（基于 4D 画布批注）', note, timestamp: ts
  }) : '';
  const brief = [wo.brief.trimEnd(), checklist].filter(Boolean).join('\n\n---\n\n');
  delete pipeline.deliveryReport;
  pipeline.phase = 'delivery';
  pipeline.scopeConfirmed = pipeline.deliveryAuthorized = true;
  const firstDelivery = pipeline.tasks.find(t => t.phase === 'delivery');
  pipeline.tasks = pipeline.tasks.map(t => ({ ...t, updatedAt: ts,
    status: t.phase === 'discovery' ? 'completed' : t.id === firstDelivery?.id ? 'working' : 'pending' }));
  db.prepare(`UPDATE work_orders SET status = 'rework', brief = ?, pipeline_json = ?, submission_json = NULL,
    rework_count = rework_count + 1, circuit_breaker_resolution = '', updated_at = ? WHERE id = ?`)
    .run(withAnnotations ? brief : wo.brief, JSON.stringify(pipeline), ts, wo.id);
  recordReplayDecision(db, wo, 'return', actor, ts, [receiptNote ?? note,checklist].filter(Boolean).join('\n'));
  timeline(db, wo.id, actor, `【打回返工】${note || '已退回制作阶段'}`, ts);
  logAudit(db, { projectId: wo.project_id, actor, action: withAnnotations ? 'work_order.rework_with_annotations' : 'work_order.stage.rework',
    entityType: 'work_order', entityId: wo.id, payload: { note, annotationCount: annotations.length, annotationIds: annotations.map(a => a.id) } });
  notifyWorkOrder(db, { projectId: wo.project_id, type: 'work_order.rework', title: `工单已打回返工：${wo.title}`,
    body: note || `附带 ${annotations.length} 条画布批注`, targetTab: 'work-orders', targetId: wo.id }, actor);
  return { workOrder: mapOrderForReader(readOrder(db, wo.id), access), annotationCount: annotations.length };
}

function timeline(db: DatabaseSync, id: string, actor: string, text: string, ts: string) {
  db.prepare(`INSERT INTO work_order_comments (id, work_order_id, author_name, author_role, content, created_at)
    VALUES (?, ?, ?, 'pm', ?, ?)`).run(createId('woc'), id, actor, text, ts);
}

export function reopenOrder(db: DatabaseSync, wo: WorkOrderRow, actor: string, rawReason: unknown, access: OrderAccess) {
  assertOrderAccess(db, wo, access);
  const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
  if (!reason || Array.from(reason).length > 500) throw new CommandError('请填写重开原因，最多 500 字', 400);
  const savedPipeline = wo.pipeline_json;
  const previous = assertAction(db, wo, 'reopen');
  const pipeline = wo.status === 'closed' ? buildDefaultPipeline('in_progress', wo.workflow_type, savedPipeline) : previous;
  const ts = nowIso();
  delete pipeline.deliveryReport;
  pipeline.phase = pipeline.scopeConfirmed ? 'delivery' : 'discovery';
  const first = pipeline.tasks.find(t => t.phase === pipeline.phase && t.status !== 'completed')
    ?? pipeline.tasks.find(t => t.phase === pipeline.phase);
  if (first) first.status = 'working';
  db.prepare("UPDATE work_orders SET status = 'in_progress', submission_json = NULL, pipeline_json = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(pipeline), ts, wo.id);
  timeline(db, wo.id, actor, `【重开工单】${reason}`, ts);
  logAudit(db, { projectId: wo.project_id, actor, action: 'work_order.reopened', entityType: 'work_order', entityId: wo.id,
    payload: { from: wo.status, to: 'in_progress', reason } });
  notifyWorkOrder(db, { projectId: wo.project_id, type: 'work_order.reopened', title: `工单已重开：${wo.title}`,
    body: `负责人：${wo.assignee}。重开原因：${reason}`, targetTab: 'work-orders', targetId: wo.id }, actor);
  return { workOrder: mapOrderForReader(readOrder(db, wo.id), access) };
}

interface AcceptanceOptions {
  confirmLintErrors?: boolean;
  lintExceptionReason?: string;
  note?: string;
  confirmMilestones?: boolean;
  revision?: string;
  acceptWithOpenAnnotations?: boolean;
  /** Agent-driven acceptance (product MCP): confirm milestones without moving requirement/page status. */
  keepStatus?: boolean;
}

export function acceptanceWithBrief(db: DatabaseSync, wo: WorkOrderRow, access: OrderAccess) {
  const scope = acceptanceScope(db, wo);
  const alignment = briefAlignment(db, wo, access);
  return { ...scope, briefAlignment: alignment, revision: alignment.used
    ? sha256(JSON.stringify([scope.revision, alignment])) : scope.revision };
}

export function acceptancePreview(db:DatabaseSync,wo:WorkOrderRow,access:OrderAccess,confirmMilestones=true) {
  const scope=acceptanceWithBrief(db,wo,access);
  const lintErrors=scope.targets.flatMap(target=>{
    if (!confirmMilestones || target.action!=='new') return [];
    const content=readEditableDraft(db, target.type, target.id).current?.content ?? '';
    const options={db,projectId:wo.project_id,entityId:target.id,readOnly:true};
    const result=target.type==='requirement_prd' ? lintPrdMarkdownDraft(content,options)
      : lintPageHtmlDraft(content,{...options,endpointKind:String(db.prepare(
        'SELECT e.kind FROM pages p JOIN endpoints e ON e.id=p.endpoint_id WHERE p.id=? AND p.project_id=?').get(target.id,wo.project_id)?.kind ?? '')});
    return result.issues.filter(issue=>issue.severity==='error').map(issue=>({entityId:target.id,entityType:target.type,...issue}));
  });
  return {...scope,lintErrors,deliveryRevision:scope.revision,
    revision:lintErrors.length ? scope.revision+'.'+sha256(JSON.stringify(lintErrors)) : scope.revision};
}

export function prepareAcceptance(db: DatabaseSync, wo: WorkOrderRow, options: AcceptanceOptions, access: OrderAccess, preview=false) {
  assertAcceptanceAccess(db, wo, access);
  assertAction(db, wo, 'accept');
  const blocked = openAnnotationsBlockingAccept(db, wo, options.acceptWithOpenAnnotations);
  if (blocked) throw new CommandError(blocked, 409, 'open_annotations');
  const scope = acceptancePreview(db,wo,access,options.confirmMilestones!==false);
  checkCriterionAcceptance(db,wo,access,scope.deliveryRevision);
  if (scope.deliveryKind && !scope.deliveryReport) throw new CommandError('独立交付报告尚未提交');
  const reviewed = options.confirmMilestones===false && typeof options.revision==='string' ? options.revision.split('.')[0] : options.revision;
  if (reviewed !== undefined && reviewed !== scope.revision)
    throw new CommandError('交付内容已变更，请重新核对后验收');
  if (!preview && scope.lintErrors.length && (options.confirmLintErrors!==true || options.revision!==scope.revision ||
    typeof options.lintExceptionReason!=='string' || !options.lintExceptionReason.trim() || options.lintExceptionReason.length>1500)) {
    throw new CommandError('工单「'+wo.title+'」有定稿体检错误，请修正或按本次预览填写负责人批准例外的理由（1500 字以内）',409,'lint_errors',{workOrderId:wo.id,revision:scope.revision,lintErrors:scope.lintErrors});
  }
  return scope;
}

export function acceptOrder(db: DatabaseSync, wo: WorkOrderRow, actor: string, options: AcceptanceOptions, access: OrderAccess,
  batch?: { scope: ReturnType<typeof acceptancePreview>; confirmed: Set<string> }) {
  let milestones: ReturnType<typeof applyAcceptance> = [];
  if (wo.status === 'accepted') assertAcceptanceAccess(db, wo, access);
  else {
    const scope = batch?.scope ?? prepareAcceptance(db, wo, options, access);
    if (scope.deliveryReport && !options.revision) throw new CommandError('请先核对本次报告，再提交验收版本');
    const exception=scope.lintErrors.length ? {revision:scope.revision,reason:options.lintExceptionReason!.trim(),findings:scope.lintErrors} : null;
    const note=[options.note,exception && '负责人批准定稿体检例外 · '+exception.reason, exception && '审查版本 · '+exception.revision,
      ...(exception?.findings.map(issue=>issue.entityId+' · '+issue.code+' · '+issue.message) ?? [])].filter(Boolean).join('\n');
    if (exception) logAudit(db,{projectId:wo.project_id,actor,action:'work_order.acceptance_lint_exception',entityType:'work_order',entityId:wo.id,payload:exception});
    milestones = applyAcceptance(db, wo, scope, actor, options.note ?? '', options.confirmMilestones !== false, batch?.confirmed ?? new Set(), note, options.keepStatus === true);
  }
  return { workOrder: mapOrderForReader(readOrder(db, wo.id), access), confirmedMilestones: milestones, confirmedMilestonesCount: milestones.length };
}

function applyAcceptance(
  db: DatabaseSync,
  wo: WorkOrderRow,
  scope: ReturnType<typeof acceptanceScope>,
  actor: string,
  note: string,
  confirm: boolean,
  confirmed: Set<string>,
  receiptNote:string,
  keepStatus = false
) {
  const pipeline = ensureWorkOrderPipeline(db, wo);
  const ts = nowIso();
  const milestones = [];
  const receipt: AcceptanceReceiptItem[] = [];
  for (const target of scope.targets) {
    const key = target.type + ':' + target.id;
    const alreadyConfirmed = confirmed.has(key);
    const decision = !confirm ? target.whenUnconfirmed
      : alreadyConfirmed ? { action: 'reuse' as const, resultVersion: target.resultVersion, actionLabel: `复用 v${target.resultVersion}` }
      : target;
    let { action, actionLabel, resultVersion } = decision;
    if (action === 'new') {
      const milestone = confirmMilestoneInTx(db, {
        projectId: wo.project_id, entityId: target.id, entityType: target.type,
        expectedFinalizationRevision: target.draftRevision,
        note: note || wo.title, confirmedBy: actor
      }, { skipAutoReleaseLog: true, keepStatus });
      resultVersion = milestone.version;
      if (milestone.reused) {
        action = 'reuse';
        actionLabel = `复用 v${resultVersion}`;
      } else {
        milestones.push({ entityId: milestone.entityId, entityType: milestone.entityType, version: milestone.version, label: milestone.label });
      }
      confirmed.add(key);
    }
    receipt.push({ entityType: target.type, entityId: target.id, action, actionLabel, resultVersion });
  }
  recordReplayDecision(db, wo, 'accept', actor, ts, [receiptNote, ...receipt.map(item => item.entityId + ' · ' + item.actionLabel)].filter(Boolean).join('\n'));
  pipeline.acceptanceReceipt = receipt;
  pipeline.scopeConfirmed = true;
  pipeline.deliveryAuthorized = true;
  pipeline.phase = 'review';
  pipeline.tasks = pipeline.tasks.map((t) => ({ ...t, status: 'completed', updatedAt: ts }));
  db
    .prepare("UPDATE work_orders SET status='accepted', pipeline_json=?, updated_at=? WHERE id=?")
    .run(JSON.stringify(pipeline), ts, wo.id);
  // v2.7.14: acceptance no longer closes open annotations behind the reviewers' backs — they stay
  // open (and in 待处理批注) unless the AI or a reviewer resolves them. See openAnnotationsBlockingAccept.
  logAudit(db, {
    projectId: wo.project_id,
    actor,
    action: 'work_order.accepted',
    entityType: 'work_order',
    entityId: wo.id,
    payload: { note, ...(scope.deliveryReport ? { deliveryKind: pipeline.deliveryKind, deliveryReport: scope.deliveryReport, revision: scope.revision } : {}), targets: scope.targets, confirmedMilestonesCount: milestones.length }
  });
  timeline(db, wo.id, actor, note || '工单交付物已验收', ts);
  notifyWorkOrder(db, {
    projectId: wo.project_id,
    type: 'work_order.accepted',
    title: `工单已验收通过：${wo.title}`,
    body: note || `本次验收定稿 ${milestones.length} 项里程碑。`,
    targetTab: 'work-orders',
    targetId: wo.id
  }, actor);
  queueTransactionalWebhook(db, 'work_order.accepted', {
    projectId: wo.project_id,
    workOrderId: wo.id,
    title: wo.title,
    actor,
    confirmedMilestonesCount: milestones.length,
  });
  return milestones;
}
