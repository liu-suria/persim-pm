import { runTransaction } from '../../db/connection.js';
import { timingSafeEqual, createHash } from 'node:crypto';
import { extractBearerToken } from '../dev-collab/dev-gateway-service.js';
import { sha256 } from '../../utils/ids.js';
import { checkDevCredentialProject, activeReviewProject, activeGuestSession, activeMemberSession, initReviewCredentials, revokeReviewCookie } from './review-credentials.js';
import type { TwoFactorSetupResponse, TwoFactorStatusResponse } from '@persim/shared';
import type { AuthMeApiResponse, AuthUserResponse, OkResponse } from '@persim/shared';
import { resolveDevToken } from '../dev-collab/token-access.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  hashPasswordAsync,
  logAudit,
  signToken,
  verifySignedToken
} from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { validateWorkbenchPassword } from '../../utils/password-policy.js';
import {
  assertWorkbenchProjectAccess,
  filterPayloadByScope,
  getWorkbenchProjectScope,
  isGlobalGuardMutation,
  projectIdForPath,
  projectIdsForRequestRefs,
  SCOPED_LIST_ROUTES
} from './project-scope.js';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  otpauthUrl,
  verifyTotp
} from '../../utils/totp.js';
import { createCredentialThrottle } from '../../utils/login-guard.js';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/config-shared.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review/guest-session.js';
import { isGuardedPath, matchRoutePolicy, routedPath, type RoutePolicyMatch } from '../isolation/route-policy.js';

export const SESSION_COOKIE_NAME = 'suria_v2_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function isSecureRequest(request: FastifyRequest): boolean {
  // request.protocol honours X-Forwarded-Proto only from trusted proxies (SURIA_V2_TRUST_PROXY).
  return request.protocol === 'https';
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';
  password_hash: string;
  created_at: string;
}

interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';
}

function mapPublicUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role
  };
}

export function resolveSessionUser(db: DatabaseSync, rawCookie: string | undefined): { sid: string; user: SessionUser } | null {
  const payload = verifySignedToken<{ sid?: string; uid?: string; exp?: number }>(rawCookie);
  if (!payload || typeof payload.sid !== 'string' || typeof payload.uid !== 'string') {
    return null;
  }

  const row = db
    .prepare(
      `SELECT s.id AS sid, s.expires_at, u.id, u.username, u.display_name, u.role, u.password_hash, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND u.id = ? AND u.disabled_at IS NULL`
    )
    .get(payload.sid, payload.uid) as (UserRow & { sid: string; expires_at: string }) | undefined;

  if (!row) {
    return null;
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid);
    return null;
  }
  return { sid: row.sid, user: mapPublicUser(row) };
}

function createSessionCookie(db: DatabaseSync, userId: string): string {
  const sid = createId('ses');
  const now = Date.now();
  const exp = now + SESSION_TTL_MS;
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(exp).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).run(sid, userId, expiresAt, createdAt);

  return signToken({ sid, uid: userId, exp });
}

/** Recheck the issuer after a password KDF yields, before applying the management command. */
export async function hashManagedPassword(app: FastifyInstance, request: FastifyRequest, password: string, projectId?: string) {
  const hash = await hashPasswordAsync(password);
  if (app.authRequired) {
    const user = resolveSessionUser(app.db, request.cookies[SESSION_COOKIE_NAME])?.user;
    if (!user || (user.role !== 'admin' && !(projectId && user.role === 'pm'))) {
      throw Object.assign(new Error('当前凭据无权管理密码'), { statusCode: 403 });
    }
    if (projectId) {
      assertWorkbenchProjectAccess(getWorkbenchProjectScope(app.db, user) ?? undefined, projectId);
      if (!app.db.prepare('SELECT 1 FROM projects WHERE id=? AND deleted_at IS NULL').get(projectId)) {
        throw Object.assign(new Error('项目不存在'), { statusCode: 404 });
      }
    }
  }
  return hash;
}

export function createSessionCookieForUser(db: DatabaseSync, userId: string): string {
  return createSessionCookie(db, userId);
}

function readDevToken(request: FastifyRequest): string {
  const authHeader = String(request.headers.authorization ?? '').trim();
  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() ?? '';
  if (bearer) return bearer;
  const qIdx = request.url.indexOf('?');
  if (qIdx < 0) return '';
  return (new URLSearchParams(request.url.slice(qIdx + 1)).get('token') ?? '').trim();
}

/** Resolves the project a policy match refers to (id/slug param or page id). */
function resolvePolicyProjectId(db: DatabaseSync, hit: RoutePolicyMatch): string | null {
  if (!hit.ref) return null;
  if (hit.policy.projectFrom === 'page') {
    const row = db.prepare('SELECT project_id FROM pages WHERE id = ?').get(hit.ref) as
      | { project_id: string }
      | undefined;
    return row?.project_id ?? null;
  }
  const row = (
    hit.policy.id === 'project-assets'
      ? db.prepare('SELECT id FROM projects WHERE slug = ?').get(hit.ref)
      : db.prepare('SELECT id FROM projects WHERE id = ? OR slug = ?').get(hit.ref, hit.ref)
  ) as { id: string } | undefined;
  return row?.id ?? null;
}

function hasValidGuest(db: DatabaseSync, request: FastifyRequest, projectId: string): boolean {
  return Boolean(activeGuestSession(db, request.cookies?.[GUEST_COOKIE_NAME], projectId));
}

function hasValidMember(db: DatabaseSync, request: FastifyRequest, projectId: string): boolean {
  return Boolean(activeMemberSession(db, request.cookies?.[MEMBER_COOKIE_NAME], projectId));
}

function hasValidDevToken(db: DatabaseSync, request: FastifyRequest, projectId: string): boolean {
  const raw = readDevToken(request);
  if (!raw) return false;
  return activeReviewProject(db, projectId) && resolveDevToken(db, raw)?.projectId === projectId;
}

/** Deletes expired workbench sessions; runs at startup and hourly. */
export function purgeExpiredSessions(db: DatabaseSync): number {
  const res = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
  return Number(res.changes ?? 0);
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  options: { requireAuth: boolean }
): Promise<void> {
  initReviewCredentials(app.db);
  app.db.exec('CREATE TABLE IF NOT EXISTS used_setup_tokens (digest TEXT PRIMARY KEY)');
  app.addHook('onRequest', async request => {
    const cookies = request.cookies;
    if (cookies[MEMBER_COOKIE_NAME] && !activeMemberSession(app.db, cookies[MEMBER_COOKIE_NAME])) delete cookies[MEMBER_COOKIE_NAME];
    if (cookies[GUEST_COOKIE_NAME] && !activeGuestSession(app.db, cookies[GUEST_COOKIE_NAME])) delete cookies[GUEST_COOKIE_NAME];
  });
  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (request.routeOptions.url !== '/api/projects/:id/effective-standards' ||
      (!request.reviewSiteProjectId && !request.cookies[MEMBER_COOKIE_NAME])) return payload;
    const data = payload as { standards?: Array<{ dimension: string }> } | null;
    return Array.isArray(data?.standards) ? { ...data, standards: data.standards.filter(s => s.dimension !== 'workflow_ai') } : payload;
  });
  const loginThrottle = createCredentialThrottle(app.db);
  try {
    purgeExpiredSessions(app.db);
  } catch {
    // non-fatal
  }
  const sessionSweep = setInterval(() => {
    try {
      purgeExpiredSessions(app.db);
    } catch {
      // DB may be closing
    }
  }, 60 * 60 * 1000);
  sessionSweep.unref();
  app.addHook('onClose', async () => clearInterval(sessionSweep));

  if (options.requireAuth) {
    const authorize = async (request: FastifyRequest, reply: FastifyReply) => {
      request.workbenchUser = undefined;
      request.workbenchRole = undefined;
      request.workbenchProjectScope = undefined;
      const pathOnly = routedPath(request);
      if (!isGuardedPath(pathOnly)) {
        // Non-API routes (/guest/*, /favicon.svg, static SPA) are exempt
        return;
      }
      const hit = matchRoutePolicy(request.method, pathOnly);
      const principal = hit?.policy.auth ?? 'workbench';
      if (['dev-api', 'dev-mcp', 'product-mcp', 'proto-sync'].includes(hit?.policy.id ?? '')) {
        const bearer = extractBearerToken(request);
        if (bearer && !checkDevCredentialProject(app.db, bearer)) {
          return reply.code(401).send({ error: '项目或凭据授权已变更' });
        }
      }
      if (principal === 'public') {
        return;
      }

      const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);
      if (resolved) {
        const roles = hit?.policy.workbenchRoles;
        if (roles && !roles.includes(resolved.user.role)) {
          return reply.code(403).send({
            error: roles.length === 2 && roles.includes('pm')
              ? '仅管理员或产品经理可以执行此操作' : '当前工作台账号角色无权执行此操作'
          });
        }
        request.workbenchRole = resolved.user.role;
        request.workbenchUser = {
          id: resolved.user.id,
          username: resolved.user.username,
          displayName: resolved.user.displayName,
          role: resolved.user.role
        };
        // v2.7.10 per-project workbench access (null = unrestricted).
        const scope = getWorkbenchProjectScope(app.db, resolved.user);
        request.workbenchProjectScope = scope ?? undefined;
        if (scope) {
          if (pathOnly === '/api/projects' && request.method === 'POST') {
            return reply.code(403).send({ error: '当前账号仅能访问指定项目，无法新建项目' });
          }
          const pid = hit?.policy.projectFrom === 'page' && request.reviewSiteProjectId
            ? request.reviewSiteProjectId : projectIdForPath(app.db, pathOnly);
          if (pid && request.routeOptions.url !== '/api/projects/trash') assertWorkbenchProjectAccess(scope, pid);
        }
        return;
      }

      if (hit && principal !== 'workbench') {
        const projectId = hit.policy.projectFrom === 'page' && request.reviewSiteProjectId
          ? request.reviewSiteProjectId : resolvePolicyProjectId(app.db, hit);
        if (projectId) {
          if (principal === 'guestOrMember' && hasValidGuest(app.db, request, projectId)) return;
          if (hasValidMember(app.db, request, projectId)) return;
          if (principal === 'memberOrDevToken' && hasValidDevToken(app.db, request, projectId)) return;
        }
      }

      return reply.code(401).send({ error: 'Authentication required' });
    };
    app.addHook('onRequest', authorize);

    // Validate all parsed project references before dispatch, including requests without a project in their URL.
    app.addHook('preHandler', async (request, reply) => {
      const pathOnly = routedPath(request);
      if (!['GET', 'HEAD'].includes(request.method)) {
        await authorize(request, reply);
        if (reply.sent) return;
      }
      const policyId = matchRoutePolicy(request.method, pathOnly)?.policy.id;
      const globalStandards = policyId === 'workbench-standards-write' || policyId === 'global-template-write';
      // v2.7.12: global guards apply to every project → workbench admins / PMs only
      // (same bar as status configs and dictionaries), and never project-scoped accounts.
      const scope = request.workbenchProjectScope;
      const role = request.workbenchRole;
      if (
        (scope || (role && role !== 'admin' && role !== 'pm')) &&
        (globalStandards || isGlobalGuardMutation(app.db, request.method, pathOnly, request.body))
      ) {
        return reply.code(403).send({ error: globalStandards ? '工作台通用规范需要全局管理员或产品经理权限' : '全局守卫仅管理员或产品经理可以修改，请改为项目级守卫或联系管理员' });
      }
      if (!scope) return;
      const pids = projectIdsForRequestRefs(app.db, request.query, request.body);
      for (const pid of pids) assertWorkbenchProjectAccess(scope, pid);
      if (policyId === 'global-knowledge-write') {
        return reply.code(403).send({ error: '此操作需要全局项目权限' });
      }
      if (policyId === 'knowledge-rule-write') {
        const body = (request.body ?? {}) as { projectId?: string; scope?: string };
        const pid = request.routeOptions.url === '/api/knowledge/rules'
          ? (typeof body.projectId === 'string' ? body.projectId.trim() : null)
          : projectIdForPath(app.db, pathOnly);
        const ruleId = (request.params as { id?: string }).id;
        const global = ruleId && app.db.prepare("SELECT 1 FROM knowledge_rules WHERE id=? AND scope='global'").get(ruleId);
        if (!pid || !scope.has(pid) || body.scope === 'global' || global) return reply.code(403).send({ error: '仅能修改授权项目的知识规则' });
      }
    });

    // Cross-project lists: drop items from projects outside a scoped user's assignments.
    app.addHook('onSend', async (request, reply, payload) => {
      const scope = request.workbenchProjectScope;
      if (!scope || request.method !== 'GET' || typeof payload !== 'string') return payload;
      const pathOnly = routedPath(request);
      if (!SCOPED_LIST_ROUTES.has(pathOnly) || !String(reply.getHeader('content-type') ?? '').includes('json')) {
        return payload;
      }
      try {
        return JSON.stringify(filterPayloadByScope(JSON.parse(payload), scope));
      } catch {
        return payload;
      }
    });
  }

  app.get('/api/auth/me', async request => {
    const countRow = app.db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
    const needsSetup = Number(countRow.c) === 0;
    const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);

    return {
      authenticated: Boolean(resolved),
      user: resolved?.user ?? null,
      authRequired: options.requireAuth,
      needsSetup
    } satisfies AuthMeApiResponse;
  });

  app.post<{
    Body: { username?: string; password?: string; displayName?: string };
  }>('/api/auth/setup', async (request, reply) => {
    const countRow = app.db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
    if (Number(countRow.c) > 0) {
      return reply.code(409).send({ error: 'Initial admin user already exists' });
    }

    let setupDigest: string | undefined;
    if (options.requireAuth) {
      const expected = process.env.SURIA_V2_SETUP_TOKEN;
      const provided = request.headers['x-suria-setup-token'];
      const digest = (v: string) => createHash('sha256').update(v).digest();
      if (!expected || expected.length < 16 || typeof provided !== 'string' || !timingSafeEqual(digest(expected), digest(provided))) {
        return reply.code(403).send({ error: '首次初始化需要部署方配置 SURIA_V2_SETUP_TOKEN 并提供 X-Suria-Setup-Token' });
      }
      setupDigest = sha256(provided);
      if (app.db.prepare('SELECT 1 FROM used_setup_tokens WHERE digest=?').get(setupDigest)) {
        return reply.code(403).send({ error: '初始化凭据已经使用，请轮换部署凭据' });
      }
    }
    const body = request.body ?? {};
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    const displayName = String(body.displayName ?? username).trim() || username;

    if (username.length < 2) {
      return reply.code(400).send({ error: 'Username must be at least 2 characters' });
    }
    const policyError = validateWorkbenchPassword(password, username);
    if (policyError) {
      return reply.code(400).send({ error: policyError });
    }

    const id = createId('usr');
    const ts = nowIso();
    const passwordHash = await hashPasswordAsync(password);
    if (app.db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
      return reply.code(409).send({ error: 'Initial admin user already exists' });
    }

    const cookieVal = runTransaction(app.db, () => {
      if (setupDigest) app.db.prepare('INSERT INTO used_setup_tokens VALUES (?)').run(setupDigest);
      app.db
        .prepare(
          `INSERT INTO users (id, username, display_name, role, password_hash, created_at, created_auth_off)
           VALUES (?, ?, ?, 'admin', ?, ?, ?)`
        )
        .run(id, username, displayName, passwordHash, ts, options.requireAuth ? 0 : 1);
      return createSessionCookie(app.db, id);
    });
    reply.setCookie(SESSION_COOKIE_NAME, cookieVal, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: isSecureRequest(request),
      maxAge: 7 * 24 * 3600
    });

    logAudit(app.db, {
      actor: username,
      action: 'auth.setup',
      entityType: 'user',
      entityId: id
    });

    const row = app.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
    return reply.code(201).send({ user: mapPublicUser(row) } satisfies AuthUserResponse);
  });

  app.post<{
    Body: { username?: string; password?: string };
  }>('/api/auth/login', async (request, reply) => {
    const body = (request.body ?? {}) as { username?: string; password?: string; otp?: string };
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');

    if (!username || !password) {
      return reply.code(400).send({ error: 'Username and password are required' });
    }

    const attempt = loginThrottle(request, username);
    if (attempt.limited) {
      return reply.code(429).send({ error: '登录失败次数过多，请 15 分钟后再试' });
    }

    const row = app.db
      .prepare('SELECT * FROM users WHERE username = ? AND disabled_at IS NULL')
      .get(username) as unknown as UserRow | undefined;

    if (!await attempt.verify(password, row?.password_hash) || !row ||
      !app.db.prepare('SELECT 1 FROM users WHERE id=? AND password_hash=? AND disabled_at IS NULL').get(row.id, row.password_hash)) {
      attempt.failed();
      logAudit(app.db, {
        actor: username.slice(0, 64),
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: row?.id ?? '',
        payload: { ip: request.ip, reason: 'password' }
      });
      return reply.code(401).send({ error: '用户名或密码错误' });
    }

    // v2.7.10 optional two-step verification.
    const totpRow = app.db
      .prepare('SELECT totp_secret, totp_enabled_at FROM users WHERE id = ?')
      .get(row.id) as { totp_secret: string | null; totp_enabled_at: string | null } | undefined;
    if (totpRow?.totp_enabled_at && totpRow.totp_secret) {
      const otp = String(body.otp ?? '').trim();
      if (!otp) {
        return reply.code(401).send({ error: '请输入两步验证码', otpRequired: true });
      }
      const secret = decryptTotpSecret(totpRow.totp_secret);
      if (!secret || !verifyTotp(secret, otp)) {
        attempt.failed();
        logAudit(app.db, {
          actor: row.username,
          action: 'auth.login_failed',
          entityType: 'user',
          entityId: row.id,
          payload: { ip: request.ip, reason: 'otp' }
        });
        return reply.code(401).send({ error: '两步验证码不正确', otpRequired: true });
      }
    }
    attempt.success();

    const cookieVal = createSessionCookie(app.db, row.id);
    reply.setCookie(SESSION_COOKIE_NAME, cookieVal, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: isSecureRequest(request),
      maxAge: 7 * 24 * 3600
    });

    logAudit(app.db, {
      actor: row.username,
      action: 'auth.login',
      entityType: 'user',
      entityId: row.id,
      payload: { ip: request.ip }
    });

    return { user: mapPublicUser(row) } satisfies AuthUserResponse;
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);
    if (resolved) {
      app.db.prepare('DELETE FROM sessions WHERE id = ?').run(resolved.sid);
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true } satisfies OkResponse;
  });

  app.post<{
    Body: { currentPassword?: string; newPassword?: string };
  }>('/api/auth/change-password', async (request, reply) => {
    const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);
    let targetUser: UserRow | undefined;

    if (options.requireAuth) {
      if (!resolved) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      targetUser = app.db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(resolved.user.id) as unknown as UserRow | undefined;
    } else if (resolved) {
      targetUser = app.db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(resolved.user.id) as unknown as UserRow | undefined;
    } else {
      targetUser = app.db
        .prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC, id ASC LIMIT 1")
        .get() as unknown as UserRow | undefined;
    }

    if (!targetUser) {
      return reply.code(404).send({ error: 'Admin user not found' });
    }

    const body = request.body ?? {};
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');

    if (!currentPassword) {
      return reply.code(400).send({ error: 'Current password is required' });
    }
    const newPolicyError = validateWorkbenchPassword(newPassword, targetUser.username);
    if (newPolicyError) {
      return reply.code(400).send({ error: newPolicyError });
    }
    const attempt = loginThrottle(request, targetUser.username);
    if (attempt.limited) return reply.code(429).send({ error: '请稍后重试' });
    if (!await attempt.verify(currentPassword, targetUser.password_hash)) {
      attempt.failed();
      return reply.code(401).send({ error: 'Current password is incorrect' });
    }

    const nextHash = await hashPasswordAsync(newPassword);
    const ts = nowIso();
    if (options.requireAuth && !resolveSessionUser(app.db, request.cookies[SESSION_COOKIE_NAME])) return reply.code(401).send();
    const saved = app.db.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=? AND password_hash=? AND disabled_at IS NULL')
      .run(nextHash, ts, targetUser.id, targetUser.password_hash);
    if (!saved.changes) return reply.code(409).send({ error: '账号已变更，请重新登录' });
    attempt.success();
    // A password change must log out every other device (a leaked cookie stays valid 7 days otherwise).
    app.db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?')
      .run(targetUser.id, resolved?.user.id === targetUser.id ? resolved.sid : '');
    app.db
      .prepare(
        `UPDATE oauth_tokens SET revoked_at = ? WHERE principal_type = 'workbench_admin' AND user_id = ? AND revoked_at IS NULL`
      )
      .run(ts, targetUser.id);

    logAudit(app.db, {
      actor: targetUser.username,
      action: 'auth.password_changed',
      entityType: 'user',
      entityId: targetUser.id
    });

    return { ok: true };
  });

  // ── v2.7.10 two-step verification (TOTP) for the signed-in workbench user ──
  const requireSelf = (request: FastifyRequest) =>
    resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);

  app.get('/api/auth/2fa', async (request, reply) => {
    const me = requireSelf(request);
    if (!me) return reply.code(401).send({ error: 'Authentication required' });
    const row = app.db.prepare('SELECT totp_enabled_at FROM users WHERE id = ?').get(me.user.id) as
      | { totp_enabled_at: string | null }
      | undefined;
    return { enabled: Boolean(row?.totp_enabled_at), enabledAt: row?.totp_enabled_at ?? null } satisfies TwoFactorStatusResponse;
  });

  app.post('/api/auth/2fa/setup', async (request, reply) => {
    const me = requireSelf(request);
    if (!me) return reply.code(401).send({ error: 'Authentication required' });
    const row = app.db.prepare('SELECT totp_enabled_at FROM users WHERE id = ?').get(me.user.id) as
      | { totp_enabled_at: string | null }
      | undefined;
    if (row?.totp_enabled_at) return reply.code(409).send({ error: '两步验证已开启，如需更换请先关闭' });
    const secret = generateTotpSecret();
    app.db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(encryptTotpSecret(secret), me.user.id);
    return { secret, otpauthUrl: otpauthUrl(secret, me.user.username) } satisfies TwoFactorSetupResponse;
  });

  app.post<{ Body: { code?: string } }>('/api/auth/2fa/enable', async (request, reply) => {
    const me = requireSelf(request);
    if (!me) return reply.code(401).send({ error: 'Authentication required' });
    const row = app.db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(me.user.id) as
      | { totp_secret: string | null }
      | undefined;
    const secret = row?.totp_secret ? decryptTotpSecret(row.totp_secret) : null;
    if (!secret) return reply.code(400).send({ error: '请先生成两步验证密钥' });
    if (!verifyTotp(secret, String(request.body?.code ?? ''))) {
      return reply.code(400).send({ error: '验证码不正确，请确认手机时间准确后重试' });
    }
    app.db.prepare('UPDATE users SET totp_enabled_at = ? WHERE id = ?').run(nowIso(), me.user.id);
    logAudit(app.db, { actor: me.user.username, action: 'auth.2fa_enabled', entityType: 'user', entityId: me.user.id });
    return { ok: true, enabled: true };
  });

  app.post<{ Body: { code?: string; password?: string } }>('/api/auth/2fa/disable', async (request, reply) => {
    const me = requireSelf(request);
    if (!me) return reply.code(401).send({ error: 'Authentication required' });
    const row = app.db.prepare('SELECT password_hash, totp_secret FROM users WHERE id = ?').get(me.user.id) as
      | { password_hash: string; totp_secret: string | null }
      | undefined;
    const secret = row?.totp_secret ? decryptTotpSecret(row.totp_secret) : null;
    const codeOk = secret ? verifyTotp(secret, String(request.body?.code ?? '')) : false;
    const attempt = loginThrottle(request, me.user.username);
    if (attempt.limited) return reply.code(429).send({ error: '请稍后重试' });
    const passwordOk = await attempt.verify(String(request.body?.password ?? ''), row?.password_hash);
    if (!requireSelf(request)) return reply.code(401).send();
    if (!codeOk || !passwordOk) {
      attempt.failed();
      return reply.code(400).send({ error: '关闭两步验证需要当前密码和验证码' });
    }
    const updated = app.db.prepare('UPDATE users SET totp_secret=NULL,totp_enabled_at=NULL WHERE id=? AND totp_secret=? AND password_hash=?')
      .run(me.user.id, row!.totp_secret, row!.password_hash);
    if (!updated.changes) return reply.code(409).send({ error: '账号已变更' });
    attempt.success();
    logAudit(app.db, { actor: me.user.username, action: 'auth.2fa_disabled', entityType: 'user', entityId: me.user.id });
    return { ok: true, enabled: false };
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/review-logout', async (request, reply) => {
    const project = app.db.prepare('SELECT id FROM projects WHERE id=? OR slug=?').get(request.params.id, request.params.id);
    if (project) {
      for (const [name, verify] of [[MEMBER_COOKIE_NAME, verifyMemberCookie], [GUEST_COOKIE_NAME, verifyGuestCookie]] as const) {
        const raw = request.cookies[name];
        const session = verify(raw, String(project.id));
        if (raw && session) revokeReviewCookie(app.db, raw, session.exp);
      }
    }
    reply.clearCookie(MEMBER_COOKIE_NAME, { path: '/' });
    reply.clearCookie(GUEST_COOKIE_NAME, { path: '/' });
    return { ok: true };
  });
}
