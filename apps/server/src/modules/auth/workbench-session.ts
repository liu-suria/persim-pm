import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { signToken, verifySignedToken } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';

export const SESSION_COOKIE_NAME = 'suria_v2_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function isSecureRequest(request: FastifyRequest): boolean {
  // request.protocol honours X-Forwarded-Proto only from trusted proxies (SURIA_V2_TRUST_PROXY).
  return request.protocol === 'https';
}

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';
  project_scope_mode: 'all' | 'selected';
  password_hash: string;
  created_at: string;
}

interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  projectScopeMode: 'all' | 'selected';
  role: 'admin' | 'pm' | 'designer' | 'dev' | 'reviewer';
}

export function mapPublicUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    projectScopeMode: row.role === 'admin' || row.project_scope_mode === 'all' ? 'all' : 'selected',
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
      `SELECT s.id AS sid, s.expires_at, u.id, u.username, u.display_name, u.role, u.project_scope_mode, u.password_hash, u.created_at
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

export function createSessionCookieForUser(db: DatabaseSync, userId: string): string {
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

/** Deletes expired workbench sessions; runs at startup and hourly. */
export function purgeExpiredSessions(db: DatabaseSync): number {
  const res = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
  return Number(res.changes ?? 0);
}
