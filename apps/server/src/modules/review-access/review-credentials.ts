import type { DatabaseSync } from 'node:sqlite';
import { sha256 } from '../../utils/ids.js';
import { verifyMemberCookie } from '../project-config/config-shared.js';
import { memberRoleEnabled, MEMBER_SCOPE_TYPES, resolveProjectRolePermissions } from '../project-config/permissions.js';
import { verifyGuestCookie } from './guest-session.js';

export function initReviewCredentials(db: DatabaseSync) {
  if (!db.prepare('PRAGMA table_info(project_members)').all().some(col => col.name === 'session_version')) {
    db.exec('ALTER TABLE project_members ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS revoked_review_sessions (
      digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS rotate_member_session AFTER UPDATE OF password_hash,enabled ON project_members
    WHEN NEW.password_hash != OLD.password_hash OR (OLD.enabled = 1 AND NEW.enabled = 0)
    BEGIN
      UPDATE project_members SET session_version=session_version+1 WHERE id=NEW.id;
    END`);
}

export function activeReviewProject(db: DatabaseSync, projectId: string) {
  return Boolean(db.prepare("SELECT 1 FROM projects WHERE id=? AND deleted_at IS NULL AND status='active'").get(projectId));
}

export function memberSessionCurrent(db: DatabaseSync, projectId: string, memberId: string, version = 0) {
  const row = db.prepare('SELECT role,scope_type FROM project_members WHERE project_id=? AND id=? AND enabled=1 AND session_version=?')
    .get(projectId, memberId, version);
  return Boolean(row && MEMBER_SCOPE_TYPES.some(type => type === row.scope_type) &&
    memberRoleEnabled(db, projectId, String(row.role)) && activeReviewProject(db, projectId));
}

export function cookieRevoked(db: DatabaseSync, digest: string) {
  return Boolean(db.prepare('SELECT 1 FROM revoked_review_sessions WHERE digest=?').get(digest));
}

export function activeMemberSession(db: DatabaseSync, raw: string | undefined, projectId?: string) {
  const member = verifyMemberCookie(raw, projectId);
  return raw && member && !cookieRevoked(db, sha256(raw)) &&
    memberSessionCurrent(db, member.projectId, member.memberId, member.version) ? member : null;
}

/**
 * The member a signed cookie still speaks for, whatever state the project is in. Only for revoking
 * that member's own credentials, which must work while the project is in the trash (ADR-020).
 */
export function memberForOwnRevocation(db: DatabaseSync, raw: string | undefined, projectId: string) {
  const member = verifyMemberCookie(raw, projectId);
  if (!raw || !member || cookieRevoked(db, sha256(raw))) return null;
  return db.prepare('SELECT 1 FROM project_members WHERE project_id=? AND id=? AND enabled=1 AND session_version=?')
    .get(projectId, member.memberId, member.version ?? 0) ? member : null;
}

export function activeGuestSession(db: DatabaseSync, raw: string | undefined, projectId?: string) {
  const guest = verifyGuestCookie(raw, projectId);
  if (!raw || !guest || cookieRevoked(db, sha256(raw)) || !activeReviewProject(db, guest.projectId)) return null;
  return db.prepare(`SELECT 1 FROM guest_links WHERE id=? AND project_id=? AND revoked_at IS NULL
    AND scope_type IN ('project','requirement','version') AND (expires_at IS NULL OR expires_at>?)`)
    .get(guest.linkId, guest.projectId, new Date().toISOString()) ? guest : null;
}

export function revokeReviewCookie(db: DatabaseSync, raw: string, expires: number) {
  db.prepare('DELETE FROM revoked_review_sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT OR IGNORE INTO revoked_review_sessions(digest,expires) VALUES(?,?)').run(sha256(raw), expires);
}

// Old releases allowed a member to request a broader track. Keep a compatible bearer valid
// at the narrower track. Disjoint tracks have no common authority.
export function checkDevCredentialProject(db: DatabaseSync, raw: string): boolean {
  const row = db.prepare(`SELECT t.id,t.track,t.project_id,t.review_owner,m.role,
      p.deleted_at,p.status FROM dev_tokens t JOIN projects p ON p.id=t.project_id
      LEFT JOIN project_members m ON m.project_id=p.id AND t.review_owner='member:'||m.id
      WHERE t.token_hash=? AND t.revoked_at IS NULL`).get(sha256(raw));
  if (!row) return true; // Gateway authentication handles invalid tokens and other credential types.
  if (row.deleted_at || row.status !== 'active') return false;
  if (!row.role) return true;
  const roleTrack = resolveProjectRolePermissions(db, String(row.project_id), String(row.role)).defaultTrack;
  if (roleTrack !== 'frontend' && roleTrack !== 'backend') return true;
  if (row.track === roleTrack) return true;
  if (row.track !== 'fullstack') return false;
  db.prepare('UPDATE dev_tokens SET track=? WHERE id=?').run(roleTrack, row.id);
  return true;
}
