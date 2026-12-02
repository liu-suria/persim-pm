import { resolveActiveProject } from '../../utils/primitives.js';
import { safeParseJson } from '../../utils/json.js';
import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import { runTransaction } from '../../db/connection.js';
import { isBuiltinStatusKey } from '@persim/shared';
import { randomBytes } from 'node:crypto';
import { createLoginThrottle, loginThrottleKey, verifyPasswordConstantTime } from '../../utils/login-guard.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EndpointDeviceFrame, EndpointItem, ProjectDictionaries } from '@persim/shared';
import {
  DEFAULT_PROJECT_DICTIONARIES,
  loadProjectDictionaries,
  saveProjectDictionaries
} from './dictionaries.js';
import {
  hashPassword,
  logAudit,
  signToken,
  verifyPassword,
  verifySignedToken
} from '../../utils/crypto.js';
import { createId, nowIso, sha256, slugify } from '../../utils/ids.js';
import {
  MEMBER_SCOPE_TYPES,
  isValidMemberRoleInput,
  normalizeMemberRole,
  normalizeScopeType,
  parseScopeIdsJson,
  type LegacyProjectMemberRole,
  type MemberScopeType,
  type ProjectMemberRole
} from './permissions.js';
import {
  DEFAULT_STATUS_CONFIGS,
  isValidProjectStatus,
  lifecycleForReviewStatus,
  loadProjectStatusConfigs,
  saveProjectStatusConfigs,
  StatusConfigValidationError,
  type StatusItemConfig
} from './status-config.js';

// Shared helpers for the project-config route modules (split out in v2.7.7).
export const MEMBER_COOKIE_NAME = 'suria_v2_member';
export const MEMBER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type { MemberScopeType, ProjectMemberRole };
export type DevTokenTrack = 'frontend' | 'backend' | 'fullstack' | 'product';

export const VALID_TOKEN_TRACKS: DevTokenTrack[] = ['frontend', 'backend', 'fullstack', 'product'];
export type EndpointKind = 'mobile' | 'desktop' | 'miniprogram' | 'h5' | 'tablet' | (string & {});

export interface ProjectMemberRow {
  id: string;
  project_id: string;
  username: string;
  display_name: string;
  role: LegacyProjectMemberRole;
  password_hash: string;
  can_view_prd: number;
  can_download_prd: number;
  scope_type?: string | null;
  scope_ids_json?: string | null;
  enabled: number;
  session_version?: number;
  created_at: string;
  updated_at: string;
}


export interface ProjectSpecRow {
  id: string;
  project_id: string;
  kind: string;
  key: string;
  label: string;
  value_json: string;
  updated_at: string;
}

export interface DevTokenRow {
  id: string;
  project_id: string;
  label: string;
  track: DevTokenTrack;
  token_hash: string;
  token_prefix: string;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
  issued_by_user_id?: string | null;
  issued_by_role?: string | null;
  review_owner?: string | null;
}

export interface MemberSessionPayload {
  memberId: string;
  projectId: string;
  username: string;
  displayName: string;
  role: ProjectMemberRole;
  canViewPrd: boolean;
  canDownloadPrd: boolean;
  scopeType: MemberScopeType;
  scopeIds: string[];
  exp: number;
  version?: number;
}

export function isSecureRequest(request: FastifyRequest): boolean {
  // request.protocol honours X-Forwarded-Proto only from trusted proxies.
  return request.protocol === 'https';
}

export function resolveProject(db: DatabaseSync, idOrSlug: string): { id: string } | undefined {
  const project = resolveActiveProject(db, idOrSlug);
  return project ? { id: project.id } : undefined;
}

export function mapMemberRow(row: ProjectMemberRow) {
  const scopeType = normalizeScopeType(row.scope_type);
  const scopeIds = scopeType === 'project' ? [] : parseScopeIdsJson(row.scope_ids_json);
  return {
    id: row.id,
    projectId: row.project_id,
    username: row.username,
    displayName: row.display_name,
    role: normalizeMemberRole(row.role),
    canViewPrd: Boolean(row.can_view_prd),
    canDownloadPrd: Boolean(row.can_download_prd),
    scopeType,
    scopeIds,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}


export { safeParseJson } from '../../utils/json.js';

export function mapSpecRow(row: ProjectSpecRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    key: row.key,
    label: row.label,
    value: safeParseJson(row.value_json),
    updatedAt: row.updated_at
  };
}

export function mapDevTokenRow(row: DevTokenRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    label: row.label,
    track: row.track,
    tokenPrefix: row.token_prefix,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    // Workbench-issued tokens from before v2.18 have no issuer on record (review-site personal
    // tokens carry their member in review_owner instead).
    issuerUnknown: !row.issued_by_user_id && !row.issued_by_role && !row.review_owner
  };
}

export function verifyMemberCookie(
  rawCookie: string | undefined,
  expectedProjectId?: string
): MemberSessionPayload | null {
  const parsed = verifySignedToken<MemberSessionPayload & Record<string, unknown>>(rawCookie);
  if (!parsed || typeof parsed.memberId !== 'string' || typeof parsed.projectId !== 'string') {
    return null;
  }
  if (expectedProjectId && parsed.projectId !== expectedProjectId) {
    return null;
  }
  if (parsed.scopeType != null && !MEMBER_SCOPE_TYPES.includes(parsed.scopeType)) return null;
  const scopeType = normalizeScopeType(parsed.scopeType);
  const scopeIds = Array.isArray(parsed.scopeIds)
    ? parsed.scopeIds.map(x => String(x ?? '').trim()).filter(Boolean)
    : [];
  return {
    memberId: parsed.memberId,
    projectId: parsed.projectId,
    username: String(parsed.username ?? ''),
    displayName: String(parsed.displayName ?? ''),
    role: normalizeMemberRole(parsed.role),
    canViewPrd: Boolean(parsed.canViewPrd),
    canDownloadPrd: Boolean(parsed.canDownloadPrd),
    scopeType,
    scopeIds,
    version: parsed.version ?? 0,
    exp: parsed.exp
  };
}
