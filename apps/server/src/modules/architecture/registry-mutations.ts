import type { DatabaseSync } from 'node:sqlite';
import type { ProjectActorCapability, ProjectAdr } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { refuse } from '../../utils/command.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import {
  type AdrRow,
  type CapabilityRow,
  assertEndpointsInProject,
  mapAdrRow,
  mapCapabilityRow,
} from './registry.js';
import {
  normalizeAdrId,
  normalizeExpectedRevision,
  normalizeKey,
  validateAdrInput,
  validateCapabilityInput,
} from './validation.js';

export function upsertProjectAdr(
  db: DatabaseSync,
  projectId: string,
  adrIdRaw: string,
  body: unknown,
  actor: string
): ProjectAdr {
  const adrId = normalizeAdrId(adrIdRaw);
  const input = validateAdrInput(body);
  const now = nowIso();

  return runTransaction(db, () => {
    if (input.affectedScope.endpointIds?.length) {
      assertEndpointsInProject(db, projectId, input.affectedScope.endpointIds);
    }
    if (input.affectedScope.entityKeys?.length) {
      const foundEntities = db
        .prepare(
          `SELECT entity_key FROM project_domain_entities
           WHERE project_id = ? AND entity_key IN (${input.affectedScope.entityKeys.map(() => '?').join(',')})`
        )
        .all(projectId, ...input.affectedScope.entityKeys) as Array<{ entity_key: string }>;
      const set = new Set(foundEntities.map((r) => r.entity_key));
      const missing = input.affectedScope.entityKeys.filter((k) => !set.has(k));
      if (missing.length > 0) {
        refuse(`引用的领域实体不存在: ${missing.join(', ')}`, 400, 'invalid_entity_ref');
      }
    }
    if (input.affectedScope.requirementIds?.length) {
      const foundReqs = db
        .prepare(
          `SELECT id FROM requirements
           WHERE project_id = ? AND deleted_at IS NULL AND id IN (${input.affectedScope.requirementIds.map(() => '?').join(',')})`
        )
        .all(projectId, ...input.affectedScope.requirementIds) as Array<{ id: string }>;
      const set = new Set(foundReqs.map((r) => r.id));
      const missing = input.affectedScope.requirementIds.filter((id) => !set.has(id));
      if (missing.length > 0) {
        refuse(`引用的需求不存在: ${missing.join(', ')}`, 400, 'invalid_requirement_ref');
      }
    }

    const existing = db
      .prepare('SELECT * FROM project_adrs WHERE project_id = ? AND id = ?')
      .get(projectId, adrId) as unknown as AdrRow | undefined;

    if (!existing && input.expectedRevision !== 0) {
      refuse('ADR 不存在或版本冲突（新建需传 expectedRevision: 0）', 409, 'revision_conflict', {
        currentRevision: 0,
      });
    }
    if (existing) {
      if (existing.status !== 'proposed') {
        refuse(`状态为 ${existing.status} 的 ADR 不可编辑，请新建替代提案`, 409, 'adr_immutable');
      }
      if (input.expectedRevision !== Number(existing.revision)) {
        refuse('ADR 已被更新，请刷新后重试', 409, 'revision_conflict', {
          currentRevision: Number(existing.revision),
        });
      }
    }

    const nextRevision = existing ? Number(existing.revision) + 1 : 1;
    if (!existing) {
      db.prepare(
        `INSERT INTO project_adrs (
           project_id, id, title, status, context, decision,
           rejected_alternatives_json, affected_scope_json, superseded_by, revision, updated_at
         ) VALUES (?, ?, ?, 'proposed', ?, ?, ?, ?, NULL, ?, ?)`
      ).run(
        projectId,
        adrId,
        input.title,
        input.context,
        input.decision,
        JSON.stringify(input.rejectedAlternatives),
        JSON.stringify(input.affectedScope),
        nextRevision,
        now
      );
    } else {
      db.prepare(
        `UPDATE project_adrs
         SET title = ?, context = ?, decision = ?, rejected_alternatives_json = ?,
             affected_scope_json = ?, revision = ?, updated_at = ?
         WHERE project_id = ? AND id = ?`
      ).run(
        input.title,
        input.context,
        input.decision,
        JSON.stringify(input.rejectedAlternatives),
        JSON.stringify(input.affectedScope),
        nextRevision,
        now,
        projectId,
        adrId
      );
    }

    logAudit(db, {
      projectId,
      actor,
      action: existing ? 'architecture.adr.update' : 'architecture.adr.create',
      entityType: 'project_adr',
      entityId: adrId,
      payload: { revision: nextRevision },
    });

    const saved = db
      .prepare('SELECT * FROM project_adrs WHERE project_id = ? AND id = ?')
      .get(projectId, adrId) as unknown as AdrRow;
    return mapAdrRow(saved);
  });
}

export function acceptProjectAdr(
  db: DatabaseSync,
  projectId: string,
  adrIdRaw: string,
  body: { expectedRevision?: unknown; supersedes?: { id?: unknown; expectedRevision?: unknown } } | unknown,
  actor: string
): { adr: ProjectAdr; supersededAdr: ProjectAdr | null } {
  const adrId = normalizeAdrId(adrIdRaw);
  const raw = (body && typeof body === 'object' ? body : {}) as {
    expectedRevision?: unknown;
    supersedes?: { id?: unknown; expectedRevision?: unknown };
  };
  const expectedRevision = normalizeExpectedRevision(raw.expectedRevision);
  const supersedesId = raw.supersedes?.id ? normalizeAdrId(String(raw.supersedes.id)) : null;
  const supersedesExpectedRev =
    supersedesId !== null ? normalizeExpectedRevision(raw.supersedes?.expectedRevision) : null;
  if (supersedesId && supersedesId === adrId) {
    refuse('ADR 不能替代自身', 400, 'invalid_supersedes');
  }
  const now = nowIso();

  return runTransaction(db, () => {
    const target = db
      .prepare('SELECT * FROM project_adrs WHERE project_id = ? AND id = ?')
      .get(projectId, adrId) as unknown as AdrRow | undefined;
    if (!target) refuse('ADR 不存在', 404, 'not_found');

    const prev = supersedesId
      ? (db.prepare('SELECT * FROM project_adrs WHERE project_id = ? AND id = ?').get(projectId, supersedesId) as
          | AdrRow
          | undefined)
      : undefined;
    if (supersedesId && !prev) {
      refuse(`被替代的 ADR (${supersedesId}) 不存在`, 404, 'not_found');
    }

    if (target.status === 'accepted' && (!supersedesId || (prev && prev.status === 'superseded' && prev.superseded_by === adrId))) {
      return {
        adr: mapAdrRow(target),
        supersededAdr: prev ? mapAdrRow(prev) : null,
      };
    }

    if (target.status !== 'proposed') {
      refuse(`仅 proposed 状态的 ADR 可被采纳（当前为 ${target.status}）`, 409, 'invalid_state');
    }
    if (Number(target.revision) !== expectedRevision) {
      refuse('ADR 版本冲突，请刷新后重试', 409, 'revision_conflict', {
        currentRevision: Number(target.revision),
      });
    }

    if (prev) {
      if (prev.status !== 'accepted') {
        refuse(`仅 accepted 状态的 ADR 可被替代（当前为 ${prev.status}）`, 409, 'invalid_supersedes');
      }
      if (Number(prev.revision) !== supersedesExpectedRev) {
        refuse(`被替代的 ADR (${prev.id}) 版本冲突`, 409, 'revision_conflict', {
          currentRevision: Number(prev.revision),
        });
      }
    }

    db.prepare(
      `UPDATE project_adrs SET status = 'accepted', revision = revision + 1, updated_at = ?
       WHERE project_id = ? AND id = ?`
    ).run(now, projectId, adrId);

    if (prev) {
      db.prepare(
        `UPDATE project_adrs SET status = 'superseded', superseded_by = ?, revision = revision + 1, updated_at = ?
         WHERE project_id = ? AND id = ?`
      ).run(adrId, now, projectId, prev.id);
    }

    logAudit(db, {
      projectId,
      actor,
      action: 'architecture.adr.accept',
      entityType: 'project_adr',
      entityId: adrId,
      payload: { supersedes: supersedesId },
    });

    const updatedTarget = db
      .prepare('SELECT * FROM project_adrs WHERE project_id = ? AND id = ?')
      .get(projectId, adrId) as unknown as AdrRow;
    const updatedPrev = prev
      ? (db.prepare('SELECT * FROM project_adrs WHERE project_id = ? AND id = ?').get(projectId, prev.id) as unknown as AdrRow)
      : null;

    return {
      adr: mapAdrRow(updatedTarget),
      supersededAdr: updatedPrev ? mapAdrRow(updatedPrev) : null,
    };
  });
}

export function upsertActorCapability(
  db: DatabaseSync,
  projectId: string,
  endpointIdRaw: string,
  actorKeyRaw: string,
  body: unknown,
  actor: string
): ProjectActorCapability {
  const endpointId = String(endpointIdRaw ?? '').trim();
  const actorKey = normalizeKey(actorKeyRaw, 'actorKey');
  const input = validateCapabilityInput(body);
  const now = nowIso();

  return runTransaction(db, () => {
    assertEndpointsInProject(db, projectId, [endpointId]);

    const existing = db
      .prepare('SELECT * FROM project_actor_capabilities WHERE project_id = ? AND endpoint_id = ? AND actor_key = ?')
      .get(projectId, endpointId, actorKey) as unknown as CapabilityRow | undefined;

    if (!existing && input.expectedRevision !== 0) {
      refuse('角色能力不存在或版本冲突（新建需传 expectedRevision: 0）', 409, 'revision_conflict', {
        currentRevision: 0,
      });
    }
    if (existing && input.expectedRevision !== Number(existing.revision)) {
      refuse('角色能力已被更新，请刷新后重试', 409, 'revision_conflict', {
        currentRevision: Number(existing.revision),
      });
    }

    const nextRevision = existing ? Number(existing.revision) + 1 : 1;
    if (!existing) {
      db.prepare(
        `INSERT INTO project_actor_capabilities (
           project_id, endpoint_id, actor_key, actor_name,
           allowed_actions_json, data_scope, restrictions_json, revision, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        projectId,
        endpointId,
        actorKey,
        input.actorName,
        JSON.stringify(input.allowedActions),
        input.dataScope,
        JSON.stringify(input.restrictions),
        nextRevision,
        now
      );
    } else {
      db.prepare(
        `UPDATE project_actor_capabilities
         SET actor_name = ?, allowed_actions_json = ?, data_scope = ?, restrictions_json = ?,
             revision = ?, updated_at = ?
         WHERE project_id = ? AND endpoint_id = ? AND actor_key = ?`
      ).run(
        input.actorName,
        JSON.stringify(input.allowedActions),
        input.dataScope,
        JSON.stringify(input.restrictions),
        nextRevision,
        now,
        projectId,
        endpointId,
        actorKey
      );
    }

    logAudit(db, {
      projectId,
      actor,
      action: existing ? 'architecture.capability.update' : 'architecture.capability.create',
      entityType: 'actor_capability',
      entityId: `${endpointId}:${actorKey}`,
      payload: { revision: nextRevision, dataScope: input.dataScope },
    });

    const saved = db
      .prepare('SELECT * FROM project_actor_capabilities WHERE project_id = ? AND endpoint_id = ? AND actor_key = ?')
      .get(projectId, endpointId, actorKey) as unknown as CapabilityRow;
    return mapCapabilityRow(saved);
  });
}

export function deleteActorCapability(
  db: DatabaseSync,
  projectId: string,
  endpointIdRaw: string,
  actorKeyRaw: string,
  expectedRevision: number | undefined,
  actor: string
): { deleted: boolean; endpointId: string; actorKey: string } {
  const endpointId = String(endpointIdRaw ?? '').trim();
  const actorKey = normalizeKey(actorKeyRaw, 'actorKey');
  return runTransaction(db, () => {
    const existing = db
      .prepare('SELECT revision FROM project_actor_capabilities WHERE project_id = ? AND endpoint_id = ? AND actor_key = ?')
      .get(projectId, endpointId, actorKey) as { revision: number } | undefined;
    if (!existing) refuse('角色能力不存在', 404, 'not_found');
    if (expectedRevision !== undefined && expectedRevision !== Number(existing.revision)) {
      refuse('角色能力已被更新，请刷新后重试', 409, 'revision_conflict', {
        currentRevision: Number(existing.revision),
      });
    }
    db.prepare('DELETE FROM project_actor_capabilities WHERE project_id = ? AND endpoint_id = ? AND actor_key = ?').run(
      projectId,
      endpointId,
      actorKey
    );
    logAudit(db, {
      projectId,
      actor,
      action: 'architecture.capability.delete',
      entityType: 'actor_capability',
      entityId: `${endpointId}:${actorKey}`,
      payload: { deletedRevision: Number(existing.revision) },
    });
    return { deleted: true, endpointId, actorKey };
  });
}
