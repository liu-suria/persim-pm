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
