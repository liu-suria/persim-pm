export interface CriterionEvidence {
  index: number;
  location: string;
  artifactVersion: string;
  source?: string;
  explanation: string;
}
export interface CriterionReviewItem {
  criterion: string;
  evidence: CriterionEvidence | null;
  verdict: 'pending' | 'pass' | 'revise';
  reason: string;
  reviewer: string;
}
export interface CriterionReview {
  receiptId: string;
  versionId: string;
  revision: string;
  items: CriterionReviewItem[];
}
