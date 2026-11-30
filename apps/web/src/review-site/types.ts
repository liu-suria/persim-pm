export interface SiteContextReview {
  mode: 'formal-review';
  project: {
    id: string;
    slug: string;
    name: string;
    company?: string | null;
    description?: string | null;
    brandColor?: string | null;
    brandLogoUrl?: string | null;
    publicDomain?: string | null;
  };
  authenticated: boolean;
  authType: 'workbench' | 'member' | 'guest' | null;
  member?: {
    id: string;
    username: string;
    displayName: string;
    role: string;
    canViewPrd?: boolean;
    canDownloadPrd?: boolean;
    canViewStatus?: boolean;
    canViewStatusLogs?: boolean;
    canChangeStatus?: boolean;
    allowedReviewStatuses?: string[];
    allowedVersionStatuses?: string[];
    canUseDevPrompt?: boolean;
    promptMode?: 'dev' | 'qa' | null;
    canViewContracts?: boolean;
    canViewDevIssues?: boolean;
    scopeType?: 'project' | 'version' | 'requirement';
    scopeIds?: string[];
  } | null;
  guest?: {
    linkId: string;
    watermark?: string | null;
    allowPrdDownload?: boolean;
    scopeType?: string;
    scopeId?: string | null;
    scopeIds?: string[];
  } | null;
}

export interface ReviewEndpoint {
  id: string;
  projectId: string;
  code: string;
  name: string;
  kind: string;
  codePrefix?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  deviceFrame?: 'auto' | 'phone' | 'tablet' | 'none';
  logoUrl?: string | null;
  brandColor?: string | null;
  techStack?: string | null;
  status?: string | null;
}

export interface ReviewRequirement {
  id: string;
  projectId: string;
  endpointId: string | null;
  code: string;
  title: string;
  status: string;
  priority: string;
  docMode?: 'prd' | 'quick_spec';
  summary?: string | null;
  confirmedVersion: number;
  confirmedAt?: string | null;
  prdScore: number | null;
  pinned?: boolean;
  previewMarkdown: string | null;
  previewSource: 'milestone' | 'draft' | 'empty' | 'snapshot';
  updatedAt?: string | null;
}

export interface ReviewPageEntry {
  code: string;
  title: string;
  file: string;
}

export interface ReviewPage {
  id: string;
  projectId: string;
  requirementId: string;
  endpointId: string | null;
  code: string;
  baseCode?: string;
  versionNum?: number;
  legacyCode?: string;
  changeRole?: 'new' | 'modified' | 'context';
  changeNote?: string;
  changeItems?: import('@persim/shared').PageChangeItem[];
  specMd?: string;
  isReusable?: boolean;
  title: string;
  entryFile: string;
  entries?: ReviewPageEntry[];
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  status?: string | null;
  sortOrder?: number;
  confirmedVersion: number;
  confirmedAt?: string | null;
  previewHtml: string;
  previewSource: 'milestone' | 'draft' | 'empty' | 'snapshot';
  updatedAt?: string | null;
}

export interface ReviewRequirementPageRef {
  id: string;
  projectId: string;
  requirementId: string;
  pageId: string;
  role: 'context' | 'reference';
  note: string;
  sortOrder: number;
  createdAt: string;
}

export interface ReviewPageLink {
  id: string;
  sourcePageId: string;
  targetPageId: string | null;
  targetCanonicalKey: string;
  targetCode: string;
  triggerLabel: string;
  linkType: string;
  origin: string;
  paramsNote: string;
  requirementId?: string | null;
}

export interface ReviewSpecialSpec {
  id: string;
  key: string;
  label: string;
  category: string;
  markdown: string;
  updatedAt?: string;
}

export interface RelatedPageVersion {
  pageId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  code: string;
  title: string;
  entryFile?: string;
  entries?: ReviewPageEntry[];
  updatedAt?: string;
  isCurrent: boolean;
}

export interface ReviewMilestone {
  id: string;
  projectId: string;
  entityType: string;
  entityId: string;
  version: number;
  label: string;
  note?: string | null;
  contentHash?: string | null;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
}

export interface ReviewContractOperation {
  method: string;
  path: string;
  summary?: string;
}

export interface ReviewContract {
  specHash: string;
  id: string;
  projectId?: string;
  requirementId?: string | null;
  title: string;
  version: string;
  format: string;
  status?: string;
  endpointCount?: number;
  pathsSummary?: ReviewContractOperation[];
  pathsSummaryJson?: string | null;
  alignment?: {
    status: 'aligned' | 'warning' | 'mismatch';
    checkedCount: number;
    matchedFields: string[];
    missingFields: Array<{ key: string; label: string }>;
    conflicts: Array<{ key: string; label: string; expectedType: string; actualType: string }>;
  };
  diff?: {
    added: ReviewContractOperation[];
    removed: ReviewContractOperation[];
    breaking: Array<{ kind: string; message: string }>;
  };
  acks?: Array<{
    track: string;
    actor: string;
    version: string;
    note?: string;
    createdAt: string;
  }>;
  specText?: string;
  updatedAt?: string | null;
}

export interface ReviewApiDocLink {
  id: string;
  key: string;
  type: string;
  url: string;
  endpointId?: string | null;
  note?: string;
  updatedAt?: string;
}

export interface ReviewUpdateRecord {
  id: string;
  title: string;
  content: string;
  publishedAt: string;
  requirementIds: string[];
  pageIds: string[];
}

export interface ReviewStatusHistoryItem {
  id: string;
  kind: 'requirement' | 'page' | 'version';
  entityId: string;
  entityCode?: string;
  entityTitle?: string;
  requirementId?: string | null;
  requirementCode?: string;
  requirementTitle?: string;
  beforeStatus: string;
  afterStatus: string;
  actor: string;
  origin?: string;
  createdAt: string;
}

export interface ReviewDevIssueReply {
  id?: string;
  authorName: string;
  authorRole?: string | null;
  content: string;
  createdAt: string;
}

export interface ReviewDevIssue {
  id: string;
  projectId: string;
  requirementId?: string | null;
  pageId?: string | null;
  title: string;
  description?: string | null;
  category?: string;
  priority?: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed' | string;
  authorName: string;
  authorRole?: string | null;
  assigneeName?: string | null;
  replies?: ReviewDevIssueReply[];
  createdAt: string;
  updatedAt?: string | null;
}

export interface ReviewGuestSession {
  linkId: string;
  projectId: string;
  milestoneId: string | null;
  scopeType: string;
  scopeId?: string | null;
  scopeIds: string[];
  watermark: string;
  label: string;
  exp: number;
}

export interface ReviewMemberPermissions {
  normalizedRole?: string;
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  canViewStatus?: boolean;
  canViewStatusLogs?: boolean;
  canChangeStatus?: boolean;
  allowedReviewStatuses?: string[];
  allowedVersionStatuses?: string[];
  canUseDevPrompt?: boolean;
  promptMode?: 'dev' | 'qa' | null;
  canViewContracts?: boolean;
  canViewDevIssues?: boolean;
  scopeType?: 'project' | 'version' | 'requirement';
  scopeIds?: string[];
}

export interface ReviewVersion {
  id: string;
  projectId: string;
  code: string;
  title: string;
  status: string;
  notes?: string;
  plannedDate?: string | null;
  launchedDate?: string | null;
  sortOrder?: number;
  requirementIds: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ReviewActiveSnapshot {
  id: string;
  versionLabel: string;
  note?: string | null;
  activatedAt?: string | null;
  requirementCount?: number;
  pageCount?: number;
}

export interface ReviewStatusItemConfig {
  key: string;
  label: string;
  shortLabel?: string;
  mark?: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  barColor: string;
  darkTextColor?: string;
  isFilled?: boolean;
  isStrikethrough?: boolean;
  separatorBefore?: boolean;
  enabled?: boolean;
  isDefault?: boolean;
}

export interface ReviewProjectStatusConfigs {
  version: ReviewStatusItemConfig[];
  requirement: ReviewStatusItemConfig[];
  page: ReviewStatusItemConfig[];
}

export interface ReviewFlowVersionRef {
  pageId: string;
  code: string;
  versionNum: number;
  title: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  updatedAt: string;
}

export interface ReviewFlowNode {
  id: string;
  flowId: string;
  pageId: string;
  parentNodeId: string | null;
  nodeRole: 'new' | 'modified' | 'reused';
  triggerLabel: string;
  sortOrder: number;
  page: {
    id: string;
    code: string;
    baseCode: string;
    versionNum: number;
    title: string;
    requirementId: string;
    requirementCode: string;
    requirementTitle: string;
    endpointId: string | null;
    canonicalKey: string;
    entryFile: string;
  };
  versionChain: ReviewFlowVersionRef[];
  latestVersion: ReviewFlowVersionRef | null;
  previousVersion: ReviewFlowVersionRef | null;
  branches: ReviewFlowNode[];
}

export interface ReviewRequirementFlow {
  id: string;
  projectId: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  projectFlowId?: string | null;
  projectFlowCode?: string;
  endpointId: string | null;
  endpointName: string;
  title: string;
  description: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  nodes: ReviewFlowNode[];
}

export interface ReviewDataResponse {
  project: {
    id: string;
    slug: string;
    name: string;
    company?: string | null;
    summary?: string | null;
    brandColor?: string | null;
    logoUrl?: string | null;
    publicDomain?: string | null;
    status?: string | null;
    updatedAt?: string | null;
  };
  endpoints: ReviewEndpoint[];
  versions?: ReviewVersion[];
  requirements: ReviewRequirement[];
  pages: ReviewPage[];
  requirementPageRefs?: ReviewRequirementPageRef[];
  pageLinks?: ReviewPageLink[];
  flowRules?: import('@persim/shared').PageFlowRule[];
  requirementFlows?: ReviewRequirementFlow[];
  pageNotifications?: import('@persim/shared').PageNotificationRule[];
  specialSpecs?: ReviewSpecialSpec[];
  milestones: ReviewMilestone[];
  contracts?: ReviewContract[];
  apiDocs?: ReviewApiDocLink[];
  updateRecords?: ReviewUpdateRecord[];
  statusHistory?: ReviewStatusHistoryItem[];
  guestSession?: ReviewGuestSession | null;
  memberPermissions?: ReviewMemberPermissions | null;
  canChangeStatus?: boolean;
  activeSnapshot?: ReviewActiveSnapshot | null;
  menuPathsByEndpoint?: Record<string, string[]>;
  statusConfigs?: ReviewProjectStatusConfigs;
  dictionaries?: import('@persim/shared').ProjectDictionaries;
}

export interface ReviewAnnotationComment {
  id: string;
  annotationId: string;
  projectId: string;
  authorName: string;
  authorRole?: string | null;
  content: string;
  createdAt: string;
}

export interface ReviewAnnotation {
  id: string;
  projectId: string;
  pageId?: string | null;
  workOrderId?: string | null;
  targetType: string;
  targetId?: string | null;
  category: string;
  anchorText?: string | null;
  xPct?: number | null;
  yPct?: number | null;
  content: string;
  status: 'open' | 'resolved' | 'dismissed' | string;
  authorName: string;
  authorRole?: string | null;
  comments?: ReviewAnnotationComment[];
  createdAt: string;
  updatedAt?: string | null;
}

export type SelectionTarget =
  | { type: 'requirement'; id: string }
  | { type: 'page'; id: string };

export type ViewMode = 'home' | 'version' | 'requirements' | 'pages';

export type RequirementTab = 'overview' | 'prd' | 'pages';

export type MainSelection =
  | { type: 'home' }
  | { type: 'version'; versionId: string }
  | { type: 'requirement'; id: string; tab?: RequirementTab }
  | { type: 'page'; id: string };

export interface PendingPin {
  xPct: number;
  yPct: number;
  entryCode?: string;
  entryFile?: string;
  entryTitle?: string;
}

export interface StatusContextMenuState {
  x: number;
  y: number;
  kind: 'version' | 'requirement' | 'page';
  id: string;
  title: string;
  code?: string;
  currentStatus: string;
}

export function resolveBrandColor(color?: string | null): string {
  const trimmed = (color ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : '#059669';
}

export interface PageLineageUpstreamItem {
  linkId: string;
  sourcePageId: string;
  sourceCode: string;
  sourceTitle: string;
  sourceEndpointId?: string | null;
  sourceEndpointName?: string;
  sourceRequirementId?: string;
  sourceRequirementCode?: string;
  requirementId?: string | null;
  triggerLabel: string;
  linkType: string;
  origin?: string;
  paramsNote?: string;
}

export interface PageLineageDownstreamItem {
  linkId: string;
  targetPageId: string | null;
  targetCode: string;
  targetTitle: string;
  targetEndpointId?: string | null;
  targetEndpointName?: string;
  targetRequirementId?: string;
  targetRequirementCode?: string;
  requirementId?: string | null;
  triggerLabel: string;
  linkType: string;
  origin?: string;
  paramsNote?: string;
  broken?: boolean;
}

export interface PageLineageData {
  upstream: PageLineageUpstreamItem[];
  downstream: PageLineageDownstreamItem[];
}
