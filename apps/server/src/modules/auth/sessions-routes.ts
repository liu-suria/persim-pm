import type { FastifyInstance } from 'fastify';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from './workbench-session.js';

export async function registerSessionManagementRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/sessions', async (request) => {
    const now = nowIso();
    const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);
    const currentSid = resolved?.sid ?? '';
    const rows = app.db
      .prepare(
        `SELECT s.id, s.user_id, s.created_at, s.expires_at, u.username, u.display_name, u.role
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.expires_at > ?
         ORDER BY s.created_at DESC
         LIMIT 200`
      )
      .all(now) as Array<{
      id: string;
      user_id: string;
      created_at: string;
      expires_at: string;
      username: string;
      display_name: string;
      role: string;
    }>;

    return {
      sessions: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        username: r.username,
        displayName: r.display_name,
        role: r.role,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        isCurrent: Boolean(currentSid && currentSid === r.id),
      })),
    };
  });

  app.delete<{ Params: { sessionId: string } }>('/api/system/sessions/:sessionId', async (request, reply) => {
    const sessionId = request.params.sessionId.trim();
    if (!sessionId) return reply.code(400).send({ error: '缺少会话 ID' });
    const existing = app.db.prepare('SELECT id, user_id FROM sessions WHERE id = ?').get(sessionId) as
      | { id: string; user_id: string }
      | undefined;
    if (!existing) return reply.code(404).send({ error: '未找到指定会话' });

    app.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'system.session_revoked',
      entityType: 'session',
      entityId: sessionId.slice(0, 12),
      payload: { targetUserId: existing.user_id },
    });
    return { ok: true, revokedCount: 1 };
  });

  app.post<{ Body: { userId?: string; keepCurrent?: boolean } }>('/api/system/sessions/revoke-all', async (request) => {
    const targetUserId = typeof request.body?.userId === 'string' && request.body.userId.trim() ? request.body.userId.trim() : null;
    const keepCurrent = request.body?.keepCurrent !== false;
    const resolved = resolveSessionUser(app.db, request.cookies?.[SESSION_COOKIE_NAME]);
    const currentSid = resolved?.sid ?? '';

    let info: { changes?: number | bigint };
    if (targetUserId && keepCurrent && currentSid) {
      info = app.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(targetUserId, currentSid);
    } else if (targetUserId) {
      info = app.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId);
    } else if (keepCurrent && currentSid) {
      info = app.db.prepare('DELETE FROM sessions WHERE id != ?').run(currentSid);
    } else {
      info = app.db.prepare('DELETE FROM sessions').run();
    }

    const revokedCount = Number(info.changes ?? 0);
    logAudit(app.db, {
      actor: workbenchActor(request, undefined, 'admin'),
      action: 'system.sessions_revoked_all',
      entityType: 'session',
      entityId: targetUserId ?? 'all',
      payload: { targetUserId, keepCurrent, revokedCount },
    });
    return { ok: true, revokedCount };
  });
}
