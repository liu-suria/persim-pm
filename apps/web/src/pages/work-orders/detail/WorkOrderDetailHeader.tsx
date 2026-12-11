import { useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  FileText,
  Lightbulb,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Scissors,
  Send,
  Trash2,
} from 'lucide-react';
import {
  plainTextPreview,
  WORK_ORDER_DELIVERY_LABELS,
  type RequirementItem,
  type WorkOrderAction,
  type WorkOrderDeliveryKind,
  type WorkOrderStatusKey,
} from '@persim/shared';
import type { WorkOrderItem } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { useDismiss } from '../../../hooks/useDismiss';
import { MANUAL_STATUS_OPTIONS } from '../constants';
import { WorkOrderPipelineBar, type StageActionType } from '../WorkOrderPipelineBar';

interface WorkOrderDetailHeaderProps {
  projectSlug: string;
  selectedOrder: WorkOrderItem;
  requirements: RequirementItem[];
  allowed: WorkOrderAction[];
  statusMeta: { label: string; cls: string };
  laneBadge: { label: string; cls: string };
  deliveryKind: WorkOrderDeliveryKind;
  standalone: boolean;
  isFinal: boolean;
  isReviewable: boolean;
  canRescope: boolean;
  canChangeOrder: boolean;
  canManageProposals: boolean;
  autoConfirmOnAccept: boolean;
  openAnnotationsCount: number;
  declaredVersion: string;
  onDeclaredVersionChange: (value: string) => void;
  briefBusy: boolean;
  briefCopied: boolean;
  statusBusy: boolean;
  acceptBusy: boolean;
  reworkBusy: boolean;
  deletingOrder: boolean;
  stageActionBusy: string | null;
  onBack: () => void;
  onCopyAiBrief: () => Promise<void>;
  onOpenBriefPreview: () => Promise<void>;
  onSubmitForReview: () => Promise<void>;
  onAcceptWorkOrder: () => Promise<void>;
  onOpenRework: () => void;
  onReopenWorkOrder: () => Promise<void>;
  onOpenRescope: () => Promise<void>;
  onOpenLesson: () => void;
  onOpenProposals: () => void;
  onChangeStatus: (status: WorkOrderStatusKey) => Promise<void>;
  onDeleteWorkOrder: () => Promise<void>;
  onRunStageAction: (action: StageActionType, taskId?: string) => void;
  onOpenRequirement?: (requirementId: string, pageId?: string) => void;
}

export function WorkOrderDetailHeader({
  projectSlug,
  selectedOrder,
  requirements,
  allowed,
  statusMeta,
  laneBadge,
  deliveryKind,
  standalone,
  isFinal,
  isReviewable,
  canRescope,
  canChangeOrder,
  canManageProposals,
  autoConfirmOnAccept,
  openAnnotationsCount,
  declaredVersion,
  onDeclaredVersionChange,
  briefBusy,
  briefCopied,
  statusBusy,
  acceptBusy,
  reworkBusy,
  deletingOrder,
  stageActionBusy,
  onBack,
  onCopyAiBrief,
  onOpenBriefPreview,
  onSubmitForReview,
  onAcceptWorkOrder,
  onOpenRework,
  onReopenWorkOrder,
  onOpenRescope,
  onOpenLesson,
  onOpenProposals,
  onChangeStatus,
  onDeleteWorkOrder,
  onRunStageAction,
  onOpenRequirement,
}: WorkOrderDetailHeaderProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useDismiss(moreRef, () => setMoreOpen(false), moreOpen);

  return (
    <div className="sticky top-[52px] z-10 bg-white border-b border-stone-200/80 px-4 sm:px-6 py-2.5 shrink-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Button icon={ArrowLeft} className="shrink-0" onClick={onBack}>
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
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${statusMeta.cls}`}>
              {statusMeta.label}
            </span>
            <span className={`text-[10px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${laneBadge.cls}`}>
              {standalone ? WORK_ORDER_DELIVERY_LABELS[deliveryKind] : laneBadge.label}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center rounded-xl border border-brand-border bg-brand-soft overflow-hidden">
            <button
              type="button"
              disabled={briefBusy}
              onClick={() => void onCopyAiBrief()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-brand-ink hover:bg-brand-soft-hover disabled:opacity-60 transition"
              title="复制轻量 MCP 接力指令"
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
              onClick={() => void onOpenBriefPreview()}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[#9A3412] border-l border-brand-border hover:bg-brand-soft-hover disabled:opacity-60 transition"
              title="预览接力指令"
              aria-label="预览接力指令"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
          </div>

          {allowed.includes('submit') && (
            <label className="text-xs text-stone-600">
              交付使用的简报版本
              <input
                className="ml-2 rounded border border-line px-2 py-1"
                placeholder="选填，粘贴简报 ID"
                value={declaredVersion}
                onChange={event => onDeclaredVersionChange(event.target.value)}
              />
            </label>
          )}
          {standalone ? (
            allowed.includes('submit') && (
              <Button variant="primary" type="submit" form="work-order-delivery-report" icon={Send} loading={stageActionBusy === 'submit_review'}>
                提交验收
              </Button>
            )
          ) : allowed.includes('submit') ? (
            <Button variant="primary" icon={Send} loading={statusBusy} disabled={statusBusy} onClick={() => void onSubmitForReview()}>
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
              onClick={() => void onAcceptWorkOrder()}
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
              onClick={onOpenRework}
              title={`带着 ${openAnnotationsCount} 条未解决评论打回修复`}
            >
              <span>打回修复{openAnnotationsCount > 0 ? ` (${openAnnotationsCount})` : ''}</span>
            </Button>
          )}

          {allowed.includes('reopen') && (
            <Button icon={RotateCcw} loading={statusBusy} disabled={statusBusy} onClick={() => void onReopenWorkOrder()}>
              <span>重新打开</span>
            </Button>
          )}

          {(canChangeOrder || selectedOrder.requirementId) && (
            <div ref={moreRef} className="relative">
              <Button aria-expanded={moreOpen} onClick={() => setMoreOpen(v => !v)} title="更多操作">
                <MoreHorizontal className="w-3.5 h-3.5 text-stone-600" />
                <span className="hidden md:inline">更多</span>
                <ChevronDown className="w-3 h-3 text-stone-400" />
              </Button>
              {moreOpen && (
                <div className="ui-pop origin-top-right absolute right-0 mt-1.5 w-56 rounded-xl border border-stone-200 bg-white py-1.5 shadow-lg z-30">
                  {selectedOrder.requirementId && (
                    <a
                      href={`/preview/${encodeURIComponent(projectSlug)}?req=${encodeURIComponent(selectedOrder.requirementId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMoreOpen(false)}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-brand shrink-0" />
                      实时预览本需求
                    </a>
                  )}
                  {canChangeOrder && canRescope && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        void onOpenRescope();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <Scissors className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      范围调整
                    </button>
                  )}
                  {canChangeOrder && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        onOpenLesson();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      沉淀经验到方法库
                    </button>
                  )}
                  {canManageProposals && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreOpen(false);
                        onOpenProposals();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <FileText className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                      需求确认竞稿记录
                    </button>
                  )}
                  {canChangeOrder && !isFinal && (
                    <label className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs text-stone-700">
                      <span>手动改状态</span>
                      <select
                        value={selectedOrder.status}
                        disabled={statusBusy}
                        onChange={e => {
                          setMoreOpen(false);
                          void onChangeStatus(e.target.value as WorkOrderStatusKey);
                        }}
                        aria-label="手动流转协作工单状态"
                        className="rounded-lg border border-stone-200 bg-white px-1.5 py-1 text-xs font-medium text-stone-700 focus:border-brand focus:outline-none"
                      >
                        {!MANUAL_STATUS_OPTIONS.some(opt => opt.value === selectedOrder.status) && (
                          <option value={selectedOrder.status}>{statusMeta.label}</option>
                        )}
                        {MANUAL_STATUS_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {canChangeOrder && (
                    <>
                      <div className="my-1 border-t border-stone-100" />
                      <button
                        type="button"
                        disabled={deletingOrder}
                        onClick={() => {
                          setMoreOpen(false);
                          void onDeleteWorkOrder();
                        }}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        删除此协作工单
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <WorkOrderPipelineBar
        order={selectedOrder}
        requirements={requirements}
        stageActionBusy={stageActionBusy}
        onRunStageAction={onRunStageAction}
        compact
        onOpenRequirement={onOpenRequirement}
      />
    </div>
  );
}
