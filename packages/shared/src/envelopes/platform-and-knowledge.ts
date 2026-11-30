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
} from '../types.js';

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
  review?: import('../task-rules.js').RuleReviewDraft;
  scene?: import('../task-rules.js').TaskRuleScene | null;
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
  review?: import('../task-rules.js').RuleReviewDraft;
  rule: KnowledgeRuleRecord;
}

/** POST /api/knowledge/rules/:id/rollback and /reset */
export interface KnowledgeRuleOkResponse {
  review?: import('../task-rules.js').RuleReviewDraft;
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
  isBuiltin?: boolean;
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

