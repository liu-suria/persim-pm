import type {
  AskFirstPolicyConfig,
  CustomLintGuardItem,
  HumanDeliveryCard,
  ModelPersonaDialect,
  ModelPersonaRecommendation,
  ProjectDictionaries,
  ProjectStatusConfigs,
  RiskFlagKey,
  SiblingImpactItem
} from './types.js';

/**
 * v2.7.10 shared API contracts. The server checks its handler results with `satisfies`, the
 * web client imports the same types, so a shape change breaks the build on both sides instead
 * of failing silently at runtime. Extend this file as endpoints are migrated.
 */

export type StatusScopeKind = 'version' | 'requirement' | 'page';

export interface StatusConfigsResponse {
  statusConfigs: ProjectStatusConfigs;
  defaults?: ProjectStatusConfigs;
}

export interface StatusUsageItem {
  key: string;
  count: number;
  configured: boolean;
  enabled: boolean;
}

export interface StatusUsageResponse {
  usage: Record<StatusScopeKind, StatusUsageItem[]>;
}

export interface StatusMigrateResponse {
  ok: true;
  kind: StatusScopeKind;
  from: string;
  to: string;
  migrated: number;
}

export interface StatusRenameResponse extends StatusMigrateResponse {
  statusConfigs: ProjectStatusConfigs;
}

export interface DictionariesResponse {
  dictionaries: ProjectDictionaries;
  defaults?: ProjectDictionaries;
}

export type WorkbenchUserRole = 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';

export interface WorkbenchUser {
  id: string;
  username: string;
  displayName: string;
  role: WorkbenchUserRole;
  disabled: boolean;
  disabledAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  projectScopeMode: 'all' | 'selected';
  /** In selected mode an empty list grants no project access. */
  projectIds: string[];
  /** Created while workbench sign-in was turned off (anyone reaching the instance could do that). */
  createdWhileAuthOff?: boolean;
}

export interface WorkbenchUsersResponse {
  users: WorkbenchUser[];
  roles: readonly WorkbenchUserRole[];
}

export interface WorkbenchUserResponse {
  user: WorkbenchUser;
}

export interface TwoFactorStatusResponse {
  enabled: boolean;
  enabledAt: string | null;
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauthUrl: string;
}

export interface MetricsResponse {
  version: string;
  process: { uptimeSec: number; rssBytes: number; heapUsedBytes: number; node: string };
  requests: {
    total: number;
    byStatus: Record<string, number>;
    topRoutes: Array<{ route: string; count: number; errors: number; avgMs: number; p95Ms: number; maxMs: number }>;
  };
  database: {
    walMode: boolean;
    dbSizeBytes: number;
    walSizeBytes: number;
    backupCount: number;
    newestBackupAt: string | null;
    newestBackupAgeSec: number | null;
  };
}

// ── v2.7.11 AI governance ─────────────────────────────────────────────────────

export interface RiskFlagVocabItem {
  key: string;
  label: string;
  deepChecks: string[];
  preferredPersona: 'claude' | 'codex' | 'gemini' | null;
}

export interface ModelPersonaVocabItem {
  key: ModelPersonaDialect;
  label: string;
  bestFor: string;
}

/** Governance keys added to the dev handoff `vocabulary` (alongside statuses and dictionaries). */
export interface GovernanceVocabulary {
  riskFlags: RiskFlagVocabItem[];
  modelPersonas: ModelPersonaVocabItem[];
  siblingCheckStatuses: Array<{ key: 'pending' | 'checked' | 'not_applicable'; label: string }>;
  circuitBreakerActions: Array<{ key: 'force_pass_with_todo' | 'final_locked_rework' | 'switch_persona'; label: string }>;
}

export interface WorkOrderGovernanceStateResponse {
  workOrderId: string;
  modelPersona: ModelPersonaDialect;
  recommendation: ModelPersonaRecommendation;
  riskFlags: RiskFlagKey[];
  /** The project's enabled risk-flag dictionary, for labels and checkboxes. */
  riskFlagOptions: RiskFlagVocabItem[];
  reworkCount: number;
  circuitBreakerTriggered: boolean;
  circuitBreakerResolution: string;
  styleProbeMode: boolean;
  selectedStyleEntry: string;
  humanDeliveryCard: HumanDeliveryCard | null;
  siblingChecklist: SiblingImpactItem[];
}

export interface RoutingPreviewResponse {
  recommendation: ModelPersonaRecommendation;
  riskFlagOptions: RiskFlagVocabItem[];
}

export interface AskFirstPolicyResponse {
  policy: AskFirstPolicyConfig;
}

export interface DialectRulebookItem {
  filename: string;
  dialect: 'claude' | 'codex' | 'gemini';
  content: string;
  activeRuleCount: number;
  guardSlimmedCount: number;
}

export interface DialectRulebooksResponse {
  rulebooks: DialectRulebookItem[];
}

export interface LintGuardsResponse {
  guards: CustomLintGuardItem[];
}

export interface LintGuardResponse {
  guard: CustomLintGuardItem;
  baseline?: { scannedCount: number; exemptCount: number };
}

export interface LintGuardDryRunHit {
  entityType: 'page_html' | 'requirement_prd';
  entityId: string;
  code: string;
  title: string;
  snippet: string;
}

export interface LintGuardDryRunResponse {
  scannedCount: number;
  violationCount: number;
  hits: LintGuardDryRunHit[];
}

export interface PageCopyBundleResponse {
  pageId: string;
  pageCode: string;
  pageTitle: string;
  endpointName: string;
  requirementTitle: string;
  extractedTexts: {
    headings: string[];
    buttons: string[];
    placeholders: string[];
    longHelperSentences: string[];
  };
  specMd: string;
  advisorPrompt: string;
}
