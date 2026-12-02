import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import type { DevTokenCreateResponse, DevTokenRevokeResponse, DevTokensListResponse, DevTokenViewer } from '@persim/shared';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { assertWorkbenchProjectAccess, getWorkbenchProjectScope } from '../auth/project-scope.js';
import { CONFIG_ADMINS } from '../auth/workbench-roles.js';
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
import {
  DevTokenRow,
  DevTokenTrack,
  EndpointKind,
  MEMBER_COOKIE_NAME,
  MEMBER_SESSION_TTL_MS,
  MemberSessionPayload,
  ProjectMemberRow,
  ProjectSpecRow,
  VALID_TOKEN_TRACKS,
  mapDevTokenRow,
  mapMemberRow,
  mapSpecRow,
  resolveProject,
  safeParseJson,
  verifyMemberCookie
} from './config-shared.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

/** Marks a token minted with no signed-in user (only possible while auth is off); revoked once auth is on. */
export const ANONYMOUS_ISSUER_ROLE = 'anonymous-local';

/**
 * Credentials minted while auth was off (anyone who could reach the instance could mint them) must not
 * outlive that mode: project tokens and paired-device credentials are revoked when auth is on.
 * Accounts created in that period stay, flagged (created_auth_off) for an admin to review.
 */
export function retireAuthOffCredentials(db: import('node:sqlite').DatabaseSync): { devTokens: number; devices: number } {
  const ts = new Date().toISOString();
  const devTokens = db
    .prepare('UPDATE dev_tokens SET revoked_at = ? WHERE (issued_auth_off = 1 OR issued_by_role = ?) AND revoked_at IS NULL')
    .run(ts, ANONYMOUS_ISSUER_ROLE);
  const devices = db
    .prepare('UPDATE device_credentials SET revoked_at = ? WHERE issued_auth_off = 1 AND revoked_at IS NULL')
    .run(ts);
  return { devTokens: Number(devTokens.changes ?? 0), devices: Number(devices.changes ?? 0) };
}

function devTokenViewer(app: FastifyInstance, user: { id: string; role: string } | undefined): DevTokenViewer {
  if (user) return CONFIG_ADMINS.some(role => role === user.role) ? { userId: user.id } : null;
  return !app.authRequired && !app.db.prepare('SELECT 1 FROM users LIMIT 1').get() ? 'local' : null;
}

export async function registerDevTokenRoutes(app: FastifyInstance): Promise<void> {
  // ── 4. Dev Access Tokens ────────────────────────────────────────────────────

  app.get<{ Params: { id: string } }>('/api/projects/:id/dev-tokens', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const rows = app.db
      .prepare(
        `SELECT id, project_id, label, track, token_hash, token_prefix, revoked_at, last_used_at, created_at,
                issued_by_user_id, issued_by_role, review_owner
         FROM dev_tokens
         WHERE project_id = ?
         ORDER BY created_at DESC, id DESC`
      )
      .all(project.id) as unknown as DevTokenRow[];
    const user = request.workbenchUser ?? resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])?.user;
    return { tokens: rows.map(mapDevTokenRow), viewer: devTokenViewer(app, user) } satisfies DevTokensListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { label?: string; track?: DevTokenTrack };
  }>('/api/projects/:id/dev-tokens', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const label = String(body.label ?? '').trim();
    if (!label) {
      return reply.code(400).send({ error: 'Token label is required' });
    }

    if (body.track !== undefined && !VALID_TOKEN_TRACKS.includes(body.track)) {
      return reply.code(400).send({ error: '无效的令牌 track' });
    }
    const track = body.track ?? 'fullstack';
    const rawToken = `suria_dev_${randomBytes(24).toString('hex')}`;
    const tokenHash = sha256(rawToken);
    const tokenPrefix = rawToken.slice(0, 18);
    const id = createId('dtk');
    const ts = nowIso();

    const issued = runTransaction(app.db, () => {
      const signer = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])?.user;
      if (request.workbenchUser && !signer) return null;
      const viewer = devTokenViewer(app, signer);
      if (!viewer) return null;
      if (signer) assertWorkbenchProjectAccess(getWorkbenchProjectScope(app.db, signer) ?? undefined, project.id);
      // Auth-disabled local instances can still issue developer credentials without granting UI write access.
      app.db.prepare(
        `INSERT INTO dev_tokens (id, project_id, label, track, token_hash, token_prefix, created_at, issued_by_user_id, issued_by_role, issued_auth_off)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, project.id, label, track, tokenHash, tokenPrefix, ts, signer?.id ?? null, signer?.role ?? ANONYMOUS_ISSUER_ROLE, app.authRequired ? 0 : 1);
      logAudit(app.db, {
        projectId: project.id,
        actor: signer?.username,
        action: 'dev_token.create',
        entityType: 'dev_token',
        entityId: id,
        payload: { label, track, tokenPrefix }
      });
      return viewer;
    });
    if (!issued) return reply.code(403).send({ error: '请用管理员或产品经理账号登录后再签发项目令牌' });

    const row = app.db
      .prepare('SELECT * FROM dev_tokens WHERE id = ?')
      .get(id) as unknown as DevTokenRow;
    return reply.code(201).send({
      token: rawToken,
      viewer: issued,
      item: mapDevTokenRow(row)
    } satisfies DevTokenCreateResponse);
  });

  app.post<{ Params: { id: string; tokenId: string } }>(
    '/api/projects/:id/dev-tokens/:tokenId/revoke',
    async (request, reply) => {
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }
      const existing = app.db
        .prepare('SELECT * FROM dev_tokens WHERE id = ? AND project_id = ?')
        .get(request.params.tokenId, project.id) as unknown as DevTokenRow | undefined;
      if (!existing) {
        return reply.code(404).send({ error: 'Dev token not found' });
      }

      const revokedAt = existing.revoked_at ?? nowIso();
      app.db
        .prepare('UPDATE dev_tokens SET revoked_at = ? WHERE id = ?')
        .run(revokedAt, existing.id);

      logAudit(app.db, {
        projectId: project.id,
        action: 'dev_token.revoke',
        entityType: 'dev_token',
        entityId: existing.id
      });

      const row = app.db
        .prepare('SELECT * FROM dev_tokens WHERE id = ?')
        .get(existing.id) as unknown as DevTokenRow;
      return { item: mapDevTokenRow(row) } satisfies DevTokenRevokeResponse;
    }
  );
}
