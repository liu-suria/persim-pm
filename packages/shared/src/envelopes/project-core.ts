import type {
  DraftPair,
  EndpointItem,
  MilestoneItem,
  PageChangeRole,
  PageItem,
  PrdGradeResult,
  ProjectSummary,
  RequirementItem,
  RequirementPageRefItem
} from '../types.js';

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

export interface ProjectCompleteness {
  endpointsConfigured: number;
  endpointsTotal: number;
  requirementsVersioned: number;
  requirementsTotal: number;
  projectRulesCount: number;
  goldenPagesCount: number;
  hasPublishedSnapshot: boolean;
  apiContractsCount: number;
}

/** GET /api/projects/:id */
export interface ProjectDetailResponse extends ProjectListItem {
  endpoints: EndpointItem[];
  completeness: ProjectCompleteness;
}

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

/** A deleted endpoint's whole UI library, kept on the server for 90 days (ADR-025). */
export interface UiLibraryArchiveSummary {
  id: string;
  endpointCode: string;
  endpointName: string;
  publishedVersion: number;
  itemCount: number;
  gapCount: number;
  sizeBytes: number;
  deletedBy: string;
  createdAt: string;
  expiresAt: string;
}

/** DELETE /api/projects/:id/endpoints/:epId — the archive made of its UI library, if it had one. */
export interface EndpointDeleteResponse {
  ok: true;
  uiLibraryArchive: UiLibraryArchiveSummary | null;
}

/** GET /api/projects/:id/ui-library-archives (admins and PMs) */
export interface UiLibraryArchivesResponse {
  archives: UiLibraryArchiveSummary[];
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

export const PAGE_LINK_KINDS = ['same_end', 'cross_end', 'modal_sub'] as const;
export type PageLinkKind = (typeof PAGE_LINK_KINDS)[number];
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
  draftRequirementCodes?: string[];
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

