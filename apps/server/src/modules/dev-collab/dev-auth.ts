import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import type { RolePermissionSet } from '../project-config/permissions.js';
import { resolveDevToken } from './token-access.js';
import { nowIso } from '../../utils/ids.js';

export interface AuthenticatedDevToken {
  id: string;
  projectId: string;
  label: string;
  track: 'frontend' | 'backend' | 'fullstack' | 'product';
  tokenPrefix: string;
  memberPermissions?: RolePermissionSet;
  allowedRequirementIds?: Set<string> | null;
  canViewPrd?: boolean;
  canViewContracts?: boolean;
  canViewDevIssues?: boolean;
}

export type DevAuthResult =
  | { ok: true; token: AuthenticatedDevToken }
  | { ok: false; statusCode: 401 | 403; error: string };

export function extractBearerToken(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (auth && typeof auth === 'string') {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  const headerToken = request.headers['x-dev-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const query = request.query as Record<string, unknown> | undefined;
  if (query && typeof query.token === 'string' && query.token.trim()) {
    return query.token.trim();
  }
  return null;
}

export function authenticateDevToken(db: DatabaseSync, request: FastifyRequest): DevAuthResult {
  const rawToken = extractBearerToken(request);
  if (!rawToken) {
    return { ok: false, statusCode: 401, error: 'Authorization: Bearer <dev_token> is required' };
  }

  const row = resolveDevToken(db, rawToken);
  if (!row) {
    return { ok: false, statusCode: 401, error: 'Invalid or revoked dev token' };
  }

  // Hard Project Pinning on Formal Review Site Host
  if (request.reviewSiteProjectId && row.projectId !== request.reviewSiteProjectId) {
    return {
      ok: false,
      statusCode: 403,
      error: '当前研发令牌无权访问此项目域名'
    };
  }

  db.prepare('UPDATE dev_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), row.id);

  return {
    ok: true,
    token: row
  };
}
