import { createNotification, mapNotificationRow, parseMemberIdsJson, type NotificationRow } from './delivery.js';
import { parseJsonOr } from '../../utils/json.js';
import { runTransaction } from '../../db/connection.js';
import { annotationRequirementId } from '../review/target-scope.js';
import type { AnnotationAnchorRow } from '../work-orders/work-order-pipeline.js';
import { assertWorkbenchProjectAccess, projectScopeSql } from '../auth/project-scope.js';
import type { DatabaseSync } from 'node:sqlite';
import type { NotificationsListResponse, NotificationsReadAllResponse, OkIdResponse } from '@persim/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { nowIso } from '../../utils/ids.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/config-shared.js';
import { memberNotificationFilter } from './visibility.js';
import {
  DEFAULT_NOTIFICATION_RULES,
  getProjectNotificationRules,
  saveProjectNotificationRules
} from './rules.js';
import {
  getPersonalPushConfig,
  PUSH_CHANNEL_META,
  savePersonalPushConfig,
  sendPushMessage
} from './push-channels.js';

function resolveWorkbenchReaderKey(db: DatabaseSync, request: FastifyRequest): string {
  const resolved = resolveSessionUser(db, request.cookies?.[SESSION_COOKIE_NAME]);
  if (resolved) {
    return `user:${resolved.user.id}`;
  }
  return 'user:admin';
}

function resolveReviewReader(
  db: DatabaseSync,
  request: FastifyRequest,
  projectId: string
): { readerKey: string; memberId: string | null; isWorkbench: boolean } | null {
  const memberCookie = verifyMemberCookie(request.cookies?.[MEMBER_COOKIE_NAME], projectId);
  if (memberCookie) {
    return {
      readerKey: `member:${memberCookie.memberId}`,
      memberId: memberCookie.memberId,
      isWorkbench: false
    };
  }
  const wb = resolveSessionUser(db, request.cookies?.[SESSION_COOKIE_NAME]);
  if (wb) {
    return {
      readerKey: `user:${wb.user.id}`,
      memberId: null,
      isWorkbench: true
    };
  }
  return null;
}

function* visibleReviewRows(db: DatabaseSync, projectId: string, rows: Iterable<NotificationRow>,
  reader: { memberId: string | null; isWorkbench: boolean }): Generator<NotificationRow> {
  if (reader.isWorkbench) {
    yield* rows; // SQL has applied workbenchInbox.
    return;
  }
  const visible = memberNotificationFilter(db, projectId, reader.memberId ?? '');
  for (let row of rows) {
    // Old reply events sometimes used a PRD excerpt as entity_id. Normalize before
    // both the authorization check and serialization.
    if (row.entity_type === 'requirement' && ['review_annotation', 'review_annotation_comment'].includes(row.type)) {
      const ann = db.prepare('SELECT * FROM annotations WHERE project_id=? AND id=?')
        .get(projectId, row.source_annotation_id ?? row.target_id ?? '') as unknown as AnnotationAnchorRow | undefined;
      const ref = (row.entity_id ?? '').replace(/^requirement:/, '');
      const id = ann ? annotationRequirementId(db, projectId, ann) :
        db.prepare('SELECT id FROM requirements WHERE project_id=? AND (id=? OR code=?)').get(projectId, ref, ref)?.id;
      row = { ...row, source_annotation_id: row.source_annotation_id ?? ann?.id, entity_type: id ? 'requirement' : 'annotation',
        entity_id: id ? String(id) : ann?.id ?? null, target_id: ann?.id ?? (id ? String(id) : null) };
    }
    if (visible({
      type: row.type, title: row.title, body: row.body, targetId: row.target_id, entityType: row.entity_type,
      entityId: row.entity_id, annotationId: row.source_annotation_id, targetMemberIds: parseMemberIdsJson(row.target_member_ids_json)
    })) yield row;
  }
}

// Personal work-order notices belong to project member identities, including when
// a workbench account happens to use the same display name.
const workbenchInbox = "NOT (n.type GLOB 'work_order.*' AND n.target_member_ids_json != '[]')";

export async function registerNotificationRoutes(app: FastifyInstance): Promise<void> {
  // ── 1. Workbench Account-Scoped Notifications ───────────────────────────────

  app.get<{
    Querystring: { unreadOnly?: string; limit?: string; projectId?: string };
  }>('/api/notifications', async request => {
    const unreadOnly =
      request.query.unreadOnly === '1' || request.query.unreadOnly === 'true';
    const rawLimit = Number(request.query.limit ?? 30);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, Math.round(rawLimit)))
      : 30;
    const projectId = request.query.projectId?.trim() || undefined;
    const readerKey = resolveWorkbenchReaderKey(app.db, request);

    const scope = projectScopeSql(request.workbenchProjectScope, 'n.project_id', true);
    const clauses = [scope.sql, workbenchInbox];
    const params = [readerKey, ...scope.params];
    if (projectId) {
      clauses.push('n.project_id = ?');
      params.push(projectId);
    }
    const where = 'WHERE ' + clauses.join(' AND ');
    const unread = 'nr.read_at IS NULL AND n.is_read = 0';
    const rows = app.db
      .prepare(
        `SELECT n.*, nr.read_at AS reader_read_at
         FROM notifications n
         LEFT JOIN notification_reads nr
           ON nr.notification_id = n.id AND nr.reader_key = ?
         ${where}${unreadOnly ? ' AND ' + unread : ''}
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT ?`
      )
      .all(...params, limit) as unknown as NotificationRow[];

    const unreadRow = app.db.prepare(
      `SELECT COUNT(*) AS c FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.reader_key = ?
       ${where} AND ${unread}`
    ).get(...params);

    return {
      items: rows.map(mapNotificationRow),
      unreadCount: Number(unreadRow?.c ?? 0)
    } satisfies NotificationsListResponse;
  });

  app.post<{ Params: { id: string } }>('/api/notifications/:id/read', async (request, reply) => {
    const existing = app.db
      .prepare(`SELECT id, project_id FROM notifications n WHERE id = ? AND ${workbenchInbox}`)
      .get(request.params.id) as { id: string; project_id: string | null } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Notification not found' });
    }
    if (existing.project_id) assertWorkbenchProjectAccess(request.workbenchProjectScope, existing.project_id);

    const readerKey = resolveWorkbenchReaderKey(app.db, request);
    const ts = nowIso();
    app.db
      .prepare(
        `INSERT OR IGNORE INTO notification_reads (notification_id, reader_key, read_at)
         VALUES (?, ?, ?)`
      )
      .run(existing.id, readerKey, ts);
    return { ok: true, id: existing.id } satisfies OkIdResponse;
  });

  app.post('/api/notifications/read-all', async request => {
    const readerKey = resolveWorkbenchReaderKey(app.db, request);
    const ts = nowIso();
    const scope = projectScopeSql(request.workbenchProjectScope, 'n.project_id', true);
    const unreadIds = app.db
      .prepare(
        `SELECT n.id
         FROM notifications n
         LEFT JOIN notification_reads nr
           ON nr.notification_id = n.id AND nr.reader_key = ?
         WHERE nr.read_at IS NULL AND n.is_read = 0 AND ${scope.sql} AND ${workbenchInbox}`
      )
      .all(readerKey, ...scope.params) as Array<{ id: string }>;

    const stmt = app.db.prepare(
      `INSERT OR IGNORE INTO notification_reads (notification_id, reader_key, read_at)
       VALUES (?, ?, ?)`
    );
    for (const row of unreadIds) {
      stmt.run(row.id, readerKey, ts);
    }
    return { ok: true, count: unreadIds.length } satisfies NotificationsReadAllResponse;
  });

  // ── 2. Targeted Release Notification Dispatch (Workbench → Selected Members) ─

  app.post<{
    Params: { id: string };
    Body: {
      title?: string;
      body?: string;
      type?: string;
      entityType?: string;
      entityId?: string | null;
      memberIds?: string[];
      releaseLogId?: string;
      useSavedAudience?: boolean;
    };
  }>('/api/projects/:id/release-notify', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, name FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string; name: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    let title = String(body.title ?? '').trim();
    let content = String(body.body ?? '').trim();
    let entityType = body.entityType || 'release';
    let entityId = body.entityId ?? null;
    const isSavedRelease = entityType === 'release' && entityId &&
      app.db.prepare('SELECT 1 FROM project_release_logs WHERE project_id=? AND id=?').get(project.id, entityId);
    const logId = body.releaseLogId ?? (entityType === 'release_log' || isSavedRelease ? entityId : undefined);
    // The old release-log form sent the first requirement and a prefixed title. Recover
    // only an unambiguous saved record, then persist its stable ID for every delivery.
    if (logId !== undefined || entityType === 'release_log' ||
        ((body.type ?? 'release_published') === 'release_published' && (entityType === 'requirement' || title.startsWith('发版更新：')))) {
      const rows = logId
        ? app.db.prepare('SELECT id,label,value_json FROM project_release_logs WHERE project_id=? AND id=?').all(project.id, logId)
        : app.db.prepare(`SELECT id,label,value_json FROM project_release_logs WHERE project_id=? AND json_valid(value_json)
            AND COALESCE(json_extract(value_json,'$.title'),label)=? AND json_extract(value_json,'$.content')=? LIMIT 2`)
            .all(project.id, title.replace(/^发版更新：/, ''), content);
      if (rows.length !== 1) return reply.code(409).send({ error: '请提供本项目已保存日志的 releaseLogId' });
      const value = parseJsonOr<Record<string, unknown> | null>(String(rows[0].value_json), null);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return reply.code(409).send({ error: '已保存的发布日志格式无效' });
      title = '发版更新：' + String(value.title ?? rows[0].label);
      content = String(value.content ?? value.summary ?? '').trim();
      entityId = String(rows[0].id);
      entityType = 'release_log';
    }
    if (!title) return reply.code(400).send({ error: 'Notification title is required' });

    const result = runTransaction(app.db, () => {
      const intent = body.useSavedAudience === true && entityType === 'release_log' && entityId
        ? app.db.prepare('SELECT * FROM release_log_publications WHERE log_id=? AND member_ids_json IS NOT NULL').get(entityId) : undefined;
      if (body.useSavedAudience === true && !intent) {
        return { status: 409, payload: { error: '这条日志没有保存通知安排' } };
      }
      if (intent?.notification_id) {
        const row = app.db.prepare('SELECT * FROM notifications WHERE id=?').get(intent.notification_id);
        return { status: 200, payload: { ok: true, notifiedCount: Number(intent.notified_count), ...(row ? { notification: mapNotificationRow(row as unknown as NotificationRow) } : {}) } };
      }
      const memberIds: string[] = intent ? JSON.parse(String(intent.member_ids_json)) : Array.isArray(body.memberIds)
        ? Array.from(new Set(body.memberIds.map(String).filter(Boolean)))
        : [];

      let recipients = memberIds;
      if (entityType === 'release_log') {
        const candidates = app.db.prepare('SELECT id FROM project_members WHERE project_id=? AND enabled=1').all(project.id);
        recipients = candidates.map(row => String(row.id)).filter(id => memberNotificationFilter(app.db, project.id, id)({
          type: 'release_published', title, body: content, entityId, entityType, targetMemberIds: memberIds
        }));
      }

      const created = createNotification(app.db, {
        projectId: project.id,
        type: String(body.type ?? 'release_published').trim() || 'release_published',
        title,
        body: content,
        targetTab: 'review',
        targetId: entityId,
        entityType, entityId,
        targetMemberIds: entityType === 'release_log' && !recipients.length ? ['__none__'] : recipients
      });

      if (intent) app.db.prepare('UPDATE release_log_publications SET notification_id=?, notified_count=? WHERE log_id=?')
        .run(created.id, recipients.length, entityId);
      return { status: 201, payload: {
        ok: true,
        notification: created,
        notifiedCount: recipients.length
      } };
    });
    return reply.code(result.status).send(result.payload);
  });

  // ── 2b. Project Configurable Notification Routing Rules (Workbench) ─────────

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/notification-rules',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
        .get(request.params.id, request.params.id) as { id: string } | undefined;
      if (!project) {
        return reply.code(404).send({ error: 'Project not found' });
      }
      return {
        rules: getProjectNotificationRules(app.db, project.id),
        defaults: DEFAULT_NOTIFICATION_RULES
      };
    }
  );

  app.put<{
    Params: { id: string };
    Body: { rules?: unknown; reset?: boolean };
  }>('/api/projects/:id/notification-rules', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const body = request.body ?? {};
    const saved = saveProjectNotificationRules(
      app.db,
      project.id,
      body.reset ? DEFAULT_NOTIFICATION_RULES : (body.rules ?? body)
    );
    return { ok: true, rules: saved };
  });

  // ── 3. Formal Review Site Account-Scoped Notifications Inbox ────────────────

  app.get<{
    Params: { id: string };
    Querystring: { unreadOnly?: string; limit?: string };
  }>('/api/projects/:id/review-notifications', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const reader = resolveReviewReader(app.db, request, project.id);
    if (!reader) {
      return reply.code(401).send({ error: '请先登录查看消息通知' });
    }

    const unreadOnly =
      request.query.unreadOnly === '1' || request.query.unreadOnly === 'true';
    const rawLimit = Number(request.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, Math.round(rawLimit)))
      : 50;

    const rawRows = app.db
      .prepare(
        `SELECT n.*, nr.read_at AS reader_read_at
         FROM notifications n
         LEFT JOIN notification_reads nr
           ON nr.notification_id = n.id AND nr.reader_key = ?
         WHERE n.project_id = ? ${reader.isWorkbench ? 'AND ' + workbenchInbox : ''}
         ORDER BY n.created_at DESC, n.id DESC`
      )
      .iterate(reader.readerKey, project.id) as unknown as Iterable<NotificationRow>;

    const items = [];
    let unreadCount = 0;
    for (const row of visibleReviewRows(app.db, project.id, rawRows, reader)) {
      const unread = !row.reader_read_at && !row.is_read;
      if (unread) unreadCount++;
      if (items.length < limit && (unread || !unreadOnly)) items.push(mapNotificationRow(row));
    }
    return { items, unreadCount };
  });

  app.post<{
    Params: { id: string; ntfId: string };
  }>('/api/projects/:id/review-notifications/:ntfId/read', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const reader = resolveReviewReader(app.db, request, project.id);
    if (!reader) {
      return reply.code(401).send({ error: 'Authentication required' });
    }

    const existing = app.db
      .prepare(`SELECT * FROM notifications n WHERE id = ? AND project_id = ? ${reader.isWorkbench ? 'AND ' + workbenchInbox : ''}`)
      .get(request.params.ntfId, project.id) as unknown as NotificationRow | undefined;
    if (!existing || visibleReviewRows(app.db, project.id, [existing], reader).next().done) {
      return reply.code(404).send({ error: 'Notification not found' });
    }

    app.db
      .prepare(
        `INSERT OR IGNORE INTO notification_reads (notification_id, reader_key, read_at)
         VALUES (?, ?, ?)`
      )
      .run(existing.id, reader.readerKey, nowIso());

    return { ok: true, id: existing.id };
  });

  app.post<{
    Params: { id: string };
  }>('/api/projects/:id/review-notifications/read-all', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const reader = resolveReviewReader(app.db, request, project.id);
    if (!reader) {
      return reply.code(401).send({ error: 'Authentication required' });
    }

    const rawRows = app.db
      .prepare(
        `SELECT n.*, nr.read_at AS reader_read_at
         FROM notifications n
         LEFT JOIN notification_reads nr
           ON nr.notification_id = n.id AND nr.reader_key = ?
         WHERE n.project_id = ? AND nr.read_at IS NULL AND n.is_read = 0 ${reader.isWorkbench ? 'AND ' + workbenchInbox : ''}`
      )
      .all(reader.readerKey, project.id) as unknown as NotificationRow[];

    const visibleRows = visibleReviewRows(app.db, project.id, rawRows, reader);

    const ts = nowIso();
    const stmt = app.db.prepare(
      `INSERT OR IGNORE INTO notification_reads (notification_id, reader_key, read_at)
       VALUES (?, ?, ?)`
    );
    return runTransaction(app.db, () => {
      let count = 0;
      for (const row of visibleRows) count += Number(stmt.run(row.id, reader.readerKey, ts).changes);
      return { ok: true, count };
    });
  });

  // ── 4. Personal External Push Channels (Workbench Admin + Review Members) ───

  const maskPushConfig = (cfg: ReturnType<typeof getPersonalPushConfig>) => {
    const hasSecret = Boolean(cfg.secret && cfg.secret.length > 0);
    return {
      ...cfg,
      secret: hasSecret ? '****' : '',
      hasSecret
    };
  };

  const mergeIncomingPushSecret = (
    existing: ReturnType<typeof getPersonalPushConfig>,
    rawBody: unknown
  ): unknown => {
    if (!rawBody || typeof rawBody !== 'object') return rawBody;
    const obj = rawBody as Record<string, unknown>;
    const incomingSecret = typeof obj.secret === 'string' ? obj.secret.trim() : '';
    const shouldPreserve =
      !incomingSecret || incomingSecret.startsWith('****') || incomingSecret.startsWith('••••');
    if (shouldPreserve) {
      return { ...obj, secret: existing.secret ?? '' };
    }
    return obj;
  };

  app.get('/api/notifications/push-channel', async request => {
    const readerKey = resolveWorkbenchReaderKey(app.db, request);
    return {
      config: maskPushConfig(getPersonalPushConfig(app.db, null, readerKey)),
      channels: PUSH_CHANNEL_META
    };
  });

  app.put('/api/notifications/push-channel', async request => {
    const readerKey = resolveWorkbenchReaderKey(app.db, request);
    const existing = getPersonalPushConfig(app.db, null, readerKey);
    const merged = mergeIncomingPushSecret(existing, request.body);
    const saved = savePersonalPushConfig(app.db, null, readerKey, merged);
    return { ok: true, config: maskPushConfig(saved) };
  });

  app.post('/api/notifications/push-channel/test', async (request, reply) => {
    const readerKey = resolveWorkbenchReaderKey(app.db, request);
    const body = request.body as Record<string, unknown> | undefined;
    const existing = getPersonalPushConfig(app.db, null, readerKey);
    const saved =
      body && typeof body.endpoint === 'string' && body.endpoint.trim()
        ? savePersonalPushConfig(app.db, null, readerKey, mergeIncomingPushSecret(existing, body))
        : existing;
    const result = await sendPushMessage(saved, {
      title: '工作台推送通道测试成功',
      body: '您已成功绑定个人消息推送通道，后续批注、状态流转与研发问题将实时推送到此设备。',
      type: 'test'
    });
    if (!result.ok) {
      return reply.code(400).send(result);
    }
    return result;
  });

  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/review-push-channel',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
        .get(request.params.id, request.params.id) as { id: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const reader = resolveReviewReader(app.db, request, project.id);
      if (!reader) return reply.code(401).send({ error: '请先登录项目成员账号' });

      return {
        config: maskPushConfig(getPersonalPushConfig(app.db, project.id, reader.readerKey)),
        channels: PUSH_CHANNEL_META
      };
    }
  );

  app.put<{ Params: { id: string } }>(
    '/api/projects/:id/review-push-channel',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
        .get(request.params.id, request.params.id) as { id: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const reader = resolveReviewReader(app.db, request, project.id);
      if (!reader) return reply.code(401).send({ error: '请先登录项目成员账号' });

      const existing = getPersonalPushConfig(app.db, project.id, reader.readerKey);
      const merged = mergeIncomingPushSecret(existing, request.body);
      const saved = savePersonalPushConfig(app.db, project.id, reader.readerKey, merged);
      return { ok: true, config: maskPushConfig(saved) };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/review-push-channel/test',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id, name FROM projects WHERE id = ? OR slug = ?')
        .get(request.params.id, request.params.id) as { id: string; name: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const reader = resolveReviewReader(app.db, request, project.id);
      if (!reader) return reply.code(401).send({ error: '请先登录项目成员账号' });

      const body = request.body as Record<string, unknown> | undefined;
      const existing = getPersonalPushConfig(app.db, project.id, reader.readerKey);
      const saved =
        body && typeof body.endpoint === 'string' && body.endpoint.trim()
          ? savePersonalPushConfig(
              app.db,
              project.id,
              reader.readerKey,
              mergeIncomingPushSecret(existing, body)
            )
          : existing;

      const result = await sendPushMessage(saved, {
        title: `【${project.name}】个人消息推送测试成功`,
        body: '后续与您角色相关的状态更新、需求/页面发版、批注将实时推送到此通道。',
        type: 'test',
        projectId: project.id
      });
      if (!result.ok) {
        return reply.code(400).send(result);
      }
      return result;
    }
  );
}
