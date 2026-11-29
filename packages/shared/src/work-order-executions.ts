import type { WorkOrderBriefVersion } from './api-envelopes.js';

export const STEP_OUTCOMES = {
  pass: '通过',
  omission: '原要求遗漏',
  missing_input: '输入不足',
  scope_change: '需求变化',
} as const;
export type StepOutcome = keyof typeof STEP_OUTCOMES;
export type AgentPreference = 'preferred' | 'blocked' | 'normal';
export interface StepDelegation {
  defaultAgent?: string;
  steps?: Record<string, string>;
}
export interface StepAttempt {
  id: string;
  ordinal: number;
  taskId: string;
  taskName: string;
  agent: string;
  model: string;
  actor: string;
  credential?: string;
  source: string;
  writes?: Array<{ tool: string; artifact: string; revision: string; at: string }>;
  state: 'active' | 'delivered' | 'handed_off' | 'evaluated';
  version: WorkOrderBriefVersion | null;
  criteria: string[];
  startedAt: string;
  summary: string;
  evidence: string;
  handedTo: string;
  predecessorId: string | null;
  outcome: StepOutcome | null;
  condition: string;
  reasoning: string;
  reviewedBy: string;
  recordedBy: string;
  finishedAt: string;
}
export interface AgentSample {
  orderId: string;
  title: string;
  attemptId: string;
  outcome: StepOutcome;
  condition: string;
  reasoning: string;
}
export interface StepAgentStats {
  agent: string;
  preference: AgentPreference;
  firstPassed: number;
  firstDecided: number;
  counts: Record<StepOutcome, number>;
  samples: AgentSample[];
}
export interface WorkOrderExecutionView {
  defaultAgent: string;
  tasks: Array<{ id: string; name: string; retired?: boolean; assignedAgent: string; attempts: StepAttempt[] }>;
  currentVersion: WorkOrderBriefVersion | null;
}
export interface DelegationChoices {
  tasks: Array<{ id: string; name: string; agents: StepAgentStats[] }>;
  recent: string[];
}
