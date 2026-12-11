/** Version Launch Readiness service & REST routes (strictly internal workbench-only). */
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { LaunchReadinessChecks, VersionLaunchReadiness } from '@persim/shared';
import { nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';
import { CommandError, refuse } from '../../utils/command.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export interface UpsertLaunchReadinessInput {
  rolloutStrategy?: string;
  rollbackPlan?: string;
  dataCompatNotes?: string;
  checks?: Partial<LaunchReadinessChecks>;
}

const CHECK_KEYS: ReadonlyArray<keyof LaunchReadinessChecks> = [
  'rolloutReady',
  'rollbackReady',
  'dataCompatReady',
  'trackingVerified',
  'gtmSynced',
];

const DEFAULT_CHECKS: LaunchReadinessChecks = {
  rolloutReady: false,
  rollbackReady: false,
  dataCompatReady: false,
  trackingVerified: false,
  gtmSynced: false,
};

interface ReadinessRow {
  version_id: string;
  project_id: string;
  rollout_strategy: string;
  rollback_plan: string;
  data_compat_notes: string;
  checks_json: string;
  updated_by: string;
  updated_at: string;
}

function parseChecksJson(raw: string | undefined): LaunchReadinessChecks {
  if (!raw) return { ...DEFAULT_CHECKS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_CHECKS };
    }
    return {
      rolloutReady: Boolean(parsed.rolloutReady),
      rollbackReady: Boolean(parsed.rollbackReady),
      dataCompatReady: Boolean(parsed.dataCompatReady),
      trackingVerified: Boolean(parsed.trackingVerified),
      gtmSynced: Boolean(parsed.gtmSynced),
    };
  } catch {
    return { ...DEFAULT_CHECKS };
  }
}

function validateAndMergeChecks(
  existing: LaunchReadinessChecks,
  incoming: unknown
): LaunchReadinessChecks {
  if (incoming === undefined) return existing;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    refuse('checks 必须为对象', 400);
  }
  const obj = incoming as Record<string, unknown>;
  const allowed = new Set<string>(CHECK_KEYS);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      refuse(`未知的发布检查项：${key}`, 400);
    }
    if (obj[key] !== undefined && typeof obj[key] !== 'boolean') {
      refuse(`发布检查项 ${key} 必须为布尔值`, 400);
    }
  }
  return {
    rolloutReady: obj.rolloutReady !== undefined ? Boolean(obj.rolloutReady) : existing.rolloutReady,
    rollbackReady: obj.rollbackReady !== undefined ? Boolean(obj.rollbackReady) : existing.rollbackReady,
    dataCompatReady: obj.dataCompatReady !== undefined ? Boolean(obj.dataCompatReady) : existing.dataCompatReady,
    trackingVerified: obj.trackingVerified !== undefined ? Boolean(obj.trackingVerified) : existing.trackingVerified,
    gtmSynced: obj.gtmSynced !== undefined ? Boolean(obj.gtmSynced) : existing.gtmSynced,
  };
}

function ensureVersionInProject(db: DatabaseSync, projectId: string, versionId: string): void {
  const ver = db
    .prepare('SELECT id FROM project_versions WHERE id = ? AND project_id = ?')
    .get(versionId, projectId);
  if (!ver) {
    refuse('版本不存在', 404);
  }
}

export function getVersionLaunchReadiness(
  db: DatabaseSync,
  projectId: string,
  versionId: string
): VersionLaunchReadiness {
  ensureVersionInProject(db, projectId, versionId);
  const row = db
    .prepare('SELECT * FROM version_launch_readiness WHERE project_id = ? AND version_id = ?')
    .get(projectId, versionId) as ReadinessRow | undefined;

  if (!row) {
    return {
      versionId,
      projectId,
      rolloutStrategy: '',
      rollbackPlan: '',
      dataCompatNotes: '',
      checks: { ...DEFAULT_CHECKS },
      updatedBy: '',
      updatedAt: null,
    };
  }
  return {
    versionId: row.version_id,
    projectId: row.project_id,
    rolloutStrategy: row.rollout_strategy,
    rollbackPlan: row.rollback_plan,
    dataCompatNotes: row.data_compat_notes,
    checks: parseChecksJson(row.checks_json),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function upsertVersionLaunchReadiness(
  db: DatabaseSync,
  projectId: string,
  versionId: string,
  body: UpsertLaunchReadinessInput,
  actor: string
): VersionLaunchReadiness {
  ensureVersionInProject(db, projectId, versionId);
  const now = nowIso();
  return runTransaction(db, () => {
    const existing = db
      .prepare('SELECT * FROM version_launch_readiness WHERE project_id = ? AND version_id = ?')
      .get(projectId, versionId) as ReadinessRow | undefined;

    const rolloutStrategy =
      body.rolloutStrategy !== undefined
        ? String(body.rolloutStrategy).slice(0, 4000)
        : existing?.rollout_strategy ?? '';
    const rollbackPlan =
      body.rollbackPlan !== undefined
        ? String(body.rollbackPlan).slice(0, 4000)
        : existing?.rollback_plan ?? '';
    const dataCompatNotes =
      body.dataCompatNotes !== undefined
        ? String(body.dataCompatNotes).slice(0, 4000)
        : existing?.data_compat_notes ?? '';
    const nextChecks = validateAndMergeChecks(parseChecksJson(existing?.checks_json), body.checks);

    db.prepare(
      `INSERT INTO version_launch_readiness (
         version_id, project_id, rollout_strategy, rollback_plan, data_compat_notes,
         checks_json, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(version_id) DO UPDATE SET
         rollout_strategy = excluded.rollout_strategy,
         rollback_plan = excluded.rollback_plan,
         data_compat_notes = excluded.data_compat_notes,
         checks_json = excluded.checks_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      versionId,
      projectId,
      rolloutStrategy,
      rollbackPlan,
      dataCompatNotes,
      JSON.stringify(nextChecks),
      actor.slice(0, 80),
      now
    );

    logAudit(db, {
      projectId,
      actor,
      action: 'version_launch_readiness.update',
      entityType: 'version_launch_readiness',
      entityId: versionId,
      payload: { checks: nextChecks },
    });

    return {
      versionId,
      projectId,
      rolloutStrategy,
      rollbackPlan,
      dataCompatNotes,
      checks: nextChecks,
      updatedBy: actor.slice(0, 80),
      updatedAt: now,
    };
  });
}

export async function registerLaunchReadinessRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string; versionId: string } }>(
    '/api/projects/:id/versions/:versionId/launch-readiness',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      try {
        const launchReadiness = getVersionLaunchReadiness(
          app.db,
          project.id,
          request.params.versionId
        );
        return { launchReadiness };
      } catch (err) {
        if (err instanceof CommandError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );

  app.put<{ Params: { id: string; versionId: string }; Body: UpsertLaunchReadinessInput }>(
    '/api/projects/:id/versions/:versionId/launch-readiness',
    async (request, reply) => {
      if (request.reviewSiteProjectId) return reply.code(404).send({ error: 'Not Found' });
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

      try {
        const launchReadiness = upsertVersionLaunchReadiness(
          app.db,
          project.id,
          request.params.versionId,
          request.body ?? {},
          workbenchActor(request)
        );
        return { launchReadiness };
      } catch (err) {
        if (err instanceof CommandError) {
          return reply.code(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    }
  );
}
