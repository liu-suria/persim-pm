/** Work-order status names and groups shared by the server state machine and the workbench. */
export const WORK_ORDER_STATUS_LABELS: Readonly<Record<string, string>> = {
  open: '待处理',
  in_progress: 'AI 执行中',
  // `submitted` is the legacy spelling of 待验收 (v2.7.14 no longer writes it).
  submitted: '待验收',
  awaiting_review: '待验收',
  rework: '返工中',
  accepted: '已验收',
  resolved: '已解决',
  closed: '已关闭'
};

export function workOrderStatusLabel(status: string): string {
  return WORK_ORDER_STATUS_LABELS[status] ?? status;
}

/** Orders that are over: no further progress, submission or rework. */
export const FINAL_WORK_ORDER_STATUSES: ReadonlySet<string> = new Set(['accepted', 'closed', 'resolved']);
/** Orders whose delivery waits for the owner's review. */
export const REVIEWABLE_WORK_ORDER_STATUSES: ReadonlySet<string> = new Set(['awaiting_review', 'submitted']);

export function isFinalWorkOrderStatus(status: string): boolean {
  return FINAL_WORK_ORDER_STATUSES.has(status);
}

export function isReviewableWorkOrderStatus(status: string): boolean {
  return REVIEWABLE_WORK_ORDER_STATUSES.has(status);
}

/** The six standard steps of a regular work order, used when an order has no stored pipeline. */
export const DEFAULT_BASELINE_TASK_DEFS: ReadonlyArray<{
  id: string;
  name: string;
  phase: 'discovery' | 'delivery';
  deliverable: string;
}> = [
  {
    id: 'clarify',
    name: '目标与范围澄清',
    phase: 'discovery',
    deliverable: '已确认目标、业务边界、交付物与验收标准'
  },
  {
    id: 'requirements',
    name: '需求梳理与页面矩阵',
    phase: 'discovery',
    deliverable: '需求清单、关联页面矩阵、优先级与未决问题'
  },
  {
    id: 'business',
    name: '业务方案、字段与状态规则',
    phase: 'discovery',
    deliverable: '角色、流程、字段约束、状态流转与异常规则'
  },
  {
    id: 'prototype',
    name: '原型页面设计与交互实现',
    phase: 'delivery',
    deliverable: '高保真可交互原型页、全状态真实演示数据与跨页联动'
  },
  {
    id: 'prd',
    name: '需求级唯一 PRD 同步编写',
    phase: 'delivery',
    deliverable: '与原型页面 1:1 对应的需求级唯一 PRD 文档'
  },
  {
    id: 'verify',
    name: '跨端一致性与交付自检',
    phase: 'delivery',
    deliverable: '跨端一致性核对、4D 画布打点清零与交付自检证据'
  }
];

/** Who raised or receives a development issue. */
export const DEV_ISSUE_TRACK_LABELS: Readonly<Record<string, string>> = { product: '产品', design: '设计', frontend: '前端', backend: '后端', qa: '测试' };
