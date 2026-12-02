import { readMeasurements, rolloutChoices, validSample, visibleRollout, writeMeasurement } from './outcome-measurements.js';
import { requirementPublication } from '../review-access/requirement-publication.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RequirementOutcome, RequirementOutcomeResponse, RequirementOutcomeChange } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { nowIso } from '../../utils/ids.js';
import { visibleOutcomeFollowUps } from './outcome-follow-ups.js';
import { validDate, validExpectation, validResult } from './outcome-validation.js';
import { localDate, observationCalendar } from '../../utils/time-zone.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { logAudit } from '../../utils/crypto.js';

export function registerOutcomeRoutes(app: FastifyInstance) {
  type Params = { id: string; reqId: string };
  const path = '/api/projects/:id/requirements/:reqId/outcome';
  const calendarFor = ({ id, reqId }: Params, now: string) => {
    const row = app.db.prepare(`SELECT COALESCE(o.time_zone,p.time_zone) AS zone,p.time_zone AS projectZone,COALESCE(o.round,1) AS round FROM requirements r
      JOIN projects p ON p.id=r.project_id LEFT JOIN requirement_outcomes o ON o.requirement_id=r.id
      WHERE p.id=? AND r.id=? AND r.deleted_at IS NULL AND p.deleted_at IS NULL`).get(id, reqId);
    return row && { ...observationCalendar(String(row.zone), now), projectTimeZone: String(row.projectZone),
      projectToday: localDate(String(row.projectZone), now), round: Number(row.round) };
  };
  const read = (request: FastifyRequest<{ Params: Params }>, calendar: NonNullable<ReturnType<typeof calendarFor>>, allowed: Set<string> | null): RequirementOutcomeResponse => {
    const { id, reqId } = request.params;
    const outcome = app.db.prepare(`SELECT revision, expectation, observe_on AS observeOn, actual, evidence_url AS evidenceUrl,
      decision FROM requirement_outcomes WHERE requirement_id=?`).get(reqId) as unknown as RequirementOutcome | undefined;
    const versions = app.db.prepare(`SELECT v.id,v.code,v.title,retro.summary AS retrospective
      FROM project_version_requirements binding JOIN project_versions v ON v.id=binding.version_id
      LEFT JOIN version_retrospectives retro ON retro.version_id=v.id AND retro.project_id=v.project_id
      WHERE binding.requirement_id=$req AND v.project_id=$project AND ($scope IS NULL OR NOT EXISTS (
        SELECT 1 FROM project_version_requirements linked WHERE linked.version_id=v.id
        AND linked.requirement_id NOT IN (SELECT value FROM json_each($scope))
      )) ORDER BY v.created_at DESC,v.id`).all({ $req: reqId, $project: id, $scope: allowed ? JSON.stringify([...allowed]) : null }) as unknown as RequirementOutcomeResponse['versions'];
    const followUps = visibleOutcomeFollowUps(app.db, id, reqId, allowed);
    const source = followUps.find(item => item.revision === outcome?.revision);
    const accepted = source && app.db.prepare("SELECT 1 FROM work_orders WHERE id=? AND requirement_id=? AND status='accepted'").get(source.workOrderId, reqId);
    const history = app.db.prepare(`SELECT revision,round,expectation,observe_on AS observeOn,time_zone AS timeZone,
      actual,evidence_url AS evidenceUrl,decision,recorded_at AS recordedAt,recorded_by AS recordedBy
      FROM outcome_result_history WHERE requirement_id=? ORDER BY revision DESC`).all(reqId) as unknown as RequirementOutcomeResponse['history'];
    const importedSources = allowed ? [] : app.db.prepare(`SELECT revision,source_id AS sourceId,title,status
      FROM imported_outcome_sources WHERE requirement_id=? ORDER BY revision DESC`).all(reqId) as unknown as RequirementOutcomeResponse['importedSources'];
    const measures = readMeasurements(app.db,reqId);
    for (const result of [...history, ...(outcome ? [outcome] : [])]) {
      const value = measures.get(result.revision);
      if (value && visibleRollout(value.rollout,allowed)) result.measurement = value;
    }
    return { reviewPublication: requirementPublication(app.db, request, id, reqId), rolloutChoices:rolloutChoices(app.db,id,reqId,allowed), outcome: outcome ?? null, ...calendar, versions, followUps, history, importedSources: importedSources.filter(s => !followUps.some(f => f.revision === s.revision && f.workOrderId === s.sourceId)),
      canStartNext: outcome?.decision === 'adjust' && Boolean(accepted || importedSources.some(item => item.revision === outcome.revision && item.status === 'accepted')) };
  };
  function archiveResult(requirementId: string) {
    app.db.prepare(`INSERT INTO outcome_result_history(requirement_id,revision,round,expectation,observe_on,time_zone,
      actual,evidence_url,decision,recorded_at,recorded_by) SELECT requirement_id,revision,round,expectation,observe_on,
      time_zone,actual,evidence_url,decision,updated_at,updated_by FROM requirement_outcomes WHERE requirement_id=?`).run(requirementId);
  }
  app.get<{ Params: Params }>(path, async (request, reply) => {
    const calendar = calendarFor(request.params, nowIso());
    if (!calendar) return reply.code(404).send({ error: '需求不存在' });
    const { allowedRequirementIds } = resolveReviewActor(app.db, request, request.params.id);
    if (allowedRequirementIds && !allowedRequirementIds.has(request.params.reqId)) return reply.code(403).send({ error: '需求不在授权范围' });
    return read(request, calendar, allowedRequirementIds);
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
      const saved = read(request, calendar, allowedRequirementIds);
      const current = saved.outcome;
      const disposition = input.action === 'reuse-rollout' || input.action === 'skip-rollout';
      const hasBatch = 'rolloutId' in input || disposition;
      if (hasBatch && !disposition && input.action !== 'plan' && input.action !== 'next')
        return reply.code(400).send({ error: '此操作不能更改批次安排' });
      const batch = 'rolloutId' in input && saved.rolloutChoices.find(r => r.id === input.rolloutId);
      if (hasBatch && !batch) return reply.code(400).send({ error: '请选择本需求有权查看的实际发布批次' });
      if (batch && batch.observationRound !== undefined) {
        if ((input.action === 'plan' || input.action === 'next') && current &&
            current.revision === input.revision + 1 && batch.observationRound === saved.round &&
            typeof input.expectation === 'string' && current.expectation === input.expectation.trim() &&
            current.observeOn === input.observeOn) return saved;
        if ((input.action === 'skip-rollout' && batch.observationRound === null) ||
            (input.action === 'reuse-rollout' && batch.observationRound === saved.round)) return saved;
        return reply.code(409).send({ error: '本批次已登记回看安排，请重新加载后核对' });
      }
      if ((current?.revision ?? 0) !== input.revision) return reply.code(409).send({ error: '回看记录已更新，请重新加载后核对' });
      if (disposition) {
        if (input.action === 'reuse-rollout' && (!current || current.actual !== null))
          return reply.code(409).send({ error: '当前没有可沿用的待观察计划' });
      } else if (input.action === 'next') {
        if (!saved.canStartNext) return reply.code(409).send({ error: '请先验收本轮调整的后续工单' });
        if (!validExpectation(input.expectation) || !validDate(input.observeOn) || input.observeOn < calendar.projectToday)
          return reply.code(400).send({ error: '请填写新一轮预期和有效的观察日期' });
        if (input.expectedTimeZone !== undefined && input.expectedTimeZone !== calendar.projectTimeZone)
          return reply.code(409).send({ error: '项目时区已变化，请重新加载' });
        const completed = saved.followUps.find(item => item.revision === input.revision);
        if (completed) app.db.prepare(`INSERT OR IGNORE INTO imported_outcome_sources(requirement_id,revision,source_id,title,status)
          VALUES (?,?,?,?,'accepted')`).run(reqId,input.revision,completed.workOrderId,completed.title);
        archiveResult(reqId);
        app.db.prepare(`UPDATE requirement_outcomes SET revision=revision+1,round=round+1,expectation=?,observe_on=?,
          time_zone=?,actual=NULL,evidence_url=NULL,decision=NULL,updated_at=?,updated_by=? WHERE requirement_id=?`)
          .run(input.expectation.trim(), input.observeOn, calendar.projectTimeZone, now, actor, reqId);
      } else if (input.action === 'plan') {
        if (batch && current) return reply.code(409).send({ error: '已有回看计划，请核对后沿用' });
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
        const previous = readMeasurements(app.db,reqId).get(current.revision);
        let measurement = previous;
        if (input.measurement !== undefined) {
          const details = input.measurement;
          if (!details || !validSample(details.before) || !validSample(details.after) ||
              (details.rolloutId !== null && typeof details.rolloutId !== 'string'))
            return reply.code(400).send({error:'请填写正整数样本数和范围内的事件数'});
          if (previous && !visibleRollout(previous.rollout,allowedRequirementIds))
            return reply.code(403).send({error:'无权更改本次发布观察凭据'});
          const rollout = details.rolloutId === null ? null : (previous?.rollout?.id === details.rolloutId ?
            previous.rollout : saved.rolloutChoices.find(r=>r.id===details.rolloutId));
          if (rollout === undefined) return reply.code(400).send({error:'请选择本需求有权查看的实际发布批次'});
          measurement = {rollout,before:details.before,after:details.after};
        }
        if (measurement) writeMeasurement(app.db,reqId,current.revision+1,measurement);
        if (current.actual !== null) archiveResult(reqId);
        app.db.prepare(`UPDATE requirement_outcomes SET revision=revision+1,actual=?,evidence_url=?,decision=?,updated_at=?,updated_by=?
          WHERE requirement_id=?`).run(input.actual.trim(), input.evidenceUrl.trim(), input.decision, now, actor, reqId);
      } else return reply.code(400).send({ error: '未知的回看操作' });
      if (batch) {
        const round = input.action === 'skip-rollout' ? null : calendar.round + Number(input.action === 'next');
        app.db.prepare('INSERT INTO rollout_observation_links VALUES (?,?,?,?,?)').run(batch.id, reqId, round, now, actor);
        if (round !== null) {
          const revision = input.revision + 1;
          const previous = input.action === 'reuse-rollout' ? readMeasurements(app.db,reqId).get(input.revision) : undefined;
          if (input.action === 'reuse-rollout')
            app.db.prepare('UPDATE requirement_outcomes SET revision=?,updated_at=?,updated_by=? WHERE requirement_id=?').run(revision,now,actor,reqId);
          writeMeasurement(app.db,reqId,revision,previous ?? { rollout: batch,before:null,after:null });
        }
      } else if (input.action === 'plan' && current) {
        const previous = readMeasurements(app.db,reqId).get(current.revision);
        if (previous) writeMeasurement(app.db,reqId,current.revision+1,previous);
      }
      logAudit(app.db, { projectId: request.params.id, actor, action: 'requirement.outcome.' + input.action,
        entityType: 'requirement', entityId: reqId, payload: { revision: input.revision + Number(input.action !== 'skip-rollout'), ...(batch && { rolloutId: batch.id }) } });
      return read(request, calendarFor(request.params, now)!, allowedRequirementIds);
    });
  });
}
