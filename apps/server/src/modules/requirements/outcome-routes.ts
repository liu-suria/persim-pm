import type { FastifyInstance } from 'fastify';
import type { RequirementOutcome, RequirementOutcomeResponse, RequirementOutcomeChange } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { nowIso } from '../../utils/ids.js';
import { visibleOutcomeFollowUps } from './outcome-follow-ups.js';
import { validDate, validExpectation, validResult } from './outcome-validation.js';
import { observationCalendar } from '../projects/time-zone.js';
import { resolveReviewActor } from '../review/auth.js';
import { logAudit } from '../../utils/crypto.js';

export function registerOutcomeRoutes(app: FastifyInstance) {
  type Params = { id: string; reqId: string };
  const path = '/api/projects/:id/requirements/:reqId/outcome';
  const calendarFor = ({ id, reqId }: Params, now: string) => {
    const row = app.db.prepare(`SELECT COALESCE(o.time_zone,p.time_zone) AS zone FROM requirements r
      JOIN projects p ON p.id=r.project_id LEFT JOIN requirement_outcomes o ON o.requirement_id=r.id
      WHERE p.id=? AND r.id=? AND r.deleted_at IS NULL AND p.deleted_at IS NULL`).get(id, reqId);
    return row && observationCalendar(String(row.zone), now);
  };
  const read = ({ id, reqId }: Params, calendar: ReturnType<typeof observationCalendar>, allowed: Set<string> | null): RequirementOutcomeResponse => {
    const outcome = app.db.prepare(`SELECT revision, expectation, observe_on AS observeOn, actual, evidence_url AS evidenceUrl,
      decision FROM requirement_outcomes WHERE requirement_id=?`).get(reqId) as unknown as RequirementOutcome | undefined;
    const versions = app.db.prepare(`SELECT v.id,v.code,v.title,retro.summary AS retrospective
      FROM project_version_requirements binding JOIN project_versions v ON v.id=binding.version_id
      LEFT JOIN version_retrospectives retro ON retro.version_id=v.id AND retro.project_id=v.project_id
      WHERE binding.requirement_id=$req AND v.project_id=$project AND ($scope IS NULL OR NOT EXISTS (
        SELECT 1 FROM project_version_requirements linked WHERE linked.version_id=v.id
        AND linked.requirement_id NOT IN (SELECT value FROM json_each($scope))
      )) ORDER BY v.created_at DESC,v.id`).all({ $req: reqId, $project: id, $scope: allowed ? JSON.stringify([...allowed]) : null }) as unknown as RequirementOutcomeResponse['versions'];
    return { outcome: outcome ?? null, ...calendar, versions, followUps: visibleOutcomeFollowUps(app.db, id, reqId, allowed) };
  };
  app.get<{ Params: Params }>(path, async (request, reply) => {
    const calendar = calendarFor(request.params, nowIso());
    if (!calendar) return reply.code(404).send({ error: '需求不存在' });
    const { allowedRequirementIds } = resolveReviewActor(app.db, request, request.params.id);
    if (allowedRequirementIds && !allowedRequirementIds.has(request.params.reqId)) return reply.code(403).send({ error: '需求不在授权范围' });
    return read(request.params, calendar, allowedRequirementIds);
  });
  app.put<{ Params: Params; Body: RequirementOutcomeChange }>(path, async (request, reply) => {
    const input = request.body;
    if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0) return reply.code(400).send({ error: '请提供回看记录版本' });
    const actor = workbenchActor(request);
    return runTransaction(app.db, () => {
      const now = nowIso();
      const calendar = calendarFor(request.params, now);
      if (!calendar) return reply.code(404).send({ error: '需求不存在' });
      const { reqId } = request.params;
      const { allowedRequirementIds } = resolveReviewActor(app.db, request, request.params.id);
      if (allowedRequirementIds && !allowedRequirementIds.has(reqId)) return reply.code(403).send({ error: '需求不在授权范围' });
      const { today, timeZone } = calendar;
      const current = read(request.params, calendar, allowedRequirementIds).outcome;
      if ((current?.revision ?? 0) !== input.revision) return reply.code(409).send({ error: '回看记录已更新，请重新加载后核对' });
      if (input.action === 'plan') {
        if (input.expectedTimeZone !== undefined && input.expectedTimeZone !== timeZone) {
          return reply.code(409).send({ error: '项目时区已更新，请重新加载后核对观察日期' });
        }
        if (current && (current.actual !== null || today >= current.observeOn)) return reply.code(409).send({ error: '已到观察日期，预期和日期已锁定' });
        if (!validExpectation(input.expectation) ||
          !validDate(input.observeOn) || input.observeOn < today) return reply.code(400).send({ error: '请填写 500 字以内的预期，并选择今天或以后的有效日期' });
        app.db.prepare(`INSERT INTO requirement_outcomes(requirement_id,revision,expectation,observe_on,time_zone,updated_at,updated_by)
          VALUES (?,1,?,?,?,?,?) ON CONFLICT(requirement_id) DO UPDATE SET revision=revision+1,
          expectation=excluded.expectation,observe_on=excluded.observe_on,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
          .run(reqId, input.expectation.trim(), input.observeOn, timeZone, now, actor);
      } else if (input.action === 'review') {
        if (!current || today < current.observeOn) return reply.code(409).send({ error: '到观察日期后可登记实际结果' });
        if (!validResult(input.actual, input.evidenceUrl, input.decision)) return reply.code(400).send({ error: '请填写实际结果、有效的 HTTP(S) 来源链接和决定' });
        app.db.prepare(`UPDATE requirement_outcomes SET revision=revision+1,actual=?,evidence_url=?,decision=?,updated_at=?,updated_by=?
          WHERE requirement_id=?`).run(input.actual.trim(), input.evidenceUrl.trim(), input.decision, now, actor, reqId);
      } else return reply.code(400).send({ error: '未知的回看操作' });
      logAudit(app.db, { projectId: request.params.id, actor, action: 'requirement.outcome.' + input.action,
        entityType: 'requirement', entityId: reqId, payload: { revision: input.revision + 1 } });
      return read(request.params, calendar, allowedRequirementIds);
    });
  });
}
