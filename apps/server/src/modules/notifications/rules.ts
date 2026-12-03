import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../../utils/ids.js';
import { isValidProjectMemberRole } from '../project-config/dictionaries.js';
import { normalizeMemberRole, type ProjectMemberRole } from '../project-config/permissions.js';
import { CommandError } from '../../utils/command.js';

export type NotificationEventKey =
  | 'requirement_updated'
  | 'page_updated'
  | 'review_annotation'
  | 'review_annotation_comment'
  | 'dev_issue_created'
  | 'version_status_changed';

export interface ProjectNotificationRules {
  options: {
    excludeActor: boolean;
    enableStatusNotify: boolean;
    enableDocUpdateNotify: boolean;
    enableAnnotationNotify: boolean;
  };
  statusRules: Record<string, ProjectMemberRole[]>;
  eventRules: Record<NotificationEventKey, ProjectMemberRole[]>;
}

const VALID_ROLES = new Set<ProjectMemberRole>([
  'admin',
  'pm',
  'designer',
  'fullstack',
  'frontend',
  'backend',
  'qa',
  'customer'
]);

export const DEFAULT_NOTIFICATION_RULES: ProjectNotificationRules = {
  options: {
    excludeActor: true,
    enableStatusNotify: true,
    enableDocUpdateNotify: true,
    enableAnnotationNotify: true
  },
  statusRules: {
    draft: ['pm'],
    organizing: ['pm', 'designer'],
    designing: ['designer', 'pm'],
    ready: ['fullstack', 'frontend', 'backend', 'qa'],
    queued: ['pm', 'fullstack', 'frontend', 'backend'],
    in_progress: ['pm', 'qa'],
    testing: ['qa', 'pm'],
    defect: ['fullstack', 'frontend', 'backend', 'pm'],
    retest: ['qa'],
    regression: ['qa', 'pm'],
    accepting: ['pm', 'admin'],
    done: ['pm', 'admin'],
    deprecated: ['pm', 'fullstack', 'frontend', 'backend', 'qa']
  },
  eventRules: {
    requirement_updated: ['fullstack', 'frontend', 'backend', 'qa', 'designer'],
    page_updated: ['fullstack', 'frontend', 'backend', 'qa', 'designer'],
    review_annotation: ['pm', 'designer', 'admin'],
    review_annotation_comment: ['pm', 'admin', 'fullstack', 'frontend', 'backend', 'qa'],
    dev_issue_created: ['pm', 'fullstack', 'frontend', 'backend'],
    version_status_changed: ['pm', 'admin', 'fullstack', 'frontend', 'backend', 'qa']
  }
};

function sanitizeRoleArray(raw: unknown, fallback: ProjectMemberRole[], valid: (role: string) => boolean, strict: boolean): ProjectMemberRole[] {
  if (!Array.isArray(raw)) return [...fallback];
  const out: ProjectMemberRole[] = [];
  for (const item of raw) {
    const normalized = typeof item === 'string' && item.trim() ? normalizeMemberRole(item) : '';
    if (!normalized || !valid(normalized)) {
      if (strict) throw new CommandError('无效的通知角色：' + String(item), 400);
      continue;
    }
    if (!out.includes(normalized)) {
      out.push(normalized);
    }
  }
  return out;
}

function normalizeNotificationRules(raw: unknown, valid = (role: string) => VALID_ROLES.has(role), strict = false): ProjectNotificationRules {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawOpts =
    obj.options && typeof obj.options === 'object'
      ? (obj.options as Record<string, unknown>)
      : {};
  const rawStatus =
    obj.statusRules && typeof obj.statusRules === 'object'
      ? (obj.statusRules as Record<string, unknown>)
      : {};
  const rawEvents =
    obj.eventRules && typeof obj.eventRules === 'object'
      ? (obj.eventRules as Record<string, unknown>)
      : {};

  const statusRules: Record<string, ProjectMemberRole[]> = {};
  for (const [status, defaultRoles] of Object.entries(DEFAULT_NOTIFICATION_RULES.statusRules)) {
    statusRules[status] =
      status in rawStatus
        ? sanitizeRoleArray(rawStatus[status], defaultRoles, valid, strict)
        : [...defaultRoles];
  }
  // v2.14.1: projects define their own status keys; keep rules for those too (they used to be dropped).
  for (const [status, roles] of Object.entries(rawStatus)) {
    if (status in statusRules || !/^[a-zA-Z0-9_-]{1,64}$/.test(status)) continue;
    statusRules[status] = sanitizeRoleArray(roles, [], valid, strict);
  }

  const eventRules = {} as Record<NotificationEventKey, ProjectMemberRole[]>;
  for (const [ev, defaultRoles] of Object.entries(DEFAULT_NOTIFICATION_RULES.eventRules) as Array<
    [NotificationEventKey, ProjectMemberRole[]]
  >) {
    eventRules[ev] =
      ev in rawEvents ? sanitizeRoleArray(rawEvents[ev], defaultRoles, valid, strict) : [...defaultRoles];
  }

  return {
    options: {
      excludeActor:
        typeof rawOpts.excludeActor === 'boolean'
          ? rawOpts.excludeActor
          : DEFAULT_NOTIFICATION_RULES.options.excludeActor,
      enableStatusNotify:
        typeof rawOpts.enableStatusNotify === 'boolean'
          ? rawOpts.enableStatusNotify
          : DEFAULT_NOTIFICATION_RULES.options.enableStatusNotify,
      enableDocUpdateNotify:
        typeof rawOpts.enableDocUpdateNotify === 'boolean'
          ? rawOpts.enableDocUpdateNotify
          : DEFAULT_NOTIFICATION_RULES.options.enableDocUpdateNotify,
      enableAnnotationNotify:
        typeof rawOpts.enableAnnotationNotify === 'boolean'
          ? rawOpts.enableAnnotationNotify
          : DEFAULT_NOTIFICATION_RULES.options.enableAnnotationNotify
    },
    statusRules,
    eventRules
  };
}

export function getProjectNotificationRules(
  db: DatabaseSync,
  projectId: string
): ProjectNotificationRules {
  const row = db
    .prepare(
      `SELECT value_json FROM project_standard_overrides
       WHERE project_id = ? AND kind = 'notification_rules' AND key = 'default'`
    )
    .get(projectId) as { value_json: string } | undefined;

  if (!row?.value_json) {
    return normalizeNotificationRules(null);
  }
  try {
    return normalizeNotificationRules(JSON.parse(row.value_json), role => isValidProjectMemberRole(db, projectId, role));
  } catch {
    return normalizeNotificationRules(null);
  }
}

export function saveProjectNotificationRules(
  db: DatabaseSync,
  projectId: string,
  input: unknown
): ProjectNotificationRules {
  const normalized = normalizeNotificationRules(input, role => isValidProjectMemberRole(db, projectId, role), true);
  const ts = nowIso();
  const id = `${projectId}:notification_rules:default`;
  db.prepare(
    `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
     VALUES (?, ?, 'interaction_rules', 'notification_rules', 'default', '消息通知路由规则', ?, ?)
     ON CONFLICT(project_id, kind, key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(id, projectId, JSON.stringify(normalized), ts);
  return normalized;
}

/**
 * Resolve concrete enabled project_member IDs for a given set of roles.
 * Returns null if no roles are configured (meaning: skip sending notification).
 * Returns string[] (non-empty) of target member IDs, or [] if no members currently hold those roles.
 */
export function resolveTargetMemberIdsByRoles(
  db: DatabaseSync,
  projectId: string,
  roles: ProjectMemberRole[],
  options?: { excludeMemberId?: string | null; excludeActorUsername?: string | null }
): string[] {
  if (!roles || roles.length === 0) return [];
  const roleSet = new Set<ProjectMemberRole>(roles);
  const members = db
    .prepare(
      `SELECT id, username, role FROM project_members
       WHERE project_id = ? AND enabled = 1`
    )
    .all(projectId) as Array<{ id: string; username: string; role: string }>;

  const ids: string[] = [];
  for (const m of members) {
    const normRole = normalizeMemberRole(m.role);
    if (!roleSet.has(normRole)) continue;
    if (options?.excludeMemberId && m.id === options.excludeMemberId) continue;
    if (
      options?.excludeActorUsername &&
      m.username.toLowerCase() === options.excludeActorUsername.toLowerCase()
    ) {
      continue;
    }
    ids.push(m.id);
  }
  return ids;
}

/**
 * A project status key was renamed: its notification rule moves to the new key (kept under the
 * old key too while another status kind still uses it). A different rule already on the new key
 * is a conflict.
 */
export function renameStatusNotificationRule(db: DatabaseSync, projectId: string, from: string, to: string, fromStillUsed: boolean): void {
  const rules = getProjectNotificationRules(db, projectId);
  if (!Object.hasOwn(rules.statusRules, from)) return;
  const previous = rules.statusRules[from];
  if (Object.hasOwn(rules.statusRules, to) && JSON.stringify(rules.statusRules[to]) !== JSON.stringify(previous)) {
    throw new CommandError('目标状态已有不同的通知规则', 409);
  }
  rules.statusRules[to] = previous;
  if (!fromStillUsed) delete rules.statusRules[from];
  saveProjectNotificationRules(db, projectId, rules);
}
