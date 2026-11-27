import type { WorkOrdersPageProps } from './types';
import { useWorkOrderActions } from './useWorkOrderActions';
import { useWorkOrdersState } from './useWorkOrdersState';

/** Work-order page controller: state + actions. */
export function useWorkOrders(props: WorkOrdersPageProps) {
  const state = useWorkOrdersState(props);
  const actions = useWorkOrderActions(state);
  return { ...state, ...actions };
}

export type WorkOrdersController = ReturnType<typeof useWorkOrders>;
