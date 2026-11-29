import type {
  AnnotationCategory,
  WorkOrderBaselineTask,
  WorkOrderItem,
  WorkOrderPipeline,
  WorkOrderStatus,
} from '../../lib/api';

export const STATUS_META: Record<string, { label: string; cls: string }> = {
  open: { label: '待处理', cls: 'bg-stone-100 text-stone-700' },
  in_progress: { label: 'AI 执行中', cls: 'bg-sky-50 text-sky-700' },
  // `submitted` is the legacy spelling of 待验收 (v2.7.14 no longer writes it).
  submitted: { label: '待验收', cls: 'bg-amber-50 text-amber-700' },
  awaiting_review: { label: '待验收', cls: 'bg-amber-50 text-amber-700' },
  rework: { label: '返工中', cls: 'bg-rose-50 text-rose-700' },
  accepted: { label: '已验收', cls: 'bg-emerald-50 text-emerald-700' },
  resolved: { label: '已解决', cls: 'bg-emerald-50 text-emerald-700' },
  closed: { label: '已关闭', cls: 'bg-stone-100 text-stone-500' },
};

/**
 * v2.7.14: statuses a PM may set by hand. 已验收 only comes from 「通过验收」 (milestones, release
 * log, notifications); 返工 only from 「发起返工」. Accepted / closed orders are final.
 */
export const MANUAL_STATUS_OPTIONS: Array<{ value: WorkOrderStatus; label: string }> = [
  { value: 'open', label: '待处理' },
  { value: 'in_progress', label: 'AI 执行中' },
  { value: 'awaiting_review', label: '待验收' },
  { value: 'closed', label: '已关闭' },
];

export const FINAL_WORK_ORDER_STATUSES: ReadonlyArray<string> = ['accepted', 'resolved', 'closed'];
export const REVIEWABLE_WORK_ORDER_STATUSES: ReadonlyArray<string> = ['awaiting_review', 'submitted'];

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

export const WORKFLOW_LANE_CARDS: Array<{
  id: string;
  title: string;
  summary: string;
  steps: string;
}> = [
  {
    id: 'product',
    title: '需求梳理 → 原型与 PRD 全流程（推荐）',
    summary: '从想法澄清、页面矩阵、业务规则确认到高保真原型制作与唯一 PRD 同步一条线完成',
    steps: '① 明确目标 ──▶ ② 原型与唯一 PRD 制作 ──▶ ③ 确认交付',
  },
  {
    id: 'iteration',
    title: '现有功能迭代 / 画布打点返工',
    summary: '基于已有需求与原型页面，按修改范围或 4D 画布打点评论在原成果上持续迭代',
    steps: '① 盘点影响范围 ──▶ ② 修订原页面与同步 PRD ──▶ ③ 回归核验',
  },
  {
    id: 'research',
    title: '前期调研与方案探索',
    summary: '市场机会、竞品对比、用户场景与可行性调研，形成有依据的产品方案',
    steps: '① 明确调研问题 ──▶ ② 场景与竞品分析 ──▶ ③ 结论与行动建议',
  },
  {
    id: 'refine',
    title: '检查优化与资料整理',
    summary: '跨端一致性走查、业务漏洞排查、会议纪要整理或需求说明完善',
    steps: '① 明确检查对象 ──▶ ② 问题排查或资料整理 ──▶ ③ 确认修订结果',
  },
  {
    id: 'quick_fix',
    title: '⚡ 极速修补（2 步直出）',
    summary: '2 步直出，跳过冗长澄清流程，适合文案微调、样式修复与明确的小改动快速交付',
    steps: '① 直接修订原型与 PRD ──▶ ② 确认交付',
  },
];

export const FALLBACK_TASKS: WorkOrderBaselineTask[] = [
  { id: 'clarify', name: '目标与范围澄清', phase: 'discovery', deliverable: '已确认目标、业务边界、交付物与验收标准', status: 'pending' },
  { id: 'requirements', name: '需求梳理与页面矩阵', phase: 'discovery', deliverable: '需求清单、关联页面矩阵、优先级与未决问题', status: 'pending' },
  { id: 'business', name: '业务方案、字段与状态规则', phase: 'discovery', deliverable: '角色、流程、字段约束、状态流转与异常规则', status: 'pending' },
  { id: 'prototype', name: '原型页面设计与交互实现', phase: 'delivery', deliverable: '高保真可交互原型页、全状态真实演示数据与跨页联动', status: 'pending' },
  { id: 'prd', name: '需求级唯一 PRD 同步编写', phase: 'delivery', deliverable: '与原型页面 1:1 对应的需求级唯一 PRD 文档', status: 'pending' },
  { id: 'verify', name: '跨端一致性与交付自检', phase: 'delivery', deliverable: '跨端一致性核对、4D 画布打点清零与交付自检证据', status: 'pending' },
];

const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];

export function circledIndex(idx: number): string {
  return CIRCLED_NUMS[idx] ?? String(idx + 1);
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN');
}

export function getOrderPipeline(order: WorkOrderItem): WorkOrderPipeline {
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
