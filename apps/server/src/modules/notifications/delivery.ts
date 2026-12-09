import type { DatabaseSync } from 'node:sqlite';
import { afterCommit } from '../../db/connection.js';
import { createId, nowIso } from '../../utils/ids.js';
import { getProjectNotificationRules, resolveTargetMemberIdsByRoles, type NotificationEventKey } from './rules.js';
import { triggerExternalPushesAsync } from './push-channels.js';
import { parseJsonArray } from '../../utils/primitives.js';
import { CommandError } from '../../utils/command.js';

export interface NotificationActor {
  name: string;
  memberId: string | null;
}

export interface NotificationRow {
  id: string;
  project_id: string | null;
  type: string;
  title: string;
  body: string;
  target_tab: string;
  target_id: string | null;
  entity_type?: string;
  entity_id?: string | null;
  source_annotation_id?: string | null;
  target_member_ids_json: string | null;
  is_read: number;
  reader_read_at?: string | null;
  created_at: string;
}

export interface CreateNotificationInput {
  projectId?: string | null;
  type: string;
  title: string;
  body?: string;
  targetTab?: string;
  targetId?: string | null;
  entityType?: 'page' | 'requirement' | 'version' | 'annotation' | 'release' | '' | string;
  entityId?: string | null;
  annotationId?: string | null;
  /** Omit for a broadcast. A supplied list addresses only the members in it, even when empty. */
  targetMemberIds?: string[] | null;
}

function memberIds(value: unknown): string[] {
  return Array.isArray(value) && value.every(id => typeof id === 'string' && id.length > 0)
    ? [...new Set<string>(value)] : [];
}

export function parseMemberIdsJson(raw: string | null): string[] | null {
  return raw === null ? null : memberIds(parseJsonArray(raw));
}

export function mapNotificationRow(row: NotificationRow) {
  const isRead = Boolean(row.reader_read_at) || Boolean(row.is_read);
  return {
    id: row.id,
    projectId: row.project_id,
    type: row.type,
    title: row.title,
    body: row.body,
    targetTab: row.target_tab,
    targetId: row.target_id,
    entityType: row.entity_type || '',
    entityId: row.entity_id ?? null,
    targetMemberIds: parseMemberIdsJson(row.target_member_ids_json),
    isRead,
    createdAt: row.created_at
  };
}

export function createNotification(db: DatabaseSync, input: CreateNotificationInput, options?: { deferPush?: boolean }) {
  const id = createId('ntf');
  const ts = nowIso();
  const type = String(input.type ?? 'info').trim() || 'info';
  const title = String(input.title ?? '').trim() || '系统通知';
  const body = String(input.body ?? '').trim();
  const targetTab = String(input.targetTab ?? 'overview').trim() || 'overview';
  const targetId = input.targetId ?? null;
  const projectId = input.projectId ?? null;
  const entityType = String(input.entityType ?? '').trim();
  const entityId = input.entityId ?? null;
  const targetMemberIds = input.targetMemberIds == null ? null : memberIds(input.targetMemberIds);

  if (type === 'release_published' && entityId && projectId) {
    const snapshot = db.prepare('SELECT status FROM review_snapshots WHERE id=? AND project_id=?').get(entityId, projectId);
    if (entityType === 'release' && !snapshot) throw new CommandError('正式发布通知需要本项目的快照标识', 409);
    if (snapshot && snapshot.status !== 'active') throw new CommandError('快照激活后才能发布正式通知', 409);
  }

  db.prepare(
    `INSERT INTO notifications (
       id, project_id, type, title, body, target_tab, target_id,
       entity_type, entity_id, target_member_ids_json, source_annotation_id, is_read, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    projectId,
    type,
    title,
    body,
    targetTab,
    targetId,
    entityType,
    entityId,
    targetMemberIds === null ? null : JSON.stringify(targetMemberIds),
    input.annotationId ?? null,
    ts
  );

  const read = db.prepare('SELECT * FROM notifications WHERE id = ?');
  const row = read.get(id) as unknown as NotificationRow;
  if (!options?.deferPush) afterCommit(db, () => {
    const committed = read.get(id) as unknown as NotificationRow | undefined;
    if (committed) triggerExternalPushesAsync(db, {
      ...mapNotificationRow(committed), annotationId: committed.source_annotation_id
    });
  });
  return mapNotificationRow(row);
}

/**
 * Dispatch a notification strictly according to the project's configurable notification rules.
 * Automatically resolves target member IDs by configured roles and excludes the actor if enabled.
 */
export function dispatchRoutedNotification(
  db: DatabaseSync,
  input: {
    projectId: string;
    eventKey: 'status_changed' | NotificationEventKey;
    notificationType?: string;
    targetStatus?: string;
    title: string;
    body?: string;
    targetTab?: string;
    targetId?: string | null;
    entityType?: CreateNotificationInput['entityType'];
    entityId?: string | null;
    annotationId?: string;
    actor?: NotificationActor;
  }
) {
  const rules = getProjectNotificationRules(db, input.projectId);

  if (input.eventKey === 'status_changed' && !rules.options.enableStatusNotify) {
    return null;
  }
  if (
    (input.eventKey === 'requirement_updated' || input.eventKey === 'page_updated') &&
    !rules.options.enableDocUpdateNotify
  ) {
    return null;
  }
  if (
    (input.eventKey === 'review_annotation' || input.eventKey === 'review_annotation_comment') &&
    !rules.options.enableAnnotationNotify
  ) {
    return null;
  }

  const targetRoles =
    input.eventKey === 'status_changed'
      ? (rules.statusRules[input.targetStatus ?? ''] ?? [])
      : (rules.eventRules[input.eventKey] ?? []);

  if (targetRoles.length === 0) {
    return null;
  }

  const targetMemberIds = resolveTargetMemberIdsByRoles(db, input.projectId, targetRoles,
    rules.options.excludeActor ? input.actor?.memberId : null);

  return createNotification(db, {
    projectId: input.projectId,
    type: input.notificationType ?? input.eventKey,
    title: input.title,
    body: input.body,
    targetTab: input.targetTab ?? 'review',
    targetId: input.targetId ?? input.entityId ?? null,
    entityType: input.entityType ?? '',
    entityId: input.entityId ?? null,
    annotationId: input.annotationId,
    targetMemberIds
  });
}
