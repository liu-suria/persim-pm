import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { VersionRollout } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { localDate } from '../../utils/time-zone.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { refuse } from '../../utils/command.js';

type Route = {
  Params: { id: string; versionId: string };
  Body: {
    requestId: string;
    releasedAt: string;
    coverage: string;
    evidence: string;
    requirementIds: string[];
  };
};
function field(value: unknown, max: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) refuse('请填写有效的' + label, 400);
  return value.trim();
}

export function registerRolloutRoutes(app: FastifyInstance) {
  const db = app.db;
  const path = '/api/projects/:id/versions/:versionId/rollouts';
  function context(req: FastifyRequest<Route>) {
    const { id, versionId } = req.params;
    const version = db
      .prepare(
        `SELECT p.id AS project,p.time_zone AS zone,v.launched_date AS legacyDate,v.unverified_launch_date AS previousReport
      FROM project_versions v JOIN projects p ON p.id=v.project_id WHERE p.deleted_at IS NULL AND v.id=? AND (p.id=? OR p.slug=?)`
      )
      .get(versionId, id, id);
    if (!version) refuse('版本不存在', 404);
    const project = String(version.project);
    assertWorkbenchProjectAccess(req.workbenchProjectScope, project);
    const allowed = resolveReviewActor(db, req, project).allowedRequirementIds;
    return {
      project,
      zone: String(version.zone),
      allowed,
      versionId,
      legacyDate: version.legacyDate,
      previousReport: version.previousReport
    };
  }
  const eligibleRequirements =
    db.prepare(`SELECT r.id,r.code,r.title FROM project_version_requirements b JOIN requirements r ON r.id=b.requirement_id
    WHERE b.version_id=? AND r.project_id=? AND r.deleted_at IS NULL ORDER BY r.id`);
  app.get<Route>(path, (req) => {
    const { project, versionId, allowed, legacyDate, previousReport } = context(req);
    const rows = db
      .prepare(
        `SELECT id,released_at AS releasedAt,coverage,evidence,requirements_json AS targets,recorded_by AS recordedBy
      FROM version_rollouts WHERE version_id=? ORDER BY released_at DESC,recorded_at DESC,id`
      )
      .all(versionId) as unknown as Array<Omit<VersionRollout, 'requirements'> & { targets: string }>;
    const rollouts = rows
      .map(({ targets, ...row }) => ({ ...row, requirements: JSON.parse(targets) as VersionRollout['requirements'] }))
      .filter((r) => !allowed || (r.requirements.length && r.requirements.every((item) => allowed.has(item.id))));
    const eligible = eligibleRequirements.all(versionId, project) as VersionRollout['requirements'];
    return {
      rollouts,
      unverifiedDate: allowed ? null : rows.length ? previousReport : legacyDate,
      choices: eligible.filter((r) => !allowed || allowed.has(r.id)),
      canRecordUnbound: !eligible.length && !allowed
    };
  });
  app.post<Route>(path, (req, reply) =>
    runTransaction(db, () => {
      const { project, versionId, zone, allowed, legacyDate } = context(req);
      const body = req.body;
      const requestId = field(body?.requestId, 150, '发布批次请求标识');
      const coverage = field(body?.coverage, 500, '实际覆盖范围');
      const evidence = field(body?.evidence, 2000, '验证凭据');
      const at = field(body?.releasedAt, 40, '实际上线时间');
      const instant = new Date(at);
      if (!Number.isFinite(instant.getTime()) || instant.toISOString() !== at || instant.getTime() > Date.now())
        refuse('请选择已经发生的上线时间', 400);
      if (
        !Array.isArray(body.requirementIds) ||
        !body.requirementIds.every((id) => typeof id === 'string' && id.trim())
      )
        refuse('请选择已上线的需求', 400);
      const ids = [...new Set(body.requirementIds)].sort();
      if (allowed && (!ids.length || ids.some((id) => !allowed.has(id)))) refuse('发布批次含有授权范围外的需求', 403);
      const fingerprint = sha256(JSON.stringify([at, coverage, evidence, ids]));
      const existing = db
        .prepare(
          `SELECT r.id,r.fingerprint FROM version_rollout_requests k JOIN version_rollouts r ON r.id=k.rollout_id
      WHERE k.version_id=? AND k.request_id=?`
        )
        .get(versionId, requestId);
      if (existing && existing.fingerprint !== fingerprint) refuse('该请求已登记，请重新核对批次', 409);
      if (existing) return { id: String(existing.id) };
      const remember = db.prepare(
        'INSERT INTO version_rollout_requests(version_id,request_id,rollout_id) VALUES (?,?,?)'
      );
      const same = db
        .prepare('SELECT id FROM version_rollouts WHERE version_id=? AND fingerprint=?')
        .get(versionId, fingerprint);
      if (same) {
        remember.run(versionId, requestId, same.id);
        return { id: String(same.id) };
      }
      const eligible = eligibleRequirements.all(versionId, project);
      const targets = eligible.filter((r) => ids.includes(String(r.id)));
      if (targets.length !== ids.length || (!targets.length && eligible.length))
        refuse('请从本版本绑定的需求中选择实际已上线的需求', 409);
      if (!db.prepare('SELECT 1 FROM version_rollouts WHERE version_id=?').get(versionId)) {
        db.prepare('UPDATE project_versions SET unverified_launch_date=launched_date WHERE id=?').run(versionId);
      }
      const id = createId('rollout');
      const actor = workbenchActor(req);
      const now = nowIso();
      db.prepare(
        `INSERT INTO version_rollouts(id,project_id,version_id,fingerprint,released_at,local_date,coverage,evidence,
      requirements_json,recorded_by,recorded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        id,
        project,
        versionId,
        fingerprint,
        at,
        localDate(zone, at),
        coverage,
        evidence,
        JSON.stringify(targets),
        actor,
        now
      );
      remember.run(versionId, requestId, id);
      db.prepare(
        `UPDATE project_versions SET launched_date=(SELECT local_date FROM version_rollouts WHERE version_id=?
      ORDER BY released_at,recorded_at,id LIMIT 1),updated_at=? WHERE id=?`
      ).run(versionId, now, versionId);
      logAudit(db, {
        projectId: project,
        actor,
        action: 'version.rollout_confirmed',
        entityType: 'version',
        entityId: versionId,
        payload: { rolloutId: id, requirementIds: ids, previousLaunchDate: legacyDate }
      });
      return reply.code(201).send({ id });
    })
  );
}
