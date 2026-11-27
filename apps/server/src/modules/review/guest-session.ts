import { signToken, verifySignedToken } from '../../utils/crypto.js';
import { createId } from '../../utils/ids.js';
import { MEMBER_SCOPE_TYPES } from '../project-config/permissions.js';

export const GUEST_COOKIE_NAME = 'suria_v2_guest';

export interface GuestLinkRow {
  id: string;
  project_id: string;
  milestone_id: string | null;
  label: string;
  token_hash: string;
  share_token?: string | null;
  scope_type: string;
  scope_ids_json: string;
  watermark: string;
  passcode_hash: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  access_count: number;
  last_accessed_at: string | null;
  created_by: string;
  created_at: string;
}

export interface GuestSessionPayload {
  linkId: string;
  projectId: string;
  milestoneId: string | null;
  scopeType: string;
  scopeIds: string[];
  watermark: string;
  label: string;
  exp: number;
}

export function safeJsonArray(input: string): string[] {
  try {
    const parsed = JSON.parse(input);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function mapGuestLinkRow(row: GuestLinkRow) {
  const now = Date.now();
  const isExpired = Boolean(row.expires_at && new Date(row.expires_at).getTime() < now);
  const isRevoked = Boolean(row.revoked_at);
  return {
    id: row.id,
    projectId: row.project_id,
    milestoneId: row.milestone_id,
    label: row.label,
    scopeType: row.scope_type,
    scopeIds: safeJsonArray(row.scope_ids_json),
    watermark: row.watermark,
    hasPasscode: Boolean(row.passcode_hash),
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    isExpired,
    isRevoked,
    active: !isExpired && !isRevoked,
    accessCount: Number(row.access_count ?? 0),
    lastAccessedAt: row.last_accessed_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    token: row.share_token ?? null,
    sharePath: row.share_token ? `/guest/${row.share_token}` : null
  };
}

export function verifyGuestCookie(
  rawCookie: string | undefined,
  expectedProjectId?: string
): GuestSessionPayload | null {
  const parsed = verifySignedToken<GuestSessionPayload & Record<string, unknown>>(rawCookie);
  if (!parsed || typeof parsed.projectId !== 'string' || typeof parsed.linkId !== 'string') {
    return null;
  }
  if (expectedProjectId && parsed.projectId !== expectedProjectId) {
    return null;
  }
  if (parsed.scopeType != null && !MEMBER_SCOPE_TYPES.some(type => type === parsed.scopeType)) return null;
  return {
    linkId: parsed.linkId,
    projectId: parsed.projectId,
    milestoneId: parsed.milestoneId ?? null,
    scopeType: parsed.scopeType ?? 'project',
    scopeIds: Array.isArray(parsed.scopeIds) ? parsed.scopeIds : [],
    watermark: parsed.watermark ?? '',
    label: parsed.label ?? '',
    exp: parsed.exp
  };
}

export function isSecureGuestRequest(request: {
  protocol?: string;
  headers?: Record<string, unknown>;
}): boolean {
  // protocol already honours X-Forwarded-Proto from trusted proxies only.
  return request.protocol === 'https';
}

export function buildGuestCookieValue(link: GuestLinkRow): string {
  const defaultExp = Date.now() + 24 * 60 * 60 * 1000;
  const linkExp = link.expires_at ? new Date(link.expires_at).getTime() : defaultExp;
  const exp = Math.min(defaultExp, linkExp);
  return signToken({
    nonce: createId('guest'),
    linkId: link.id,
    projectId: link.project_id,
    milestoneId: link.milestone_id,
    scopeType: link.scope_type,
    scopeIds: safeJsonArray(link.scope_ids_json),
    watermark: link.watermark,
    label: link.label,
    exp
  });
}
