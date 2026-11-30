import type {
  DraftPair,
  HumanDeliveryCard,
  ModelPersonaDialect,
  RiskFlagKey,
  EndpointItem,
  MilestoneItem,
  PageChangeRole,
  PageItem,
  PrdGradeResult,
  ProjectSummary,
  RequirementItem,
  RequirementPageRefItem
} from './types.js';

/**
 * v2.7.13 response envelopes for the endpoints the workbench web client calls.
 *
 * Each type describes exactly what the server handler sends (checked there with `satisfies`)
 * and what `apps/web/src/lib/api*.ts` reads (via `requestJson<Envelope>`), so a shape change
 * on either side fails `npm run typecheck` instead of silently returning `[]` / `undefined`.
 * Some endpoints answer with a bare item and others with `{ item }` — the types record that
 * as it is; do not "normalise" a shape here without changing the handler and the client.
 */

// ── Generic acknowledgements ─────────────────────────────────────────────────

export interface OkResponse {
  ok: true;
}

export interface OkIdResponse {
  ok: true;
  id: string;
}

// ── Projects & endpoints ─────────────────────────────────────────────────────

export interface ProjectListItem extends ProjectSummary {
  deletedAt: string | null;
}

/** GET /api/projects, GET /api/projects/trash */
export interface ProjectsListResponse {
  projects: ProjectListItem[];
}

/** POST /api/projects (201) and PATCH /api/projects/:id answer with the bare project. */
export type ProjectResponse = ProjectListItem;

/** POST /api/projects/:id/restore */
export interface ProjectRestoreResponse {
  ok: true;
  project: ProjectListItem;
}

/** DELETE /api/projects/:id (soft delete, or purge with ?purge=1) and DELETE /api/projects/:id/purge */
/** v2.7.14: what a requirement / page move to the trash takes along with it. */
export interface TrashDeleteImpact {
  pages: number;
  milestones: number;
  openWorkOrders: number;
}

/** GET /api/requirements/:id/delete-impact, GET /api/pages/:id/delete-impact */
export interface TrashDeleteImpactResponse {
  impact: TrashDeleteImpact;
}

export interface TrashedRequirementItem {
  id: string;
  code: string;
  title: string;
  deletedAt: string;
  /** Pages trashed together with the requirement (restored with it). */
  pageCount: number;
}

export interface TrashedPageItem {
  id: string;
  code: string;
  title: string;
  deletedAt: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  requirementDeleted: boolean;
}

/** GET /api/projects/:id/trash */
export interface ProjectTrashResponse {
  requirements: TrashedRequirementItem[];
  pages: TrashedPageItem[];
}

/** POST /api/requirements/:id/restore, POST /api/pages/:id/restore */
export interface TrashRestoreResponse {
  ok: true;
  id: string;
  restoredPages: number;
}

export interface ProjectDeleteResponse {
  ok?: true;
  deleted?: true;
  purged?: true;
  id: string;
}

/** GET /api/projects/:id/endpoints */
export interface EndpointsListResponse {
  endpoints: EndpointItem[];
}

/** POST /api/projects/:id/endpoints (201) answers with the bare endpoint. */
export type EndpointCreateResponse = EndpointItem;

/** PATCH /api/projects/:id/endpoints/:epId */
export interface EndpointUpdateResponse {
  endpoint: EndpointItem;
}

// ── Requirements, pages, page refs, page links ───────────────────────────────

/** GET /api/projects/:id/requirements */
export interface RequirementsListResponse {
  requirements: RequirementItem[];
}

/** POST /api/projects/:id/requirements/import-document, both preview and commit. */
export interface RequirementDocumentInput {
  content: string;
  filename?: string;
  defaultPriority?: string;
  endpointId?: string | null;
  preview?: boolean;
  selectedSections?: number[];
  requestId?: string;
}

export interface RequirementDocumentSection {
  index: number;
  title: string;
  summary: string;
}

export interface RequirementDocumentPreview {
  sections: RequirementDocumentSection[];
}

export interface RequirementDocumentResult {
  importedCount: number;
  requirements: Array<{ id: string; code: string; title: string }>;
}

/** POST /api/projects/:id/requirements (201) and PATCH /api/requirements/:id: bare requirement. */
export type RequirementResponse = RequirementItem;

/** Page as returned by the page routes (`mapPageRow`). */
export interface PageRecord extends PageItem {
  sortOrder: number;
  isReusable: boolean;
  menuPath: string;
  canonicalKey: string;
  sourcePageId: string | null;
  baseCode: string;
  versionNum: number;
  legacyCode: string;
  changeRole: PageChangeRole;
  changeNote: string;
  specMd: string;
  entries?: Array<{ code: string; title: string; file: string }>;
}

/** GET /api/projects/:id/pages, scoped work-order list and screen-selector metadata. */
export interface ProjectPagesResponse {
  pages: PageItem[];
}

/** GET /api/requirements/:reqId/pages */
export interface PagesListResponse {
  pages: PageRecord[];
}

/** POST /api/requirements/:reqId/pages (201) and PATCH /api/pages/:id: bare page. */
export type PageResponse = PageRecord;

/** POST /api/requirements/:reqId/pages/clone (201) */
export interface PageCloneResponse {
  page: PageRecord;
  clonedFrom: string;
}

/** GET /api/requirements/:reqId/page-refs */
export interface RequirementPageRefsResponse {
  refs: RequirementPageRefItem[];
}

/** POST /api/requirements/:reqId/page-refs (201) */
export interface RequirementPageRefCreateResponse {
  ref: Omit<RequirementPageRefItem, 'page'>;
}

export type PageLinkKind = 'same_end' | 'cross_end' | 'modal_sub';
export type PageLinkSource = 'auto_scan' | 'manual' | 'ai_declared' | 'flow_rule';

export interface PageLinkRecord {
  id: string;
  projectId: string;
  sourcePageId: string;
  targetPageId: string | null;
  targetCanonicalKey: string;
  targetCode: string;
  triggerLabel: string;
  linkType: PageLinkKind;
  origin: PageLinkSource;
  paramsNote: string;
  broken: boolean;
  createdAt: string;
  updatedAt: string;
}

/** POST /api/projects/:id/page-links (201) */
export interface PageLinkCreateResponse {
  link: PageLinkRecord;
}

/** GET /api/projects/:id/menu-paths */
export interface MenuPathsListResponse {
  menuPathsByEndpoint: Record<string, string[]>;
}

// ── Drafts & milestones ──────────────────────────────────────────────────────

export interface DraftLintIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  suggestion?: string;
}

export interface DraftLintResult {
  passed: boolean;
  errorCount: number;
  warningCount: number;
  issues: DraftLintIssue[];
}

/** GET /api/drafts/:entityType/:entityId: bare draft pair. */
export type DraftResponse = DraftPair;

/** PUT /api/drafts/:entityType/:entityId */
export interface DraftSaveResponse extends DraftPair {
  grade: PrdGradeResult | null;
  lint: DraftLintResult | undefined;
}

/** POST /api/drafts/:entityType/:entityId/restore-previous (and /restore) */
export interface DraftRestoreResponse extends DraftPair {
  grade: PrdGradeResult | null;
}

export interface MilestoneRecord extends MilestoneItem {
  content: string;
  /** v2.7.14: present (true) when an unchanged draft reused the latest milestone. */
  reused?: boolean;
}

/** GET /api/milestones */
export interface MilestonesListResponse {
  milestones: MilestoneRecord[];
}

/** POST /api/milestones (201) and POST /api/drafts/:type/:id/confirm (201): bare milestone. */
export type MilestoneResponse = MilestoneRecord;

export interface FinalizationItem {
  resourceWarning?: string;
  entityType: 'page_html' | 'requirement_prd';
  entityId: string;
  code: string;
  title: string;
  revision: string | null;
  action: 'new' | 'reuse' | 'skip';
  version: number;
  reason: string;
}

export interface AcceptanceDecision {
  action: 'new' | 'reuse' | 'no_draft' | 'keep';
  resultVersion: number;
  actionLabel: string;
}

export interface AcceptanceReceiptItem extends AcceptanceDecision {
  entityType: 'page_html' | 'requirement_prd';
  entityId: string;
}

/** POST /api/requirements/:id/confirm-all */
export interface ConfirmAllResponse {
  ok: true;
  requirementId: string;
  confirmedCount: number;
  skippedCount: number;
  milestones: MilestoneRecord[];
  publicDomain: string | null;
}

// ── Project members, specs, versions ─────────────────────────────────────────

export type MemberRoleKey =
  | 'admin'
  | 'pm'
  | 'designer'
  | 'fullstack'
  | 'frontend'
  | 'backend'
  | 'qa'
  | 'customer'
  | (string & {});

export interface ProjectMemberRecord {
  id: string;
  projectId: string;
  username: string;
  displayName: string;
  role: MemberRoleKey;
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  scopeType: 'project' | 'version' | 'requirement';
  scopeIds: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/projects/:id/members */
export interface ProjectMembersListResponse {
  members: ProjectMemberRecord[];
}

/** POST (201) / PATCH /api/projects/:id/members[/:memberId] */
export interface ProjectMemberResponse {
  member: ProjectMemberRecord;
}

/** Project spec as stored: `value` is the parsed `value_json` (the client derives `valueJson`). */
export type ProjectSpecRecord = {
  id: string;
  projectId: string;
  kind: string;
  key: string;
  label: string;
  value: unknown;
  updatedAt: string;
};

/** GET /api/projects/:id/specs */
export interface ProjectSpecsListResponse {
  specs: ProjectSpecRecord[];
}

/** POST (201) / PATCH /api/projects/:id/specs[/:specId] */
export interface ProjectSpecResponse {
  spec: ProjectSpecRecord;
}

export interface VersionRollout {
  id: string;
  releasedAt: string;
  coverage: string;
  evidence: string;
  requirements: {id: string; code: string; title: string}[];
  recordedBy: string;
}

export interface ProjectVersionRecord {
  id: string;
  projectId: string;
  code: string;
  title: string;
  status: string;
  notes: string;
  plannedDate: string | null;
  launchedDate: string | null;
  sortOrder: number;
  requirementIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** GET /api/projects/:id/versions */
export interface ProjectVersionsListResponse {
  versions: ProjectVersionRecord[];
}

/** POST (201) / PATCH /api/projects/:id/versions[/:versionId] */
export interface ProjectVersionResponse {
  version: ProjectVersionRecord;
}

/** DELETE /api/projects/:id/versions/:versionId */
export interface ProjectVersionDeleteResponse {
  deleted: true;
  id: string;
}

// ── Global search, todos, consistency check ──────────────────────────────────

export interface SearchProjectRow {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
  brandColor: string;
  status: 'active' | 'archived';
  updatedAt: string;
}

export interface SearchRequirementRow {
  id: string;
  projectId: string;
  projectName: string;
  code: string;
  title: string;
  status: string;
  priority: string;
  summary: string;
  prdScore: number | null;
  updatedAt: string;
}

export interface SearchPageRow {
  id: string;
  projectId: string;
  requirementId: string;
  projectName: string;
  code: string;
  baseCode: string;
  versionNum: number;
  legacyCode: string;
  title: string;
  entryFile: string;
  updatedAt: string;
}

export interface SearchFieldRow {
  id: string;
  projectId: string;
  projectName: string;
  kind: string;
  key: string;
  label: string;
  summary: string;
  updatedAt: string;
}

export interface SearchContractRow {
  id: string;
  projectId: string;
  projectName: string;
  requirementId: string | null;
  title: string;
  version: string;
  status: string;
  endpointCount: number;
  updatedAt: string;
}

export interface SearchMilestoneRow {
  /** v2.14.1: for page milestones, the page's requirement (lets search jump to the page). */
  requirementId?: string | null;
  id: string;
  projectId: string;
  projectName: string;
  entityType: string;
  entityId: string;
  version: number;
  label: string;
  note: string;
  confirmedBy: string;
  confirmedAt: string;
}

export interface SearchWorkOrderRow {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  summary: string;
  status: string;
  priority: string;
  assignee: string;
  updatedAt: string;
}

export interface SearchDevIssueRow {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  description: string;
  fromTrack: string;
  toTrack: string;
  category: string;
  status: string;
  updatedAt: string;
}

export interface SearchPromptRow {
  id: string;
  slug: string;
  role: string;
  title: string;
  description: string;
  version: number;
  enabled: boolean;
  updatedAt: string;
}

/** GET /api/search */
export interface SearchKnowledgeRow { id:string; projectId:string; sourceId:string; versionId:string; title:string; statement:string }
export interface SearchRuleRow { id: string; title: string; category: string; projectId: string | null }
export interface SearchResponse {
  rules?: SearchRuleRow[];
  knowledge?: SearchKnowledgeRow[];
  query: string;
  kind: string;
  projects: SearchProjectRow[];
  requirements: SearchRequirementRow[];
  pages: SearchPageRow[];
  fields: SearchFieldRow[];
  contracts: SearchContractRow[];
  milestones: SearchMilestoneRow[];
  workOrders: SearchWorkOrderRow[];
  devIssues: SearchDevIssueRow[];
  prompts: SearchPromptRow[];
}

export type TodoItemKind = 'owner_decision' | 'work_order_review' | 'work_order_scope' | 'open_annotation' | 'open_dev_issue' | 'review_verdict' | 'outcome_review';

export interface TodoItem {
  id: string;
  kind: TodoItemKind;
  projectId: string;
  projectName: string;
  title: string;
  subtitle: string;
  targetTab: string;
  targetId: string;
  requirementId?: string | null;
  pageId?: string | null;
  workOrderId?: string | null;
  priority: string;
  createdAt: string;
}

/** GET /api/todos */
export interface TodosApiResponse {
  summary: {
    total: number;
    workOrderReview: number;
    workOrderScope: number;
    openAnnotations: number;
    openDevIssues: number;
    ownerDecisions?:number;
    outcomeReviews?: number;
    openVerdicts?: number;
  };
  items: TodoItem[];
  nextCursor?: string | null;
}

export interface ConsistencyPageLint {
  pageId: string;
  code: string;
  title: string;
  extractedTerms: string[];
  lint: DraftLintResult;
}

/** GET /api/requirements/:id/consistency-check */
export interface RequirementConsistencyResponse {
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  pageCount: number;
  matchedTerms: string[];
  missingInPrd: string[];
  prdLint: DraftLintResult;
  pageLints: ConsistencyPageLint[];
}

// ── Prototype templates, knowledge rules, prompts, lessons ────────

export type TemplateEndpointKind = 'desktop' | 'mobile' | 'miniprogram' | 'tablet';

export interface PrototypeTemplateRecord {
  id: string;
  slug: string;
  name: string;
  industry: string;
  endpointKind: TemplateEndpointKind;
  description: string;
  designTokens: Record<string, string>;
  sopRules: string;
  skeletonHtml: string;
  isBuiltin: boolean;
  updatedAt: string;
}

/** GET /api/prototype-templates */
export interface PrototypeTemplatesListResponse {
  templates: PrototypeTemplateRecord[];
}

/** GET /api/prototype-templates/:id, POST (201), PATCH */
export interface PrototypeTemplateResponse {
  template: PrototypeTemplateRecord;
}

export type KnowledgeRuleRecord = {
  review?: import('./task-rules.js').RuleReviewDraft;
  scene?: import('./task-rules.js').TaskRuleScene | null;
  builtin?: boolean;
  id: string;
  projectId: string | null;
  scope: 'global' | 'project';
  category: 'skill' | 'rule' | 'template';
  title: string;
  content: string;
  enabled: boolean;
  enforcedByGuardId: string | null;
  enforcedGuardCode: string | null;
  updatedAt: string;
};

/** GET /api/knowledge/rules */
export interface KnowledgeRulesListResponse {
  rules: KnowledgeRuleRecord[];
}

/** POST /api/knowledge/rules (201), PATCH /api/knowledge/rules/:id */
export interface KnowledgeRuleResponse {
  review?: import('./task-rules.js').RuleReviewDraft;
  rule: KnowledgeRuleRecord;
}

/** POST /api/knowledge/rules/:id/rollback and /reset */
export interface KnowledgeRuleOkResponse {
  review?: import('./task-rules.js').RuleReviewDraft;
  ok: true;
  rule: KnowledgeRuleRecord;
}

export type RuleVersionRecord = {
  id: string;
  ruleId: string;
  version: number;
  title: string;
  content: string;
  category: string;
  reason: string;
  changeNote: string;
  changedBy: string;
  createdAt: string;
};

/** GET /api/knowledge/rules/:id/versions */
export interface RuleVersionsListResponse {
  versions: RuleVersionRecord[];
}

/** POST /api/knowledge/rules/purge-disabled, POST /api/prompts/purge-disabled */
export interface PurgeDisabledResponse {
  ok: true;
  deletedCount: number;
}

export type PromptTemplateRole =
  | 'product'
  | 'prd'
  | 'prototype'
  | 'rework'
  | 'frontend'
  | 'backend'
  | 'qa'
  | 'research';

export type PromptTemplateRecord = {
  id: string;
  slug: string;
  role: PromptTemplateRole;
  title: string;
  description: string;
  content: string;
  version: number;
  enabled: boolean;
  updatedAt: string;
};

/** GET /api/prompts */
export interface PromptTemplatesListResponse {
  prompts: PromptTemplateRecord[];
}

/** POST /api/prompts (201), PATCH /api/prompts/:id */
export interface PromptTemplateResponse {
  prompt: PromptTemplateRecord;
}

export type LessonRecord = {
  id: string;
  projectId: string;
  workOrderId: string | null;
  title: string;
  summary: string;
  category: string;
  status: 'candidate' | 'adopted' | 'dismissed';
  adoptedRuleId: string | null;
  createdBy: string;
  createdAt: string;
};

/** GET /api/lessons */
export interface LessonsListResponse {
  lessons: LessonRecord[];
}

/** POST /api/lessons (201) */
export interface LessonResponse {
  lesson: LessonRecord;
}

/** POST /api/lessons/:id/adopt */
export interface LessonAdoptResponse {
  ok: true;
  lesson: LessonRecord;
  rule: KnowledgeRuleRecord;
}

/** POST /api/lessons/:id/dismiss */
export interface LessonDismissResponse {
  ok: true;
  lesson: LessonRecord;
}

// ── Auth, integrations, audit, system ops, notifications ─────────────────────

export interface WorkbenchSessionUser {
  projectScopeMode?: 'all' | 'selected';
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';
}

/** GET /api/auth/me */
export interface AuthMeApiResponse {
  authenticated: boolean;
  user: WorkbenchSessionUser | null;
  authRequired: boolean;
  needsSetup: boolean;
}

/** POST /api/auth/setup (201) and POST /api/auth/login */
export interface AuthUserResponse {
  user: WorkbenchSessionUser;
}

export type IntegrationRecord = {
  id: string;
  projectId: string | null;
  kind: string;
  provider: string;
  name: string;
  /** Secrets are masked by the server. */
  config: Record<string, unknown>;
  enabled: boolean;
  updatedAt: string;
};

/** GET /api/integrations */
export interface IntegrationsListResponse {
  integrations: IntegrationRecord[];
}

/** POST /api/integrations (201) */
export interface IntegrationResponse {
  integration: IntegrationRecord;
}

/** POST /api/integrations/:id/test */
export interface IntegrationTestResponse {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  message: string;
}

export type AuditLogRecord = {
  id: string;
  projectId: string | null;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

/** GET /api/audit-logs */
export interface AuditLogsListResponse {
  logs: AuditLogRecord[];
  nextCursor?: string | null;
}

export const DEFAULT_SITE_SETTINGS = {
  workbenchUrl: 'https://pm.example.com',
  previewUrlTemplate: '{workbenchUrl}/preview/{slug}',
  siteName: '柿柿 AI · 产品工作台',
} as const;

export interface PublicSiteSettings {
  workbenchUrl: string;
  previewUrlTemplate: string;
  siteName: string;
}

/** GET / PATCH /api/system/settings */
export interface SystemSettingsResponse extends PublicSiteSettings {
  proxyUrl?: string;
  proxyConfigured?: boolean;
  proxyForGithub?: boolean;
}

/** POST /api/system/proxy-test */
export interface SystemProxyTestResponse {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  message: string;
}

export interface SqliteBackupEntry {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

/** GET /api/system/db-health */
export type CleanupQueueStatus = Record<'assets' | 'attachments', {
  pending: number; failed: number; retained: number; nextAttemptAt: number | null; lastError: string | null;
}>;

export interface DbHealthResponse {
  cleanupQueue: CleanupQueueStatus;
  backupLabel: string;
  backupScope: string;
  ok: true;
  walMode: boolean;
  dbSizeBytes: number;
  walSizeBytes: number;
  shmSizeBytes: number;
  backupCount: number;
  backups: SqliteBackupEntry[];
}

/** POST /api/system/db-maintenance */
export interface DbMaintenanceResponse {
  cleanupQueue: CleanupQueueStatus;
  backupLabel: string;
  backupScope: string;
  ok: true;
  dbSizeBytes: number;
  walSizeBytes: number;
  checkpointed: boolean;
  backupFile?: string;
  backupCount: number;
}

export interface DuplicateCodeEntry {
  projectId: string;
  code: string;
  count: number;
}

/** GET /api/system/diagnostics */
export interface SystemDiagnosticsResponse {
  version: string;
  dbSizeBytes: number;
  walMode: boolean;
  integrityOk: boolean;
  integrityMessage: string;
  tablesCount: number;
  counts: {
    projects: number;
    requirements: number;
    pages: number;
    milestones: number;
    workOrders: number;
    prompts: number;
    rules: number;
    members: number;
  };
  boundDomains: Array<{ projectId: string; projectName: string; publicDomain: string }>;
  doctor: {
    integrity: string;
    orphanPagesCount: number;
    duplicateRequirementCodes: DuplicateCodeEntry[];
    duplicatePageCodes: DuplicateCodeEntry[];
    trashedProjectsCount: number;
    staleOpenWorkOrdersCount: number;
    healthy: boolean;
  };
}

export interface NotificationRecord {
  id: string;
  projectId: string | null;
  type: string;
  title: string;
  body: string;
  targetTab: string;
  targetId: string | null;
  entityType: string;
  entityId: string | null;
  targetMemberIds: string[];
  isRead: boolean;
  createdAt: string;
}

/** GET /api/notifications */
export interface NotificationsListResponse {
  items: NotificationRecord[];
  unreadCount: number;
}

/** POST /api/notifications/read-all */
export interface NotificationsReadAllResponse {
  ok: true;
  count: number;
}

/** DELETE /api/projects/:id/domain */
export interface DomainUnbindResponse {
  ok: true;
  projectId: string;
}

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
  deliveryKind?: import('./work-order-deliverables.js').WorkOrderDeliveryKind;
  understanding?: string;
  goal?: string;
  inScope?: string;
  outOfScope?: string;
  deliverables?: string[];
  acceptance?: string[];
  openQuestions?: string[];
}

export interface WorkOrderOutputRecord {
  type: 'requirement' | 'prd' | 'page';
  id: string;
  code?: string;
  title?: string;
  updatedAt: string;
}

export interface WorkOrderPipelineRecord {
  deliveryKind: import('./work-order-deliverables.js').WorkOrderDeliveryKind;
  deliveryReport?: import('./work-order-deliverables.js').WorkOrderDeliveryReport;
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
  ruleScene?: import('./task-rules.js').TaskRuleScene | null;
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
  executionInstruction?: import('./work-order-executions.js').WorkOrderStepInstruction;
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
  token?: string | null;
  sharePath?: string | null;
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
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

/** GET /api/projects/:id/dev-tokens */
export interface DevTokensListResponse {
  tokens: DevTokenRecord[];
}

/** POST /api/projects/:id/dev-tokens (201): the raw token is only returned once. */
export interface DevTokenCreateResponse {
  token: string;
  item: DevTokenRecord;
}

/** POST /api/projects/:id/dev-tokens/:tokenId/revoke */
export interface DevTokenRevokeResponse {
  item: DevTokenRecord;
}
