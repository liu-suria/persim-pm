import type { WorkOrderScopeRecord } from './api-envelopes.js';

export type ProposalReviewField = Exclude<keyof WorkOrderScopeRecord, 'deliveryKind'>;
export type ProposalClassification = 'common' | 'complement' | 'conflict' | 'assumption';
export type ProposalDisposition = 'pending' | 'adopt' | 'defer' | 'reject';
export interface ProposalSource {
  submissionId: string;
  pointIndex: number;
}
export interface ProposalReviewItem {
  field: ProposalReviewField;
  text: string;
  disposition: ProposalDisposition;
  reason: string;
  classification: ProposalClassification;
  sources: ProposalSource[];
}
export interface ProposalAnalysis {
  model: string;
  groups: Array<{ classification: ProposalClassification; summary: string; sources: ProposalSource[] }>;
}
export interface ProposalReviewVersion {
  roundRevision: number;
  scopeRevision: string;
  reviewRevision: number;
}
export interface ProposalReviewView extends ProposalReviewVersion {
  items: ProposalReviewItem[];
  analysis: ProposalAnalysis | null;
  scope: WorkOrderScopeRecord;
  mergedScope: WorkOrderScopeRecord;
  signedBrief: {
    id: string;
    number: number;
    actor: string;
    at: string;
    ownerConfirmation: string;
    scope: WorkOrderScopeRecord;
  } | null;
}
export interface ProposalReviewChange extends ProposalReviewVersion {
  items: ProposalReviewItem[];
}
export interface ProposalSignChange extends ProposalReviewChange {
  ownerConfirmation: string;
}
