export type MaterialKind = 'operations' | 'strategy' | 'feedback' | 'research';
export type MaterialVisibility = 'private' | 'project' | 'requirement';
export type MaterialFormat = 'text' | 'markdown' | 'csv';
export interface MaterialPolicy {
  visibility: MaterialVisibility;
  requirementId: string | null;
  allowAi: boolean;
  allowAgent: boolean;
}
export interface MaterialSource extends MaterialPolicy {
  id: string;
  title: string;
  kind: MaterialKind;
  revision: number;
  canEdit: boolean;
  period: string;
  origin: string;
  pending: number;
  latest: number;
  intakeId: string | null;
}
export interface MaterialFragment {
  locator: string;
  text: string;
}
export interface MaterialVersion {
  id: string;
  number: number;
  format: MaterialFormat;
  fileName: string;
  digest: string;
  createdAt: string;
  parseError: string;
  analysis: 'idle' | 'running' | 'done' | 'failed';
  message: string;
}
export interface MaterialFinding {
  id: string;
  sourceId: string;
  title: string;
  kind: MaterialKind;
  versionId: string;
  version: number;
  statement: string;
  locator: string;
  quote: string;
  scope: string;
  origin: string;
  period: string;
  status: 'draft' | 'confirmed' | 'rejected' | 'superseded';
  method: 'human' | 'ai' | 'calculation';
  classification: 'proposal' | 'decision' | null;
  decisionMaker: string | null;
  effectiveOn: string | null;
  reviewedBy: string;
  reviewedAt: string | null;
}
export interface MaterialDetail {
  source: MaterialSource;
  versions: MaterialVersion[];
  version: MaterialVersion;
  raw: string;
  fragments: MaterialFragment[];
  findings: MaterialFinding[];
  usedBy: Array<MaterialReferenceTarget & { title: string }>;
  canConfirm: boolean;
}
export interface MaterialReferenceTarget {
  type: 'requirement' | 'work_order';
  id: string;
}

export function materialNumbers(text: string): string[] {
  return text.normalize('NFKC').match(/[-+]?\d+(?:[.,]\d+)*%?/g) ?? [];
}
