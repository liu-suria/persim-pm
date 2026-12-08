import type { PublicSiteSettings, SystemSettingsResponse } from '@persim/shared';

/** System settings, site context, domain provisioning and diagnostics. */
// System Settings, Site Context & Notifications (v2.0.4)

export type SystemSettings = SystemSettingsResponse;

export interface SiteContextWorkbench extends PublicSiteSettings {
  mode: 'workbench';
}

export interface SiteContextReview {
  /** ADR-024: opaque key of the viewer the comment routes authorize, as of this answer. */
  viewer?: string;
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
  /** Served on the project's own domain: workbench sign-in never applies there. */
  hostPinned?: boolean;
  authType: 'workbench' | 'member' | 'guest' | null;
  /** The server lets this viewer save the flow board (product editors in the workbench). */
  canEditBoard?: boolean;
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

export type SiteContext = SiteContextWorkbench | SiteContextReview;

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
