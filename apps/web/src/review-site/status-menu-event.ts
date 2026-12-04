import type { RequirementFlowView } from '@persim/shared';
import type { MouseEvent } from 'react';
import type { ReviewPage, StatusContextMenuState } from './types';

type StatusItem = Pick<ReviewPage, 'id' | 'code' | 'title' | 'status'>;
type Target =
  | ['page', StatusItem]
  | ['requirement' | 'version', StatusItem & {status: string}]
  | ['flow', Pick<RequirementFlowView, 'id' | 'title' | 'projectFlowCode' | 'reviewStatus'>];

export function reviewStatusMenuOpener(canChangeStatus: boolean, open: (menu: StatusContextMenuState) => void) {
  return (event: Pick<MouseEvent, 'clientX' | 'clientY' | 'preventDefault' | 'stopPropagation'>, ...[kind, item]: Target) => {
    if (!canChangeStatus) return;
    event.preventDefault();
    event.stopPropagation();
    open({
      x: event.clientX,
      y: event.clientY,
      kind,
      id: item.id,
      title: item.title,
      code: kind === 'flow' ? item.projectFlowCode || undefined : item.code,
      currentStatus: kind === 'flow' ? item.reviewStatus || 'ready' : item.status ?? 'ready',
    });
  };
}
