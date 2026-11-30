export type SiteMode = 'workbench' | 'internal-preview' | 'formal-review';

export type DraftEntityType = 'requirement_prd' | 'page_html';
export type DraftSlot = 'current' | 'previous';

export type RequirementStatus =
  | 'idea'
  | 'draft'
  | 'in_review'
  | 'confirmed'
  | 'in_dev'
  | 'shipped'
  | 'archived'
  | (string & {});

export interface StatusItemConfig {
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
  /** v2.7.5: member roles allowed to set this status; empty = any role with status permission. */
  allowedRoles?: string[];
}

export interface ProjectStatusConfigs {
  version: StatusItemConfig[];
  requirement: StatusItemConfig[];
  page: StatusItemConfig[];
}

export interface ProjectSummary {
  id: string;
  slug: string;
  name: string;
  company: string;
  summary: string;
  brandColor: string;
  logoUrl: string | null;
  publicDomain: string | null;
  requirementCodePrefix?: string;
  timeZone?: string;
  status: 'active' | 'archived';
  requirementCount: number;
  pageCount: number;
  openWorkOrderCount: number;
  openIssueCount: number;
  updatedAt: string;
}

export interface PriorityDictItem {
  key: string;
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  isDefault?: boolean;
  enabled?: boolean;
}

export interface MemberRoleDictItem {
  key: string;
  label: string;
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  canChangeStatus: boolean;
  canEditSpec: boolean;
  canUseDevPrompt: boolean;
  canViewContracts: boolean;
  canViewStatusLogs: boolean;
  defaultTrack?: 'frontend' | 'backend' | 'fullstack' | 'product';
  promptMode?: 'dev' | 'qa' | null;
  enabled?: boolean;
}

export interface AnnotationCategoryDictItem {
  key: string;
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  defaultTrack?: 'frontend' | 'backend' | 'fullstack' | 'product';
  enabled?: boolean;
}

export interface SimpleDictItem {
  key: string;
  label: string;
  enabled?: boolean;
}

export interface DisplayStyleDictItem {
  key: string;
  label: string;
  promptHint?: string;
  enabled?: boolean;
}

export interface PageChangeRoleDictItem {
  key: string;
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  isDashed?: boolean;
  includeInCurrentDev: boolean;
  enabled?: boolean;
}

export interface BadgeDictItem {
  key: string;
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  enabled?: boolean;
}

export interface DevIssueStatusDictItem extends BadgeDictItem {
  /** v2.7.5: counts as an unresolved issue (handoff lists, badges, todo counts). */
  isOpen?: boolean;
}

export interface SpecSnippetDictItem {
  key: string;
  label: string;
  snippet: string;
  enabled?: boolean;
}

export interface ProjectDictionaries {
  priorities: PriorityDictItem[];
  memberRoles: MemberRoleDictItem[];
  annotationCategories: AnnotationCategoryDictItem[];
  fieldTypes: SimpleDictItem[];
  displayStyles: DisplayStyleDictItem[];
  pageChangeRoles: PageChangeRoleDictItem[];
  pageLinkTypes: BadgeDictItem[];
  specQuickSnippets: SpecSnippetDictItem[];
  specialSpecCategories: SimpleDictItem[];
  devIssueStatuses: DevIssueStatusDictItem[];
  devIssueCategories: SimpleDictItem[];
  riskFlags: RiskFlagDictItem[];
}

export type EndpointDeviceFrame = 'auto' | 'phone' | 'tablet' | 'none';

export interface EndpointItem {
  id: string;
  projectId: string;
  code: string;
  name: string;
  kind: 'mobile' | 'desktop' | 'miniprogram' | 'h5' | 'tablet' | (string & {});
  codePrefix?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  deviceFrame?: EndpointDeviceFrame;
  logoUrl: string | null;
  brandColor: string;
  techStack: string;
  templateId?: string | null;
  /** Endpoint business profile fields (v2.19) for Agent & built-in AI context */
  description?: string;
  targetUsers?: string[];
  supportedFeatures?: string;
  navigationNotes?: string;
  /** Preset standard menu/directory paths for this endpoint (e.g. "首页 / 家庭维修", "维修服务 / 类目管理") */
  presetMenuPaths?: string[];
  status: 'active' | 'archived';
}

export interface RequirementItem {
  id: string;
  projectId: string;
  endpointId: string | null;
  endpointIds?: string[];
  code: string;
  title: string;
  status: RequirementStatus;
  reviewStatus?: string;
  priority: 'p0' | 'p1' | 'p2' | (string & {});
  docMode?: 'prd' | 'quick_spec';
  jtbdJson: string | null;
  summary: string;
  confirmedVersion: number;
  confirmedAt: string | null;
  hasCurrentDraft: boolean;
  hasPreviousDraft: boolean;
  pageCount: number;
  prdScore: number | null;
  pinned?: boolean;
  updatedAt: string;
}

export type PageChangeRole = 'new' | 'modified' | 'context' | (string & {});

export interface PageItem {
  id: string;
  projectId: string;
  requirementId: string;
  endpointId: string | null;
  code: string;
  baseCode?: string;
  versionNum?: number;
  legacyCode?: string;
  changeRole?: PageChangeRole;
  changeNote?: string;
  specMd?: string;
  menuPath?: string;
  canonicalKey?: string;
  sourcePageId?: string | null;
  isReusable?: boolean;
  title: string;
  entryFile: string;
  entries?: Array<{ code: string; title: string; file: string }>;
  /** v2.15: UI library version the page HTML was last saved with (0 = none). */
  uiLibraryVersion?: number;
  confirmedVersion: number;
  confirmedAt: string | null;
  hasCurrentDraft: boolean;
  hasPreviousDraft: boolean;
  updatedAt: string;
}

export interface RequirementPageRefItem {
  id: string;
  projectId: string;
  requirementId: string;
  pageId: string;
  role: 'context' | 'reference';
  note: string;
  sortOrder: number;
  createdAt: string;
  page?: {
    id: string;
    code: string;
    baseCode: string;
    versionNum: number;
    legacyCode: string;
    title: string;
    endpointId: string | null;
    endpointName?: string | null;
    endpointKind?: string | null;
    requirementId: string;
    menuPath: string;
    confirmedVersion: number;
    reviewStatus: string;
  };
}

export interface DraftPair {
  revision: string | null;
  entityType: DraftEntityType;
  entityId: string;
  current: {
    content: string;
    contentHash: string;
    note: string;
    updatedBy: string;
    updatedAt: string;
  } | null;
  previous: {
    content: string;
    contentHash: string;
    note: string;
    updatedBy: string;
    updatedAt: string;
  } | null;
}

export interface MilestoneItem {
  id: string;
  projectId: string;
  entityType: 'requirement_prd' | 'page_html' | 'review_snapshot';
  entityId: string;
  version: number;
  label: string;
  note: string;
  contentHash: string;
  confirmedBy: string;
  confirmedAt: string;
}

export interface PrdGradeCheck {
  id: string;
  category: 'core' | 'nine_states' | 'data_boundary' | 'delivery';
  label: string;
  passed: boolean;
  suggestion: string;
}

export interface PrdPendingDecision {
  question: string;
  line?: number;
}

export interface PrdGradeResult {
  /** Section coverage retained separately from the quality score. */
  structureScore: number;
  pendingDecisions: PrdPendingDecision[];
  score: number;
  level: 'excellent' | 'good' | 'needs_work';
  passedCount: number;
  totalCount: number;
  checks: PrdGradeCheck[];
}

export interface IdeaBlueprint {
  title: string;
  summary: string;
  jtbd: string;
  targetUsers: string[];
  coreFlow: string[];
  nonGoals: string[];
  successMetrics: string[];
  generatedPrdMarkdown: string;
}

// ── Multi-Model Collaboration & AI Governance Engine ────────────────────────

export type ModelPersonaDialect = 'auto' | 'claude' | 'codex' | 'gemini';

/** Built-in high-risk flags; projects may add their own keys in the `riskFlags` dictionary (v2.7.11). */
export type BuiltinRiskFlagKey = 'financial' | 'auth_permission' | 'external_notify' | 'destructive_state';
export type RiskFlagKey = BuiltinRiskFlagKey | (string & {});

/** v2.7.11 project dictionary item for high-risk flags (labels, colours, deep-audit checks, routing). */
export interface RiskFlagDictItem {
  key: string;
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  /** Checklist appended to briefs and the dev handoff when the flag is ticked. */
  deepChecks?: string[];
  /** When set, a ticked flag routes the work order to this model tier. */
  preferredPersona?: 'claude' | 'codex' | 'gemini' | null;
  enabled?: boolean;
}

export interface HumanDeliveryCard {
  visibleChanges: string;
  alignedSiblings: string;
  pendingDecisions?: string;
  submittedBy?: string;
  submittedAt?: string;
}

export interface SiblingImpactItem {
  id: string;
  category: 'upstream' | 'downstream' | 'cross_end' | 'sub_screen_state';
  label: string;
  detail: string;
  pageId?: string;
  pageCode?: string;
  endpointName?: string;
  status: 'pending' | 'checked' | 'not_applicable';
  note?: string;
}

export interface CustomLintGuardItem {
  id: string;
  projectId: string | null;
  scope: 'global' | 'project';
  code: string;
  title: string;
  targetType: 'page_html' | 'requirement_prd';
  endpointKind: string;
  matchMode: 'forbidden_regex' | 'required_regex';
  pattern: string;
  severity: 'error' | 'warning';
  fixHint: string;
  baselineExemptEntityIds: string[];
  linkedRuleId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AskFirstPolicyConfig {
  mustAskItems: string[];
  autoProceedItems: string[];
  reportingRules: string[];
}

export interface ModelPersonaRecommendation {
  recommendedPersona: 'claude' | 'codex' | 'gemini';
  personaLabel: string;
  reason: string;
  delegationAdvice: 'inline_self' | 'delegate_specialist' | 'dual_blind_first';
  delegationTip: string;
}
