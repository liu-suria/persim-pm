import { indexById } from '../../lib/collections';
import { useMemo } from 'react';

import { usePagedList } from '../../components/ui/usePagedList';

import { plainTextPreview, WORK_ORDER_DELIVERY_LABELS } from '@persim/shared';

import { CountBadge, PageContainer, PageHeader } from '../../components/ui/PageLayout';

import {
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Loader2,
  MessageSquareCode,
  Pin,
  Plus,
  Search,
  ChevronRight,
  X,
} from 'lucide-react';

import type { PageItem, RequirementItem } from '@persim/shared';
import type { WorkOrderItem } from '../../lib/api';
import { LANE_META, STATUS_META, getOrderPipeline } from './constants';
import { Button } from '../../components/ui/Button';

import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { formatTimestamp } from '../../lib/format';


export type ListStatusFilter = 'all' | 'in_progress' | 'awaiting_review' | 'rework' | 'accepted';

interface WorkOrderListViewProps {
  workOrders: WorkOrderItem[];
  filteredOrders: WorkOrderItem[];
  awaitingReviewOrders: WorkOrderItem[];
  requirements: RequirementItem[];
  allPages: PageItem[];
  loading: boolean;
  searchQuery: string;
  statusFilter: ListStatusFilter;
  selectedBatchIds: string[];
  batchAccepting: boolean;
  autoConfirmOnAccept: boolean;
  onSearchChange: (q: string) => void;
  onStatusFilterChange: (filter: ListStatusFilter) => void;
  onToggleBatchSelect: (id: string) => void;
  onSelectAllBatch: (ids: string[]) => void;
  onToggleAutoConfirm: (checked: boolean) => void;
  onBatchAccept: () => void;
  onOpenCreate: () => void;
  onSelectOrder: (id: string) => void;
}

const FILTER_TABS: Array<{ id: ListStatusFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'in_progress', label: '进行中' },
  { id: 'awaiting_review', label: '待验收' },
  { id: 'rework', label: '返工中' },
  // Covers accepted and closed orders, so it is labelled 已结束 rather than 已验收.
  { id: 'accepted', label: '已结束' },
];

export function matchesStatusFilter(status: string, filter: ListStatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'in_progress') {
    return ['open', 'in_progress'].includes(status);
  }
  if (filter === 'awaiting_review') {
    return ['awaiting_review', 'submitted'].includes(status);
  }
  if (filter === 'rework') {
    return status === 'rework' || status === 'reworked';
  }
  if (filter === 'accepted') {
    return ['accepted', 'resolved', 'closed'].includes(status);
  }
  return status === filter;
}

function getStatusVisual(status: string) {
  if (status === 'awaiting_review' || status === 'submitted') {
    return {
      bar: '#f59e0b',
      dot: '#ffffff',
      badgeCls: 'bg-amber-500 text-white shadow-2xs',
      railBg: 'bg-amber-50/45',
      cardCls: 'border-amber-300/85 bg-white shadow-2xs hover:border-amber-400',
      actionLabel: '去验收',
      actionCls: 'bg-amber-500 text-white group-hover:bg-amber-600',
    };
  }
  if (status === 'rework' || status === 'reworked') {
    return {
      bar: '#f43f5e',
      dot: '#ffffff',
      badgeCls: 'bg-rose-500 text-white shadow-2xs',
      railBg: 'bg-rose-50/40',
      cardCls: 'border-rose-200 bg-white hover:border-rose-300',
      actionLabel: '看打点',
      actionCls: 'bg-rose-50 text-rose-700 border border-rose-200 group-hover:bg-rose-100',
    };
  }
  if (status === 'in_progress') {
    return {
      bar: '#0ea5e9',
      dot: '#0ea5e9',
      badgeCls: 'bg-sky-50 text-sky-700 border border-sky-300',
      railBg: 'bg-sky-50/25',
      cardCls: 'border-stone-200/90 bg-white hover:border-brand/50',
      actionLabel: '看进度',
      actionCls: 'bg-white text-stone-600 border border-stone-200 group-hover:border-brand/50 group-hover:text-brand-ink',
    };
  }
  if (status === 'accepted' || status === 'resolved') {
    return {
      bar: '#10b981',
      dot: '#10b981',
      badgeCls: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      railBg: 'bg-emerald-50/20',
      cardCls: 'border-stone-200/75 bg-white/70 opacity-75 hover:opacity-100 hover:border-stone-300',
      actionLabel: '查看归档',
      actionCls: 'text-stone-400 group-hover:text-stone-700',
    };
  }
  if (status === 'closed') {
    return {
      bar: '#a8a29e',
      dot: '#a8a29e',
      badgeCls: 'bg-stone-100 text-stone-500 border border-stone-200',
      railBg: 'bg-stone-50/60',
      cardCls: 'border-stone-200/75 bg-white/70 opacity-70 hover:opacity-100',
      actionLabel: '已关闭',
      actionCls: 'text-stone-400',
    };
  }
  return {
    bar: '#a8a29e',
    dot: '#78716c',
    badgeCls: 'bg-stone-100 text-stone-700 border border-stone-300',
    railBg: 'bg-stone-50/50',
    cardCls: 'border-stone-200/90 bg-white hover:border-brand/50',
    actionLabel: '去启动',
    actionCls: 'bg-white text-stone-600 border border-stone-200 group-hover:border-brand/50 group-hover:text-brand-ink',
  };
}

export function WorkOrderListView({
  workOrders,
  filteredOrders,
  awaitingReviewOrders,
  requirements,
  allPages,
  loading,
  searchQuery,
  statusFilter,
  selectedBatchIds,
  batchAccepting,
  autoConfirmOnAccept,
  onSearchChange,
  onStatusFilterChange,
  onToggleBatchSelect,
  onSelectAllBatch,
  onToggleAutoConfirm,
  onBatchAccept,
  onOpenCreate,
  onSelectOrder,
}: WorkOrderListViewProps) {
  const readonly = useProjectReadonly();
  const {config: canManage} = useConfigAccess();
  const page = usePagedList(filteredOrders, JSON.stringify([searchQuery, statusFilter]));
  const reqById = useMemo(() => indexById(requirements), [requirements]);
  const pageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of allPages) if (p.requirementId) counts.set(p.requirementId, (counts.get(p.requirementId) ?? 0) + 1);
    return counts;
  }, [allPages]);
  const visibleIds = new Set(filteredOrders.map((w) => w.id));
  const visibleAwaiting = awaitingReviewOrders.filter((w) => visibleIds.has(w.id));
  const countForFilter = (filter: ListStatusFilter) =>
    workOrders.filter((w) => matchesStatusFilter(w.status, filter)).length;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
      <PageContainer>
          <PageHeader
            icon={MessageSquareCode}
            title="协作工单"
            badge={<CountBadge>{workOrders.length}</CountBadge>}
            description="按目标派发工单，跟踪交付物、返工和验收。"
            actions={canManage &&
            <Button
              variant="primary"
              icon={Plus}
              className="shrink-0"
              disabled={readonly}
              title={readonly ? '项目已只读归档，请解除归档后再新建工单' : undefined}
              onClick={onOpenCreate}
            >
              <span>新建协作工单</span>
            </Button>
            }
          />

          {/* Filter Pills + Search */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {FILTER_TABS.map((tab) => {
                const count = countForFilter(tab.id);
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onStatusFilterChange(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition ${
                      active
                        ? 'bg-stone-900 text-white shadow-2xs'
                        : 'bg-stone-100 text-stone-600 hover:bg-stone-200/70'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full ${
                        active ? 'bg-white/20 text-white' : 'bg-white text-stone-500'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="搜索协作工单编号、标题或目标..."
                className="w-full rounded-xl border border-stone-200 bg-canvas/60 pl-8 pr-7 py-1.5 text-xs text-stone-800 placeholder:text-stone-400 focus:bg-white focus:border-brand focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="清空搜索"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Batch Accept Toolbar when awaiting_review orders exist.
              v2.14.1: it follows the current search / filter and only acts on what is explicitly ticked. */}
          {canManage && visibleAwaiting.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-900 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={
                      visibleAwaiting.length > 0 &&
                      visibleAwaiting.every((w) => selectedBatchIds.includes(w.id))
                    }
                    onChange={(e) =>
                      onSelectAllBatch(
                        e.target.checked ? visibleAwaiting.map((w) => w.id) : []
                      )
                    }
                    className="rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    全选当前结果中待验收的 {visibleAwaiting.length} 条
                    {selectedBatchIds.length > 0 ? `（已选 ${selectedBatchIds.length} 条）` : ''}
                  </span>
                </label>

                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoConfirmOnAccept}
                    onChange={(e) => onToggleAutoConfirm(e.target.checked)}
                    className="rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>验收时自动定稿关联交付物</span>
                </label>
              </div>

              <Button
                variant="success"
                icon={CheckCircle2}
                loading={batchAccepting}
                className="shrink-0"
                disabled={readonly || batchAccepting || selectedBatchIds.length === 0}
                title={readonly ? '项目已只读归档，请解除归档后再批量验收' : undefined}
                onClick={onBatchAccept}
              >
                <span>
                  {selectedBatchIds.length > 0 ? `批量验收 (${selectedBatchIds.length})` : '勾选后批量验收'}
                </span>
              </Button>
            </div>
          )}

      {/* Work Order List */}
        <div>
          {loading ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-14 text-center text-xs text-stone-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand" />
              <span>加载协作工单列表...</span>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-14 text-center space-y-3">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-brand-soft text-brand flex items-center justify-center">
                <MessageSquareCode className="w-6 h-6" />
              </div>
              <div className="text-sm font-semibold text-stone-800">暂无匹配的协作工单</div>
              {canManage && <p className="text-xs text-stone-500 max-w-md mx-auto">
                点击右上角「新建协作工单」向 AI 派发新需求孵化、旧需求迭代或原型评论修订任务
              </p>}
              <div className="flex items-center justify-center gap-2.5">
                {(searchQuery.trim() !== '' || statusFilter !== 'all') && (
                  <Button
                    onClick={() => {
                      onSearchChange('');
                      onStatusFilterChange('all');
                    }}
                  >
                    <span>重置筛选</span>
                  </Button>
                )}
                {canManage && <Button
                  variant="primary"
                  icon={Plus}
                  disabled={readonly}
                  title={readonly ? '项目已只读归档，请解除归档后再新建工单' : undefined}
                  onClick={onOpenCreate}
                >
                  <span>新建协作工单</span>
                </Button>}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {page.items.map((order) => {
                const st = STATUS_META[order.status] ?? {
                  label: order.status,
                  cls: 'bg-stone-100 text-stone-600',
                };
                const pipeline = getOrderPipeline(order);
                const doneCount = pipeline.tasks.filter((t) => t.status === 'completed').length;
                const totalCount = pipeline.tasks.length;
                const laneKey = order.workflowType ?? pipeline.lane ?? 'product';
                const laneBadge = LANE_META[laneKey] ?? LANE_META.product;
                const standalone = pipeline.deliveryKind && pipeline.deliveryKind !== 'product';
                const phaseLabel =
                  pipeline.phase === 'discovery'
                    ? '① 明确目标'
                    : pipeline.phase === 'delivery'
                      ? '② 制作完善'
                      : '③ 确认交付';
                const linkedReq = order.requirementId
                  ? reqById.get(order.requirementId) ?? null
                  : null;
                const pageCount = order.requirementId
                  ? pageCounts.get(order.requirementId) ?? 0
                  : order.pageId
                    ? 1
                    : 0;
                const openAnnCount = order.openAnnotationCount ?? order.annotationCount ?? 0;
                const isBatchEligible = order.status === 'awaiting_review' || order.status === 'submitted';
                const isBatchChecked = selectedBatchIds.includes(order.id);

                const sv = getStatusVisual(order.status);
                const phaseShort = phaseLabel.split(' ')[0] ?? phaseLabel;
                const reworkRound =
                  typeof order.reworkCount === 'number' && order.reworkCount > 0
                    ? order.reworkCount
                    : 0;

                return (
                  <div
                    key={order.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectOrder(order.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectOrder(order.id);
                      }
                    }}
                    className={`group rounded-2xl border overflow-hidden hover:shadow-sm transition cursor-pointer flex items-stretch ${sv.cardCls}`}
                  >
                    {/* Left 4px semantic status bar */}
                    <div className="w-1 shrink-0" style={{ backgroundColor: sv.bar }} />

                    <div className="flex-1 min-w-0 flex flex-col md:flex-row md:items-stretch">
                      {/* Fixed-width Status Column for instant vertical scanning */}
                      <div
                        className={`md:w-[138px] shrink-0 px-3.5 py-2.5 md:py-3.5 border-b md:border-b-0 md:border-r border-stone-100 flex md:flex-col items-center md:items-start justify-between md:justify-center gap-1.5 ${sv.railBg}`}
                      >
                        <div className="flex items-center gap-2">
                          {isBatchEligible && (
                            <input
                              type="checkbox"
                              checked={isBatchChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => onToggleBatchSelect(order.id)}
                              aria-label={`选择协作工单 ${order.title}`}
                              className="rounded border-amber-400 text-emerald-600 focus:ring-emerald-500 shrink-0"
                            />
                          )}
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] font-bold leading-none shrink-0 ${sv.badgeCls}`}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: sv.dot }}
                            />
                            <span>{st.label}</span>
                          </span>
                        </div>

                        <div className="text-[10.5px] text-stone-500 font-mono flex items-center gap-1.5">
                          <span title={phaseLabel}>{phaseShort}</span>
                          <span>
                            任务 {doneCount}/{totalCount}
                          </span>
                          {reworkRound > 0 && (
                            <span className="text-rose-600 font-semibold">· {reworkRound}轮</span>
                          )}
                        </div>
                      </div>

                      {/* Center Content */}
                      <div className="flex-1 min-w-0 px-4 py-3.5 flex flex-col justify-center gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {order.code && (
                            <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-stone-100 text-stone-600 shrink-0">
                              {order.code}
                            </span>
                          )}
                          <h2 className="text-sm font-bold text-stone-900 group-hover:text-brand transition break-words leading-snug">
                            {plainTextPreview(order.title)}
                          </h2>
                          <span
                            className={`text-[10px] font-mono font-bold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                              String(order.priority).toLowerCase() === 'p0'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-stone-100 text-stone-500'
                            }`}
                          >
                            {order.priority}
                          </span>
                          <span
                            className={`text-[10px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${laneBadge.cls}`}
                          >
                            {standalone ? WORK_ORDER_DELIVERY_LABELS[pipeline.deliveryKind] : laneBadge.label}
                          </span>
                        </div>

                        <p className="text-xs text-stone-500 line-clamp-1">
                          {plainTextPreview(order.goal || order.brief || order.description) || '未填写详细协作目标'}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-stone-500 pt-0.5">
                          {linkedReq && (
                            <span
                              className="inline-flex items-center gap-1 text-stone-700 font-medium max-w-[240px]"
                              title={`${linkedReq.code} ${linkedReq.title}`}
                            >
                              <FileText className="w-3 h-3 text-brand shrink-0" />
                              <span className="font-mono text-[10.5px] text-stone-500 shrink-0">
                                {linkedReq.code}
                              </span>
                              <span className="truncate">{linkedReq.title}</span>
                            </span>
                          )}

                          {!standalone && <span className="inline-flex items-center gap-1 text-stone-500" title="关联原型页面数">
                            <Layers className="w-3.5 h-3.5 text-stone-400" />
                            <span>{pageCount} 页</span>
                          </span>}

                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              openAnnCount > 0 ? 'text-rose-600 font-semibold' : 'text-stone-400'
                            }`}
                            title="待处理画布评论数"
                          >
                            <Pin className="w-3.5 h-3.5" />
                            <span>{openAnnCount} 评论</span>
                          </span>

                          <span
                            className="inline-flex items-center gap-1 text-stone-400 ml-auto"
                            title="最近更新时间"
                          >
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>{formatTimestamp(order.updatedAt)}</span>
                          </span>
                        </div>
                      </div>

                      {/* Right Status Action Cue */}
                      <div className="hidden sm:flex items-center px-4 py-3.5 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${sv.actionCls}`}
                        >
                          <span>{sv.actionLabel}</span>
                          <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {!loading && page.controls}
      </PageContainer>
    </div>
  );
}
