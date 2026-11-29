export interface OwnerDecision {
  id: string;
  sourceOrderId: string;
  sourceTitle: string;
  taskId: string;
  blocking: boolean;
  question: string;
  recommendation: string;
  askedBy: string;
  askedAt: string;
  proposals: Array<{ text: string; actor: string; credentialTag: string; at: string }>;
  scopeQuestion: boolean;
  answerSource: string;
  credentialTag: string;
  answer: string;
  answeredBy: string;
  answeredAt: string;
  options: string[];
}
export interface DecisionWorkspace {
  canSign: boolean;
  decisions: OwnerDecision[];
  availableDecisions: OwnerDecision[];
  targets: Array<{ id: string; title: string }>;
  tasks: Array<{ id: string; name: string }>;
  scopeConfirmed: boolean;
  acceptance: string[];
  revision: string;
}
