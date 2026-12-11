import { ExternalLink, FileText, Loader2, MessageSquare, Pin, RefreshCw, Sparkles } from 'lucide-react';
import type { OwnerDecision, PageItem, RequirementItem } from '@persim/shared';
import type { WorkOrderItem } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { MarkdownRenderer } from '../../../components/MarkdownRenderer';
import { IntakeSources } from '../../../components/ProjectIntake';
import { formatTimestamp } from '../../../lib/format';
import { MaterialReferences } from '../../materials/MaterialReferences';
import { ObjectAudit } from '../../system/ObjectAudit';
import { CollaborationTimingsPanel } from '../CollaborationTimingsPanel';
import { OwnerDecisionPanel } from '../OwnerDecisionPanel';
import { StepExecutionPanel } from '../StepDelegation';
import { WorkOrderAnnotationsCard } from '../WorkOrderAnnotationsCard';
import { WorkOrderConversation } from '../WorkOrderConversation';
import { WorkOrderReplayReceipts } from '../WorkOrderReplayReceipts';
import type { WorkOrdersController } from '../useWorkOrders';

export type WorkOrderLowerTab = 'annotations' | 'comments' | 'prd' | 'process';

interface WorkOrderLowerTabsProps {
  ws: WorkOrdersController;
  selectedOrder: WorkOrderItem;
  linkedRequirement: RequirementItem | null;
  standalone: boolean;
  isFinal: boolean;
  lowerTab: WorkOrderLowerTab;
  onChangeTab: (tab: WorkOrderLowerTab) => void;
  annotationId?: string;
  annotationsReady: boolean;
  pendingQuestions: OwnerDecision[];
  decisionTick: number;
  onPendingQuestions: (questions: OwnerDecision[]) => void;
  onDecisionChange: () => void;
  buildReviewPageUrl: (page: PageItem) => string;
}

export function WorkOrderLowerTabs({
  ws,
  selectedOrder,
  linkedRequirement,
  standalone,
  isFinal,
  lowerTab,
  onChangeTab,
  annotationId,
  annotationsReady,
  pendingQuestions,
  decisionTick,
  onPendingQuestions,
  onDecisionChange,
  buildReviewPageUrl,
}: WorkOrderLowerTabsProps) {
  const {
    project,
    onOpenRequirementWorkspace,
    onNotify,
    allPages,
    autoConfirmOnAccept,
    setAutoConfirmOnAccept,
    annotations,
    loadingAnnotations,
    activePinId,
    setActivePinId,
    convertingAnnotations,
    setAnnotations,
    prdContent,
    prdUpdatedAt,
    loadingPrd,
    setReworkModalOpen,
    comments,
    signedInName,
    loadData,
    loadAnnotations,
    openAnnotations,
    selectedOrderReqPages,
    handleConvertAnnotationsToWorkOrder,
  } = ws;

  return (
    <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden">
      <div className="px-4 py-2 border-b border-stone-100 bg-canvas/70 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => onChangeTab('annotations')}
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
            onClick={() => onChangeTab('comments')}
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

          {!standalone && (
            <button
              type="button"
              onClick={() => onChangeTab('prd')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
                lowerTab === 'prd'
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PRD 文档</span>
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
            </button>
          )}

          <button
            type="button"
            onClick={() => onChangeTab('process')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition ${
              lowerTab === 'process'
                ? 'bg-stone-900 text-white'
                : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>步骤与过程</span>
            {pendingQuestions.length > 0 && (
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  lowerTab === 'process'
                    ? 'bg-white/20 text-white'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {pendingQuestions.length} 待拍板
              </span>
            )}
          </button>
        </div>

        {!standalone && selectedOrder.status !== 'accepted' && (
          <label className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-500 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoConfirmOnAccept}
              onChange={e => setAutoConfirmOnAccept(e.target.checked)}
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
              <Button variant="warning" icon={RefreshCw} onClick={() => setReworkModalOpen(true)}>
                <span>带这 {openAnnotations.length} 条评论打回修复</span>
              </Button>
            )}
          </div>
          {annotationId && !loadingAnnotations && !annotations.some(a => a.id === annotationId && a.workOrderId === selectedOrder.id) && (
            <p role="status">此工单中未找到可见的目标批注。</p>
          )}
          <WorkOrderAnnotationsCard
            focusId={annotationsReady && annotations.some(a => a.id === annotationId && a.workOrderId === selectedOrder.id) ? annotationId : undefined}
            signedInName={signedInName}
            annotations={annotations}
            openCount={openAnnotations.length}
            allPages={selectedOrderReqPages}
            selectedPageId={selectedOrderReqPages[0]?.id ?? ''}
            activePinId={activePinId}
            loading={loadingAnnotations}
            converting={convertingAnnotations}
            onSelectPin={setActivePinId}
            onSelectPage={pid => {
              const targetPg = allPages.find(p => p.id === pid);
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

      <WorkOrderConversation
        key={selectedOrder.id}
        orderId={selectedOrder.id}
        active={lowerTab === 'comments'}
        conversation={ws}
        pendingQuestions={pendingQuestions}
        onDecisionChange={onDecisionChange}
      />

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
                  · 更新于 {formatTimestamp(prdUpdatedAt)}
                </span>
              )}
            </div>
            {selectedOrder.requirementId && onOpenRequirementWorkspace && (
              <Button onClick={() => onOpenRequirementWorkspace(selectedOrder.requirementId!)}>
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
              <MarkdownRenderer content={prdContent} brandColor={project.brandColor || '#D95D39'} />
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

      <div className={lowerTab === 'process' ? 'p-4 sm:p-5 space-y-3' : 'hidden'}>
        <OwnerDecisionPanel
          key={`${selectedOrder.id}:${decisionTick}`}
          orderId={selectedOrder.id}
          onPending={onPendingQuestions}
          onChange={() => void loadData()}
        />
        <StepExecutionPanel
          key={selectedOrder.id}
          order={selectedOrder}
          projectSlug={project.slug}
          refresh={() => void loadData()}
        />
        <CollaborationTimingsPanel
          key={`timing-${selectedOrder.id}`}
          orderId={selectedOrder.id}
          updatedAt={selectedOrder.updatedAt}
        />
        <MaterialReferences
          key={`material-references-${selectedOrder.id}`}
          projectId={project.id}
          type="work_order"
          id={selectedOrder.id}
        />
        <IntakeSources projectId={project.id} kind="work_order" target={selectedOrder.id} />
        <WorkOrderReplayReceipts
          key={`replays-${selectedOrder.id}`}
          projectId={project.id}
          orderId={selectedOrder.id}
          updatedAt={selectedOrder.updatedAt}
        />
        <div className="pt-1 flex items-center justify-end">
          <ObjectAudit projectId={project.id} entityType="work_order" entityId={selectedOrder.id} />
        </div>
      </div>
    </div>
  );
}
