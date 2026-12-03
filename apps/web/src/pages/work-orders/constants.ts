import type { WorkOrderPipelineRecord, WorkOrderStatusKey, WorkOrderTaskRecord } from '@persim/shared';
import { DEFAULT_BASELINE_TASK_DEFS, workOrderStatusLabel } from '@persim/shared';
import type { AnnotationCategory, WorkOrderItem } from '../../lib/api';

/** Status chips: names from @persim/shared, colours from the workbench. */
const STATUS_CLASSES: Record<string, string> = {
  open: 'bg-stone-100 text-stone-700',
  in_progress: 'bg-sky-50 text-sky-700',
  submitted: 'bg-amber-50 text-amber-700',
  awaiting_review: 'bg-amber-50 text-amber-700',
  rework: 'bg-rose-50 text-rose-700',
  accepted: 'bg-emerald-50 text-emerald-700',
  resolved: 'bg-emerald-50 text-emerald-700',
  closed: 'bg-stone-100 text-stone-500',
};
export const STATUS_META: Record<string, { label: string; cls: string }> = Object.fromEntries(
  Object.entries(STATUS_CLASSES).map(([status, cls]) => [status, { label: workOrderStatusLabel(status), cls }])
);

/**
 * v2.7.14: statuses a PM may set by hand. 已验收 only comes from 「通过验收」 (milestones, release
 * log, notifications); 返工 only from 「发起返工」. Accepted / closed orders are final.
 */
export const MANUAL_STATUS_OPTIONS: Array<{ value: WorkOrderStatusKey; label: string }> = [
  { value: 'open', label: workOrderStatusLabel('open') },
  { value: 'in_progress', label: workOrderStatusLabel('in_progress') },
  { value: 'awaiting_review', label: workOrderStatusLabel('awaiting_review') },
  { value: 'closed', label: workOrderStatusLabel('closed') },
];


export const CATEGORY_OPTIONS: Array<{ value: AnnotationCategory; label: string; badge: string }> = [
  { value: 'copy', label: '文案修改', badge: 'bg-violet-50 text-violet-700 border-violet-200' },
  { value: 'layout', label: '样式布局', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { value: 'interaction', label: '交互逻辑', badge: 'bg-brand-soft text-brand-ink border-brand-border' },
  { value: 'missing_field', label: '字段缺失', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  { value: 'bug', label: 'Bug', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  // v2.7.13: written by the review site's draft hero visual comparison (one vote per reviewer).
  { value: 'style_pick', label: '主视觉选定', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
];

export const LANE_META: Record<string, { label: string; cls: string }> = {
  product: { label: '梳理→原型→PRD全流程', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  prototype: { label: '梳理→原型→PRD全流程', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  prd: { label: '梳理→原型→PRD全流程', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  iteration: { label: '现有功能迭代', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  rework: { label: '画布评论返工', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  research: { label: '调研与方案', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  refine: { label: '项目整理', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  project_tidy: { label: '项目整理', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
  quick_fix: { label: '⚡ 极速修补', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

const FALLBACK_TASKS: WorkOrderTaskRecord[] = DEFAULT_BASELINE_TASK_DEFS.map((task) => ({ ...task, status: 'pending' }));

const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];

export function circledIndex(idx: number): string {
  return CIRCLED_NUMS[idx] ?? String(idx + 1);
}

export function getOrderPipeline(order: WorkOrderItem): WorkOrderPipelineRecord {
  if (order.pipeline && Array.isArray(order.pipeline.tasks) && order.pipeline.tasks.length > 0) {
    return order.pipeline;
  }
  const doneAll = ['submitted', 'awaiting_review', 'accepted', 'resolved', 'closed'].includes(order.status);
  const isRework = order.status === 'rework';
  return {
    deliveryKind: 'product',
    lane: 'product',
    phase: doneAll ? 'review' : isRework ? 'delivery' : 'discovery',
    scopeConfirmed: doneAll || isRework,
    deliveryAuthorized: doneAll || isRework,
    scope: {},
    tasks: FALLBACK_TASKS.map((t) => ({
      ...t,
      status: doneAll
        ? 'completed'
        : isRework
          ? t.phase === 'discovery'
            ? 'completed'
            : t.id === 'prototype'
              ? 'working'
              : 'pending'
          : order.status === 'in_progress' && t.id === 'clarify'
            ? 'working'
            : 'pending',
    })),
    outputs: [],
  };
}

export function deriveWorkOrderTitle(goal: string, reqTitle = ''): string {
  const cleanGoal = goal.replace(/\s+/g, ' ').trim();
  const firstSentence = (cleanGoal.split(/[。；;！!？?\n]/)[0] || cleanGoal).trim();
  const shortGoal = firstSentence.length > 38 ? `${firstSentence.slice(0, 37)}…` : firstSentence;
  const cleanReq = reqTitle.trim();
  if (cleanReq && !shortGoal.includes(cleanReq)) {
    return `${cleanReq}：${shortGoal || '全流程梳理与原型制作'}`.slice(0, 56);
  }
  return shortGoal || cleanReq;
}
