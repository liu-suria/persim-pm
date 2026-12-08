import type { AcceptanceReceiptItem, MilestoneRecord } from './project-core.js';
import type { HumanDeliveryCard, ModelPersonaDialect, RiskFlagKey } from '../types.js';

// ── Work orders ──────────────────────────────────────────────────────────────

export type WorkOrderStatusKey =
  | 'open'
  | 'in_progress'
  | 'submitted'
  | 'awaiting_review'
  | 'rework'
  | 'accepted'
  | 'resolved'
  | 'closed';
export type WorkOrderLaneKey = 'product' | 'iteration' | 'research' | 'refine' | 'quick_fix' | 'project_tidy';
export type WorkOrderPhaseKey = 'discovery' | 'delivery' | 'review';
export type WorkOrderTaskStatusKey = 'pending' | 'working' | 'completed';

export interface WorkOrderTaskRecord {
  id: string;
  name: string;
  phase: 'discovery' | 'delivery';
  deliverable: string;
  status: WorkOrderTaskStatusKey;
  summary?: string;
  evidence?: string;
  updatedAt?: string;
}

export interface WorkOrderScopeRecord {
  deliveryKind?: import('../work-order-deliverables.js').WorkOrderDeliveryKind;
  understanding?: string;
  goal?: string;
  inScope?: string;
  outOfScope?: string;
  deliverables?: string[];
  acceptance?: string[];
  openQuestions?: string[];
}

export interface WorkOrderOutputRecord {
  type: 'requirement' | 'prd' | 'page' | 'requirement_flow';
  requirementId?: string;
  id: string;
  code?: string;
  title?: string;
  updatedAt: string;
}

export interface WorkOrderPipelineRecord {
  deliveryKind: import('../work-order-deliverables.js').WorkOrderDeliveryKind;
  deliveryReport?: import('../work-order-deliverables.js').WorkOrderDeliveryReport;
  acceptanceReceipt?: AcceptanceReceiptItem[];
  lane: WorkOrderLaneKey;
  phase: WorkOrderPhaseKey;
  scopeConfirmed: boolean;
  deliveryAuthorized: boolean;
  scope: WorkOrderScopeRecord;
  tasks: WorkOrderTaskRecord[];
  outputs: WorkOrderOutputRecord[];
}

export interface WorkOrderProgressRecord {
  currentPhaseId: WorkOrderPhaseKey;
  currentPhaseLabel: string;
  currentTask: WorkOrderTaskRecord | null;
  currentTaskName: string;
  nextActionLabel: string;
  doneCount: number;
  totalCount: number;
}

export type WorkOrderAction = 'submit' | 'return' | 'accept' | 'reopen';

export interface WorkOrderBriefVersion { id: string; number: number }
export interface WorkOrderBriefAlignment { used: WorkOrderBriefVersion | null; current: WorkOrderBriefVersion | null; differences: string[]; details?: Array<{ label: string; before?: string; after?: string }>; historicalDetailsRestricted?: boolean }
export interface SubmissionReceipt {
  briefVersion?: WorkOrderBriefVersion;
  id: string;
  submittedAt: string;
  submittedBy: string;
  summary: string;
}

/** Work order as returned by every work-order route (`mapWorkOrderRow`). */
export interface WorkOrderRecord {
  allowedActions: WorkOrderAction[];
  blockedReasons?: Partial<Record<WorkOrderAction, string>>;
  scopeRevision?: string;
  scopePages?: Array<{ id: string; code: string; title: string }>;
  id: string;
  projectId: string;
  requirementId: string | null;
  pageId: string | null;
  linkedRequirementIds: string[];
  linkedPageIds: string[];
  title: string;
  goal: string;
  workflowType: string;
  ruleScene?: import('../task-rules.js').TaskRuleScene | null;
  brief: string;
  description: string;
  status: WorkOrderStatusKey;
  priority: 'p0' | 'p1' | 'p2';
  assignee: string;
  createdBy: string;
  modelPersona: ModelPersonaDialect;
  riskFlags: RiskFlagKey[];
  reworkCount: number;
  circuitBreakerTriggered: boolean;
  circuitBreakerResolution: string;
  styleProbeMode: boolean;
  selectedStyleEntry: string;
  humanDeliveryCard: HumanDeliveryCard | null;
  pipeline: WorkOrderPipelineRecord;
  progress: WorkOrderProgressRecord;
  openAnnotationCount: number;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/projects/:id/work-orders */
export interface WorkOrdersListResponse {
  workOrders: WorkOrderRecord[];
}

/** POST /api/projects/:id/work-orders (201), PATCH /api/work-orders/:id, POST …/stage-action */
export interface WorkOrderResponse {
  receipt?: SubmissionReceipt;
  workOrder: WorkOrderRecord;
}

/** POST /api/work-orders/:id/rework-with-annotations */
export interface WorkOrderReworkResponse {
  workOrder: WorkOrderRecord;
  annotationCount: number;
}

/** POST /api/work-orders/:id/rescope */
export interface WorkOrderRescopeResponse {
  ok: true;
  workOrder: WorkOrderRecord;
  deferredPageIds: string[];
}

/** POST /api/work-orders/:id/accept */
export interface WorkOrderAcceptResponse {
  workOrder: WorkOrderRecord;
  confirmedMilestones: Array<Pick<MilestoneRecord, 'entityType' | 'entityId' | 'version' | 'label'>>;
  confirmedMilestonesCount: number;
}

/** POST /api/projects/:id/work-orders/batch-accept */
export interface WorkOrderBatchAcceptResponse {
  ok: true;
  acceptedCount: number;
  results: Array<{
    workOrderId: string;
    title: string;
    previousStatus: WorkOrderStatusKey;
    status: 'accepted';
    confirmedMilestonesCount: number;
  }>;
}

export interface WorkOrderCommentRecord {
  id: string;
  workOrderId: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
}

/** GET /api/work-orders/:id/comments */
export interface WorkOrderCommentsListResponse {
  comments: WorkOrderCommentRecord[];
}

/** POST /api/work-orders/:id/comments (201) */
export interface WorkOrderCommentResponse {
  comment: WorkOrderCommentRecord;
}

/** GET /api/work-orders/:id/brief */
export interface WorkOrderBriefResponse {
  executionInstruction?: import('../work-order-executions.js').WorkOrderStepInstruction;
  version?: WorkOrderBriefVersion;
  versions?: WorkOrderBriefVersion[];
  workOrderId: string;
  projectId: string;
  relayPrompt: string;
  fullBrief: string;
  brief: string;
  metadata: {
    matchedPromptSlugs: string[];
    openAnnotationCount: number;
    currentPhaseLabel: string;
    currentTaskName: string;
    nextActionLabel: string;
    [key: string]: unknown;
  };
}

// ── Annotations ──────────────────────────────────────────────────────────────

export type AnnotationCommentRecord = {
  id: string;
  annotationId: string;
  projectId: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
};

export type AnnotationRecord = {
  targetId?: string | null;
  id: string;
  projectId: string;
  pageId: string | null;
  workOrderId: string | null;
  milestoneId: string | null;
  targetType: string;
  category: string;
  xPct: number;
  yPct: number;
  cssSelector: string;
  elementTag: string;
  entryName: string;
  viewport: string;
  anchorText: string;
  content: string;
  status: 'open' | 'resolved' | 'dismissed';
  authorName: string;
  authorRole: string;
  comments: AnnotationCommentRecord[];
  createdAt: string;
  updatedAt: string;
};

/** GET /api/annotations, GET /api/projects/:id/annotations */
export interface AnnotationsListResponse {
  annotations: AnnotationRecord[];
}

/** POST /api/annotations (201), PATCH /api/annotations/:id */
export interface AnnotationResponse {
  annotation: AnnotationRecord;
}

/** DELETE /api/annotations/:id */
export interface AnnotationDeleteResponse {
  deleted: true;
  id: string;
}

/** POST /api/annotations/:id/comments (201) */
export interface AnnotationCommentCreateResponse {
  comment: AnnotationCommentRecord;
  annotation: AnnotationRecord;
}

/** POST /api/annotations/to-work-order (201 created, 200 when already bound) */
export interface AnnotationsToWorkOrderResponse {
  workOrder: WorkOrderRecord;
  annotations: AnnotationRecord[];
  created: boolean;
  boundCount: number;
}

// ── Guest links, flow map, snapshots, verdicts ───────────────────────────────

export type GuestLinkRecord = {
  id: string;
  projectId: string;
  milestoneId: string | null;
  label: string;
  scopeType: string;
  scopeIds: string[];
  watermark: string;
  hasPasscode: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  isExpired: boolean;
  isRevoked: boolean;
  active: boolean;
  accessCount: number;
  lastAccessedAt: string | null;
  createdBy: string;
  createdAt: string;
};

/** GET /api/projects/:id/guest-links */
export interface GuestLinksListResponse {
  links: GuestLinkRecord[];
}

/** POST /api/projects/:id/guest-links (201) */
export interface GuestLinkCreateResponse {
  link: GuestLinkRecord;
  token: string;
  sharePath: string;
}

/** POST /api/guest-links/:id/revoke */
export interface GuestLinkResponse {
  link: GuestLinkRecord;
}

export interface UnconfirmedReleaseItem {
  id: string;
  code: string;
  title: string;
  type: 'requirement' | 'page';
  reason: 'never_confirmed' | 'draft_changed' | 'draft_unverifiable' | 'milestone_missing' | 'package_unavailable';
  detail?: string;
  requirementId?: string;
  requirementCode?: string;
  requirementTitle?: string;
}

/** POST /api/projects/:id/review-snapshots/refreeze-changed */
export interface RefreezeChangedSnapshotsResponse {
  ok: true;
  refrozenCount: number;
  remainingUnconfirmed: UnconfirmedReleaseItem[];
}

/** POST /api/projects/:id/review-snapshots/confirm-pending */
export interface ConfirmPendingReleaseResponse {
  ok: true;
  confirmedCount: number;
  skippedCount: number;
  remainingUnconfirmed: UnconfirmedReleaseItem[];
}

export type ReviewSnapshotRecord = {
  excludedUnconfirmed?: UnconfirmedReleaseItem[];
  id: string;
  projectId: string;
  versionLabel: string;
  note: string;
  status: 'candidate' | 'active' | 'archived';
  diffSummary: Record<string, unknown>;
  requirementCount: number;
  pageCount: number;
  createdBy: string;
  createdAt: string;
  activatedAt: string | null;
};

/** GET /api/projects/:id/snapshots */
export interface ReviewSnapshotsListResponse {
  snapshots: ReviewSnapshotRecord[];
}

/** POST /api/projects/:id/snapshots (201), POST …/:snapId/activate */
export interface ReviewSnapshotResponse {
  snapshot: ReviewSnapshotRecord;
}

export interface SnapshotDiffRequirementEntry {
  id: string;
  code: string;
  title: string;
  confirmedVersion: number;
  previousVersion?: number;
  previousTitle?: string;
}

export interface SnapshotDiffPageEntry {
  placementChanges?: string[];
  /** Only the page's jump rules / links / notifications changed (content and version unchanged). */
  relationsOnly?: boolean;
  id: string;
  requirementId: string;
  code: string;
  title: string;
  confirmedVersion: number;
  previousVersion?: number;
  previousTitle?: string;
}

export interface SnapshotDiffSummary {
  incomparablePages?: Array<{ id: string; fields: string[] }>;
  sharedAssetsChanged?: boolean;
  /** Endpoints whose style kit changed since the base snapshot. */
  changedEndpointStyles?: string[];
  baseSnapshotId: string | null;
  baseVersionLabel: string | null;
  addedRequirements: SnapshotDiffRequirementEntry[];
  changedRequirements: SnapshotDiffRequirementEntry[];
  removedRequirements: SnapshotDiffRequirementEntry[];
  addedPages: SnapshotDiffPageEntry[];
  changedPages: SnapshotDiffPageEntry[];
  removedPages: SnapshotDiffPageEntry[];
}

/** GET /api/projects/:id/snapshots/changelog-suggestions */
export interface ChangelogSuggestionsResponse {
  suggestedTitle: string;
  suggestedContent: string;
  diff: SnapshotDiffSummary;
}

export type ReviewVerdictRecord = {
  reviewerId: string | null;
  legacyIdentity: boolean;
  identityLabel?: '身份待核对';
  handlingStatus: 'unhandled' | 'handled' | 'converted' | 'superseded';
  workOrderId: string | null;
  id: string;
  projectId: string;
  snapshotId: string | null;
  targetType: string;
  targetId: string | null;
  verdict: 'approved' | 'changes_requested';
  note: string;
  authorName: string;
  authorRole: string;
  createdAt: string;
  targetCode: string | null;
  targetTitle: string | null;
  requirementId: string | null;
};

export interface ReviewVerdictSummary {
  approved: number;
  changesRequested: number;
}

/** GET /api/projects/:id/verdicts */
export interface ReviewVerdictsListResponse {
  verdicts: ReviewVerdictRecord[];
  summary: ReviewVerdictSummary;
}

/** POST /api/projects/:id/verdicts (201) */
export interface ReviewVerdictCreateResponse {
  verdict: ReviewVerdictRecord;
  verdicts: ReviewVerdictRecord[];
  summary: ReviewVerdictSummary;
}

// ── Dev collab: contracts, dev issues, dev tokens ────────────────────────────

export interface ContractPathRecord {
  method: string;
  path: string;
  summary?: string;
}

export interface ContractAlignmentRecord {
  status: 'aligned' | 'warning' | 'mismatch';
  checkedCount: number;
  matchedFields: string[];
  missingFields: Array<{ key: string; label: string }>;
  conflicts: Array<{ key: string; label: string; expectedType: string; actualType: string }>;
}

export interface ContractDiffRecord {
  added: ContractPathRecord[];
  removed: ContractPathRecord[];
  breaking: Array<{ kind: 'endpoint_removed' | 'type_conflict'; message: string }>;
}

export interface ContractAckRecord {
  specHash?: string;
  track: string;
  actor: string;
  version: string;
  note?: string;
  createdAt: string;
}

export type ContractRecord = {
  specHash: string;
  id: string;
  projectId: string;
  requirementId: string | null;
  title: string;
  version: string;
  format: 'json' | 'yaml';
  status: 'draft' | 'published' | 'deprecated';
  specText: string;
  endpointCount: number;
  pathsSummary: ContractPathRecord[];
  alignment: ContractAlignmentRecord;
  diff: ContractDiffRecord;
  acks: ContractAckRecord[];
  staleAcks?: ContractAckRecord[];
  createdAt: string;
  updatedAt: string;
};

/** GET /api/projects/:id/contracts */
export interface ContractsListResponse {
  contracts: ContractRecord[];
}

/** POST /api/projects/:id/contracts (201), PATCH /api/contracts/:id, POST …/ack */
export interface ContractResponse {
  contract: ContractRecord;
}

/** POST /api/projects/:id/api-contracts/import-legacy-docs */
export interface ImportLegacyApiDocsResponse {
  ok: true;
  importedCount: number;
}

export interface DevIssueRecord {
  id: string;
  projectId: string;
  requirementId: string | null;
  contractId: string | null;
  pageId: string | null;
  workOrderId: string | null;
  fromTrack: string;
  toTrack: string;
  category: string;
  title: string;
  description: string;
  reply: string;
  status: 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
  createdAt: string;
  updatedAt: string;
}

/** GET /api/projects/:id/dev-issues */
export interface DevIssuesListResponse {
  issues: DevIssueRecord[];
}

/** POST /api/projects/:id/dev-issues (201), PATCH /api/dev-issues/:id */
export interface DevIssueResponse {
  issue: DevIssueRecord;
}

/** POST /api/dev-issues/:id/to-work-order (201 created, 200 when already linked) */
export interface DevIssueToWorkOrderResponse {
  workOrder: WorkOrderRecord;
  issue: DevIssueRecord;
  created: boolean;
}

export interface DevTokenRecord {
  id: string;
  projectId: string;
  label: string;
  track: 'frontend' | 'backend' | 'fullstack' | 'product';
  tokenPrefix: string;
  issuerUnknown?: boolean;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

/** The current account that may receive a project credential, or an account-free local instance. */
export type DevTokenViewer = { userId: string } | 'local' | null;

/** GET /api/projects/:id/dev-tokens */
export interface DevTokensListResponse {
  tokens: DevTokenRecord[];
  /** Older servers omit the viewer. Null explicitly indicates a non-signing viewer. */
  viewer?: DevTokenViewer;
}

/** POST /api/projects/:id/dev-tokens (201): the raw token is only returned once. */
export interface DevTokenCreateResponse {
  token: string;
  item: DevTokenRecord;
  viewer?: DevTokenViewer;
}

/** POST /api/projects/:id/dev-tokens/:tokenId/revoke */
export interface DevTokenRevokeResponse {
  item: DevTokenRecord;
}

