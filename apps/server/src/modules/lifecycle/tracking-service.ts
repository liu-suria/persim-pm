/** Reusable Tracking Plan service (used by REST routes and MCP tools). */
import type { DatabaseSync } from 'node:sqlite';
import type {
  ProjectTrackingEvent,
  TrackingEventProperty,
  TrackingEventStatus,
} from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';
import { refuse } from '../../utils/command.js';
import { parseJsonArray } from '../../utils/primitives.js';

export interface ListTrackingEventsOpts {
  requirementId?: string;
  endpointId?: string;
  kpiId?: string;
  status?: TrackingEventStatus;
}

export interface UpsertTrackingEventInput {
  id?: string;
  upsertByKey?: boolean;
  requirementId?: string | null;
  endpointId?: string | null;
  kpiId?: string | null;
  eventKey?: string;
  eventName?: string;
  triggerAction?: string;
  properties?: TrackingEventProperty[];
  status?: TrackingEventStatus;
  owner?: string;
}

const VALID_STATUSES = new Set<TrackingEventStatus>(['planned', 'implemented', 'verified']);
const VALID_PROP_TYPES = new Set<TrackingEventProperty['type']>([
  'string',
  'number',
  'boolean',
  'enum',
  'object',
]);
const EVENT_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/;

interface TrackingEventRow {
  id: string;
  project_id: string;
  requirement_id: string | null;
  endpoint_id: string | null;
  kpi_id: string | null;
  event_key: string;
  event_name: string;
  trigger_action: string;
  properties_json: string;
  status: TrackingEventStatus;
  owner: string;
  created_at: string;
  updated_at: string;
}

function rowToTrackingEvent(row: TrackingEventRow): ProjectTrackingEvent {
  return {
    id: row.id,
    projectId: row.project_id,
    requirementId: row.requirement_id,
    endpointId: row.endpoint_id,
    kpiId: row.kpi_id,
    eventKey: row.event_key,
    eventName: row.event_name,
    triggerAction: row.trigger_action,
    properties: parseJsonArray<TrackingEventProperty>(row.properties_json),
    status: row.status,
    owner: row.owner,
    updatedAt: row.updated_at,
  };
}

function validateProperties(raw: unknown): TrackingEventProperty[] {
  if (!Array.isArray(raw)) {
    refuse('properties 必须为数组', 400);
  }
  if (raw.length > 50) {
    refuse('单条埋点事件最多支持 50 个属性', 400);
  }
  const out: TrackingEventProperty[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      refuse('每条埋点属性必须为对象', 400);
    }
    const obj = item as Record<string, unknown>;
    const name = String(obj.name ?? '').trim().slice(0, 80);
    if (!name) {
      refuse('埋点属性 name 不能为空', 400);
    }
    if (seen.has(name)) {
      refuse(`埋点属性名重复：${name}`, 400);
    }
    seen.add(name);
    const type = String(obj.type ?? '') as TrackingEventProperty['type'];
    if (!VALID_PROP_TYPES.has(type)) {
      refuse(`无效的埋点属性类型：${type}`, 400);
    }
    const required = Boolean(obj.required);
    const description =
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim().slice(0, 300)
        : undefined;
    out.push({ name, type, required, ...(description ? { description } : {}) });
  }
  return out;
}

function validateRefs(
  db: DatabaseSync,
  projectId: string,
  refs: { requirementId: string | null; endpointId: string | null; kpiId: string | null }
): void {
  if (refs.requirementId) {
    const req = db
      .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(refs.requirementId, projectId);
    if (!req) refuse('关联的需求不存在或不属于当前项目', 400);
  }
  if (refs.endpointId) {
    const ep = db
      .prepare('SELECT id FROM endpoints WHERE id = ? AND project_id = ?')
      .get(refs.endpointId, projectId);
    if (!ep) refuse('关联的端不存在或不属于当前项目', 400);
  }
  if (refs.kpiId) {
    const kpi = db
      .prepare('SELECT id FROM project_kpis WHERE id = ? AND project_id = ?')
      .get(refs.kpiId, projectId);
    if (!kpi) refuse('关联的 KPI 不存在或不属于当前项目', 400);
  }
}

export function listTrackingEvents(
  db: DatabaseSync,
  projectId: string,
  opts: ListTrackingEventsOpts = {}
): ProjectTrackingEvent[] {
  const clauses: string[] = ['project_id = ?'];
  const params: string[] = [projectId];
  if (opts.requirementId) {
    clauses.push('requirement_id = ?');
    params.push(opts.requirementId);
  }
  if (opts.endpointId) {
    clauses.push('endpoint_id = ?');
    params.push(opts.endpointId);
  }
  if (opts.kpiId) {
    clauses.push('kpi_id = ?');
    params.push(opts.kpiId);
  }
  if (opts.status) {
    if (!VALID_STATUSES.has(opts.status)) {
      refuse('无效的埋点状态筛选条件', 400);
    }
    clauses.push('status = ?');
    params.push(opts.status);
  }
  const rows = db
    .prepare(
      `SELECT * FROM project_tracking_events
       WHERE ${clauses.join(' AND ')}
       ORDER BY updated_at DESC, event_key ASC`
    )
    .all(...params) as unknown as TrackingEventRow[];
  return rows.map(rowToTrackingEvent);
}

export function upsertTrackingEvent(
  db: DatabaseSync,
  projectId: string,
  input: UpsertTrackingEventInput,
  actor: string
): { event: ProjectTrackingEvent; created: boolean } {
  const now = nowIso();
  return runTransaction(db, () => {
    let existing: TrackingEventRow | undefined;
    if (input.id) {
      existing = db
        .prepare('SELECT * FROM project_tracking_events WHERE id = ? AND project_id = ?')
        .get(input.id, projectId) as TrackingEventRow | undefined;
      if (!existing) {
        refuse('埋点事件不存在', 404);
      }
    }

    const rawKey = input.eventKey !== undefined ? String(input.eventKey).trim() : existing?.event_key ?? '';
    if (!rawKey || !EVENT_KEY_RE.test(rawKey)) {
      refuse('eventKey 不能为空，且仅允许字母、数字及 _ . : -', 400);
    }

    if (!existing && input.upsertByKey) {
      existing = db
        .prepare('SELECT * FROM project_tracking_events WHERE project_id = ? AND event_key = ?')
        .get(projectId, rawKey) as TrackingEventRow | undefined;
    }

    const collision = db
      .prepare('SELECT id FROM project_tracking_events WHERE project_id = ? AND event_key = ?')
      .get(projectId, rawKey) as { id: string } | undefined;
    if (collision && collision.id !== existing?.id) {
      refuse(`埋点 event_key 已存在：${rawKey}`, 409);
    }

    const eventName =
      input.eventName !== undefined
        ? String(input.eventName).trim().slice(0, 160)
        : existing?.event_name ?? '';
    if (!eventName) {
      refuse('eventName 不能为空', 400);
    }

    const status = (input.status ?? existing?.status ?? 'planned') as TrackingEventStatus;
    if (!VALID_STATUSES.has(status)) {
      refuse('无效的埋点状态，仅支持 planned / implemented / verified', 400);
    }

    const properties =
      input.properties !== undefined
        ? validateProperties(input.properties)
        : existing
          ? parseJsonArray<TrackingEventProperty>(existing.properties_json)
          : [];

    const requirementId =
      input.requirementId !== undefined ? (input.requirementId || null) : existing?.requirement_id ?? null;
    const endpointId =
      input.endpointId !== undefined ? (input.endpointId || null) : existing?.endpoint_id ?? null;
    const kpiId = input.kpiId !== undefined ? (input.kpiId || null) : existing?.kpi_id ?? null;

    validateRefs(db, projectId, { requirementId, endpointId, kpiId });

    const triggerAction =
      input.triggerAction !== undefined
        ? String(input.triggerAction).trim().slice(0, 500)
        : existing?.trigger_action ?? '';
    const owner =
      input.owner !== undefined
        ? String(input.owner).trim().slice(0, 80)
        : existing?.owner ?? actor.slice(0, 80);

    if (existing) {
      db.prepare(
        `UPDATE project_tracking_events
         SET requirement_id = ?, endpoint_id = ?, kpi_id = ?, event_key = ?, event_name = ?,
             trigger_action = ?, properties_json = ?, status = ?, owner = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`
      ).run(
        requirementId,
        endpointId,
        kpiId,
        rawKey,
        eventName,
        triggerAction,
        JSON.stringify(properties),
        status,
        owner,
        now,
        existing.id,
        projectId
      );
      logAudit(db, {
        projectId,
        actor,
        action: 'tracking_event.update',
        entityType: 'tracking_event',
        entityId: existing.id,
        payload: { eventKey: rawKey, status },
      });
      const updated = db
        .prepare('SELECT * FROM project_tracking_events WHERE id = ?')
        .get(existing.id) as unknown as TrackingEventRow;
      return { event: rowToTrackingEvent(updated), created: false };
    }

    const id = createId('trk');
    db.prepare(
      `INSERT INTO project_tracking_events (
         id, project_id, requirement_id, endpoint_id, kpi_id, event_key, event_name,
         trigger_action, properties_json, status, owner, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      projectId,
      requirementId,
      endpointId,
      kpiId,
      rawKey,
      eventName,
      triggerAction,
      JSON.stringify(properties),
      status,
      owner,
      now,
      now
    );
    logAudit(db, {
      projectId,
      actor,
      action: 'tracking_event.create',
      entityType: 'tracking_event',
      entityId: id,
      payload: { eventKey: rawKey, status },
    });
    const createdRow = db
      .prepare('SELECT * FROM project_tracking_events WHERE id = ?')
      .get(id) as unknown as TrackingEventRow;
    return { event: rowToTrackingEvent(createdRow), created: true };
  });
}

export function updateTrackingEventStatus(
  db: DatabaseSync,
  projectId: string,
  eventId: string,
  status: TrackingEventStatus,
  actor: string
): ProjectTrackingEvent {
  if (!VALID_STATUSES.has(status)) {
    refuse('无效的埋点状态，仅支持 planned / implemented / verified', 400);
  }
  const now = nowIso();
  return runTransaction(db, () => {
    const existing = db
      .prepare('SELECT * FROM project_tracking_events WHERE id = ? AND project_id = ?')
      .get(eventId, projectId) as TrackingEventRow | undefined;
    if (!existing) {
      refuse('埋点事件不存在', 404);
    }
    db.prepare(
      'UPDATE project_tracking_events SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?'
    ).run(status, now, eventId, projectId);
    logAudit(db, {
      projectId,
      actor,
      action: 'tracking_event.status',
      entityType: 'tracking_event',
      entityId: eventId,
      payload: { from: existing.status, to: status },
    });
    const updated = db
      .prepare('SELECT * FROM project_tracking_events WHERE id = ?')
      .get(eventId) as unknown as TrackingEventRow;
    return rowToTrackingEvent(updated);
  });
}

export function deleteTrackingEvent(
  db: DatabaseSync,
  projectId: string,
  eventId: string
): boolean {
  const res = db
    .prepare('DELETE FROM project_tracking_events WHERE id = ? AND project_id = ?')
    .run(eventId, projectId);
  return Number(res.changes) > 0;
}
