import {
  type DraftEntityType,
  type DraftPair,
  type EndpointItem,
  type MilestoneItem,
  type PageItem,
  type TaskRuleScene,
  type ProjectSummary,
  type RequirementItem,
  type RequirementStatus,
  type PublicSiteSettings,
  type SystemSettingsResponse,
} from '@persim/shared';
import type { SiteContextReview } from '../review-site/types';

export class ApiError extends Error {
  status: number;
  /** Parsed JSON error body (e.g. `{ otpRequired: true }`), when the server sent one. */
  data?: Record<string, unknown>;
  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/**
 * v2.15: response shapes the server already declares in `@persim/shared` (api-envelopes.ts).
 * The workbench keeps its historical names as aliases so call sites stay unchanged.
 */
import type {
  SearchPageRow as SearchPageHit,
  SearchMilestoneRow as SearchMilestoneHit,
  SearchWorkOrderRow as SearchWorkOrderHit,
  SearchDevIssueRow as SearchDevIssueHit,
  SearchPromptRow as SearchPromptHit,
  SearchFieldRow as SearchFieldHit,
  NotificationRecord as NotificationItem,
  NotificationsListResponse as NotificationsResponse,
  DraftLintIssue,
  DraftLintResult,
  WorkOrderStatusKey as WorkOrderStatus,
  WorkOrderLaneKey as WorkOrderLane,
  WorkOrderPhaseKey as WorkOrderPhase,
  WorkOrderTaskStatusKey as WorkOrderTaskStatus,
  WorkOrderTaskRecord as WorkOrderBaselineTask,
  WorkOrderScopeRecord as WorkOrderScope,
  WorkOrderOutputRecord as WorkOrderOutputItem,
  WorkOrderPipelineRecord as WorkOrderPipeline,
  WorkOrderProgressRecord as WorkOrderProgress,
  WorkOrderCommentRecord as WorkOrderCommentItem,
  ContractPathRecord as ContractPathSummary,
  ContractAlignmentRecord as ContractAlignmentResult,
  ContractDiffRecord as ContractDiffResult,
  ContractAckRecord as ContractAckItem,
  WorkbenchSessionUser as AuthUser,
  MemberRoleKey as ProjectMemberRole,
  ProjectMemberRecord as ProjectMemberItem,
  PrototypeTemplateRecord as PrototypeTemplateItem,
  AuditLogRecord as AuditLogItem,
  ReviewSnapshotRecord as ReviewSnapshotItem,
  ConsistencyPageLint as RequirementConsistencyPageLint,
  RuleVersionRecord as RuleVersionItem,
  PageLinkKind as PageLinkType,
  PageLinkSource as PageLinkOrigin,
  PageLinkRecord as PageLinkItem,
} from '@persim/shared';
export type {
  SearchPageHit,
  SearchMilestoneHit,
  SearchWorkOrderHit,
  SearchDevIssueHit,
  SearchPromptHit,
  SearchFieldHit,
  NotificationItem,
  NotificationsResponse,
  DraftLintIssue,
  DraftLintResult,
  WorkOrderStatus,
  WorkOrderLane,
  WorkOrderPhase,
  WorkOrderTaskStatus,
  WorkOrderBaselineTask,
  WorkOrderScope,
  WorkOrderOutputItem,
  WorkOrderPipeline,
  WorkOrderProgress,
  WorkOrderCommentItem,
  ContractPathSummary,
  ContractAlignmentResult,
  ContractDiffResult,
  ContractAckItem,
  AuthUser,
  ProjectMemberRole,
  ProjectMemberItem,
  PrototypeTemplateItem,
  AuditLogItem,
  ReviewSnapshotItem,
  RequirementConsistencyPageLint,
  RuleVersionItem,
  PageLinkType,
  PageLinkOrigin,
  PageLinkItem,
};

export interface SearchContractHit {
  id: string;
  projectId: string;
  projectName?: string;
  requirementId?: string | null;
  title?: string;
  name?: string;
  version?: string;
  status?: string;
  format?: string;
  endpointCount?: number;
  updatedAt?: string;
}

export interface GlobalSearchResult {
  rules?: import('@persim/shared').SearchRuleRow[];
  knowledge?: import('@persim/shared').SearchKnowledgeRow[];
  query?: string;
  projects: ProjectSummary[];
  requirements: (RequirementItem & { projectName?: string })[];
  pages: SearchPageHit[];
  milestones: SearchMilestoneHit[];
  workOrders: SearchWorkOrderHit[];
  devIssues: SearchDevIssueHit[];
  prompts: SearchPromptHit[];
  fields?: SearchFieldHit[];
  contracts?: SearchContractHit[];
}

export type SearchResults = GlobalSearchResult;

export interface TrashedProjectSummary extends ProjectSummary {
  deletedAt?: string | null;
}

export type TodoInboxKind =
  | 'work_order_review'
  | 'work_order_scope'
  | 'annotation'
  | 'outcome_review'
  | 'dev_issue'
  | string;

export interface TodoInboxItem {
  id: string;
  kind: TodoInboxKind;
  type?: string;
  projectId: string;
  projectName?: string;
  title: string;
  subtitle?: string;
  description?: string;
  priority?: string;
  status?: string;
  targetTab: string;
  targetId?: string | null;
  requirementId?: string | null;
  workOrderId?: string | null;
  pageId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TodosSummary {
  ownerDecisions?:number;
  openVerdicts?: number;
  total: number;
  workOrderReview: number;
  workOrderScope: number;
  annotations: number;
  outcomeReviews?: number;
  devIssues: number;
}

export interface TodosResponse {
  nextCursor?: string | null;
  items: TodoInboxItem[];
  total: number;
  summary: TodosSummary;
}

// ============================================================================
// System Settings, Site Context & Notifications (v2.0.4)
// ============================================================================

export type SystemSettings = SystemSettingsResponse;

export interface SiteContextWorkbench extends PublicSiteSettings {
  mode: 'workbench';
}

export type SiteContext = SiteContextWorkbench | SiteContextReview;

// ============================================================================
// v2.0.5 Types: Domain Provisioning, Diagnostics, Integration Test & Batch Confirm
// ============================================================================

export interface ProvisionStep {
  id: 'dns' | 'caddy' | 'tls' | 'verify';
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

export interface ProvisionJob {
  jobId: string;
  projectId: string;
  domain: string;
  publicUrl: string;
  status: 'running' | 'succeeded' | 'failed';
  steps: ProvisionStep[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface IntegrationTestResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  message: string;
}

export interface SystemDiagnosticsCounts {
  projects: number;
  requirements: number;
  pages: number;
  milestones: number;
  workOrders: number;
  prompts: number;
  knowledgeRules: number;
  projectMembers: number;
}

export interface SystemDiagnosticsDomain {
  projectId: string;
  projectName: string;
  slug?: string;
  publicDomain: string;
}

export interface SystemDiagnosticsDuplicateCode {
  projectId: string;
  code: string;
  count: number;
}

export interface SystemDiagnosticsDoctor {
  healthy: boolean;
  integrity: string;
  orphanPagesCount: number;
  duplicateRequirementCodes: SystemDiagnosticsDuplicateCode[];
  duplicatePageCodes: SystemDiagnosticsDuplicateCode[];
  trashedProjectsCount: number;
  staleOpenWorkOrdersCount: number;
}

export interface SystemDiagnostics {
  ok: boolean;
  dbSizeBytes: number;
  journalMode: string;
  walMode?: boolean;
  integrityOk: boolean;
  integrityMessage?: string;
  counts: SystemDiagnosticsCounts;
  boundDomains: SystemDiagnosticsDomain[];
  doctor?: SystemDiagnosticsDoctor;
  checkedAt: string;
}

export type DraftPairWithLint = DraftPair & {
  lint?: DraftLintResult;
};

export type EndpointKind = 'mobile' | 'desktop' | 'miniprogram' | 'h5' | 'tablet' | (string & {});

export type PageItemWithMeta = PageItem & {
  isReusable?: boolean;
  sortOrder?: number;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  changeRole?: 'new' | 'modified' | 'context' | (string & {});
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
};

export interface CreatePageInput {
  code?: string;
  title: string;
  endpointId?: string | null;
  entryFile?: string;
  initialHtml?: string;
  isReusable?: boolean;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  changeRole?: 'new' | 'modified' | 'context' | (string & {});
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
}

export interface UpdatePageInput {
  title?: string;
  code?: string;
  entryFile?: string;
  endpointId?: string | null;
  sortOrder?: number;
  isReusable?: boolean;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  changeRole?: 'new' | 'modified' | 'context' | (string & {});
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
}

export interface ClonePageInput {
  sourcePageId: string;
  title?: string;
  code?: string;
  menuPath?: string;
  endpointId?: string | null;
}

export interface ConfirmAllMilestonesResult {
  ok: boolean;
  confirmedCount: number;
  skippedCount: number;
  publicDomain: string | null;
}

// ============================================================================
// Milestone 2 Types
// ============================================================================

export type WorkOrderItem = import('@persim/shared').WorkOrderRecord & {
  code?: string;
  annotationCount?: number;
};

export interface CreateWorkOrderInput {
  delegation?: import('@persim/shared').StepDelegation;
  outcomeRevision?: number;
  ruleScene?: TaskRuleScene | null;
  title: string;
  goal?: string;
  brief?: string;
  description?: string;
  workflowType?: string;
  lane?: WorkOrderLane;
  requirementId?: string | null;
  requirementMode?: 'existing' | 'new' | 'revise' | 'none';
  newRequirement?: {
    title: string;
    endpointId?: string | null;
    endpointIds?: string[];
    priority?: 'p0' | 'p1' | 'p2' | (string & {});
    summary?: string;
    sourceRequirementId?: string | null;
  } | null;
  pageId?: string | null;
  pageIds?: string[];
  linkedRequirementIds?: string[];
  linkedPageIds?: string[];
  attachmentIds?: string[];
  priority?: 'p0' | 'p1' | 'p2' | (string & {});
  assignee?: string;
  /** v2.7.11 governance at creation time */
  modelPersona?: import('@persim/shared').ModelPersonaDialect;
  riskFlags?: import('@persim/shared').RiskFlagKey[];
  styleProbeMode?: boolean;
}

export interface WorkOrderAttachmentItem {
  uploadedBy?: string | null;
  id: string;
  projectId: string;
  workOrderId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  extractedText: string;
  url: string;
  createdAt: string;
}

export interface UpdateWorkOrderPatch {
  briefVersionId?: string;
      criterionEvidence?: import('@persim/shared').CriterionEvidence[];
  note?: string;
  revision?: string;
  confirmMilestones?: boolean;
  acceptWithOpenAnnotations?: boolean;
  status?: WorkOrderStatus;
  title?: string;
  goal?: string;
  summary?: string;
  brief?: string;
  workflowType?: string;
  priority?: 'p0' | 'p1' | 'p2' | (string & {});
  assignee?: string;
  requirementId?: string | null;
  pageId?: string | null;
  linkedRequirementIds?: string[];
  linkedPageIds?: string[];
}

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

export interface ApiContractItem {
  specHash: string;
  id: string;
  projectId: string;
  requirementId: string | null;
  title: string;
  name: string;
  version: string;
  status?: 'draft' | 'published' | 'deprecated';
  format: 'json' | 'yaml';
  specFormat: string;
  specText: string;
  specContent: string;
  endpointCount?: number;
  pathsSummary: ContractPathSummary[];
  paths?: string[];
  alignment?: ContractAlignmentResult;
  diff?: ContractDiffResult;
  acks?: ContractAckItem[];
  createdAt?: string;
  updatedAt: string;
}

export interface PublishContractInput {
  title?: string;
  name?: string;
  version?: string;
  requirementId?: string | null;
  format?: 'json' | 'yaml';
  specFormat?: string;
  specText?: string;
  specContent?: string;
  status?: 'draft' | 'published' | 'deprecated';
}

export type CreateContractInput = PublishContractInput;

export interface UpdateContractPatch {
  title?: string;
  name?: string;
  version?: string;
  format?: 'json' | 'yaml';
  specFormat?: string;
  specText?: string;
  specContent?: string;
  status?: 'draft' | 'published' | 'deprecated';
}

// v2.7.13: tracks, categories and statuses are project dictionaries on the server, so custom
// keys (and the built-in 'in_progress' status) reach the client; keep the known keys as hints.
export type DevIssueTrack = 'product' | 'frontend' | 'backend' | 'qa' | 'design' | (string & {});
export type DevIssueCategory = 'clarification' | 'bug' | 'api_gap' | 'ux_change' | (string & {});
export type DevIssueStatus = 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed' | (string & {});

export interface DevIssueItem {
  id: string;
  projectId: string;
  requirementId: string | null;
  pageId: string | null;
  fromTrack?: DevIssueTrack;
  toTrack?: DevIssueTrack;
  category: DevIssueCategory;
  title: string;
  description?: string;
  body?: string;
  status: DevIssueStatus;
  /** Never sent by the server (v2.7.13); kept optional for older callers. */
  reporter?: string;
  workOrderId?: string | null;
  linkedWorkOrderId?: string | null;
  reply?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDevIssueInput {
  fromTrack: DevIssueTrack;
  toTrack: DevIssueTrack;
  category: DevIssueCategory;
  title: string;
  description?: string;
  body?: string;
  requirementId?: string | null;
  pageId?: string | null;
  reporter?: string;
}

export interface AuthMeResponse {
  authRequired: boolean;
  needsSetup: boolean;
  user: AuthUser | null;
}

// ============================================================================
// v2.0.2 Types: Project Members, Specs, Dev Tokens, Knowledge Rules, Integrations, Audit Logs
// ============================================================================

export type MemberScopeType = 'project' | 'version' | 'requirement';

export interface CreateProjectMemberInput {
  username: string;
  displayName: string;
  role: ProjectMemberRole;
  password: string;
  canViewPrd?: boolean;
  canDownloadPrd?: boolean;
  scopeType?: MemberScopeType;
  scopeIds?: string[];
}

export interface UpdateProjectMemberPatch {
  displayName?: string;
  role?: ProjectMemberRole;
  enabled?: boolean;
  canViewPrd?: boolean;
  canDownloadPrd?: boolean;
  scopeType?: MemberScopeType;
  scopeIds?: string[];
  password?: string;
}

/** Resolved endpoint tokens (v2.15 colour contract — every key of UI_TOKEN_SPECS). */
export interface EndpointDesignTokens {
  [key: string]: unknown;
  primary: string;
  primaryHover: string;
  primarySoft: string;
  bg: string;
  cardBg: string;
  navBg: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  success: string;
  warning: string;
  danger: string;
  radius: string;
  controlHeight: string;
  tableDensity: string;
  shadowStyle: string;
  fontSizes?: Record<string, string>;
  spacing?: Record<string, string>;
}

export interface EndpointStyleKitItem {
  endpoint: { id: string; code: string; name: string; kind: string; brandColor: string };
  styleKit: {
    endpointId: string;
    presetKey: string;
    tokens: EndpointDesignTokens;
    customCss: string;
    componentNotes: string;
    manualKeys?: string[];
    updatedAt?: string;
  };
  compiledCss: string;
  mcpGuide: string;
}

export interface ProjectStyleKitResponse {
  projectId: string;
  presets: Record<
    string,
    { label: string; description: string; kind: 'desktop' | 'mobile'; tokens: Record<string, string> }
  >;
  endpoints: EndpointStyleKitItem[];
}

export interface ProjectSpecItem {
  id: string;
  projectId: string;
  kind: string;
  key: string;
  label: string;
  valueJson: string;
  value: Record<string, unknown>;
  updatedAt: string;
}

export interface CreateProjectSpecInput {
  kind: string;
  key: string;
  label: string;
  value?: Record<string, unknown>;
  valueJson?: string;
}

export interface UpdateProjectSpecPatch {
  kind?: string;
  key?: string;
  label?: string;
  value?: Record<string, unknown>;
  valueJson?: string;
  /** Release logs: confirm that the text was rewritten before linked requirements/pages are removed. */
  acknowledgeScopeNarrowing?: boolean;
}

export type DevTokenTrack = 'frontend' | 'backend' | 'fullstack' | 'product';

export interface DevTokenItem {
  id: string;
  projectId: string;
  label: string;
  track: DevTokenTrack;
  tokenPrefix: string;
  rawToken?: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
  /** Issued before v2.18 recorded who signed a token: worth checking and re-issuing. */
  issuerUnknown?: boolean;
}

export interface CreateDevTokenInput {
  label: string;
  track: DevTokenTrack;
}

export interface KnowledgeRuleItem {
  review?: import('@persim/shared').RuleReviewDraft;
  scene?: TaskRuleScene | null;
  builtin?: boolean;
  id: string;
  projectId: string | null;
  scope: 'global' | 'project';
  category: 'skill' | 'rule' | 'template' | string;
  title: string;
  content: string;
  enabled: boolean;
  enforcedByGuardId?: string | null;
  enforcedGuardCode?: string | null;
  updatedAt: string;
}

export interface CreateKnowledgeRuleInput {
  scene?: TaskRuleScene | null;
  projectId?: string | null;
  scope?: 'global' | 'project';
  category?: 'skill' | 'rule' | 'template' | string;
  title: string;
  content: string;
  enabled?: boolean;
}

export interface UpdateKnowledgeRulePatch {
  scene?: TaskRuleScene | null;
  scope?: 'global' | 'project';
  category?: 'skill' | 'rule' | 'template' | string;
  title?: string;
  content?: string;
  enabled?: boolean;
}

export interface IntegrationItem {
  id: string;
  projectId: string | null;
  provider: string;
  name: string;
  config: Record<string, unknown>;
  configJson?: string;
  enabled: boolean;
  updatedAt: string;
}

export interface SaveIntegrationInput {
  id?: string;
  projectId?: string | null;
  provider: string;
  name: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
}

// ============================================================================
// v2.0.3 Types: Prompt Templates & Dynamic Work Order Brief
// ============================================================================

export interface PromptTemplateItem {
  id: string;
  slug: string;
  code: string;
  title: string;
  name: string;
  role: string;
  description: string;
  content: string;
  variables: string[];
  version: number;
  enabled: boolean;
  isActive: boolean;
  isBuiltin?: boolean;
  projectId: string | null;
  scope: 'global' | 'project';
  createdAt: string;
  updatedAt: string;
}

export interface CreatePromptTemplateInput {
  slug?: string;
  code?: string;
  title?: string;
  name?: string;
  role: string;
  description?: string;
  content: string;
  variables?: string[];
  enabled?: boolean;
  isActive?: boolean;
  scope?: 'global' | 'project';
  projectId?: string | null;
  expectedVersion?: number;
}

export interface UpdatePromptTemplatePatch {
  slug?: string;
  code?: string;
  title?: string;
  name?: string;
  role?: string;
  description?: string;
  content?: string;
  variables?: string[];
  enabled?: boolean;
  isActive?: boolean;
  scope?: 'global' | 'project';
  projectId?: string | null;
  expectedVersion?: number;
}

export interface WorkOrderBriefResult {
  version?: import('@persim/shared').WorkOrderBriefVersion;
  versions?: import('@persim/shared').WorkOrderBriefVersion[];
  brief: string;
  relayPrompt: string;
  fullBrief: string;
  workOrderId: string;
  promptCount: number;
  annotationCount: number;
  currentPhaseLabel?: string;
  currentTaskName?: string;
  nextActionLabel?: string;
}

// ============================================================================
// v2.1.1 Types: Review Snapshots, Verdicts, Changelog Suggestions & Consistency
// ============================================================================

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

export interface SubmitReviewVerdictInput {
  snapshotId: string;
  targetType?: string;
  targetId?: string | null;
  verdict: ReviewVerdictValue;
  note?: string;
  authorName?: string;
  authorRole?: string;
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

export interface RequirementConsistencyIssue {
  severity: 'error' | 'warning' | 'info' | string;
  code?: string;
  category?: string;
  message: string;
  pageId?: string | null;
  pageTitle?: string;
  suggestion?: string;
}

export interface RequirementConsistencyResult {
  requirementId: string;
  requirementCode?: string;
  requirementTitle?: string;
  pageCount?: number;
  matchedTerms: string[];
  missingInPrd: string[];
  prdLint?: DraftLintResult;
  pageLints: RequirementConsistencyPageLint[];
  ok: boolean;
  score?: number;
  status?: 'consistent' | 'warning' | 'mismatch' | string;
  checkedPages?: number;
  issues: RequirementConsistencyIssue[];
  summary?: string;
  checkedAt?: string;
}

export interface RescopeWorkOrderInput {
  removePageIds?: string[];
  scopeRevision?: string;
  title?: string;
  goal?: string;
  keepPageIds?: string[];
  reason?: string;
  actor?: string;
  note?: string;
  scope?: Partial<WorkOrderScope>;
  resetDelivery?: boolean;
}

export interface BatchAcceptWorkOrdersInput {
  lintExceptionReasons?:Record<string,string>;
  revisions?: Record<string, string>;
  /** v2.7.14: accept even though annotations are still open (they stay open). */
  acceptWithOpenAnnotations?: boolean;
  workOrderIds: string[];
  confirmMilestones?: boolean;
  label?: string;
  note?: string;
}

export interface BatchAcceptWorkOrdersResult {
  confirmedMilestonesCount: number;
  results: import('@persim/shared').WorkOrderBatchAcceptResponse['results'];
  ok: boolean;
  acceptedCount: number;
  failedCount: number;
  acceptedIds: string[];
  failed?: Array<{ id: string; error: string }>;
}

// ============================================================================
// v2.1.2 Types: Rule Versions & Work Order Lessons (Experience Learning)
// ============================================================================

export type WorkOrderLessonStatus = 'candidate' | 'adopted' | 'dismissed';

/** Cross-project lists may attach `projectName`. */
export type WorkOrderLessonItem = import('@persim/shared').LessonRecord & { projectName?: string };

export interface CreateWorkOrderLessonInput {
  projectId: string;
  workOrderId?: string | null;
  title: string;
  summary: string;
  category?: string;
  createdBy?: string;
}

// ============================================================================
// v2.3.0 Types: Page Graph, Page Links, Lineage & Menu Paths
// ============================================================================

export interface PageGraphNode {
  id: string;
  projectId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  endpointId: string | null;
  endpointCode: string;
  endpointName: string;
  endpointKind: EndpointKind | string;
  code: string;
  title: string;
  entryFile: string;
  menuPath: string;
  canonicalKey: string;
  sourcePageId: string | null;
  confirmedVersion: number;
  reviewStatus: string;
  updatedAt: string;
  inDegree: number;
  outDegree: number;
  /** 'menu'：桌面后台按菜单归档巡检；'links'：移动/小程序/H5 按跳转关系巡检（v2.7.14） */
  healthMode?: 'menu' | 'links';
  isOrphan: boolean;
  isDeadEnd: boolean;
  /** 桌面端页面未填写 menuPath（v2.7.14） */
  isUnfiled?: boolean;
}

export interface PageGraphEdge {
  id: string;
  sourcePageId: string;
  targetPageId: string | null;
  targetCanonicalKey: string;
  targetCode: string;
  triggerLabel: string;
  linkType: PageLinkType;
  origin: PageLinkOrigin;
  paramsNote: string;
  broken: boolean;
  externalTarget?: boolean;
}

export interface PageGraphBrokenLink {
  edgeId: string;
  sourcePageId: string;
  sourceCode: string;
  targetCode: string;
  triggerLabel: string;
}

export interface PageGraphHealth {
  totalNodes: number;
  totalEdges: number;
  orphanCount: number;
  deadEndCount: number;
  brokenCount: number;
  orphanPageIds: string[];
  deadEndPageIds: string[];
  /** v2.7.14：桌面端未归档（无 menuPath）页 */
  unfiledCount?: number;
  unfiledPageIds?: string[];
  brokenLinks: PageGraphBrokenLink[];
}

export interface MenuTreePageSummary {
  id: string;
  code: string;
  title: string;
  entryFile: string;
  menuPath: string;
  canonicalKey: string;
  requirementId: string;
  requirementCode: string;
  versionCount?: number;
}

export interface MenuTreeNode {
  name: string;
  fullPath: string;
  children: MenuTreeNode[];
  pages: MenuTreePageSummary[];
}

export interface EndpointMenuTree {
  endpointId: string | null;
  endpointCode: string;
  endpointName: string;
  endpointKind: string;
  tree: MenuTreeNode[];
  unassignedPages: MenuTreePageSummary[];
}

export interface PageGraphResponse {
  nodes: PageGraphNode[];
  edges: PageGraphEdge[];
  health: PageGraphHealth;
  menuTree: EndpointMenuTree[];
  menuPathsByEndpoint: Record<string, string[]>;
  /** v2.15: `live` = working drafts, `published` = the active review snapshot. */
  view?: 'live' | 'published';
  /** Label of the active published snapshot, if any (shown as the switch to the published view). */
  publishedVersionId?: string | null;
  publishedVersionLabel?: string | null;
  /** v2.17: endpoints of the version being shown (filters and column names follow it). */
  versionEndpoints?: Array<{ id: string; code: string; name: string; kind: string; brandColor: string }>;
  /** v2.17: requirements of the version being shown, within the viewer's scope. */
  versionRequirements?: Array<{ id: string; code: string; title: string }>;
}

export interface CreatePageLinkInput {
  sourcePageId: string;
  targetPageId?: string;
  targetCode?: string;
  triggerLabel: string;
  linkType: PageLinkType;
  paramsNote?: string;
}

export interface PageLineageVersion {
  id: string;
  code: string;
  title: string;
  entryFile: string;
  menuPath: string;
  canonicalKey: string;
  sourcePageId: string | null;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  requirementStatus: string;
  endpointId: string | null;
  endpointName: string;
  endpointKind: string;
  confirmedVersion: number;
  reviewStatus: string;
  createdAt: string;
  updatedAt: string;
  isCurrent: boolean;
}

export interface PageLineageUpstreamLink {
  linkId: string;
  sourcePageId: string;
  sourceCode: string;
  sourceTitle: string;
  sourceEndpointId: string | null;
  sourceEndpointName: string;
  sourceRequirementId: string;
  sourceRequirementCode: string;
  triggerLabel: string;
  linkType: PageLinkType;
  origin: PageLinkOrigin;
  paramsNote: string;
}

export interface PageLineageDownstreamLink {
  linkId: string;
  targetPageId: string | null;
  targetCode: string;
  targetTitle: string;
  targetEndpointId: string | null;
  targetEndpointName: string;
  targetRequirementId: string;
  targetRequirementCode: string;
  triggerLabel: string;
  linkType: PageLinkType;
  origin: PageLinkOrigin;
  paramsNote: string;
  broken: boolean;
}

export interface PageLineageResponse {
  page: PageLineageVersion;
  lineageVersions: PageLineageVersion[];
  upstream: PageLineageUpstreamLink[];
  downstream: PageLineageDownstreamLink[];
  crossEndLinks: Array<
    | ({ direction: 'upstream' } & PageLineageUpstreamLink)
    | ({ direction: 'downstream' } & PageLineageDownstreamLink)
  >;
}

export interface MenuPathsResponse {
  menuPathsByEndpoint: Record<string, string[]>;
}

export function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { text: String(parsed) };
    } catch {
      return { text: raw };
    }
  }
  return {};
}

