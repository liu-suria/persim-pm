import { PUBLIC_SPEC_KINDS, PUBLIC_SPEC_KIND_SQL, listProjectSpecs, specKindToDimension } from '../../db/project-specs.js';
import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import type { ProjectSpecResponse, ProjectSpecsListResponse } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { isBuiltinStatusKey } from '@persim/shared';
import { randomBytes } from 'node:crypto';
import { createLoginThrottle, loginThrottleKey, verifyPasswordConstantTime } from '../../utils/login-guard.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EndpointDeviceFrame, EndpointItem, ProjectDictionaries } from '@persim/shared';
import {
  DEFAULT_PROJECT_DICTIONARIES,
  loadProjectDictionaries,
  saveProjectDictionaries
} from './dictionaries.js';
import {
  hashPassword,
  logAudit,
  signToken,
  verifyPassword,
  verifySignedToken
} from '../../utils/crypto.js';
import { createId, nowIso, sha256, slugify } from '../../utils/ids.js';
import {
  isValidMemberRoleInput,
  normalizeMemberRole,
  normalizeScopeType,
  parseScopeIdsJson,
  type LegacyProjectMemberRole,
  type MemberScopeType,
  type ProjectMemberRole
} from './permissions.js';
import {
  DEFAULT_STATUS_CONFIGS,
  isValidProjectStatus,
  lifecycleForReviewStatus,
  loadProjectStatusConfigs,
  saveProjectStatusConfigs,
  StatusConfigValidationError,
  type StatusItemConfig
} from './status-config.js';
import {
  DevTokenRow,
  DevTokenTrack,
  EndpointKind,
  MEMBER_COOKIE_NAME,
  MEMBER_SESSION_TTL_MS,
  MemberSessionPayload,
  ProjectMemberRow,
  ProjectSpecRow,
  VALID_TOKEN_TRACKS,
  mapDevTokenRow,
  mapMemberRow,
  mapSpecRow,
  resolveProject,
  safeParseJson,
  verifyMemberCookie
} from './config-shared.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

function findSpecRowAcrossTables(
  db: DatabaseSync,
  specId: string,
  projectId: string
): { table: 'project_release_logs' | 'project_api_docs' | 'project_standard_overrides'; row: ProjectSpecRow } | null {
  const std = db
    .prepare(
      `SELECT id, project_id, kind, key, label, value_json, updated_at
       FROM project_standard_overrides WHERE id = ? AND project_id = ? AND kind IN (${PUBLIC_SPEC_KIND_SQL})`
    )
    .get(specId, projectId) as ProjectSpecRow | undefined;
  if (std) return { table: 'project_standard_overrides', row: std };

  const rel = db
    .prepare(
      `SELECT id, project_id, 'release_log' AS kind, log_key AS key, label, value_json, updated_at
       FROM project_release_logs WHERE id = ? AND project_id = ?`
    )
    .get(specId, projectId) as ProjectSpecRow | undefined;
  if (rel) return { table: 'project_release_logs', row: rel };

  const doc = db
    .prepare(
      `SELECT id, project_id, 'api_doc' AS kind, doc_key AS key, label, value_json, updated_at
       FROM project_api_docs WHERE id = ? AND project_id = ?`
    )
    .get(specId, projectId) as ProjectSpecRow | undefined;
  if (doc) return { table: 'project_api_docs', row: doc };

  return null;
}

// Endpoint themes have their own route with role limits and the contrast/customCss checks; the
// generic specs API may read them but never write them.
const THEME_SPEC_KINDS = new Set(['endpoint_theme', 'style_kit']);
const THEME_SPEC_MESSAGE = '端配色请在「项目配置 → 端配色」里修改';
// Project configuration that its own routes limit to admin / PM (dictionaries, statuses, notification
// routing, AI policies): the generic specs API applies the same role limit when writing it.
const CONFIG_SPEC_KINDS = new Set([
  'project_dictionary', 'dictionary', 'dictionaries', 'status_config', 'notification_rules', 'ask_first_policy', 'model_dialect'
]);
const configWriteDenied = (request: { workbenchUser?: { role: string } }, kind: string) =>
  CONFIG_SPEC_KINDS.has(kind) && Boolean(request.workbenchUser) && !['admin', 'pm'].includes(request.workbenchUser!.role);
const CONFIG_SPEC_MESSAGE = '仅管理员或产品经理可以修改项目配置';

export async function registerSpecRoutes(app: FastifyInstance): Promise<void> {
  // ── 3. Project Specs (backed by project_standard_overrides / project_release_logs / project_api_docs) ──

  app.get<{
    Params: { id: string };
    Querystring: { kind?: string };
  }>('/api/projects/:id/specs', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const kind = request.query?.kind?.trim();
    const rows = listProjectSpecs(app.db, project.id, { kind, newestFirst: true });
    const pending = kind === 'release_log' ? new Set(app.db.prepare(
      `SELECT n.log_id FROM release_log_publications n JOIN project_release_logs l ON l.id=n.log_id
       WHERE l.project_id=? AND n.notification_id IS NULL AND n.member_ids_json IS NOT NULL`
    ).all(project.id).map(row => row.log_id)) : new Set();
    return { specs: rows.map(row => ({ ...mapSpecRow(row), ...(pending.has(row.id) ? { noticePending: true } : {}) })) } satisfies ProjectSpecsListResponse;
  });

  app.post<{
    Params: { id: string };
    Body: {
      kind?: string;
      publicationRequestId?: string;
      noticeMemberIds?: string[];
      key?: string;
      label?: string;
      value?: unknown;
    };
  }>('/api/projects/:id/specs', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const kind = String(body.kind ?? '').trim();
    const label = String(body.label ?? '').trim();
    if (!kind) {
      return reply.code(400).send({ error: 'Spec kind is required' });
    }
    if (!PUBLIC_SPEC_KINDS.some(publicKind => publicKind === kind)) {
      return reply.code(400).send({ error: 'Unsupported public spec kind' });
    }
    if (THEME_SPEC_KINDS.has(kind)) return reply.code(400).send({ error: THEME_SPEC_MESSAGE });
    if (configWriteDenied(request, kind)) return reply.code(403).send({ error: CONFIG_SPEC_MESSAGE });
    if (!label) {
      return reply.code(400).send({ error: 'Spec label is required' });
    }

    const id = createId('spc');
    const explicitKey = typeof body.key === 'string' && body.key.trim() ? body.key.trim() : '';
    let key = explicitKey || slugify(label, kind);

    const ts = nowIso();
    const rawBody = body as { value?: unknown; valueJson?: string };
    const valueJson =
      typeof rawBody.valueJson === 'string' && rawBody.valueJson.trim()
        ? rawBody.valueJson
        : JSON.stringify(rawBody.value ?? {});

    if (kind === 'release_log') {
      const members = body.noticeMemberIds;
      const requestId = body.publicationRequestId;
      if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId))) {
        return reply.code(400).send({ error: '发布请求标识无效' });
      }
      if (members !== undefined && (!requestId || !Array.isArray(members) || !members.every(id => typeof id === 'string' && id.trim()))) {
        return reply.code(400).send({ error: '通知成员列表或发布标识有误' });
      }
      const audience = members === undefined ? null : JSON.stringify([...new Set(members)].sort());
      const actor = request.workbenchUser?.id ?? 'local';
      const hash = sha256(JSON.stringify([project.id, explicitKey, label, valueJson, audience]));
      const result = runTransaction(app.db, () => {
        const saved = requestId && app.db.prepare(
          'SELECT log_id,actor_id,intent_hash FROM release_log_publications WHERE request_id=?'
        ).get(requestId);
        if (saved) {
          if (saved.actor_id !== actor || saved.intent_hash !== hash) return { status: 409, data: { error: '这次发布请求已用于另一条日志' } };
          const existing = saved.log_id && findSpecRowAcrossTables(app.db, String(saved.log_id), project.id);
          if (!existing) return { status: 409, data: { error: '原发布记录不存在' } };
          return { status: 200, data: { spec: mapSpecRow(existing.row) } };
        }
        if (app.db.prepare('SELECT id FROM project_release_logs WHERE project_id=? AND log_key=?').get(project.id, key)) {
          if (explicitKey) return { status: 409, data: { error: 'Spec key already exists for this kind' } };
          key = `${key}-${id.slice(-4)}`;
        }
        app.db.prepare(`INSERT INTO project_release_logs (id, project_id, log_key, label, value_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(id, project.id, key, label, valueJson, ts);
        if (requestId) app.db.prepare(`INSERT INTO release_log_publications
          (log_id,project_id,request_id,actor_id,intent_hash,member_ids_json) VALUES(?,?,?,?,?,?)`).run(id, project.id, requestId, actor, hash, audience);
        logAudit(app.db, { projectId: project.id, action: 'spec.create', entityType: 'project_spec', entityId: id, payload: { kind, key } });
        const created = findSpecRowAcrossTables(app.db, id, project.id)!;
        return { status: 201, data: { spec: mapSpecRow(created.row) } };
      });
      return reply.code(result.status).send(result.data);
    }
    const conflict =
      kind === 'api_doc'
          ? (app.db
              .prepare('SELECT id FROM project_api_docs WHERE project_id = ? AND doc_key = ?')
              .get(project.id, key) as { id: string } | undefined)
          : (app.db
              .prepare('SELECT id FROM project_standard_overrides WHERE project_id = ? AND kind = ? AND key = ?')
              .get(project.id, kind, key) as { id: string } | undefined);

    if (conflict) {
      if (explicitKey) {
        return reply.code(409).send({ error: 'Spec key already exists for this kind' });
      }
      key = `${key}-${id.slice(-4)}`;
    }

    if (kind === 'api_doc') {
      app.db
        .prepare(
          `INSERT INTO project_api_docs (id, project_id, doc_key, label, value_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(id, project.id, key, label, valueJson, ts);
    } else {
      app.db
        .prepare(
          `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, project.id, specKindToDimension(kind), kind, key, label, valueJson, ts);
    }

    logAudit(app.db, {
      projectId: project.id,
      action: 'spec.create',
      entityType: 'project_spec',
      entityId: id,
      payload: { kind, key }
    });

    const created = findSpecRowAcrossTables(app.db, id, project.id)!;
    return reply.code(201).send({ spec: mapSpecRow(created.row) } satisfies ProjectSpecResponse);
  });

  app.route<{
    Params: { id: string; specId: string };
    Body: {
      label?: string;
      key?: string;
      value?: unknown;
      /** A release log may lose linked requirements/pages only when the editor confirms the text fits the new audience. */
      acknowledgeScopeNarrowing?: boolean;
    };
  }>({ method: ['PATCH', 'PUT'], url: '/api/projects/:id/specs/:specId', handler: async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const found = findSpecRowAcrossTables(app.db, request.params.specId, project.id);
    if (!found) {
      return reply.code(404).send({ error: 'Spec not found' });
    }
    const { table, row: existing } = found;
    if (THEME_SPEC_KINDS.has(existing.kind)) return reply.code(400).send({ error: THEME_SPEC_MESSAGE });
    if (configWriteDenied(request, existing.kind)) return reply.code(403).send({ error: CONFIG_SPEC_MESSAGE });
    const keyCol = table === 'project_release_logs' ? 'log_key' : table === 'project_api_docs' ? 'doc_key' : 'key';

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string> = [];

    if (typeof body.label === 'string' && body.label.trim()) {
      updates.push('label = ?');
      params.push(body.label.trim());
    }
    if (typeof body.key === 'string' && body.key.trim()) {
      const nextKey = body.key.trim();
      if (nextKey !== existing.key) {
        const conflict =
          table === 'project_standard_overrides'
            ? (app.db
                .prepare(
                  'SELECT id FROM project_standard_overrides WHERE project_id = ? AND kind = ? AND key = ? AND id != ?'
                )
                .get(project.id, existing.kind, nextKey, existing.id) as { id: string } | undefined)
            : (app.db
                .prepare(`SELECT id FROM ${table} WHERE project_id = ? AND ${keyCol} = ? AND id != ?`)
                .get(project.id, nextKey, existing.id) as { id: string } | undefined);
        if (conflict) {
          return reply.code(409).send({ error: 'Spec key already exists for this kind' });
        }
        updates.push(`${keyCol} = ?`);
        params.push(nextKey);
      }
    }
    const rawBody = body as { value?: unknown; valueJson?: string };
    const editingValue = typeof rawBody.valueJson === 'string' || rawBody.value !== undefined;
    if (editingValue) {
      let valueJson = typeof rawBody.valueJson === 'string' ? rawBody.valueJson : JSON.stringify(rawBody.value);
      if (table === 'project_release_logs') {
        try {
          const previous = JSON.parse(existing.value_json);
          const patch = JSON.parse(valueJson);
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error();
          const merged = { ...previous, ...patch };
          for (const field of ['requirementIds', 'pageIds']) {
            if (field in patch && (!Array.isArray(patch[field]) || patch[field].some((id: unknown) => typeof id !== 'string' || !id.trim()))) throw new Error();
            if (patch[field]?.length === 0 && previous[field] !== undefined) merged[field] = previous[field];
          }
          if ('projectWide' in patch && typeof patch.projectWide !== 'boolean') throw new Error();
          valueJson = JSON.stringify(merged);
          // The text was written for the old audience. Narrowing it shows that text to members who could
          // not see the log before, so the editor must confirm the text was rewritten for the new scope.
          const dropped = (field: 'requirementIds' | 'pageIds') => {
            const next = new Set(Array.isArray(merged[field]) ? merged[field] as string[] : []);
            return (Array.isArray(previous[field]) ? previous[field] as string[] : []).some(id => !next.has(id));
          };
          const narrowed = dropped('requirementIds') || dropped('pageIds') || (previous.projectWide === true && merged.projectWide !== true);
          if (narrowed && body.acknowledgeScopeNarrowing !== true) {
            return reply.code(409).send({
              code: 'scope_narrowed',
              error: '缩小了这条日志的关联范围：正文原本写给更大的范围，新范围里的成员也会看到它。请确认正文已改写后再保存。'
            });
          }
        } catch {
          return reply.code(400).send({ error: 'Invalid release log value or audience' });
        }
      }
      updates.push('value_json = ?');
      params.push(valueJson);
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso());
      params.push(existing.id);
      const checkAudience = table === 'project_release_logs' && editingValue;
      if (checkAudience) params.push(existing.value_json);
      const result = app.db.prepare(`UPDATE ${table} SET ${updates.join(', ')} WHERE id = ?${checkAudience ? ' AND value_json = ?' : ''}`)
        .run(...params);
      if (!result.changes) return reply.code(409).send({ error: 'Spec changed. Refresh before editing.' });

      logAudit(app.db, {
        projectId: project.id,
        action: 'spec.update',
        entityType: 'project_spec',
        entityId: existing.id
      });
    }

    const updated = findSpecRowAcrossTables(app.db, existing.id, project.id)!;
    return { spec: mapSpecRow(updated.row) } satisfies ProjectSpecResponse;
  } });

  app.delete<{ Params: { id: string; specId: string } }>(
    '/api/projects/:id/specs/:specId',
    async (request, reply) => {
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }
      const found = findSpecRowAcrossTables(app.db, request.params.specId, project.id);
      if (!found) {
        return reply.code(404).send({ error: 'Spec not found' });
      }
      if (THEME_SPEC_KINDS.has(found.row.kind)) return reply.code(400).send({ error: THEME_SPEC_MESSAGE });
      if (configWriteDenied(request, found.row.kind)) return reply.code(403).send({ error: CONFIG_SPEC_MESSAGE });

      app.db.prepare(`DELETE FROM ${found.table} WHERE id = ?`).run(found.row.id);
      logAudit(app.db, {
        projectId: project.id,
        action: 'spec.delete',
        entityType: 'project_spec',
        entityId: found.row.id,
        payload: { kind: found.row.kind, key: found.row.key }
      });
      return { ok: true };
    }
  );
}
