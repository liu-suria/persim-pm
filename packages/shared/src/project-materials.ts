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
export const MEETING_ITEM_LABELS = {
  decision: '已拍板决定',
  proposal: '讨论提议／待拍板',
  action: '待办'
} as const;
export type MeetingItemKind = keyof typeof MEETING_ITEM_LABELS;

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
  classification: MeetingItemKind | null;
  suggestedClassification?: MeetingItemKind | null;
  decisionMaker: string | null;
  effectiveOn: string | null;
  reviewedBy: string;
  reviewedAt: string | null;
}
export interface MaterialKnowledgePage {
  items: MaterialFinding[];
  nextCursor: string | null;
}

export interface MaterialOrderLink {
  type: 'work_order';
  id: string;
  title: string;
  assignee: string;
  memberBound: boolean;
  statusLabel: string;
  actionFindingId: string | null;
}
export interface MaterialDetail {
  source: MaterialSource;
  versions: MaterialVersion[];
  version: MaterialVersion;
  raw: string;
  fragments: MaterialFragment[];
  findings: MaterialFinding[];
  usedBy: Array<{ type: 'requirement'; id: string; title: string } | MaterialOrderLink>;
  canConfirm: boolean;
}
export interface MaterialReferenceTarget {
  type: 'requirement' | 'work_order';
  id: string;
}

export function materialNumbers(text: string): string[] {
  return text.normalize('NFKC').match(/[-+]?\d+(?:[.,]\d+)*%?/g) ?? [];
}
