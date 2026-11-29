export const COLLABORATION_STATES = {
  assigned: '已派出，待认领',
  answered: '已答复，等待继续',
  resumed: '答复后已登记进展',
  handoff: '待接手',
  review: '待核对交付',
  executing: '已认领'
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
  at: string | null;
  attemptId?: string;
}
