import { isWorkbenchHost } from '../isolation/host-guard.js';
import { requestHost } from '../../utils/request-origin.js';
import { resolveActiveProject } from '../../utils/primitives.js';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { hashPasswordAsync, logAudit, signToken } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { createCredentialThrottle } from '../../utils/login-guard.js';
import { validateMemberPassword } from '../../utils/password-policy.js';
import { resolveAnyProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { isSecureRequest } from '../../utils/request-origin.js';
import { mapMemberRow, MEMBER_COOKIE_NAME, MEMBER_SESSION_TTL_MS, verifyMemberCookie, type ProjectMemberRow } from '../project-config/config-shared.js';
import { memberRoleEnabled } from '../project-config/permissions.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { activeMemberSession, activeReviewProject, revokeReviewCookie } from '../review-access/review-credentials.js';

/** A project member signs in to the review site, changes their password, or signs out (members and guests). */
export function registerReviewMemberSessionRoutes(app: FastifyInstance): void {
  const loginThrottle = createCredentialThrottle(app.db);

  app.post<{
    Params: { id: string };
    Body: { username?: string; password?: string };
  }>('/api/projects/:id/review-login', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    if (!username || !password) {
      return reply.code(400).send({ error: '请输入用户名和密码' });
    }

    if (!activeReviewProject(app.db, project.id)) return reply.code(404).send({ error: '项目已停用' });
    // Members sign in on their project's review host; the workbench host is for workbench accounts and
    // would ignore the cookie (owner decision 2026-12-04).
    if (app.authRequired && !request.reviewSiteProjectId) {
      return reply.code(409).send({ error: '项目成员请通过项目评审站登录', code: 'REVIEW_HOST_REQUIRED' });
    }
    const attempt = loginThrottle(request, `member:${project.id}:${username}`);
    if (attempt.limited) {
      return reply.code(429).send({ error: '登录失败次数过多，请 15 分钟后再试' });
    }

    const findMember = app.db.prepare('SELECT * FROM project_members WHERE project_id=? AND username=? AND enabled=1');
    const initial = findMember.get(project.id, username) as unknown as ProjectMemberRow | undefined;
    const ok = await attempt.verify(password, initial?.password_hash);
    const row = findMember.get(project.id, username) as unknown as ProjectMemberRow | undefined;
    if (!ok || !row || !initial || initial.id !== row.id || initial.password_hash !== row.password_hash ||
      !activeReviewProject(app.db, project.id) || !memberRoleEnabled(app.db, project.id, row.role)) {
      attempt.failed();
      return reply.code(401).send({ error: '用户名或密码错误' });
    }
    attempt.success();

    const member = mapMemberRow(row);
    const signedCookie = signToken({
      nonce: createId('login'),
      version: row.session_version ?? 0,
      memberId: row.id,
      projectId: project.id,
      username: row.username,
      displayName: row.display_name,
      role: member.role,
      canViewPrd: member.canViewPrd,
      canDownloadPrd: member.canDownloadPrd,
      scopeType: member.scopeType,
      scopeIds: member.scopeIds,
      exp: Date.now() + MEMBER_SESSION_TTL_MS
    });

    reply.setCookie(MEMBER_COOKIE_NAME, signedCookie, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: isSecureRequest(request),
      maxAge: Math.floor(MEMBER_SESSION_TTL_MS / 1000)
    });

    logAudit(app.db, {
      projectId: project.id,
      actor: row.username,
      action: 'member.review_login',
      entityType: 'project_member',
      entityId: row.id
    });

    return { ok: true, member, passwordChangeRecommended: Boolean(validateMemberPassword(password)) };
  });

  app.post<{
    Params: { id: string };
    Body: { currentPassword?: string; newPassword?: string };
  }>('/api/projects/:id/review-password', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const memberCookie = verifyMemberCookie(request.cookies?.[MEMBER_COOKIE_NAME], project.id);
    if (!memberCookie) {
      return reply.code(401).send({ error: '请先使用项目成员账号登录后修改密码' });
    }

    const row = app.db
      .prepare('SELECT * FROM project_members WHERE id = ? AND project_id = ? AND enabled = 1')
      .get(memberCookie.memberId, project.id) as unknown as ProjectMemberRow | undefined;
    if (!row) {
      return reply.code(404).send({ error: '成员账号不存在或已禁用' });
    }

    const body = request.body ?? {};
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');

    if (!currentPassword) {
      return reply.code(400).send({ error: '请输入当前密码' });
    }
    const passwordError = validateMemberPassword(newPassword);
    if (passwordError) return reply.code(400).send({ error: passwordError });
    const attempt = loginThrottle(request, `member:${project.id}:${row.username}`);
    if (attempt.limited) return reply.code(429).send({ error: '请稍后重试' });
    if (!await attempt.verify(currentPassword, row.password_hash)) {
      attempt.failed();
      return reply.code(401).send({ error: '当前密码不正确' });
    }

    const ts = nowIso();
    const updatedHash = await hashPasswordAsync(newPassword);
    if (!activeMemberSession(app.db, request.cookies[MEMBER_COOKIE_NAME], project.id)) return reply.code(401).send();
    const changed = runTransaction(app.db, () => {
      const saved = app.db.prepare('UPDATE project_members SET password_hash=?,updated_at=? WHERE id=? AND password_hash=? AND enabled=1')
        .run(updatedHash, ts, row.id, row.password_hash);
      if (!saved.changes) return false;
      app.db.prepare('UPDATE oauth_tokens SET revoked_at=? WHERE project_id=? AND member_id=? AND revoked_at IS NULL')
        .run(ts, project.id, row.id);
      app.db.prepare('UPDATE dev_tokens SET revoked_at=? WHERE project_id=? AND review_owner=? AND revoked_at IS NULL')
        .run(ts, project.id, 'member:' + row.id);
      return true;
    });
    if (!changed) return reply.code(409).send({ error: '凭据已变更，请重新登录' });
    attempt.success();

    logAudit(app.db, {
      projectId: project.id,
      actor: row.username,
      action: 'member.password_changed',
      entityType: 'project_member',
      entityId: row.id
    });

    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/review-logout', async (request, reply) => {
    const project = resolveAnyProject(app.db, request.params.id);
    // The workbench host signs no one in as a member or guest (owner decision 2026-12-04): sign-out there
    // only clears leftovers, it does not read or revoke them.
    const reviewCredentials = !(app.authRequired && !request.reviewSiteProjectId && isWorkbenchHost(app.db, requestHost(request)));
    const sent = app.parseCookie(String(request.headers.cookie ?? ''));
    // A page of a project whose domain now serves another project must not sign the browser out of
    // that other project: there only this project's own credential is cleared.
    // A host that serves no project (a domain since unbound) clears nothing it cannot verify either.
    const ownHost = request.reviewSiteProjectId ? request.reviewSiteProjectId === project?.id : !reviewCredentials || !app.authRequired;
    for (const [name, verify] of [[MEMBER_COOKIE_NAME, verifyMemberCookie], [GUEST_COOKIE_NAME, verifyGuestCookie]] as const) {
      const raw = sent[name];
      // Read the cookies as sent: the session hooks drop ones that are no longer active (a project in
      // the trash, an archived review site), and those must still be revoked so a restore cannot
      // bring back a session its owner signed out of. The signature check still applies.
      const session = raw && project && reviewCredentials ? verify(raw, String(project.id)) : null;
      if (session) revokeReviewCookie(app.db, raw, session.exp);
      if (ownHost || session) reply.clearCookie(name, { path: '/' });
    }
    return { ok: true };
  });
}
