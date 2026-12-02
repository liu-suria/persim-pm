import type { WorkOrderAction } from '@persim/shared';

export type WorkOrderEvent =
  /** scope / task / conversation updates while the work is going on */
  | 'progress'
  /** AI (MCP) or PM hands the delivery over for review */
  | 'submit'
  /** PM accepts the delivery */
  | 'accept'
  /** PM sends a submitted delivery back */
  | 'rework'
  /** PM closes the order without accepting it */
  | 'close'
  /** PM moves an unfinished order back to open / in progress */
  | 'resume';

export const FINAL_WORK_ORDER_STATUSES: ReadonlySet<string> = new Set(['accepted', 'closed', 'resolved']);
export const REVIEWABLE_WORK_ORDER_STATUSES: ReadonlySet<string> = new Set(['awaiting_review', 'submitted']);

const LABELS: Record<string, string> = {
  open: '待处理',
  in_progress: 'AI 执行中',
  submitted: '待验收',
  awaiting_review: '待验收',
  rework: '返工中',
  accepted: '已验收',
  resolved: '已解决',
  closed: '已关闭'
};

export function workOrderStatusLabel(status: string): string {
  return LABELS[status] ?? status;
}

export function isFinalWorkOrderStatus(status: string): boolean {
  return FINAL_WORK_ORDER_STATUSES.has(status);
}

/** Returns a user-facing error when `event` is not allowed from `from`, otherwise null. */
export function transitionError(from: string, event: WorkOrderEvent): string | null {
  const label = workOrderStatusLabel(from);
  if (isFinalWorkOrderStatus(from)) {
    return `协作单已${label}，不能再变更；如需继续修改请填写原因并重开协作单`;
  }
  switch (event) {
    case 'progress':
    case 'close':
      return null;
    case 'submit':
      return from === 'in_progress' || from === 'submitted'
        ? null : `协作单当前为「${label}」，只有执行中的协作单才能提交验收`;
    case 'accept':
    case 'rework':
      return REVIEWABLE_WORK_ORDER_STATUSES.has(from)
        ? null
        : `协作单当前为「${label}」，只有待验收的协作单才能${event === 'accept' ? '验收' : '发起返工'}`;
    case 'resume':
      return null;
    default:
      return `未知的协作单操作：${String(event)}`;
  }
}

export function actionBlock(status: string, action: WorkOrderAction, pipeline: { lane: string; scopeConfirmed: boolean }): string | null {
  if (action === 'reopen') return isFinalWorkOrderStatus(status) ? null : '只有已验收、已解决或已关闭的协作单才能重开';
  const blocked = transitionError(status, action === 'return' ? 'rework' : action);
  if (blocked) return blocked;
  if (action === 'submit' && pipeline.lane !== 'quick_fix' && !pipeline.scopeConfirmed)
    return '范围尚未确认，请先确认目标、交付物与验收标准，再提交验收';
  return null;
}

export function availableActions(status: string, pipeline: { lane: string; scopeConfirmed: boolean }) {
  const allowedActions: WorkOrderAction[] = [];
  const blockedReasons: Partial<Record<WorkOrderAction, string>> = {};
  for (const action of ['submit', 'return', 'accept', 'reopen'] as const) {
    const reason = actionBlock(status, action, pipeline);
    if (reason) blockedReasons[action] = reason;
    else allowedActions.push(action);
  }
  return { allowedActions, blockedReasons };
}

export function eventForManualStatus(target: string): WorkOrderEvent | null {
  switch (target) {
    case 'accepted':
      return 'accept';
    case 'open':
    case 'in_progress':
      return 'resume';
    case 'awaiting_review':
    case 'submitted':
      return 'submit';
    case 'rework':
      return 'rework';
    case 'closed':
      return 'close';
    default:
      return null;
  }
}
