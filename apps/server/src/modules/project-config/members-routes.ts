import { hashManagedPassword } from '../auth/managed-password.js';
import { validateMemberPassword } from '../../utils/password-policy.js';
import { activeMemberSession, activeReviewProject } from '../auth/review-credentials.js';
import { mayIssueMemberToken } from '../dev-collab/token-access.js';
import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import type { ProjectMemberResponse, ProjectMembersListResponse } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { isBuiltinStatusKey } from '@persim/shared';
import { randomBytes } from 'node:crypto';
import { createCredentialThrottle } from '../../utils/login-guard.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EndpointDeviceFrame, EndpointItem, ProjectDictionaries } from '@persim/shared';
import {
  DEFAULT_PROJECT_DICTIONARIES,
  loadProjectDictionaries,
  saveProjectDictionaries
} from './dictionaries.js';
import {
  hashPasswordAsync,
  logAudit,
  signToken,
  verifySignedToken
} from '../../utils/crypto.js';
import { createId, nowIso, sha256, slugify } from '../../utils/ids.js';
import {
  isValidMemberRoleInput, memberRoleEnabled, validateReviewScope,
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
  isSecureRequest,
  mapDevTokenRow,
  mapMemberRow,
  mapSpecRow,
  resolveProject,
  safeParseJson,
  verifyMemberCookie
} from './config-shared.js';

export async function registerMemberRoutes(app: FastifyInstance): Promise<void> {
  const loginThrottle = createCredentialThrottle(app.db);
  // ── 1. Review Site & Project Members ────────────────────────────────────────

  app.get<{ Params: { id: string } }>('/api/projects/:id/members', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const rows = app.db
      .prepare(
        `SELECT id, project_id, username, display_name, role, password_hash,
                can_view_prd, can_download_prd, scope_type, scope_ids_json,
                enabled, created_at, updated_at
         FROM project_members
         WHERE project_id = ?
         ORDER BY created_at ASC, id ASC`
      )
      .all(project.id) as unknown as ProjectMemberRow[];
    return { members: rows.map(mapMemberRow) } satisfies ProjectMembersListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      username?: string;
      displayName?: string;
      role?: LegacyProjectMemberRole;
      password?: string;
      canViewPrd?: boolean;
      canDownloadPrd?: boolean;
      scopeType?: MemberScopeType;
      scopeIds?: string[];
    };
  }>('/api/projects/:id/members', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    if (!username) {
      return reply.code(400).send({ error: 'Username is required' });
    }
    const passwordError = validateMemberPassword(password);
    if (passwordError) return reply.code(400).send({ error: passwordError });

    const passwordHash = await hashManagedPassword(app, request, password, project.id);
    const existing = app.db
      .prepare('SELECT id FROM project_members WHERE project_id = ? AND username = ?')
      .get(project.id, username) as { id: string } | undefined;
    if (existing) {
      return reply.code(409).send({ error: 'Member username already exists in this project' });
    }

    const role: ProjectMemberRole = normalizeMemberRole(body.role);
    if (!isValidMemberRoleInput(role, app.db, project.id)) return reply.code(400).send({ error: '成员角色无效或已停用' });
    const displayName = String(body.displayName ?? username).trim() || username;
    const canViewPrd = body.canViewPrd === undefined ? 1 : body.canViewPrd ? 1 : 0;
    const canDownloadPrd = canViewPrd && body.canDownloadPrd ? 1 : 0;
    // Omitted on create = the documented default (whole project); an unknown value is still refused.
    if (body.scopeType === undefined) body.scopeType = 'project';
    if (!validateReviewScope(app.db, project.id, body.scopeType, body.scopeIds ?? [])) {
      return reply.code(400).send({ error: '成员范围或目标无效' });
    }
    const scopeType = normalizeScopeType(body.scopeType);
    const scopeIds =
      scopeType === 'project' || !Array.isArray(body.scopeIds)
        ? []
        : body.scopeIds.map(x => String(x ?? '').trim()).filter(Boolean);

    const id = createId('mem');
    const ts = nowIso();


    app.db
      .prepare(
        `INSERT INTO project_members (
          id, project_id, username, display_name, role, password_hash,
          can_view_prd, can_download_prd, scope_type, scope_ids_json, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        project.id,
        username,
        displayName,
        role,
        passwordHash,
        canViewPrd,
        canDownloadPrd,
        scopeType,
        JSON.stringify(scopeIds),
        ts,
        ts
      );

    logAudit(app.db, {
      projectId: project.id,
      action: 'member.create',
      entityType: 'project_member',
      entityId: id,
      payload: { username, role, scopeType, scopeIds }
    });

    const row = app.db
      .prepare('SELECT * FROM project_members WHERE id = ?')
      .get(id) as unknown as ProjectMemberRow;
    return reply.code(201).send({ member: mapMemberRow(row) } satisfies ProjectMemberResponse);
  });

  app.patch<{
    Params: { id: string; memberId: string };
    Body: {
      displayName?: string;
      role?: LegacyProjectMemberRole;
      password?: string;
      canViewPrd?: boolean;
      canDownloadPrd?: boolean;
      scopeType?: MemberScopeType;
      scopeIds?: string[];
      enabled?: boolean;
    };
  }>('/api/projects/:id/members/:memberId', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const password = request.body?.password;
    if (password !== undefined) {
      const error = validateMemberPassword(password);
      if (error) return reply.code(400).send({ error });
    }
    const nextHash = typeof password === 'string' ? await hashManagedPassword(app, request, password, project.id) : null;
    const existing = app.db
      .prepare('SELECT id,scope_type,scope_ids_json FROM project_members WHERE id = ? AND project_id = ?')
      .get(request.params.memberId, project.id) as { id: string; scope_type: string; scope_ids_json: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Member not found' });
    }

    const body = request.body ?? {};
    if (body.scopeType !== undefined || body.scopeIds !== undefined) {
      const type = body.scopeType === undefined ? existing.scope_type : body.scopeType;
      const ids = body.scopeIds ?? (type === existing.scope_type ? parseScopeIdsJson(existing.scope_ids_json) : []);
      if (!validateReviewScope(app.db, project.id, type, ids)) return reply.code(400).send({ error: '成员范围或目标无效' });
    }
    const updates: string[] = [];
    const params: Array<string | number> = [];

    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      updates.push('display_name = ?');
      params.push(body.displayName.trim());
    }
    if (body.role !== undefined && !isValidMemberRoleInput(body.role, app.db, project.id)) {
      return reply.code(400).send({ error: '成员角色无效或已停用' });
    }
    if (body.role) {
      updates.push('role = ?');
      params.push(normalizeMemberRole(body.role));
    }
    if (nextHash) {
      updates.push('password_hash = ?');
      params.push(nextHash);
    }
    if (typeof body.canViewPrd === 'boolean') {
      updates.push('can_view_prd = ?');
      params.push(body.canViewPrd ? 1 : 0);
    }
    if (body.canViewPrd === false) {
      updates.push('can_download_prd = 0');
    } else if (typeof body.canDownloadPrd === 'boolean') {
      // Evaluate the effective view permission in the same UPDATE as the download grant.
      updates.push(body.canViewPrd === true ? 'can_download_prd = ?' : 'can_download_prd = can_view_prd AND ?');
      params.push(body.canDownloadPrd ? 1 : 0);
    }
    if (body.scopeType !== undefined) {
      const nextScopeType = normalizeScopeType(body.scopeType);
      updates.push('scope_type = ?');
      params.push(nextScopeType);
      if (nextScopeType === 'project') {
        updates.push('scope_ids_json = ?');
        params.push('[]');
      } else if (Array.isArray(body.scopeIds)) {
        const cleanIds = body.scopeIds.map(x => String(x ?? '').trim()).filter(Boolean);
        updates.push('scope_ids_json = ?');
        params.push(JSON.stringify(cleanIds));
      }
    } else if (Array.isArray(body.scopeIds)) {
      const cleanIds = body.scopeIds.map(x => String(x ?? '').trim()).filter(Boolean);
      updates.push('scope_ids_json = ?');
      params.push(JSON.stringify(cleanIds));
    }
    if (typeof body.enabled === 'boolean') {
      updates.push('enabled = ?');
      params.push(body.enabled ? 1 : 0);
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso());
      params.push(existing.id);
      runTransaction(app.db, () => {
        app.db
          .prepare(`UPDATE project_members SET ${updates.join(', ')} WHERE id = ?`)
          .run(...params);

        if (body.enabled === false || body.role || body.password) {
          for (const kind of ['personal', 'requirement']) {
            if (body.enabled === false || body.password || (body.role && !mayIssueMemberToken(app.db, project.id, body.role, kind))) {
              app.db.prepare(`UPDATE dev_tokens SET revoked_at=? WHERE project_id=? AND review_owner=?
                AND review_token_kind=? AND revoked_at IS NULL`).run(nowIso(), project.id, 'member:' + existing.id, kind);
            }
          }
        }

        // Revoke active OAuth 2.1 tokens if member is disabled, downgraded to customer, or password reset
        if (body.enabled === false || body.role === 'customer' || (typeof body.password === 'string' && body.password.trim().length > 0)) {
          app.db
            .prepare(
              `UPDATE oauth_tokens SET revoked_at = ? WHERE project_id = ? AND member_id = ? AND revoked_at IS NULL`
            )
            .run(nowIso(), project.id, existing.id);
        }

      });
      logAudit(app.db, {
        projectId: project.id,
        action: 'member.update',
        entityType: 'project_member',
        entityId: existing.id
      });
    }

    const row = app.db
      .prepare('SELECT * FROM project_members WHERE id = ?')
      .get(existing.id) as unknown as ProjectMemberRow;
    return { member: mapMemberRow(row) } satisfies ProjectMemberResponse;
  });

  app.delete<{ Params: { id: string; memberId: string } }>(
    '/api/projects/:id/members/:memberId',
    async (request, reply) => {
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      const existing = app.db
        .prepare('SELECT id, username FROM project_members WHERE id = ? AND project_id = ?')
        .get(request.params.memberId, project.id) as { id: string; username: string } | undefined;
      if (!existing) {
        return reply.code(404).send({ error: 'Member not found' });
      }

      runTransaction(app.db, () => {
        const ts = nowIso();
        app.db.prepare('UPDATE dev_tokens SET revoked_at=? WHERE project_id=? AND review_owner=? AND revoked_at IS NULL')
          .run(ts, project.id, 'member:' + existing.id);
        app.db.prepare('DELETE FROM project_members WHERE id = ?').run(existing.id);
        app.db
          .prepare(
            `UPDATE oauth_tokens SET revoked_at = ? WHERE project_id = ? AND member_id = ? AND revoked_at IS NULL`
          )
          .run(ts, project.id, existing.id);
        app.db
          .prepare(
            `DELETE FROM project_standard_overrides
             WHERE project_id = ? AND kind = 'member_push_channel' AND key = ?`
          )
          .run(project.id, `member:${existing.id}`);
        logAudit(app.db, {
          projectId: project.id,
          action: 'member.delete',
          entityType: 'project_member',
          entityId: existing.id,
          payload: { username: existing.username }
        });
      });
      return { ok: true };
    }
  );

  app.post<{
    Params: { id: string };
    Body: { username?: string; password?: string };
  }>('/api/projects/:id/review-login', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    if (!username || !password) {
      return reply.code(400).send({ error: 'Username and password are required' });
    }

    if (!activeReviewProject(app.db, project.id)) return reply.code(404).send({ error: '项目已停用' });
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
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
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
}
