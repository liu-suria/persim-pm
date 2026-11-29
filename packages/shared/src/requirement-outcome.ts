export type OutcomeDecision = 'continue' | 'adjust' | 'stop';

export interface RequirementOutcome {
  revision: number;
  expectation: string;
  observeOn: string;
  actual: string | null;
  evidenceUrl: string | null;
  decision: OutcomeDecision | null;
}

export interface PastOutcomeResult extends RequirementOutcome {
  round: number;
  timeZone: string;
  recordedAt: string;
  recordedBy: string;
}

export interface OutcomeOrderSource {
  revision: number;
  sourceId: string;
  title: string;
  status: string;
}

export interface RequirementOutcomeResponse {
  round: number;
  history: PastOutcomeResult[];
  importedSources: OutcomeOrderSource[];
  canStartNext: boolean;
  projectTimeZone: string;
  projectToday: string;
  outcome: RequirementOutcome | null;
  today: string;
  followUps: { revision: number; workOrderId: string; title: string }[];
  timeZone: string;
  nextDayAt: string;
  versions: { id: string; code: string; title: string; retrospective: string | null }[];
}

export type RequirementOutcomeChange = { revision: number } & (
  | { action: 'plan' | 'next'; expectation: string; observeOn: string; expectedTimeZone?: string }
  | { action: 'review'; actual: string; evidenceUrl: string; decision: OutcomeDecision }
);
