import { SESSION_COOKIE_NAME, resolveSessionUser, isSecureRequest, mapPublicUser, createSessionCookieForUser, purgeExpiredSessions, type UserRow } from './workbench-session.js';
import { runTransaction } from '../../db/connection.js';
import { timingSafeEqual, createHash } from 'node:crypto';
import { sha256 } from '../../utils/ids.js';
import { activeGuestSession, activeMemberSession, initReviewCredentials, revokeReviewCookie } from './review-credentials.js';
import type { TwoFactorSetupResponse, TwoFactorStatusResponse } from '@persim/shared';
import type { AuthMeApiResponse, AuthUserResponse, OkResponse } from '@persim/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  hashPasswordAsync,
  logAudit
} from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { validateWorkbenchPassword } from '../../utils/password-policy.js';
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
import { envSetting } from '../../config/env.js';
import { resolveAnyProject } from '../../utils/primitives.js';

export function registerSessionLifecycle(app: FastifyInstance): void {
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
}

export async function registerAccountRoutes(
  app: FastifyInstance,
  options: { requireAuth: boolean }
): Promise<void> {
  const loginThrottle = createCredentialThrottle(app.db);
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
      const expected = envSetting('setupToken');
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
      return createSessionCookieForUser(app.db, id);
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

    const cookieVal = createSessionCookieForUser(app.db, row.id);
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
    const project = resolveAnyProject(app.db, request.params.id);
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
