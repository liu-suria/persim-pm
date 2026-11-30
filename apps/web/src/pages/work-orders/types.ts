import type { ProjectSummary } from '@persim/shared';

export type DetailWorkspaceTab = 'discussion' | 'deliverables';

export interface WorkOrdersPageProps {
  project: ProjectSummary;
  initialWorkOrderId?: string;
  onSelectWorkOrder: (selection: string | null | ((current: string | null) => string | null)) => void;
  onCloseCreate: () => void;
  annotationId?: string;
  openCreateOnMount?: boolean;
  createForRequirementId?: string;
  createForPageId?: string;
  onOpenRequirementWorkspace?: (reqId: string, pageId?: string, flowId?:string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onProjectStatsChanged: () => void;
  /** v2.13.4: signed-in workbench user; the server records comments under this name anyway. */
  currentUserName?: string | null;
}
