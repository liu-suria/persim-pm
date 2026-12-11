import { refuse } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ActorRestriction,
  AdrAffectedScope,
  AdrRejectedAlternative,
  AdrStatus,
  ArchitectureSection,
  ArchitectureSummaryResponse,
  DomainEntityField,
  DomainStateMachine,
  ProjectActorCapability,
  ProjectAdr,
  ProjectDomainEntity,
} from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { clampInt, parseJsonArray, parseJsonObject, parseJsonStringArray } from '../../utils/primitives.js';
import {
  normalizeKey,
  validateEntityInput,
} from './validation.js';

interface EntityRow {
  project_id: string;
  entity_key: string;
  name: string;
  id_prefix: string;
  id_pattern: string;
  id_example: string;
  deprecated_prefixes_json: string;
  canonical_fields_json: string;
  state_machine_json: string;
  revision: number;
  updated_at: string;
}

export interface AdrRow {
  project_id: string;
  id: string;
  title: string;
  status: AdrStatus;
  context: string;
  decision: string;
  rejected_alternatives_json: string;
  affected_scope_json: string;
  superseded_by: string | null;
  revision: number;
  updated_at: string;
}

export interface CapabilityRow {
  project_id: string;
  endpoint_id: string;
  actor_key: string;
  actor_name: string;
  allowed_actions_json: string;
  data_scope: string;
  restrictions_json: string;
  revision: number;
  updated_at: string;
}

function mapEntityRow(db: DatabaseSync, row: EntityRow, endpointMap?: Map<string, string[]>): ProjectDomainEntity {
  const endpointIds =
    endpointMap?.get(row.entity_key) ??
    (db
      .prepare('SELECT endpoint_id FROM project_domain_entity_endpoints WHERE project_id = ? AND entity_key = ? ORDER BY endpoint_id ASC')
      .all(row.project_id, row.entity_key) as Array<{ endpoint_id: string }>).map((r) => r.endpoint_id);
  const smRaw = parseJsonObject(row.state_machine_json);
  const stateMachine: DomainStateMachine = {
    states: Array.isArray(smRaw.states) ? smRaw.states.map(String) : [],
    transitions: Array.isArray(smRaw.transitions)
      ? (smRaw.transitions as DomainStateMachine['transitions'])
      : [],
  };
  return {
    projectId: row.project_id,
    entityKey: row.entity_key,
    name: row.name,
    idPrefix: row.id_prefix,
    idPattern: row.id_pattern,
    idExample: row.id_example,
    deprecatedPrefixes: parseJsonStringArray(row.deprecated_prefixes_json),
    canonicalFields: parseJsonArray<DomainEntityField>(row.canonical_fields_json),
    stateMachine,
    endpointIds,
    revision: Number(row.revision),
    updatedAt: row.updated_at,
  };
}

export function mapAdrRow(row: AdrRow): ProjectAdr {
  return {
    projectId: row.project_id,
    id: row.id,
    title: row.title,
    status: row.status,
    context: row.context,
    decision: row.decision,
    rejectedAlternatives: parseJsonArray<AdrRejectedAlternative>(row.rejected_alternatives_json),
    affectedScope: parseJsonObject(row.affected_scope_json) as AdrAffectedScope,
    supersededBy: row.superseded_by ?? null,
    revision: Number(row.revision),
    updatedAt: row.updated_at,
  };
}

export function mapCapabilityRow(row: CapabilityRow): ProjectActorCapability {
  return {
    projectId: row.project_id,
    endpointId: row.endpoint_id,
    actorKey: row.actor_key,
    actorName: row.actor_name,
    allowedActions: parseJsonStringArray(row.allowed_actions_json),
    dataScope: row.data_scope,
    restrictions: parseJsonArray<ActorRestriction>(row.restrictions_json),
    revision: Number(row.revision),
    updatedAt: row.updated_at,
  };
}

function loadEntityEndpointsMap(db: DatabaseSync, projectId: string): Map<string, string[]> {
  const rows = db
    .prepare('SELECT entity_key, endpoint_id FROM project_domain_entity_endpoints WHERE project_id = ? ORDER BY entity_key ASC, endpoint_id ASC')
    .all(projectId) as Array<{ entity_key: string; endpoint_id: string }>;
  const map = new Map<string, string[]>();
  for (const r of rows) {
    const arr = map.get(r.entity_key) ?? [];
    arr.push(r.endpoint_id);
    map.set(r.entity_key, arr);
  }
  return map;
}

export function listDomainEntities(
  db: DatabaseSync,
  projectId: string,
  opts?: { key?: string; endpointId?: string }
): ProjectDomainEntity[] {
  const endpointMap = loadEntityEndpointsMap(db, projectId);
  let rows: EntityRow[];
  if (opts?.key) {
    rows = db
      .prepare('SELECT * FROM project_domain_entities WHERE project_id = ? AND entity_key = ?')
      .all(projectId, opts.key) as unknown as EntityRow[];
  } else if (opts?.endpointId) {
    rows = db
      .prepare(
        `SELECT e.* FROM project_domain_entities e
         INNER JOIN project_domain_entity_endpoints ee
           ON ee.project_id = e.project_id AND ee.entity_key = e.entity_key
         WHERE e.project_id = ? AND ee.endpoint_id = ?
         ORDER BY e.entity_key ASC`
      )
      .all(projectId, opts.endpointId) as unknown as EntityRow[];
  } else {
    rows = db
      .prepare('SELECT * FROM project_domain_entities WHERE project_id = ? ORDER BY entity_key ASC')
      .all(projectId) as unknown as EntityRow[];
  }
  return rows.map((r) => mapEntityRow(db, r, endpointMap));
}

export function listProjectAdrs(
  db: DatabaseSync,
  projectId: string,
  opts?: { key?: string; status?: string; endpointId?: string; requirementId?: string }
): ProjectAdr[] {
  const where = ['project_id = ?'];
  const params: Array<string> = [projectId];
  if (opts?.key) {
    where.push('id = ?');
    params.push(opts.key);
  }
  if (opts?.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  const rows = db
    .prepare(`SELECT * FROM project_adrs WHERE ${where.join(' AND ')} ORDER BY id ASC`)
    .all(...params) as unknown as AdrRow[];
  let items = rows.map(mapAdrRow);
  if (opts?.endpointId) {
    items = items.filter((a) => !a.affectedScope.endpointIds?.length || a.affectedScope.endpointIds.includes(opts.endpointId!));
  }
  if (opts?.requirementId) {
    items = items.filter((a) => !a.affectedScope.requirementIds?.length || a.affectedScope.requirementIds.includes(opts.requirementId!));
  }
  return items;
}

export function listActorCapabilities(
  db: DatabaseSync,
  projectId: string,
  opts?: { endpointId?: string; key?: string }
): ProjectActorCapability[] {
  const where = ['project_id = ?'];
  const params: Array<string> = [projectId];
  if (opts?.endpointId) {
    where.push('endpoint_id = ?');
    params.push(opts.endpointId);
  }
  if (opts?.key) {
    where.push('actor_key = ?');
    params.push(opts.key);
  }
  const rows = db
    .prepare(`SELECT * FROM project_actor_capabilities WHERE ${where.join(' AND ')} ORDER BY endpoint_id ASC, actor_key ASC`)
    .all(...params) as unknown as CapabilityRow[];
  return rows.map(mapCapabilityRow);
}

export interface ReadArchitectureOptions {
  section?: ArchitectureSection;
  key?: string;
  endpointId?: string;
  requirementId?: string;
  status?: string;
  cursor?: string;
  limit?: number;
}

function paginateItems<T>(items: T[], cursor?: string, limit?: number): { items: T[]; nextCursor: string | null } {
  const pageSize = clampInt(limit, 1, 50, 20);
  const offset = cursor ? Math.max(0, clampInt(cursor, 0, 100000, 0)) : 0;
  const slice = items.slice(offset, offset + pageSize);
  const nextCursor = offset + pageSize < items.length ? String(offset + pageSize) : null;
  return { items: slice, nextCursor };
}

export function readProjectArchitecture(
  db: DatabaseSync,
  projectId: string,
  opts: ReadArchitectureOptions = {}
):
  | ArchitectureSummaryResponse
  | { projectId: string; section: 'entities'; items: ProjectDomainEntity[]; nextCursor: string | null }
  | { projectId: string; section: 'adrs'; items: ProjectAdr[]; nextCursor: string | null }
  | { projectId: string; section: 'capabilities'; items: ProjectActorCapability[]; nextCursor: string | null } {
  const section = opts.section ?? 'summary';

  if (section === 'entities') {
    const all = listDomainEntities(db, projectId, { key: opts.key, endpointId: opts.endpointId });
    const paged = paginateItems(all, opts.cursor, opts.limit);
    return { projectId, section: 'entities', items: paged.items, nextCursor: paged.nextCursor };
  }
  if (section === 'adrs') {
    const all = listProjectAdrs(db, projectId, {
      key: opts.key,
      status: opts.status,
      endpointId: opts.endpointId,
      requirementId: opts.requirementId,
    });
    const paged = paginateItems(all, opts.cursor, opts.limit);
    return { projectId, section: 'adrs', items: paged.items, nextCursor: paged.nextCursor };
  }
  if (section === 'capabilities') {
    const all = listActorCapabilities(db, projectId, { endpointId: opts.endpointId, key: opts.key });
    const paged = paginateItems(all, opts.cursor, opts.limit);
    return { projectId, section: 'capabilities', items: paged.items, nextCursor: paged.nextCursor };
  }

  const entities = listDomainEntities(db, projectId, { endpointId: opts.endpointId });
  const adrs = listProjectAdrs(db, projectId, {
    status: opts.status,
    endpointId: opts.endpointId,
    requirementId: opts.requirementId,
  });
  const capabilities = listActorCapabilities(db, projectId, { endpointId: opts.endpointId });
  const gapRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM requirements
       WHERE project_id = ? AND deleted_at IS NULL AND priority = 'p0'
         AND (primary_kpi_id IS NULL OR appetite_days IS NULL)`
    )
    .get(projectId) as { cnt: number } | undefined;

  return {
    projectId,
    section: 'summary',
    entities: entities.map((e) => ({
      entityKey: e.entityKey,
      name: e.name,
      idPrefix: e.idPrefix,
      idExample: e.idExample,
      deprecatedPrefixes: e.deprecatedPrefixes,
      stateCount: e.stateMachine.states.length,
      endpointIds: e.endpointIds,
      revision: e.revision,
      updatedAt: e.updatedAt,
    })),
    adrs: adrs.map((a) => ({
      id: a.id,
      title: a.title,
      status: a.status,
      supersededBy: a.supersededBy,
      revision: a.revision,
      updatedAt: a.updatedAt,
    })),
    capabilities: capabilities.map((c) => ({
      endpointId: c.endpointId,
      actorKey: c.actorKey,
      actorName: c.actorName,
      dataScope: c.dataScope,
      allowedActionCount: c.allowedActions.length,
      restrictionCount: c.restrictions.length,
      revision: c.revision,
      updatedAt: c.updatedAt,
    })),
    deliveryGapCount: Number(gapRow?.cnt ?? 0),
  };
}

export function assertEndpointsInProject(db: DatabaseSync, projectId: string, endpointIds: string[]): void {
  if (endpointIds.length === 0) return;
  const rows = db
    .prepare(`SELECT id FROM endpoints WHERE project_id = ? AND id IN (${endpointIds.map(() => '?').join(',')})`)
    .all(projectId, ...endpointIds) as Array<{ id: string }>;
  const found = new Set(rows.map((r) => r.id));
  const missing = endpointIds.filter((id) => !found.has(id));
  if (missing.length > 0) {
    refuse(`端不存在或不属于当前项目: ${missing.join(', ')}`, 400, 'invalid_endpoint');
  }
}

export function upsertDomainEntity(
  db: DatabaseSync,
  projectId: string,
  entityKeyRaw: string,
  body: unknown,
  actor: string
): ProjectDomainEntity {
  const entityKey = normalizeKey(entityKeyRaw, 'entityKey');
  const input = validateEntityInput(body);
  const now = nowIso();

  return runTransaction(db, () => {
    assertEndpointsInProject(db, projectId, input.endpointIds);

    const existing = db
      .prepare('SELECT * FROM project_domain_entities WHERE project_id = ? AND entity_key = ?')
      .get(projectId, entityKey) as unknown as EntityRow | undefined;

    if (!existing && input.expectedRevision !== 0) {
      refuse('实体不存在或版本冲突（新建需传 expectedRevision: 0）', 409, 'revision_conflict', {
        currentRevision: 0,
      });
    }
    if (existing && input.expectedRevision !== Number(existing.revision)) {
      refuse('实体已被更新，请刷新后重试', 409, 'revision_conflict', {
        currentRevision: Number(existing.revision),
      });
    }

    // Ensure no ambiguous active/deprecated prefix ownership across other entities in the same project
    const others = db
      .prepare('SELECT entity_key, id_prefix, deprecated_prefixes_json FROM project_domain_entities WHERE project_id = ? AND entity_key != ?')
      .all(projectId, entityKey) as Array<{ entity_key: string; id_prefix: string; deprecated_prefixes_json: string }>;
    const candidatePrefixes = new Set([input.idPrefix.toLowerCase(), ...input.deprecatedPrefixes.map((p) => p.toLowerCase())]);
    for (const o of others) {
      const owned = [o.id_prefix, ...parseJsonStringArray(o.deprecated_prefixes_json)];
      const clash = owned.find((p) => candidatePrefixes.has(p.toLowerCase()));
      if (clash) {
        refuse(`前缀 ${clash} 已被实体 ${o.entity_key} 占用`, 409, 'prefix_conflict');
      }
    }

    const nextRevision = existing ? Number(existing.revision) + 1 : 1;
    if (!existing) {
      db.prepare(
        `INSERT INTO project_domain_entities (
           project_id, entity_key, name, id_prefix, id_pattern, id_example,
           deprecated_prefixes_json, canonical_fields_json, state_machine_json, revision, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        projectId,
        entityKey,
        input.name,
        input.idPrefix,
        input.idPattern,
        input.idExample,
        JSON.stringify(input.deprecatedPrefixes),
        JSON.stringify(input.canonicalFields),
        JSON.stringify(input.stateMachine),
        nextRevision,
        now
      );
    } else {
      db.prepare(
        `UPDATE project_domain_entities
         SET name = ?, id_prefix = ?, id_pattern = ?, id_example = ?,
             deprecated_prefixes_json = ?, canonical_fields_json = ?, state_machine_json = ?,
             revision = ?, updated_at = ?
         WHERE project_id = ? AND entity_key = ?`
      ).run(
        input.name,
        input.idPrefix,
        input.idPattern,
        input.idExample,
        JSON.stringify(input.deprecatedPrefixes),
        JSON.stringify(input.canonicalFields),
        JSON.stringify(input.stateMachine),
        nextRevision,
        now,
        projectId,
        entityKey
      );
    }

    db.prepare('DELETE FROM project_domain_entity_endpoints WHERE project_id = ? AND entity_key = ?').run(projectId, entityKey);
    const insLink = db.prepare(
      'INSERT INTO project_domain_entity_endpoints (project_id, entity_key, endpoint_id) VALUES (?, ?, ?)'
    );
    for (const epId of input.endpointIds) {
      insLink.run(projectId, entityKey, epId);
    }

    logAudit(db, {
      projectId,
      actor,
      action: existing ? 'architecture.entity.update' : 'architecture.entity.create',
      entityType: 'domain_entity',
      entityId: entityKey,
      payload: { revision: nextRevision, idPrefix: input.idPrefix },
    });

    const saved = db
      .prepare('SELECT * FROM project_domain_entities WHERE project_id = ? AND entity_key = ?')
      .get(projectId, entityKey) as unknown as EntityRow;
    return mapEntityRow(db, saved);
  });
}

export function deleteDomainEntity(
  db: DatabaseSync,
  projectId: string,
  entityKeyRaw: string,
  expectedRevision: number | undefined,
  actor: string
): { deleted: boolean; entityKey: string } {
  const entityKey = normalizeKey(entityKeyRaw, 'entityKey');
  return runTransaction(db, () => {
    const existing = db
      .prepare('SELECT revision FROM project_domain_entities WHERE project_id = ? AND entity_key = ?')
      .get(projectId, entityKey) as { revision: number } | undefined;
    if (!existing) refuse('实体不存在', 404, 'not_found');
    if (expectedRevision !== undefined && expectedRevision !== Number(existing.revision)) {
      refuse('实体已被更新，请刷新后重试', 409, 'revision_conflict', {
        currentRevision: Number(existing.revision),
      });
    }
    db.prepare('DELETE FROM project_domain_entities WHERE project_id = ? AND entity_key = ?').run(projectId, entityKey);
    logAudit(db, {
      projectId,
      actor,
      action: 'architecture.entity.delete',
      entityType: 'domain_entity',
      entityId: entityKey,
      payload: { deletedRevision: Number(existing.revision) },
    });
    return { deleted: true, entityKey };
  });
}
