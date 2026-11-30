import type { FastifyInstance } from 'fastify';
import type { WorkbenchUser, WorkbenchUsersResponse } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';
import { validateWorkbenchPassword } from '../../utils/password-policy.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from './workbench-session.js';
import { hashManagedPassword } from './managed-password.js';
import { runTransaction } from '../../db/connection.js';
import { listUserProjectIds, setUserProjectIds, type ProjectScopeMode } from './project-scope.js';

/**
 * v2.7.6 workbench account management.
 *
 * Until now only `/api/auth/setup` could create a workbench user (always admin), so the
 * role-gated config routes were unreachable for any other role. Access is enforced by the
 * route policy table (`workbench-users`: admin only when SURIA_V2_AUTH is on); the handlers
 * add the business guards: never lock out the last active admin, never disable yourself.
 */

export const WORKBENCH_ROLES = ['admin', 'pm', 'designer', 'dev', 'reviewer'] as const;
type WorkbenchRole = (typeof WORKBENCH_ROLES)[number];

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: WorkbenchRole;
  created_at: string;
  updated_at: string | null;
  disabled_at: string | null;
  project_scope_mode: ProjectScopeMode;
  created_auth_off?: number;
}

function mapUser(row: UserRow, projectIds: string[] = []): WorkbenchUser {
  return {
    projectScopeMode: row.role === 'admin' ? 'all' : row.project_scope_mode,
    projectIds,
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    disabled: Boolean(row.disabled_at),
    disabledAt: row.disabled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdWhileAuthOff: Boolean(row.created_auth_off)
  };
}

function isRole(raw: unknown): raw is WorkbenchRole {
  return typeof raw === 'string' && (WORKBENCH_ROLES as readonly string[]).includes(raw);
}

function validateScopeInput(body: { projectIds?: unknown; projectScopeMode?: unknown }): string | undefined {
  if (body.projectIds !== undefined && (!Array.isArray(body.projectIds) || !body.projectIds.every(id => typeof id === 'string'))) {
    return 'Invalid projectIds';
  }
  if (body.projectScopeMode !== undefined && body.projectScopeMode !== 'all' && body.projectScopeMode !== 'selected') {
    return 'Invalid projectScopeMode';
  }
}

export async function registerWorkbenchUserRoutes(app: FastifyInstance): Promise<void> {
  const selectAll = `SELECT id, username, display_name, role, created_at, updated_at, disabled_at, project_scope_mode, created_auth_off FROM users`;
  const actorName = (request: { cookies?: Record<string, string | undefined> }) =>
    resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])?.user.username ?? 'workbench';
  const actorId = (request: { cookies?: Record<string, string | undefined> }) =>
    resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME])?.user.id ?? null;
  const activeAdminCount = (excludeId?: string) =>
    Number(
      (
        app.db
          .prepare(
            `SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id != ?`
          )
          .get(excludeId ?? '') as { c: number }
      ).c
    );

  app.get('/api/workbench-users', async () => {
    const rows = app.db.prepare(`${selectAll} ORDER BY created_at ASC, id ASC`).all() as unknown as UserRow[];
    return {
      users: rows.map(r => mapUser(r, listUserProjectIds(app.db, r.id))),
      roles: WORKBENCH_ROLES
    } satisfies WorkbenchUsersResponse;
  });

  app.post<{
    Body: { username?: string; displayName?: string; role?: string; password?: string; projectScopeMode?: ProjectScopeMode; projectIds?: string[] };
  }>('/api/workbench-users', async (request, reply) => {
    const body = request.body ?? {};
    const scopeError = validateScopeInput(body);
    if (scopeError) return reply.code(400).send({ error: scopeError });
    const username = String(body.username ?? '').trim();
    const displayName = String(body.displayName ?? username).trim() || username;
    const password = String(body.password ?? '');
    const role = body.role ?? 'pm';
    if (!/^[A-Za-z0-9_.-]{2,40}$/.test(username)) {
      return reply.code(400).send({ error: '用户名需为 2-40 位字母、数字、下划线、点或连字符' });
    }
    const policyError = validateWorkbenchPassword(password, username);
    if (policyError) {
      return reply.code(400).send({ error: policyError });
    }
    if (!isRole(role)) {
      return reply.code(400).send({ error: `无效的角色：${String(role)}` });
    }
    const passwordHash = await hashManagedPassword(app, request, password);
    if (app.db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
      return reply.code(409).send({ error: '用户名已存在' });
    }
    const id = createId('usr');
    const ts = nowIso();
    runTransaction(app.db, () => {
      app.db.prepare(
        `INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at, created_auth_off)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, username, displayName.slice(0, 60), role, passwordHash, ts, ts, app.authRequired ? 0 : 1);
      if (role !== 'admin' && (body.projectScopeMode !== undefined || Array.isArray(body.projectIds))) {
        // P0-1 fail-closed: explicit projectIds (including empty []) without projectScopeMode MUST be 'selected', never 'all'.
        const scopeMode: ProjectScopeMode = body.projectScopeMode ?? 'selected';
        setUserProjectIds(app.db, id, scopeMode, body.projectIds ?? [], ts);
      }
    });
    logAudit(app.db, {
      actor: actorName(request),
      action: 'workbench_user.created',
      entityType: 'user',
      entityId: id,
      payload: { username, role }
    });
    const row = app.db.prepare(`${selectAll} WHERE id = ?`).get(id) as unknown as UserRow;
    return reply.code(201).send({ user: mapUser(row, listUserProjectIds(app.db, id)) });
  });

  app.patch<{
    Params: { id: string };
    Body: {
      displayName?: string;
      role?: string;
      disabled?: boolean;
      password?: string;
      projectScopeMode?: ProjectScopeMode;
      projectIds?: string[];
      resetTwoFactor?: boolean;
    };
  }>('/api/workbench-users/:id', async (request, reply) => {
    const nextPassword = request.body?.password;
    const nextHash = typeof nextPassword === 'string' && nextPassword && nextPassword.length <= 128
      ? await hashManagedPassword(app, request, nextPassword) : null;
    const existing = app.db.prepare(`${selectAll} WHERE id = ?`).get(request.params.id) as unknown as
      | UserRow
      | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '账号不存在' });
    }
    const body = request.body ?? {};
    const scopeError = validateScopeInput(body);
    if (scopeError) return reply.code(400).send({ error: scopeError });
    const selfId = actorId(request);
    const updates: string[] = [];
    const params: Array<string | null> = [];

    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      updates.push('display_name = ?');
      params.push(body.displayName.trim().slice(0, 60));
    }
    if (body.role !== undefined) {
      if (!isRole(body.role)) return reply.code(400).send({ error: `无效的角色：${String(body.role)}` });
      if (existing.role === 'admin' && body.role !== 'admin' && activeAdminCount(existing.id) === 0) {
        return reply.code(400).send({ error: '至少需要保留 1 个启用的管理员' });
      }
      if (selfId === existing.id && body.role !== 'admin') {
        return reply.code(400).send({ error: '不能修改自己的管理员角色' });
      }
      updates.push('role = ?');
      params.push(body.role);
    }
    let revokeSessions = false;
    if (typeof body.disabled === 'boolean') {
      if (body.disabled) {
        if (selfId === existing.id) return reply.code(400).send({ error: '不能停用当前登录的账号' });
        if (existing.role === 'admin' && activeAdminCount(existing.id) === 0) {
          return reply.code(400).send({ error: '至少需要保留 1 个启用的管理员' });
        }
        revokeSessions = true;
      }
      updates.push('disabled_at = ?');
      params.push(body.disabled ? nowIso() : null);
    }
    if (typeof body.password === 'string' && body.password) {
      const policyError = validateWorkbenchPassword(body.password, existing.username);
      if (policyError) return reply.code(400).send({ error: policyError });
      updates.push('password_hash = ?');
      params.push(nextHash);
      revokeSessions = revokeSessions || selfId !== existing.id;
    }
    const scopeChanged = body.projectScopeMode !== undefined || Array.isArray(body.projectIds);
    if (body.resetTwoFactor === true) {
      // Lost-phone recovery by an admin; the user re-enrolls from their account page.
      updates.push('totp_secret = NULL', 'totp_enabled_at = NULL');
    }
    if (updates.length === 0 && !scopeChanged) {
      return { user: mapUser(existing, listUserProjectIds(app.db, existing.id)) };
    }
    updates.push('updated_at = ?');
    params.push(nowIso(), existing.id);
    runTransaction(app.db, () => {
      if (scopeChanged) {
        const nextRole = body.role ?? existing.role;
        // P0-1 fail-closed: omitting projectScopeMode preserves existing mode (never infers 'all' from empty projectIds).
        const inheritedMode: ProjectScopeMode =
          existing.role === 'admin' ? 'selected' : (existing.project_scope_mode === 'all' ? 'all' : 'selected');
        const mode: ProjectScopeMode = nextRole === 'admin' ? 'all' : (body.projectScopeMode ?? inheritedMode);
        const ids = body.projectIds ?? listUserProjectIds(app.db, existing.id);
        setUserProjectIds(app.db, existing.id, mode, ids, nowIso());
      }
      app.db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    });
    if (revokeSessions) {
      app.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    }
    logAudit(app.db, {
      actor: actorName(request),
      action: 'workbench_user.updated',
      entityType: 'user',
      entityId: existing.id,
      payload: {
        role: body.role,
        disabled: body.disabled,
        passwordReset: Boolean(body.password),
        projectScopeMode: body.projectScopeMode,
        projectIds: body.projectIds,
        resetTwoFactor: body.resetTwoFactor,
        displayName: body.displayName
      }
    });
    const row = app.db.prepare(`${selectAll} WHERE id = ?`).get(existing.id) as unknown as UserRow;
    return { user: mapUser(row, listUserProjectIds(app.db, existing.id)) };
  });

  app.delete<{ Params: { id: string } }>('/api/workbench-users/:id', async (request, reply) => {
    const existing = app.db.prepare(`${selectAll} WHERE id = ?`).get(request.params.id) as unknown as
      | UserRow
      | undefined;
    if (!existing) return reply.code(404).send({ error: '账号不存在' });
    if (actorId(request) === existing.id) return reply.code(400).send({ error: '不能删除当前登录的账号' });
    if (existing.role === 'admin' && activeAdminCount(existing.id) === 0) {
      return reply.code(400).send({ error: '至少需要保留 1 个启用的管理员' });
    }
    app.db.prepare('DELETE FROM users WHERE id = ?').run(existing.id);
    logAudit(app.db, {
      actor: actorName(request),
      action: 'workbench_user.deleted',
      entityType: 'user',
      entityId: existing.id,
      payload: { username: existing.username }
    });
    return { ok: true };
  });
}
