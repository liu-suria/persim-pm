import { getProjectNotificationRules, saveProjectNotificationRules } from '../notifications/rules.js';
import type { StatusMigrateResponse, StatusRenameResponse, StatusUsageResponse } from '@persim/shared';
import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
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
  isSecureRequest,
  mapDevTokenRow,
  mapMemberRow,
  mapSpecRow,
  resolveProject,
  safeParseJson,
  verifyMemberCookie
} from './config-shared.js';

export async function registerStatusConfigRoutes(app: FastifyInstance): Promise<void> {
  // ── 5. Customizable Status & Visual Style Configs ───────────────────────────

  app.get<{ Params: { id: string } }>('/api/projects/:id/status-configs', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const statusConfigs = loadProjectStatusConfigs(app.db, project.id);
    return {
      statusConfigs,
      defaults: DEFAULT_STATUS_CONFIGS
    };
  });

  app.put<{
    Params: { id: string };
    Body: {
      version?: StatusItemConfig[] | null;
      requirement?: StatusItemConfig[] | null;
      page?: StatusItemConfig[] | null;
      statusConfigs?: {
        version?: StatusItemConfig[] | null;
        requirement?: StatusItemConfig[] | null;
        page?: StatusItemConfig[] | null;
      };
    };
  }>('/api/projects/:id/status-configs', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const body = request.body ?? {};
    const source = body.statusConfigs && typeof body.statusConfigs === 'object' ? body.statusConfigs : body;

    try {
      const statusConfigs = saveProjectStatusConfigs(app.db, project.id, {
        version: source.version,
        requirement: source.requirement,
        page: source.page
      });

      logAudit(app.db, {
        projectId: project.id,
        action: 'status_config.update',
        entityType: 'project',
        entityId: project.id,
        payload: {
          updatedScopes: (['version', 'requirement', 'page'] as const).filter(
            k => source[k] !== undefined
          ),
          counts: {
            version: statusConfigs.version.length,
            requirement: statusConfigs.requirement.length,
            page: statusConfigs.page.length
          }
        }
      });

      return { statusConfigs };
    } catch (err) {
      if (err instanceof StatusConfigValidationError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  // ── 5b. Status usage & bulk migration (v2.7.5) ──
  // Lets admins see which keys are still in use before removing/renaming them, and move
  // every entity off a retired key in one atomic step.
  const STATUS_COLUMNS = {
    version: { table: 'project_versions', column: 'status' },
    requirement: { table: 'requirements', column: 'review_status' },
    page: { table: 'pages', column: 'review_status' }
  } as const;

  app.get<{ Params: { id: string } }>('/api/projects/:id/status-configs/usage', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const configs = loadProjectStatusConfigs(app.db, project.id);
    const usage: Record<string, Array<{ key: string; count: number; configured: boolean; enabled: boolean }>> = {};
    for (const kind of ['version', 'requirement', 'page'] as const) {
      const { table, column } = STATUS_COLUMNS[kind];
      const rows = app.db
        .prepare(`SELECT ${column} AS key, COUNT(*) AS c FROM ${table} WHERE project_id = ? GROUP BY ${column}`)
        .all(project.id) as Array<{ key: string | null; c: number }>;
      usage[kind] = rows
        .filter(r => r.key)
        .map(r => {
          const item = configs[kind].find(it => it.key === r.key);
          return {
            key: String(r.key),
            count: Number(r.c),
            configured: Boolean(item),
            enabled: Boolean(item && item.enabled !== false)
          };
        })
        .sort((a, b) => b.count - a.count);
    }
    return { usage: usage as StatusUsageResponse['usage'] } satisfies StatusUsageResponse;
  });

  app.post<{
    Params: { id: string };
    Body: { kind?: string; from?: string; to?: string };
  }>('/api/projects/:id/status-configs/migrate', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const body = request.body ?? {};
    const kind = body.kind === 'version' || body.kind === 'requirement' || body.kind === 'page' ? body.kind : null;
    const from = String(body.from ?? '').trim();
    const to = String(body.to ?? '').trim();
    if (!kind || !from || !to) {
      return reply.code(400).send({ error: 'kind（version/requirement/page）、from、to 均为必填' });
    }
    if (from === to) {
      return reply.code(400).send({ error: '源状态与目标状态相同' });
    }
    if (!isValidProjectStatus(app.db, project.id, kind, to)) {
      return reply.code(400).send({ error: `目标状态不存在或已停用：${to}` });
    }
    const { table, column } = STATUS_COLUMNS[kind];
    const migrated = runTransaction(app.db, () => {
      const ts = nowIso();
      const res =
        kind === 'requirement'
          ? app.db
              .prepare(
                `UPDATE requirements SET review_status = ?, status = ?, updated_at = ? WHERE project_id = ? AND review_status = ?`
              )
              .run(to, lifecycleForReviewStatus(to), ts, project.id, from)
          : app.db
              .prepare(`UPDATE ${table} SET ${column} = ?, updated_at = ? WHERE project_id = ? AND ${column} = ?`)
              .run(to, ts, project.id, from);
      app.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, project.id);
      return Number(res.changes ?? 0);
    });
    logAudit(app.db, {
      projectId: project.id,
      action: 'status_config.migrate',
      entityType: 'project',
      entityId: project.id,
      payload: { kind, from, to, migrated }
    });
    return { ok: true, kind, from, to, migrated } satisfies StatusMigrateResponse;
  });

  // v2.7.6: rename a custom status key; config + every entity move in one transaction.
  app.post<{
    Params: { id: string };
    Body: { kind?: string; from?: string; to?: string; label?: string };
  }>('/api/projects/:id/status-configs/rename', async (request, reply) => {
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const body = request.body ?? {};
    const kind = body.kind === 'version' || body.kind === 'requirement' || body.kind === 'page' ? body.kind : null;
    const from = String(body.from ?? '').trim();
    const to = String(body.to ?? '').trim();
    if (!kind || !from || !to) {
      return reply.code(400).send({ error: 'kind（version/requirement/page）、from、to 均为必填' });
    }
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(to)) {
      return reply.code(400).send({ error: `状态编码「${to}」仅允许字母、数字、下划线或连字符（1-64 位）` });
    }
    if (isBuiltinStatusKey(kind, from)) {
      return reply.code(400).send({ error: '内置状态的编码带有生命周期与默认权限语义，请直接修改显示名称' });
    }
    const configs = loadProjectStatusConfigs(app.db, project.id);
    const items = configs[kind];
    if (!items.some(it => it.key === from)) {
      return reply.code(404).send({ error: `状态不存在：${from}` });
    }
    if (items.some(it => it.key.toLowerCase() === to.toLowerCase() && it.key !== from)) {
      return reply.code(409).send({ error: `状态编码已存在：${to}` });
    }
    const nextItems = items.map(it =>
      it.key === from ? { ...it, key: to, ...(body.label?.trim() ? { label: body.label.trim() } : {}) } : it
    );
    const { table, column } = STATUS_COLUMNS[kind];
    const migrated = runTransaction(app.db, () => {
      saveProjectStatusConfigs(app.db, project.id, { [kind]: nextItems }, { manageTransaction: false });
      const rules = getProjectNotificationRules(app.db, project.id);
      if (Object.hasOwn(rules.statusRules, from)) {
        const otherKinds = (['page', 'requirement', 'version'] as const).filter(k => k !== kind);
        const previous = rules.statusRules[from];
        if (Object.hasOwn(rules.statusRules, to) && JSON.stringify(rules.statusRules[to]) !== JSON.stringify(previous)) {
          throw Object.assign(new Error('目标状态已有不同的通知规则'), { statusCode: 409 });
        }
        rules.statusRules[to] = previous;
        if (!otherKinds.some(k => configs[k].some(item => item.key === from))) delete rules.statusRules[from];
        saveProjectNotificationRules(app.db, project.id, rules);
      }
      const ts = nowIso();
      const res =
        kind === 'requirement'
          ? app.db
              .prepare(
                `UPDATE requirements SET review_status = ?, status = CASE WHEN status = ? THEN ? ELSE status END, updated_at = ?
                 WHERE project_id = ? AND review_status = ?`
              )
              .run(to, from, to, ts, project.id, from)
          : app.db
              .prepare(`UPDATE ${table} SET ${column} = ?, updated_at = ? WHERE project_id = ? AND ${column} = ?`)
              .run(to, ts, project.id, from);
      return Number(res.changes ?? 0);
    });
    logAudit(app.db, {
      projectId: project.id,
      action: 'status_config.rename',
      entityType: 'project',
      entityId: project.id,
      payload: { kind, from, to, migrated }
    });
    return {
      ok: true,
      kind,
      from,
      to,
      migrated,
      statusConfigs: loadProjectStatusConfigs(app.db, project.id)
    } satisfies StatusRenameResponse;
  });
}
