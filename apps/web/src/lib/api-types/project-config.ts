import type { MemberRoleKey, WorkbenchSessionUser } from '@persim/shared';

/** Project configuration: auth, members, endpoint style kits, specs, dev tokens and integrations. */
export interface AuthMeResponse {
  authRequired: boolean;
  needsSetup: boolean;
  user: WorkbenchSessionUser | null;
}

export type MemberScopeType = 'project' | 'version' | 'requirement';

export interface CreateProjectMemberInput {
  username: string;
  displayName: string;
  role: MemberRoleKey;
  password: string;
  canViewPrd?: boolean;
  canDownloadPrd?: boolean;
  scopeType?: MemberScopeType;
  scopeIds?: string[];
}

export interface UpdateProjectMemberPatch {
  displayName?: string;
  role?: MemberRoleKey;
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
  noticePending?: boolean;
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
  publicationRequestId?: string;
  noticeMemberIds?: string[];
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

export type DevTokenItem = import('@persim/shared').DevTokenRecord;

export type DevTokenTrack = DevTokenItem['track'];

export interface CreateDevTokenInput {
  label: string;
  track: DevTokenTrack;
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
