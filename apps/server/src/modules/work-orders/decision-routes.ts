import { CommandError, commandTransaction } from '../../utils/command.js';
import { recordDecisionProgress } from './decision-progress.js';
import { nowIso } from '../../utils/ids.js';
import type { FastifyInstance } from 'fastify';
import type { DecisionWorkspace } from '@persim/shared';
import { requestOrigin } from '../../utils/request-origin.js';
import { workbenchActor } from '../../utils/actor.js';
import { workOrderInScope } from '../auth/content-scope.js';
import { freezeBrief } from './brief/brief-versions.js';
import { assertOrderAccess, orderAccess } from '../work-order-model/order-access.js';
import { ensureWorkOrderPipeline, foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';
import {
  acceptanceRevision,
  activeOrder,
  recordOfflineDecision,
  answerDecision,
  askDecision,
  decisionOrder,
  decisionsForOrder,
  linkDecision,
  projectAnswers,
  requireDecision,
  strings,
  textValue
} from './owner-decisions.js';
import { isConfigAdmin } from '@persim/shared';

export function registerDecisionRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>('/api/work-orders/:id/decisions', async (request) => {
    const wo = decisionOrder(app.db, request.params.id),
      access = orderAccess(app.db, request, wo.project_id);
    assertOrderAccess(app.db, wo, access);
    const pipe = ensureWorkOrderPipeline(app.db, wo);
    const canSign =
      ['open', 'in_progress', 'rework'].includes(wo.status) &&
      (!request.workbenchRole || isConfigAdmin(request.workbenchRole));
    const rows = canSign
      ? (app.db
          .prepare(
            "SELECT * FROM work_orders WHERE project_id=? AND id!=? AND status IN ('open','in_progress','rework') ORDER BY updated_at DESC"
          )
          .all(wo.project_id, wo.id) as unknown as WorkOrderRow[])
      : [];
    const foreign = foreignWorkOrderReferences(app.db, wo.project_id, rows);
    const decisions = decisionsForOrder(app.db, wo.id, access);
    return {
      canSign,
      decisions,
      availableDecisions: canSign
        ? projectAnswers(app.db, wo.project_id, access).filter((a) => !decisions.some((d) => d.id === a.id))
        : [],
      targets: rows
        .filter((r) => !foreign.has(r.id) && workOrderInScope(app.db, access, r))
        .map((r) => ({ id: r.id, title: r.title })),
      tasks: pipe.tasks.map((t) => ({ id: t.id, name: t.name })),
      acceptance: pipe.scope.acceptance ?? [],
      scopeConfirmed: pipe.scopeConfirmed,
      revision: acceptanceRevision(app.db, wo)
    } satisfies DecisionWorkspace;
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/work-orders/:id/decisions',
    async (request, reply) =>
      commandTransaction(app.db, reply, () => {
        const db = app.db,
          wo = decisionOrder(db, request.params.id),
          access = orderAccess(db, request, wo.project_id);
        assertOrderAccess(db, wo, access);
        const args = request.body ?? {},
          actor = workbenchActor(request);
        if (args.action === 'offline_receipt') {
          const result = recordOfflineDecision(db, wo, args, actor, request.workbenchUser?.id ?? actor, access);
          if (result.applied && ensureWorkOrderPipeline(db, wo).scopeConfirmed)
            freezeBrief(db, wo.id, requestOrigin(request));
          return { id: result.id, needsSignature: result.needsSignature };
        }
        activeOrder(wo);
        if (args.action === 'ask') return { id: askDecision(db, wo, args, actor, access) };
        const id = textValue(args.decisionId, 120, true),
          decision = requireDecision(db, id, wo.project_id, access);
        const pipe = ensureWorkOrderPipeline(db, wo);
        if (args.action === 'record_progress') {
          if (decision.sourceOrderId!==wo.id || !decision.answeredAt) throw new CommandError('请选择本工单已答复的问题',400);
          const evidence=textValue(args.evidence,3000,true);
          const stored=db.prepare('SELECT event FROM decision_first_progress WHERE decision_id=?').get(id);
          if (stored) {
            const event=JSON.parse(String(stored.event));
            if(event.source==='manual' && event.actor===actor && event.evidence===evidence) return {id};
            throw new CommandError('已记录后续进展，请刷新核对');
          }
          recordDecisionProgress(db,wo,access,{at:nowIso(),taskId:decision.taskId,kind:'task_report',actor,source:'manual',attemptId:null,evidence},decision.id);
          return {id};
        }
        if (args.action === 'reference') {
          if (!decision.answeredAt || args.confirmShare !== true)
            throw new CommandError('请明确确认引用已答复的决定', 400);
          if (linkDecision(db, wo.id, id, actor) && pipe.scopeConfirmed) freezeBrief(db, wo.id, requestOrigin(request));
          return { id };
        }
        if (args.action !== 'answer') throw new CommandError('未知操作', 400);
        const targets = strings(args.targetIds ?? [], 40, 120).filter((x) => x !== wo.id);
        if (targets.length && args.confirmShare !== true) throw new CommandError('请确认允许共享的具体工单', 400);
        for (const targetId of targets) {
          const target = decisionOrder(db, targetId);
          if (target.project_id !== wo.project_id) throw new CommandError('不能跨项目发布决定', 403);
          assertOrderAccess(db, target, access);
          activeOrder(target);
        }
        if (decision.scope_question && args.acceptance === undefined && args.keepAcceptance !== true)
          throw new CommandError('请明确保留原验收条件，或签发新条件');
        if (args.acceptance !== undefined) {
          if (args.confirmAcceptance !== true || args.revision !== acceptanceRevision(db, wo) || !pipe.scopeConfirmed)
            throw new CommandError('请先核对当前已确认范围并明确签发新简报');
          const acceptance = strings(args.acceptance, 64, 1600);
          if (!acceptance.length) throw new CommandError('至少保留一个验收条件', 400);
          pipe.scope.acceptance = acceptance;
          db.prepare('UPDATE work_orders SET pipeline_json=?,updated_at=? WHERE id=?').run(
            JSON.stringify(pipe),
            new Date().toISOString(),
            wo.id
          );
        }
        answerDecision(db, wo, decision, textValue(args.answer, 8000, true), actor, access);
        for (const target of targets) linkDecision(db, target, id, actor);
        for (const orderId of [wo.id, ...targets]) {
          if (ensureWorkOrderPipeline(db, decisionOrder(db, orderId)).scopeConfirmed)
            freezeBrief(db, orderId, requestOrigin(request));
        }
        return { id };
      })
  );
}
