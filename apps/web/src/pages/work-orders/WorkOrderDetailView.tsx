import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Sparkles } from 'lucide-react';
import {
  isFinalWorkOrderStatus,
  isReviewableWorkOrderStatus,
  type OwnerDecision,
  type PageItem,
  type WorkOrderAction,
} from '@persim/shared';
import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { WorkOrderGovernanceStrip } from '../../components/ai-governance/WorkOrderGovernanceStrip';
import { Button } from '../../components/ui/Button';
import { LANE_META, STATUS_META, getOrderPipeline } from './constants';
import { CriterionReviewPanel } from './CriterionReviewPanel';
import { ProposalWorkspaceDialog } from './ProposalWorkspaceDialog';
import { ResearchDecision } from './ResearchDecision';
import { WorkOrderAcceptanceScope } from './WorkOrderAcceptanceScope';
import { WorkOrderAttachmentsCard } from './WorkOrderAttachmentsCard';
import { WorkOrderReport, WorkOrderScopeDialog } from './WorkOrderDelivery';
import { CaptureLessonModal } from './WorkOrderModals';
import type { StageActionType } from './WorkOrderPipelineBar';
import type { WorkOrdersController } from './useWorkOrders';
import { WorkOrderDetailHeader } from './detail/WorkOrderDetailHeader';
import { WorkOrderDeliverablesSection } from './detail/WorkOrderDeliverablesSection';
import { WorkOrderLowerTabs, type WorkOrderLowerTab } from './detail/WorkOrderLowerTabs';

/**
 * Detail view of one AI work order (3A Deliverable-First Cockpit):
 * - Unified compact sticky header with 1-line 3-stage progress bar & expandable baseline tasks.
 * - First-fold bento: Left 65% prototype deliverables stage, Right 35% scope & reference context.
 * - Lower 4-tab panel: 4D annotations summary, conversation archive, full PRD document, and process.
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
    selectedPageId,
    annotations,
    annotationsLoadedFor,
    setReworkModalOpen,
    reworkBusy,
    acceptBusy,
    statusBusy,
    deletingOrder,
    briefBusy,
    briefCopied,
    stageActionBusy,
    loadData,
    selectedOrder,
    linkedRequirement,
    openAnnotations,
    selectedOrderReqPages,
    openRescopeModal,
    handleChangeStatus,
    handleSubmitForReview,
    handleReopenWorkOrder,
    handleDeleteWorkOrder,
    handleAcceptWorkOrder,
    handleCopyAiBrief,
    handleOpenBriefPreview,
    handleRunStageAction,
  } = ws;

  const [pendingQuestions, setPendingQuestions] = useState<OwnerDecision[]>([]);
  const [decisionTick, setDecisionTick] = useState(0);
  useEffect(() => { setPendingQuestions([]); }, [selectedOrder?.id]);

  const [lessonFor, setLessonFor] = useState<string | null>(null);
  useEffect(() => { setLessonFor(null); }, [selectedOrder?.id]);

  const { config: canManageProposals } = useConfigAccess();
  const readonly = useProjectReadonly();
  const canChangeOrder = canManageProposals && !readonly;
  const [proposalsFor, setProposalsFor] = useState<string | null>(null);
  const [scopeEditorFor, setScopeEditorFor] = useState<string | null>(null);
  const [lowerTab, setLowerTab] = useState<WorkOrderLowerTab>('comments');
  const [reportFields, setReportFields] = useState<Array<{ id: string; label: string }>>([]);
  const lastOrderIdRef = useRef<string | null>(null);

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
  const flowOutputs = (selectedOrder.pipeline?.outputs ?? []).filter(output => output.type === 'requirement_flow');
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
  const isFinal = isFinalWorkOrderStatus(selectedOrder.status);
  const isReviewable = isReviewableWorkOrderStatus(selectedOrder.status);
  const scope = pipeline.scope ?? {};

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-canvas/60">
      <WorkOrderDetailHeader
        projectSlug={project.slug}
        selectedOrder={selectedOrder}
        requirements={requirements}
        allowed={allowed}
        statusMeta={st}
        laneBadge={laneBadge}
        deliveryKind={deliveryKind}
        standalone={standalone}
        isFinal={isFinal}
        isReviewable={isReviewable}
        canRescope={canRescope}
        canChangeOrder={canChangeOrder}
        canManageProposals={canManageProposals}
        autoConfirmOnAccept={autoConfirmOnAccept}
        openAnnotationsCount={openAnnotations.length}
        declaredVersion={ws.declaredVersion}
        onDeclaredVersionChange={ws.setDeclaredVersion}
        briefBusy={briefBusy}
        briefCopied={briefCopied}
        statusBusy={statusBusy}
        acceptBusy={acceptBusy}
        reworkBusy={reworkBusy}
        deletingOrder={deletingOrder}
        stageActionBusy={stageActionBusy}
        onBack={() => setActiveDetailId(null)}
        onCopyAiBrief={handleCopyAiBrief}
        onOpenBriefPreview={handleOpenBriefPreview}
        onSubmitForReview={handleSubmitForReview}
        onAcceptWorkOrder={handleAcceptWorkOrder}
        onOpenRework={() => setReworkModalOpen(true)}
        onReopenWorkOrder={handleReopenWorkOrder}
        onOpenRescope={openRescopeModal}
        onOpenLesson={() => setLessonFor(selectedOrder.id)}
        onOpenProposals={() => setProposalsFor(selectedOrder.id)}
        onChangeStatus={handleChangeStatus}
        onDeleteWorkOrder={handleDeleteWorkOrder}
        onRunStageAction={runStage}
        onOpenRequirement={onOpenRequirementWorkspace}
      />

      {canChangeOrder && lessonFor === selectedOrder.id && (
        <CaptureLessonModal
          key={`lesson-${selectedOrder.id}`}
          projectId={project.id}
          orderId={selectedOrder.id}
          orderTitle={selectedOrder.title}
          onClose={() => setLessonFor(null)}
        />
      )}
      {canManageProposals && proposalsFor === selectedOrder.id && (
        <ProposalWorkspaceDialog
          key={`proposals-${selectedOrder.id}`}
          orderId={selectedOrder.id}
          goal={selectedOrder.goal}
          returnToRequirement={Boolean(selectedOrder.requirementId && onOpenRequirementWorkspace)}
          editable={['open', 'in_progress', 'rework'].includes(selectedOrder.status)}
          onClose={() => setProposalsFor(null)}
          onEnded={() => {
            setProposalsFor(null);
            if (!pipeline.scopeConfirmed) setScopeEditorFor(selectedOrder.id);
            void loadData();
          }}
          onSigned={() => {
            setProposalsFor(null);
            void loadData();
            if (selectedOrder.requirementId) onOpenRequirementWorkspace?.(selectedOrder.requirementId);
          }}
        />
      )}
      {scopeEditorFor === selectedOrder.id && (
        <WorkOrderScopeDialog
          kind={deliveryKind}
          fixed={['quick_fix', 'project_tidy'].includes(pipeline.lane)}
          onProposals={canManageProposals && !pipeline.scopeConfirmed ? () => { setScopeEditorFor(null); setProposalsFor(selectedOrder.id); } : undefined}
          scope={scope}
          busy={stageActionBusy !== null}
          onClose={() => setScopeEditorFor(null)}
          onConfirm={changes => handleRunStageAction('confirm_scope', undefined, { scope: changes })}
        />
      )}

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[1360px] mx-auto p-4 sm:p-5 space-y-4">
          {!standalone && (
            <div className="-mx-5 -mt-2">
              <WorkOrderGovernanceStrip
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
              />
            </div>
          )}

          {pendingQuestions.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/80 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
              <span className="font-semibold">有 {pendingQuestions.length} 项待你拍板确认</span>
              <button
                type="button"
                onClick={() => setLowerTab('process')}
                className="font-semibold text-brand-ink hover:underline"
              >
                去拍板 →
              </button>
            </div>
          )}

          {selectedOrder.status === 'accepted' && deliveryKind === 'research' && pipeline.deliveryReport?.decision === 'continue' && (
            <ResearchDecision
              key={selectedOrder.id + selectedOrder.updatedAt}
              projectId={project.id}
              orderId={selectedOrder.id}
              title={selectedOrder.title}
            />
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {standalone ? (
              <WorkOrderReport
                key={selectedOrder.id + deliveryKind + (pipeline.deliveryReport?.content ?? '')}
                kind={deliveryKind}
                report={pipeline.deliveryReport}
                onEvidenceFields={setReportFields}
                editable={pipeline.scopeConfirmed && !isFinal && !isReviewable}
                busy={stageActionBusy !== null}
                onSubmit={deliveryReport => handleRunStageAction('submit_review', undefined, { deliveryReport })}
              />
            ) : (
              <WorkOrderDeliverablesSection
                projectId={project.id}
                projectSlug={project.slug}
                selectedOrder={selectedOrder}
                pipeline={pipeline}
                flowOutputs={flowOutputs}
                pages={selectedOrderReqPages}
                endpoints={endpoints}
                annotations={annotations}
                openAnnotations={openAnnotations}
                annotationsReady={annotationsReady}
                briefBusy={briefBusy}
                briefCopied={briefCopied}
                stageActionBusy={stageActionBusy}
                buildReviewPageUrl={buildReviewPageUrl}
                onJumpToAnnotations={() => setLowerTab('annotations')}
                onRunStageAction={runStage}
                onCopyAiBrief={handleCopyAiBrief}
                onOpenRequirementWorkspace={onOpenRequirementWorkspace}
              />
            )}

            <section aria-labelledby="work-order-acceptance-scope" className="lg:col-span-4 rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
              <WorkOrderAcceptanceScope
                order={selectedOrder}
                scope={scope}
                confirmed={pipeline.scopeConfirmed}
                linkedRequirement={linkedRequirement}
                requirements={requirements}
                pages={allPages}
                onOpenRequirement={onOpenRequirementWorkspace}
                pageUrl={buildReviewPageUrl}
              />
              <CriterionReviewPanel
                key={`criteria-${selectedOrder.id}`}
                orderId={selectedOrder.id}
                updatedAt={selectedOrder.updatedAt}
                reportFields={standalone ? reportFields : []}
                status={selectedOrder.status}
                version={ws.declaredVersion}
                evidence={ws.criterionEvidence}
                setEvidence={ws.setCriterionEvidence}
                refresh={ws.loadData}
              />
              <WorkOrderAttachmentsCard projectId={project.id} workOrderId={selectedOrder.id} compact />
            </section>
          </div>

          <WorkOrderLowerTabs
            ws={ws}
            selectedOrder={selectedOrder}
            linkedRequirement={linkedRequirement}
            standalone={standalone}
            isFinal={isFinal}
            lowerTab={lowerTab}
            onChangeTab={setLowerTab}
            annotationId={annotationId}
            annotationsReady={annotationsReady}
            pendingQuestions={pendingQuestions}
            decisionTick={decisionTick}
            onPendingQuestions={setPendingQuestions}
            onDecisionChange={() => {
              setDecisionTick(n => n + 1);
              void loadData();
            }}
            buildReviewPageUrl={buildReviewPageUrl}
          />
        </div>
      </div>
    </div>
  );
}
