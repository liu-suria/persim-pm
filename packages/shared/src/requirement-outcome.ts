export type OutcomeDecision = 'continue' | 'adjust' | 'stop';

export interface OutcomeRollout {
  id: string;
  releasedAt: string;
  coverage: string;
  evidence: string;
  requirementIds: string[];
}
export interface OutcomeSample { total: number; events: number }
export interface OutcomeMeasurement {
  rollout: OutcomeRollout | null;
  before: OutcomeSample | null;
  after: OutcomeSample | null;
}

export interface RequirementOutcome {
  revision: number;
  expectation: string;
  observeOn: string;
  actual: string | null;
  evidenceUrl: string | null;
  decision: OutcomeDecision | null;
  measurement?: OutcomeMeasurement;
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
  reviewPublication: {
    id: string;
    versionLabel: string;
    activatedAt: string;
    includesPrd: boolean;
    confirmedOnly: boolean;
    confirmedVersion: number;
    pageCount: number;
    audience: { members: { name: string; prd: boolean }[]; guestLinks: string[] } | null;
  } | null;
  rolloutChoices: (OutcomeRollout & { observationRound?: number | null })[];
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
  | { action: 'plan' | 'next'; expectation: string; observeOn: string; expectedTimeZone?: string; rolloutId?: string }
  | { action: 'reuse-rollout' | 'skip-rollout'; rolloutId: string }
  | { action: 'review'; actual: string; evidenceUrl: string; decision: OutcomeDecision; measurement?: { rolloutId: string | null; before: OutcomeSample | null; after: OutcomeSample | null } }
);
