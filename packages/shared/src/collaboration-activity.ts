export const COLLABORATION_STATES = {
  answered: '已答复，可继续',
  handoff: '待接手',
  review: '待核对交付',
  executing: '已认领',
} as const;

export interface CollaborationActivity {
  projectId: string;
  projectName: string;
  workOrderId: string;
  title: string;
  taskId: string;
  taskName: string;
  agent: string;
  state: keyof typeof COLLABORATION_STATES;
  at: string;
  attemptId?: string;
}
