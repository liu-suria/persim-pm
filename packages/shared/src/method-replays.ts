export interface ReplaySampleSummary {
  familyId: string;
  version: number;
  id: string;
  workOrderId: string;
  title: string;
  createdAt: string;
  createdBy: string;
}

export interface ReplayAssessmentItem {
  verdict: 'pass' | 'revise';
  reason: string;
}

export interface ReplayAssessment {
  reviewer: string;
  reviewedAt: string;
  items: ReplayAssessmentItem[];
}

export interface ReplayRun {
  temperature: number | null;
  id: string;
  model: string;
  source: 'external' | 'configured' | 'receipt';
  status: 'pending' | 'complete' | 'failed';
  createdAt: string;
  createdBy: string;
  delivery: string;
  error: string;
  assessments: ReplayAssessment[];
}

export interface ReplaySample extends ReplaySampleSummary {
  receipt?: { id:string; kind:'submit'|'return'|'accept'; actor:string; note:string; at:string;
    submissionId:string; decisionCriteria?:string[]; versionNumber:number; versionId:string };
  brief: string;
  input: string;
  criteria: string[];
  runs: ReplayRun[];
  comparisons: Array<{ version: number; runs: ReplayRun[] }>;
}

export interface ReplayIndex {
  canManage: boolean;
  samples: ReplaySampleSummary[];
  models: Array<{ integrationId: string; model: string }>;
}
