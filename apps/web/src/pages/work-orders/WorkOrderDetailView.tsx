import { ObjectAudit } from '../system/ObjectAudit';
import { MaterialReferences } from '../materials/MaterialReferences';
import { ProposalWorkspaceDialog } from './ProposalWorkspaceDialog';
import { useConfigAccess } from '../../components/workbench-access';
import { CollaborationTimingsPanel } from './CollaborationTimingsPanel';
import { CriterionReviewPanel } from './CriterionReviewPanel';
import { OFFLINE_DECISION_HEADER } from '@persim/shared';
import { OwnerDecisionPanel, parseOwnerReceipt } from './OwnerDecisionPanel';
import type { OwnerDecision } from '@persim/shared';
import { IntakeSources } from '../../components/ProjectIntake';
import { StepExecutionPanel } from './StepDelegation';
import { ResearchDecision } from './ResearchDecision';
import { WorkOrderReplayReceipts } from './WorkOrderReplayReceipts';
import { plainTextPreview, WORK_ORDER_DELIVERY_LABELS } from '@persim/shared';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Layers,
  Lightbulb,
  Loader2,
  MessageSquare,
  Pin,
  RefreshCw,
  Scissors,
  Send,
  Sparkles,
  Trash2,
  RotateCcw,
  MoreHorizontal,
  ChevronDown,
} from 'lucide-react';
import type { PageItem, RequirementItem, WorkOrderAction } from '@persim/shared';
import { useEffect, useRef, useState } from 'react';
import { api, type WorkOrderStatus } from '../../lib/api';
import { MarkdownRenderer } from '../../review-site/MarkdownRenderer';
import {
  FINAL_WORK_ORDER_STATUSES,
  LANE_META,
  MANUAL_STATUS_OPTIONS,
  REVIEWABLE_WORK_ORDER_STATUSES,
  STATUS_META,
  formatDateTime,
  getOrderPipeline,
} from './constants';
import { WorkOrderGovernanceStrip } from '../../components/ai-governance/WorkOrderGovernanceStrip';
import { WorkOrderAnnotationsCard } from './WorkOrderAnnotationsCard';
import { WorkOrderAttachmentsCard } from './WorkOrderAttachmentsCard';
import { WorkOrderPipelineBar, type StageActionType } from './WorkOrderPipelineBar';
import { WorkOrderReport, WorkOrderScopeDialog } from './WorkOrderDelivery';
import type { WorkOrdersController } from './useWorkOrders';
import { WorkOrderFlowOutputs } from '../flows/WorkOrderFlowOutputs';
import { Button } from '../../components/ui/Button';

const COMMENT_ROLE_LABELS: Record<string, string> = {
  pm: '产品',
  ai: 'AI Agent',
  agent: 'AI Agent',
  dev: '研发',
  qa: '测试',
  client: '客户',
  customer: '客户',
  admin: '管理员',
  designer: '设计',
};

/**
 * Detail view of one AI work order (3A Deliverable-First Cockpit):
 * - Unified compact sticky header with 1-line 3-stage progress bar & expandable baseline tasks.
 * - First-fold bento: Left 65% prototype deliverables stage, Right 35% scope & reference context.
 * - Lower 3-tab panel: 4D annotations summary, conversation archive, and full PRD document.
 */
export function WorkOrderDetailView({ ws, annotationId }: { ws: WorkOrdersController; annotationId?: string }) {
  const {
    project,
    onOpenRequirementWorkspace,
    onNotify,
    requirements,
    endpoints,
    allPages,
    loading,
    setActiveDetailId,
    autoConfirmOnAccept,
    setAutoConfirmOnAccept,
    selectedPageId,
    annotations,
    loadingAnnotations,
    annotationsLoadedFor,
    activePinId,
    setActivePinId,
    convertingAnnotations,
    setAnnotations,
    prdContent,
    prdUpdatedAt,
    loadingPrd,
    setReworkModalOpen,
    reworkBusy,
    acceptBusy,
    statusBusy,
    deletingOrder,
    comments,
    loadingComments,
    commentText,
    setCommentText,
    commentAuthor,
    setCommentAuthor,
    signedInName,
    submittingComment,
    briefBusy,
    briefCopied,
    stageActionBusy,
    loadData,
    loadComments,
    loadAnnotations,
    selectedOrder,
    linkedRequirement,
    openAnnotations,
    selectedOrderReqPages,
    openRescopeModal,
    openLessonModal,
    handleChangeStatus,
    handleSubmitForReview,
    handleReopenWorkOrder,
    handleDeleteWorkOrder,
    handleAddComment,
    handleAcceptWorkOrder,
    handleCopyAiBrief,
    handleOpenBriefPreview,
    handleRunStageAction,
    handleConvertAnnotationsToWorkOrder,
  } = ws;
  const [pendingQuestions,setPendingQuestions]=useState<OwnerDecision[]>([]);
  const [questionId,setQuestionId]=useState('');
  const [decisionTick,setDecisionTick]=useState(0);
  const [scopeReply,setScopeReply]=useState<{id:string;answer:string}|null>(null);
  const [sendingAnswer,setSendingAnswer]=useState(false);
  useEffect(()=>{setScopeReply(null);setQuestionId('');setPendingQuestions([]);},[selectedOrder?.id]);
  const [moreOpen, setMoreOpen] = useState(false);
  const {config:canManageProposals}=useConfigAccess();
  const [proposalsFor,setProposalsFor]=useState<string|null>(null);
  const [scopeEditorFor, setScopeEditorFor] = useState<string | null>(null);
  const [lowerTab, setLowerTab] = useState<'annotations' | 'comments' | 'prd'>('comments');
  const [reportFields,setReportFields]=useState<Array<{id:string;label:string}>>([]);
  const lastOrderIdRef = useRef<string | null>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const annotationsReady = Boolean(selectedOrder && annotationsLoadedFor === selectedOrder.id);
  // Pick the default lower tab once this order's annotations have arrived (not before, when the
  // list is still empty and would always pick 沟通过程).
  useEffect(() => {
    const orderId = selectedOrder?.id ?? null;
    if (orderId && annotationsReady && orderId !== lastOrderIdRef.current) {
      lastOrderIdRef.current = orderId;
      setLowerTab(openAnnotations.length > 0 ? 'annotations' : 'comments');
    }
  }, [selectedOrder?.id, annotationsReady, openAnnotations.length]);

  useEffect(() => {
    if (annotationId) setLowerTab('annotations');
  }, [annotationId, annotationsReady]);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [moreOpen]);

  const buildReviewPageUrl = (page: PageItem) => {
    const params = new URLSearchParams();
    if (page.requirementId) params.set('req', page.requirementId);
    params.set('page', page.id);
    return `/preview/${encodeURIComponent(project.slug)}?${params.toString()}`;
  };

  if (!selectedOrder) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3 bg-canvas/60">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-stone-500">
            <Loader2 className="w-4 h-4 animate-spin text-brand" />
            <span>正在加载协作工单详情...</span>
          </div>
        ) : (
          <>
            <div className="w-12 h-12 rounded-2xl bg-brand-soft text-brand flex items-center justify-center">
              <Sparkles className="w-6 h-6" />
            </div>
            <div className="text-sm font-semibold text-stone-800">未找到该协作工单</div>
            <Button icon={ArrowLeft} onClick={() => setActiveDetailId(null)}>
              <span>返回协作工单列表</span>
            </Button>
          </>
        )}
      </div>
    );
  }

  const allowed: WorkOrderAction[] = selectedOrder.allowedActions ?? [];
  const st = STATUS_META[selectedOrder.status] ?? {
    label: selectedOrder.status,
    cls: 'bg-stone-100 text-stone-700',
  };
  const pipeline = getOrderPipeline(selectedOrder);
  const flowOutputs = (selectedOrder.pipeline?.outputs ?? []).filter(output=>output.type==='requirement_flow');
  const deliveryKind = pipeline.deliveryKind ?? 'product';
  const standalone = deliveryKind !== 'product';
  const runStage = (action: StageActionType, taskId?: string) => {
    if (action === 'confirm_scope' || action === 'authorize_delivery') setScopeEditorFor(selectedOrder.id);
    else void handleRunStageAction(action, taskId);
  };
  const laneKey = selectedOrder.workflowType ?? pipeline.lane ?? 'product';
  const laneBadge = LANE_META[laneKey] ?? LANE_META.product;
  const canRescope =
    selectedOrder.status === 'open' ||
    selectedOrder.status === 'in_progress' ||
    (!standalone && selectedOrder.status === 'awaiting_review');
  const isFinal = FINAL_WORK_ORDER_STATUSES.includes(selectedOrder.status);
  const isReviewable = REVIEWABLE_WORK_ORDER_STATUSES.includes(selectedOrder.status);

  const referenceRequirements: RequirementItem[] = (selectedOrder.linkedRequirementIds ?? [])
    .filter((id) => id !== selectedOrder.requirementId)
    .map((id) => requirements.find((r) => r.id === id))
    .filter((r): r is RequirementItem => Boolean(r));

  const referencePages: PageItem[] = (selectedOrder.linkedPageIds ?? [])
    .map((id) => allPages.find((p) => p.id === id))
    .filter((p): p is PageItem => Boolean(p));

  const scope = pipeline.scope ?? {};
  const hasStructuredScope = Boolean(
    scope.understanding ||
      scope.inScope ||
      scope.outOfScope ||
      (scope.deliverables && scope.deliverables.length > 0) ||
      (scope.acceptance && scope.acceptance.length > 0) ||
      (scope.openQuestions && scope.openQuestions.length > 0)
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas/60">
      {/* Unified Sticky Top Bar + Slim 1-Line Progress Strip */}
      <div className="sticky top-[52px] z-10 bg-white border-b border-stone-200/80 px-4 sm:px-6 py-2.5 shrink-0 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Back + Code Tag + Title + Status + Lane */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Button icon={ArrowLeft} className="shrink-0" onClick={() => setActiveDetailId(null)}>
              <span>返回列表</span>
            </Button>

            <div className="h-4 w-px bg-stone-200 hidden sm:block shrink-0" />

            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {selectedOrder.code && (
                <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-brand-soft text-brand-ink border border-brand-border shrink-0">
                  {selectedOrder.code}
                </span>
              )}
              <h2 className="text-sm font-bold text-stone-900 break-words leading-snug">
                {plainTextPreview(selectedOrder.title)}
              </h2>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${st.cls}`}>
                {st.label}
              </span>
              <span
                className={`text-[10px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${laneBadge.cls}`}
              >
                {standalone ? WORK_ORDER_DELIVERY_LABELS[deliveryKind] : laneBadge.label}
              </span>
            </div>
          </div>

          {/* Right: only what this status allows (from the server), the rest under 更多 */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center rounded-xl border border-brand-border bg-brand-soft overflow-hidden">
              <button
                type="button"
                disabled={briefBusy}
                onClick={() => void handleCopyAiBrief()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-soft-hover disabled:opacity-60 transition"
                title="动态组装项目规范、参考上下文、当前 PRD 与画布评论并复制到剪贴板"
              >
                {briefBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : briefCopied ? (
                  <Check className="ui-check w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{briefCopied ? '已复制' : '复制接力指令'}</span>
              </button>
              <button
                type="button"
                disabled={briefBusy}
                onClick={() => void handleOpenBriefPreview()}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[#9A3412] border-l border-brand-border hover:bg-brand-soft-hover disabled:opacity-60 transition"
                title="预览完整 AI 接力指令"
                aria-label="预览完整 AI 接力指令"
              >
                <FileText className="w-3.5 h-3.5" />
              </button>
            </div>

            {allowed.includes('submit') && <label className="text-xs text-stone-600">交付使用的简报版本
              <input className="ml-2 rounded border border-line px-2 py-1" placeholder="选填，粘贴简报 ID" value={ws.declaredVersion}
                onChange={event => ws.setDeclaredVersion(event.target.value)} />
            </label>}
            {standalone ? (allowed.includes('submit') && <Button variant="primary" type="submit" form="work-order-delivery-report" icon={Send} loading={stageActionBusy === 'submit_review'}>提交验收</Button>) : allowed.includes('submit') ? (
              <Button variant="primary" icon={Send} loading={statusBusy} disabled={statusBusy} onClick={() => void handleSubmitForReview()}>
                <span>提交验收</span>
              </Button>
            ) : selectedOrder.blockedReasons?.submit && !isFinal && !isReviewable ? (
              <Button variant="secondary" icon={Send} disabled title={selectedOrder.blockedReasons.submit}>
                <span>提交验收</span>
              </Button>
            ) : null}

            {allowed.includes('accept') && (
              <Button
                variant="success"
                icon={CheckCircle2}
                loading={acceptBusy}
                disabled={acceptBusy}
                onClick={() => void handleAcceptWorkOrder()}
                title={standalone ? '核对交付正文及证据后验收' : autoConfirmOnAccept ? '验收通过并把目标需求与原型定稿' : '仅将协作工单标记为已验收'}
              >
                <span>通过验收</span>
              </Button>
            )}

            {allowed.includes('return') && (
              <Button
                variant="warning"
                icon={RefreshCw}
                disabled={reworkBusy}
                onClick={() => setReworkModalOpen(true)}
                title={`带着 ${openAnnotations.length} 条未解决评论打回修复`}
              >
                <span>打回修复{openAnnotations.length > 0 ? ` (${openAnnotations.length})` : ''}</span>
              </Button>
            )}

            {allowed.includes('reopen') && (
              <Button icon={RotateCcw} loading={statusBusy} disabled={statusBusy} onClick={() => void handleReopenWorkOrder()}>
                <span>重新打开</span>
              </Button>
            )}

            <div ref={moreRef} className="relative">
              <Button aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)} title="更多操作">
                <MoreHorizontal className="w-3.5 h-3.5 text-stone-600" />
                <span className="hidden md:inline">更多</span>
                <ChevronDown className="w-3 h-3 text-stone-400" />
              </Button>
              {moreOpen && (
                <div className="ui-pop origin-top-right absolute right-0 mt-1.5 w-56 rounded-xl border border-stone-200 bg-white py-1.5 shadow-lg z-30">
                  {selectedOrder.requirementId && (
                    <a
                      href={`/preview/${encodeURIComponent(project.slug)}?req=${encodeURIComponent(selectedOrder.requirementId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMoreOpen(false)}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-brand shrink-0" />
                      实时预览本需求
                    </a>
                  )}
                  {canRescope && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        void openRescopeModal();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <Scissors className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      范围调整
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      openLessonModal();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                  >
                    <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    沉淀经验到方法库
                  </button>
                  {!isFinal && (
                    <label className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs text-stone-700">
                      <span>手动改状态</span>
                      <select
                        value={selectedOrder.status}
                        disabled={statusBusy}
                        onChange={(e) => {
                          setMoreOpen(false);
                          void handleChangeStatus(e.target.value as WorkOrderStatus);
                        }}
                        aria-label="手动流转协作工单状态"
                        className="rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-xs font-medium text-stone-700 focus:border-brand focus:outline-none"
                      >
                        {!MANUAL_STATUS_OPTIONS.some((opt) => opt.value === selectedOrder.status) && (
                          <option value={selectedOrder.status}>{st.label}</option>
                        )}
                        {MANUAL_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    disabled={deletingOrder}
                    onClick={() => {
                      setMoreOpen(false);
                      void handleDeleteWorkOrder();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    删除此协作工单
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Slim 1-Line Workflow Progress & Expandable Baseline Tasks */}
        <WorkOrderPipelineBar
          order={selectedOrder}
          requirements={requirements}
          stageActionBusy={stageActionBusy}
          onRunStageAction={runStage}
          compact
          onOpenRequirement={onOpenRequirementWorkspace}
        />
      </div>

      <OwnerDecisionPanel key={selectedOrder.id + ':' + decisionTick} orderId={selectedOrder.id}
        onPending={setPendingQuestions} onChange={()=>void loadData()}/>
      <MaterialReferences key={'material-references-' + selectedOrder.id} projectId={project.id} type="work_order" id={selectedOrder.id}/>
      <ObjectAudit projectId={project.id} entityType="work_order" entityId={selectedOrder.id}/>
      <IntakeSources projectId={project.id} kind="work_order" target={selectedOrder.id}/>
      <CollaborationTimingsPanel key={'timing-'+selectedOrder.id} orderId={selectedOrder.id} updatedAt={selectedOrder.updatedAt}/>
      <StepExecutionPanel key={selectedOrder.id} order={selectedOrder} projectSlug={project.slug} refresh={()=>void loadData()}/>
      {/* Multi-Model Collaboration Governance Strip */}
      {!standalone && <WorkOrderGovernanceStrip
        projectId={project.id}
        workOrderId={selectedOrder.id}
        orderStatus={selectedOrder.status}
        reworkCount={selectedOrder.reworkCount}
        requirementId={selectedOrder.requirementId}
        selectedPageId={selectedPageId}
        orderTitle={selectedOrder.title}
        orderGoal={selectedOrder.goal}
        onRefreshWorkOrder={() => void loadData()}
        onRefreshPageDraft={() => {
          if (selectedPageId) void loadData();
        }}
        onNotify={onNotify}
      />}

      {selectedOrder.status === 'accepted' && deliveryKind === 'research' && pipeline.deliveryReport?.decision === 'continue' &&
        <ResearchDecision key={selectedOrder.id + selectedOrder.updatedAt} projectId={project.id} orderId={selectedOrder.id} title={selectedOrder.title} />}
      {canManageProposals && <div className="px-4"><Button size="xs" onClick={()=>setProposalsFor(selectedOrder.id)}>需求确认竞稿记录</Button></div>}
      {canManageProposals && proposalsFor===selectedOrder.id && <ProposalWorkspaceDialog key={'proposals-' + selectedOrder.id} orderId={selectedOrder.id}
        goal={selectedOrder.goal} returnToRequirement={Boolean(selectedOrder.requirementId && onOpenRequirementWorkspace)} editable={['open', 'in_progress', 'rework'].includes(selectedOrder.status)} onClose={()=>setProposalsFor(null)}
        onEnded={() => {
          setProposalsFor(null);
          if (!pipeline.scopeConfirmed) setScopeEditorFor(selectedOrder.id);
          void loadData();
        }}
        onSigned={()=>{setProposalsFor(null);void loadData();if(selectedOrder.requirementId) onOpenRequirementWorkspace?.(selectedOrder.requirementId);}}/>}
      {scopeEditorFor === selectedOrder.id && <WorkOrderScopeDialog kind={deliveryKind} fixed={['quick_fix', 'project_tidy'].includes(pipeline.lane)}
        onProposals={canManageProposals && !pipeline.scopeConfirmed ? ()=>{setScopeEditorFor(null);setProposalsFor(selectedOrder.id);} : undefined}
        scope={scope} busy={stageActionBusy !== null} onClose={() => setScopeEditorFor(null)}
        onConfirm={changes => handleRunStageAction('confirm_scope', undefined, { scope: changes })} />}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[1360px] mx-auto p-4 sm:p-5 space-y-4">
          {/* First-Fold Bento: Left 65% Deliverables Stage + Right 35% Scope Reference */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {standalone ? <WorkOrderReport key={selectedOrder.id + deliveryKind + (pipeline.deliveryReport?.content ?? '')}
              kind={deliveryKind} report={pipeline.deliveryReport} onEvidenceFields={setReportFields} editable={pipeline.scopeConfirmed && !isFinal && !isReviewable}
              busy={stageActionBusy !== null} onSubmit={deliveryReport => handleRunStageAction('submit_review', undefined, { deliveryReport })} /> : <div className="lg:col-span-8 rounded-2xl border border-stone-200 bg-white p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-brand" />
                    <span>{flowOutputs.length ? '原型与画板产物' : '原型页面产物'}</span>
                  </h3>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-600">
                    {selectedOrderReqPages.length} 页{flowOutputs.length ? ' · '+flowOutputs.length+' 个画板' : ''}
                  </span>
                  {openAnnotations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setLowerTab('annotations')}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 hover:bg-rose-100 transition"
                    >
                      <Pin className="w-3 h-3" />
                      <span>{openAnnotations.length} 条待修打点</span>
                    </button>
                  )}
                </div>

                {selectedOrder.requirementId && (
                  <a
                    href={`/preview/${encodeURIComponent(project.slug)}?req=${encodeURIComponent(selectedOrder.requirementId)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-ink hover:underline"
                  >
                    <span>实时预览整套需求</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <WorkOrderFlowOutputs key={selectedOrder.id} projectId={project.id} outputs={flowOutputs} onOpen={onOpenRequirementWorkspace}/>
              {selectedOrderReqPages.length === 0 && flowOutputs.length ? null : selectedOrderReqPages.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 bg-canvas/60 py-10 px-4 text-center space-y-2">
                  <Layers className="w-7 h-7 text-stone-300 mx-auto" />
                  <div className="text-xs font-semibold text-stone-700">当前尚未生成原型页面</div>
                  <p className="text-[11px] text-stone-500 max-w-md mx-auto leading-relaxed">
                    先核对右侧目标与需求范围；确认后复制顶部「接力指令」发给 AI Agent，生成的页面产物与 PRD 将自动归档到此处。
                  </p>
                  <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                    {pipeline.phase === 'discovery' && !pipeline.scopeConfirmed && (
                      <Button
                        variant="primary"
                        size="xs"
                        icon={Check}
                        loading={stageActionBusy === 'confirm_scope'}
                        disabled={stageActionBusy !== null}
                        onClick={() => runStage('confirm_scope')}
                      >
                        <span>确认范围并进入制作</span>
                      </Button>
                    )}
                    <button
                      type="button"
                      disabled={briefBusy}
                      onClick={() => void handleCopyAiBrief()}
                      className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-white hover:bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand-ink transition"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{briefCopied ? '已复制接力指令' : '复制接力指令'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {selectedOrderReqPages.map((pg) => {
                    const pgEp = pg.endpointId
                      ? endpoints.find((ep) => ep.id === pg.endpointId)
                      : null;
                    const pageOpenAnns = openAnnotations.filter((a) => a.pageId === pg.id).length;
                    const pageAnyAnns = annotations.some((a) => a.pageId === pg.id);
                    return (
                      <div
                        key={pg.id}
                        className="rounded-xl border border-stone-200/90 bg-canvas/55 p-3.5 flex flex-col justify-between gap-2.5 hover:border-brand/55 hover:bg-white transition"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-mono font-semibold text-brand">
                              {pg.code}
                            </span>
                            <div className="flex items-center gap-1">
                              {pageOpenAnns > 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                                  <Pin className="w-2.5 h-2.5" />
                                  {pageOpenAnns}
                                </span>
                              ) : !annotationsReady ? (
                                <span className="text-[10px] text-stone-400 font-medium">打点加载中</span>
                              ) : (
                                <span className="text-[10px] text-emerald-600 font-medium">
                                  {pageAnyAnns ? '✓ 打点已处理' : '✓ 无打点'}
                                </span>
                              )}
                              {pgEp && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-200/60 text-stone-600">
                                  {pgEp.name}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-xs font-bold text-stone-900 leading-snug break-words">
                            {pg.title}
                          </div>
                          <div className="text-[10.5px] text-stone-400">
                            {pg.confirmedVersion > 0 ? `已定稿 v${pg.confirmedVersion}` : '草稿'} ·{' '}
                            {pg.entries && pg.entries.length > 1
                              ? `${pg.entries.length} 个子屏`
                              : '单屏'}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 pt-2 border-t border-stone-200/70">
                          <a
                            href={buildReviewPageUrl(pg)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-brand-ink hover:bg-brand-deep text-white px-2.5 py-1.5 text-[11px] font-semibold transition"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>打开原型去打点</span>
                          </a>
                          {onOpenRequirementWorkspace && (
                            <button
                              type="button"
                              onClick={() => onOpenRequirementWorkspace(pg.requirementId, pg.id)}
                              className="rounded-lg border border-stone-200 bg-white hover:bg-stone-50 px-2.5 py-1.5 text-[11px] font-medium text-stone-600 transition"
                              title="在需求工作区查看"
                            >
                              在需求工作区查看
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>}

            {/* Right 4 cols: Scope & Context Reference Card */}
            <div className="lg:col-span-4 rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-stone-900">验收对照 · 需求目标与范围</h3>
                {/* 已定界 only once the scope is confirmed; written-but-unconfirmed scope is 待确认. */}
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                    pipeline.scopeConfirmed
                      ? 'bg-emerald-50 text-emerald-700'
                      : hasStructuredScope
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-stone-100 text-stone-500'
                  }`}
                >
                  {pipeline.scopeConfirmed ? '已定界' : hasStructuredScope ? '待确认' : '待梳理'}
                </span>
              </div>

              {linkedRequirement && (
                <button
                  type="button"
                  onClick={() => onOpenRequirementWorkspace?.(linkedRequirement.id)}
                  className="w-full text-left inline-flex items-center gap-1.5 rounded-lg border border-brand-border bg-brand-soft/70 px-2.5 py-1.5 text-xs text-brand-ink font-semibold hover:bg-brand-soft-hover transition"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {linkedRequirement.code} · {linkedRequirement.title}
                  </span>
                </button>
              )}

              {(() => {
                // v2.13.4: show what the person wrote; the rules the system appends for the Agent fold away.
                const full = selectedOrder.goal || selectedOrder.brief || selectedOrder.description || '暂无目标描述';
                const cut = full.search(/\n\s*\n【(?:Agent 执行纪律|已上传参考资料|本次重点要求)/);
                const own = cut > 0 ? full.slice(0, cut).trim() : full;
                const extra = cut > 0 ? full.slice(cut).trim() : '';
                return (
                  <div className="space-y-1.5">
                    <p className="text-xs text-stone-700 leading-relaxed whitespace-pre-wrap rounded-xl bg-canvas/70 border border-stone-100 p-3">
                      {own}
                    </p>
                    {extra && (
                      <details className="group rounded-xl border border-stone-100 bg-white px-3 py-1.5 text-[11px] text-stone-500">
                        <summary className="cursor-pointer select-none font-medium text-stone-500 hover:text-stone-700">
                          给 Agent 的执行要求（系统自动附带）
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap leading-relaxed">{extra}</p>
                      </details>
                    )}
                  </div>
                );
              })()}

              {hasStructuredScope && (
                <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3 space-y-1.5 text-[11.5px]">
                  {scope.understanding && (
                    <div>
                      <span className="font-semibold text-stone-700">核心理解：</span>
                      <span className="text-stone-700">{scope.understanding}</span>
                    </div>
                  )}
                  {scope.inScope && (
                    <div>
                      <span className="font-semibold text-emerald-800">本期范围：</span>
                      <span className="text-stone-700">{scope.inScope}</span>
                    </div>
                  )}
                  {scope.outOfScope && (
                    <div>
                      <span className="font-semibold text-stone-500">暂不做：</span>
                      <span className="text-stone-600">{scope.outOfScope}</span>
                    </div>
                  )}
                  {scope.deliverables && scope.deliverables.length > 0 && (
                    <div>
                      <span className="font-semibold text-stone-700">计划产出：</span>
                      <span className="text-stone-700">{scope.deliverables.join('、')}</span>
                    </div>
                  )}
                  {scope.acceptance && scope.acceptance.length > 0 && <div>
                    <span className="font-semibold text-stone-600">验收条件</span>
                    <ul className="list-inside list-disc">{scope.acceptance.map((item, i) => <li key={i}>{item}</li>)}</ul>
                  </div>}
                  {scope.openQuestions && scope.openQuestions.length > 0 && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 space-y-1 mt-1">
                      <div className="font-semibold text-amber-900 text-[11px]">待确认问题：</div>
                      <ul className="list-disc pl-4 text-amber-800 space-y-0.5 text-[11px]">
                        {scope.openQuestions.map((q, i) => (
                          <li key={i}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {(referenceRequirements.length > 0 || referencePages.length > 0) && (
                <div className="pt-2 border-t border-stone-100 space-y-1.5">
                  <div className="text-[11px] font-semibold text-stone-500">只读参考上下文</div>
                  <div className="flex flex-wrap gap-1.5">
                    {referenceRequirements.map((refReq) => (
                      <button
                        key={refReq.id}
                        type="button"
                        onClick={() => onOpenRequirementWorkspace?.(refReq.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 px-2 py-1 text-[11px] text-stone-600 transition"
                        title="只读参考需求（用于对齐业务与复用）"
                      >
                        <BookOpen className="w-3 h-3 text-stone-400" />
                        <span>
                          {refReq.code} · {refReq.title}
                        </span>
                      </button>
                    ))}
                    {referencePages.map((refPg) => (
                      <a
                        key={refPg.id}
                        href={buildReviewPageUrl(refPg)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50/70 hover:bg-sky-100 px-2 py-1 text-[11px] text-sky-700 transition"
                        title="在新标签页查看参考原型页"
                      >
                        <Layers className="w-3 h-3" />
                        <span>
                          {refPg.code} · {refPg.title}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <CriterionReviewPanel key={'criteria-'+selectedOrder.id} orderId={selectedOrder.id} updatedAt={selectedOrder.updatedAt}
                reportFields={standalone ? reportFields : []} status={selectedOrder.status} version={ws.declaredVersion} evidence={ws.criterionEvidence} setEvidence={ws.setCriterionEvidence} refresh={ws.loadData} />
              <WorkOrderReplayReceipts key={selectedOrder.id} projectId={project.id} orderId={selectedOrder.id} updatedAt={selectedOrder.updatedAt} />
              <WorkOrderAttachmentsCard
                projectId={project.id}
                workOrderId={selectedOrder.id}
                compact
              />
            </div>
          </div>

          {/* Lower Unified 3-Tab Panel: Annotations / Comments / Full PRD */}
          <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
            <div className="px-4 py-2 border-b border-stone-100 bg-canvas/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setLowerTab('annotations')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                    lowerTab === 'annotations'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900'
                  }`}
                >
                  <Pin className="w-3.5 h-3.5" />
                  <span>打点评论汇总</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      lowerTab === 'annotations'
                        ? 'bg-white/20 text-white'
                        : openAnnotations.length > 0
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-stone-200/70 text-stone-600'
                    }`}
                  >
                    {openAnnotations.length > 0 ? `${openAnnotations.length} 待修` : annotations.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setLowerTab('comments')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                    lowerTab === 'comments'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>沟通过程留档</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      lowerTab === 'comments'
                        ? 'bg-white/20 text-white'
                        : 'bg-stone-200/70 text-stone-600'
                    }`}
                  >
                    {comments.length}
                  </span>
                </button>

                {!standalone && <button
                  type="button"
                  onClick={() => setLowerTab('prd')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                    lowerTab === 'prd'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>完整 PRD 文档</span>
                  {prdContent.trim() && (
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                        lowerTab === 'prd'
                          ? 'bg-white/20 text-white'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      已同步
                    </span>
                  )}
                </button>}
              </div>

              {!standalone && selectedOrder.status !== 'accepted' && (
                <label className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-500 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoConfirmOnAccept}
                    onChange={(e) => setAutoConfirmOnAccept(e.target.checked)}
                    className="rounded border-stone-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>验收时自动定稿目标需求交付物</span>
                </label>
              )}
            </div>

            {lowerTab === 'annotations' && (
              <div className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-stone-600">
                    待修复 {openAnnotations.length} 条 · 共 {annotations.length} 条画布打点评论
                  </div>
                  {openAnnotations.length > 0 && !isFinal && (
                    <Button
                      variant="warning"
                      icon={RefreshCw}
                      onClick={() => setReworkModalOpen(true)}
                    >
                      <span>带这 {openAnnotations.length} 条评论打回修复</span>
                    </Button>
                  )}
                </div>
                {annotationId && !loadingAnnotations && !annotations.some(a=>a.id===annotationId && a.workOrderId===selectedOrder.id) && (
                  <p role="status">此工单中未找到可见的目标批注。</p>
                )}
                <WorkOrderAnnotationsCard
                  focusId={annotationsReady && annotations.some(a=>a.id===annotationId && a.workOrderId===selectedOrder.id) ? annotationId : undefined}
                  signedInName={signedInName}
                  annotations={annotations}
                  openCount={openAnnotations.length}
                  allPages={selectedOrderReqPages}
                  selectedPageId={selectedOrderReqPages[0]?.id ?? ''}
                  activePinId={activePinId}
                  loading={loadingAnnotations}
                  converting={convertingAnnotations}
                  onSelectPin={setActivePinId}
                  onSelectPage={(pid) => {
                    const targetPg = allPages.find((p) => p.id === pid);
                    if (targetPg) {
                      window.open(buildReviewPageUrl(targetPg), '_blank', 'noopener,noreferrer');
                    }
                  }}
                  onRefresh={() => void loadAnnotations()}
                  onConvertToWorkOrder={() => void handleConvertAnnotationsToWorkOrder()}
                  onAnnotationsChange={setAnnotations}
                  onNotify={onNotify}
                />
              </div>
            )}

            {lowerTab === 'comments' && (
              <div className="p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-600">
                    每一轮追问、定义确认与 Agent 回执均留档在此
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadComments()}
                    className="text-xs text-stone-500 hover:text-stone-800 inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingComments ? 'animate-spin' : ''}`} />
                    <span>刷新</span>
                  </button>
                </div>

                {loadingComments ? (
                  <div className="py-8 text-center text-xs text-stone-400">加载沟通记录...</div>
                ) : comments.length === 0 ? (
                  <div className="py-8 rounded-xl border border-dashed border-stone-200 text-center space-y-1.5">
                    <div className="text-xs font-semibold text-stone-600">暂无沟通留档</div>
                    <p className="text-[11px] text-stone-400">
                      复制顶部「接力指令」发给 Agent 后，每一轮追问、定义确认与交付回执都会自动留档在此；你也可以在下方直接补充说明。
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {comments.map((c) => {
                      const isAi = ['ai', 'agent'].includes((c.authorRole || '').toLowerCase());
                      return (
                        <div
                          key={c.id}
                          className={`rounded-xl border px-4 py-3 space-y-1.5 ${
                            isAi
                              ? 'border-brand-border/80 bg-brand-soft/35'
                              : 'border-stone-200/80 bg-canvas/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold text-stone-800 truncate">
                                {c.authorName || (isAi ? 'AI Agent' : '产品经理')}
                              </span>
                              {c.authorRole && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                                    isAi
                                      ? 'bg-brand/10 text-brand-ink'
                                      : 'bg-stone-200/70 text-stone-600'
                                  }`}
                                >
                                  {COMMENT_ROLE_LABELS[c.authorRole.toLowerCase()] ?? c.authorRole}
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-stone-400 shrink-0">
                              {formatDateTime(c.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-stone-700 leading-relaxed whitespace-pre-wrap">
                            {c.content}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {scopeReply && <div role="dialog" aria-label="确认验收条件答复" className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
                  <div className="max-h-full overflow-auto rounded-xl bg-white p-5">
                    <Button onClick={()=>setScopeReply(null)}>返回讨论</Button>
                    <OwnerDecisionPanel orderId={selectedOrder.id} questionId={scopeReply.id} initialAnswer={scopeReply.answer}
                      onChange={()=>{setScopeReply(null);setCommentText('');setQuestionId('');setDecisionTick(n=>n+1);void loadData();}}/>
                  </div></div>}
                <form
                  onSubmit={async event=>{
                    if(commentText.trim().split(/\s/u,1)[0]===OFFLINE_DECISION_HEADER) {
                      event.preventDefault();
                      if(questionId){onNotify('离线回执自带问题，请先切回普通讨论','error');return;}
                      setSendingAnswer(true);
                      try {
                        const receipt=JSON.parse(commentText.trim().slice(OFFLINE_DECISION_HEADER.length));
                        const result=await api.decide(selectedOrder.id,{...receipt,action:'offline_receipt'});
                        setCommentText('');setDecisionTick(n=>n+1);void loadData();
                        if(result.needsSignature)setScopeReply({id:result.id,answer:receipt.ownerReply});
                        onNotify(result.needsSignature?'已登记离线提议，请核对验收条件':'已归档离线问答','success');
                      } catch(error){onNotify((error as Error).message,'error');} finally{setSendingAnswer(false);}
                      return;
                    }
                    const pasted=parseOwnerReceipt(commentText);
                    if(!questionId && !pasted && !/^拍板\s/u.test(commentText.trim())) return handleAddComment(event);
                    event.preventDefault();
                    const id=pasted?.decisionId || questionId;
                    if(!id || (pasted && questionId && pasted.decisionId!==questionId)) {onNotify('回执的问题 ID 与所选问题不一致','error');return;}
                    const answer=pasted?.answer ?? commentText.trim();
                    if(!answer || answer==='（填写负责人原话）') {onNotify('请填写实际答复','error');return;}
                    if(pendingQuestions.some(q=>q.id===id && q.scopeQuestion)){setScopeReply({id,answer});return;}
                    setSendingAnswer(true);
                    try {
                      await api.decide(selectedOrder.id,{action:'answer',decisionId:id,answer});
                      setCommentText('');setQuestionId('');setDecisionTick(n=>n+1);void loadData();onNotify('答复已记录','success');
                    } catch(error){onNotify((error as Error).message,'error');} finally{setSendingAnswer(false);}
                  }}
                  className="pt-3 border-t border-stone-100 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    {signedInName ? (
                      <span className="text-xs font-semibold text-stone-700">以「{signedInName}」发表</span>
                    ) : (
                      <input
                        type="text"
                        value={commentAuthor}
                        onChange={(e) => setCommentAuthor(e.target.value)}
                        placeholder="署名"
                        className="w-36 rounded-xl border border-stone-200 bg-canvas/60 px-3 py-1.5 text-xs text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
                      />
                    )}
                    <span className="text-[11px] text-stone-400">
                      记录需求细节答复、修改补充或验收结论
                    </span>
                  </div>
                  {pendingQuestions.length>0 && <label className="text-xs">讨论或答复
                    <select className="ml-2 rounded border border-line px-2 py-1" value={questionId} onChange={e=>setQuestionId(e.target.value)}>
                      <option value="">普通讨论／粘贴带问题 ID 的回执</option>
                      {pendingQuestions.map(q=><option value={q.id} key={q.id}>{q.question}</option>)}
                    </select></label>}
                  <textarea
                    rows={3}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && commentText.trim() && !submittingComment) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    placeholder="输入沟通补充说明、需求答复或修改意见...（⌘+Enter / Ctrl+Enter 快捷提交）"
                    className="w-full rounded-xl border border-stone-200 bg-canvas/60 px-3.5 py-2.5 text-xs text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      type="submit"
                      icon={Send}
                      loading={submittingComment || sendingAnswer}
                      disabled={submittingComment || sendingAnswer || !commentText.trim()}
                    >
                      <span>{questionId || parseOwnerReceipt(commentText)?'提交此问题的答复':'提交沟通留档'}</span>
                    </Button>
                  </div>
                </form>
              </div>
            )}

            {!standalone && lowerTab === 'prd' && (
              <div>
                <div className="px-5 py-3 border-b border-stone-100 bg-canvas/40 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {linkedRequirement?.code && (
                      <span className="text-xs font-mono font-semibold text-stone-500 shrink-0">
                        {linkedRequirement.code}
                      </span>
                    )}
                    <h3 className="text-sm font-bold text-stone-900 truncate">
                      {linkedRequirement ? `${linkedRequirement.title} · PRD 文档` : 'PRD 文档产物'}
                    </h3>
                    {prdUpdatedAt && (
                      <span className="text-[11px] text-stone-400 hidden sm:inline">
                        · 更新于 {formatDateTime(prdUpdatedAt)}
                      </span>
                    )}
                  </div>
                  {selectedOrder.requirementId && onOpenRequirementWorkspace && (
                    <Button
                      onClick={() => onOpenRequirementWorkspace(selectedOrder.requirementId!)}
                    >
                      <ExternalLink className="w-3 h-3 text-brand" />
                      <span>在需求工作区编辑 PRD</span>
                    </Button>
                  )}
                </div>

                <div className="p-5 sm:p-6">
                  {!selectedOrder.requirementId ? (
                    <div className="py-8 text-center text-xs text-stone-400">
                      当前协作工单尚未绑定目标需求，待 Agent 梳理创建需求后展示 PRD。
                    </div>
                  ) : loadingPrd ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-stone-400">
                      <Loader2 className="w-4 h-4 animate-spin text-brand" />
                      <span>加载需求 PRD 文档...</span>
                    </div>
                  ) : prdContent.trim() ? (
                    <MarkdownRenderer
                      content={prdContent}
                      brandColor={project.brandColor || '#D95D39'}
                    />
                  ) : (
                    <div className="py-8 text-center space-y-1.5">
                      <div className="text-xs font-semibold text-stone-600">暂无 PRD 正文内容</div>
                      <p className="text-[11px] text-stone-400">
                        等待 AI Agent 确认定义并同步写入，或前往需求工作区编写。
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
