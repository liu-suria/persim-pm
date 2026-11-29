export interface DecisionProgress {
  at: string;
  taskId: string;
  kind: 'write' | 'delivery' | 'conversation' | 'task_report';
  actor: string;
  source: string;
  attemptId: string | null;
  evidence: string;
  referenceId?: string;
}
export interface CollaborationTimings {
  capturedSince: string;
  assignments: Array<{
    task: string;
    agent: string;
    assignedAt: string | null;
    claimedAt: string | null;
    attemptId: string | null;
    source: string | null;
  }>;
  decisions: Array<{
    id: string;
    task: string;
    taskId: string;
    question: string;
    askedAt: string;
    askedBy: string;
    answer: string;
    answeredAt: string;
    answeredBy: string;
    answerSource: string;
    progress: DecisionProgress | null;
  }>;
  canRecord: boolean;
}
