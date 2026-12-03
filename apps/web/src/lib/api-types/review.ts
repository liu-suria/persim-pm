/** Review site: annotations, guest links, snapshots, verdicts and changelog suggestions. */
export type AnnotationCategory =
  | 'copy'
  | 'layout'
  | 'interaction'
  | 'missing_field'
  | 'bug'
  | 'general'
  | string;

export interface AnnotationCommentItem {
  id: string;
  annotationId: string;
  projectId: string;
  authorName: string;
  authorRole?: string;
  content: string;
  createdAt: string;
}

export interface AnnotationItem {
  id: string;
  projectId: string;
  pageId: string;
  workOrderId: string | null;
  targetType?: string;
  targetId?: string | null;
  category?: AnnotationCategory;
  content: string;
  body: string;
  cssSelector?: string;
  domSelector?: string;
  selector?: string;
  elementTag?: string;
  anchorText?: string;
  viewport?: string;
  viewportWidth?: number;
  xPct?: number;
  yPct?: number;
  xRatio?: number;
  yRatio?: number;
  stateTag?: string;
  status: 'open' | 'resolved';
  authorName: string;
  author: string;
  authorRole?: string;
  comments?: AnnotationCommentItem[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateAnnotationInput {
  projectId: string;
  pageId?: string;
  workOrderId?: string | null;
  targetType?: string;
  targetId?: string | null;
  category?: AnnotationCategory;
  content?: string;
  body?: string;
  cssSelector?: string;
  domSelector?: string;
  elementTag?: string;
  anchorText?: string;
  viewport?: 'desktop' | 'mobile' | string;
  viewportWidth?: number;
  xPct?: number;
  yPct?: number;
  stateTag?: string;
  authorName?: string;
  author?: string;
  authorRole?: string;
}

export interface GuestLinkItem {
  id: string;
  projectId: string;
  token: string;
  label?: string;
  scope: 'internal-preview' | 'formal-review';
  scopeType?: string;
  scopeIds?: string[];
  sharePath: string;
  watermark: boolean | string;
  watermarkText?: string;
  allowPrdDownload?: boolean;
  hasPasscode?: boolean;
  accessCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface CreateGuestLinkInput {
  label?: string;
  scope?: 'internal-preview' | 'formal-review';
  scopeType?: string;
  scopeId?: string | null;
  scopeIds?: string[];
  allowPrdDownload?: boolean;
  expiresInDays?: number;
  passcode?: string;
  watermark?: boolean | string;
  watermarkText?: string;
}

export type ReviewSnapshotStatus = 'candidate' | 'active' | 'archived';

/**
 * The server stores the full manifest diff (entry arrays, see `SnapshotDiffSummary` in
 * @persim/shared); older snapshots may carry plain counts. Readers accept both.
 */
export interface ReviewSnapshotDiffSummary {
  added?: number;
  changed?: number;
  removed?: number;
  addedPages?: number | unknown[];
  changedPages?: number | unknown[];
  removedPages?: number | unknown[];
  addedRequirements?: number | unknown[];
  changedRequirements?: number | unknown[];
  removedRequirements?: number | unknown[];
  summary?: string;
  [key: string]: unknown;
}

export type ReviewVerdictValue = 'approved' | 'changes_requested';

export interface ReviewVerdictItem {
  legacyIdentity: boolean;
  identityLabel?: '身份待核对';
  handlingStatus: 'unhandled' | 'handled' | 'converted' | 'superseded';
  workOrderId: string | null;
  reviewerId: string | null;
  id: string;
  projectId: string;
  snapshotId?: string | null;
  targetType: string;
  targetId?: string | null;
  targetCode?: string;
  targetTitle?: string;
  requirementId?: string;
  verdict: ReviewVerdictValue;
  note: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
}

export interface ChangelogSuggestionItem {
  kind: 'added' | 'changed' | 'removed' | string;
  entityType?: string;
  title: string;
  detail?: string;
}

export interface ChangelogSuggestionResult {
  diff?: import('@persim/shared').SnapshotDiffSummary;
  projectId?: string;
  fromSnapshotId?: string | null;
  fromVersionLabel?: string | null;
  draftTitle?: string;
  draftMarkdown: string;
  summary?: string;
  addedCount?: number;
  changedCount?: number;
  removedCount?: number;
  items?: ChangelogSuggestionItem[];
}
