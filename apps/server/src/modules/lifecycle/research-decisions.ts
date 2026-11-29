import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ResearchRequirementDecision, ResearchRequirementSource, WorkOrderDeliveryReport } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { workOrderInScope } from '../dev-collab/content-scope.js';
import { createRequirement } from '../requirements/requirement-commands.js';
import { assertOrderAccess, orderAccess, readOrder } from '../work-orders/work-order-commands.js';
import { CommandError, ensureWorkOrderPipeline } from '../work-orders/work-order-pipeline.js';

export function registerResearchDecisionRoutes(app: FastifyInstance) {
  const db = app.db;
  type Order = { Params: { id: string; orderId: string }; Body: { receiptId: string; requirementId?: string; title?: string } };
  const path = '/api/projects/:id/work-orders/:orderId/research-decision';
  function source(req: FastifyRequest<Order>) {
    const { id, orderId } = req.params;
    const access = orderAccess(db, req, id);
    const order = readOrder(db, orderId);
    if (order.project_id !== id) throw new CommandError('项目中没有该工单', 404);
    assertOrderAccess(db, order, access);
    const pipeline = ensureWorkOrderPipeline(db, order);
    const report = pipeline.deliveryReport;
    const receiptId = order.status === 'accepted' && pipeline.deliveryKind === 'research' && report?.decision === 'continue'
      ? JSON.parse(order.submission_json || '{}').receipt?.id ?? null : null;
    const prior = receiptId && db.prepare(`SELECT r.id,r.code,r.title,r.deleted_at FROM research_requirement_decisions d
      LEFT JOIN requirements r ON r.id=d.requirement_id AND r.project_id=d.project_id WHERE d.project_id=? AND d.work_order_id=? AND d.receipt_id=?`)
      .get(id, orderId, receiptId);
    const visible = prior?.id && !prior.deleted_at && (!access.allowedRequirementIds || access.allowedRequirementIds.has(String(prior.id)));
    const decision: ResearchRequirementDecision = { receiptId, linked: Boolean(prior),
      target: visible ? { id: String(prior.id), code: String(prior.code), title: String(prior.title) } : null,
      canCreate: !access.allowedRequirementIds,
      choices: receiptId && !prior ? db.prepare(`SELECT id,code,title FROM requirements
        WHERE project_id=? AND deleted_at IS NULL AND (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY code`)
        .all(id, access.allowedRequirementIds ? JSON.stringify([...access.allowedRequirementIds]) : null,
          access.allowedRequirementIds ? JSON.stringify([...access.allowedRequirementIds]) : null) as ResearchRequirementDecision['choices'] : [] };
    return { order, pipeline, access, decision, report };
  }
  app.get<Order>(path, req => source(req).decision);
  app.post<Order>(path, (req, reply) => runTransaction(db, () => {
    const { order, pipeline, access, decision, report } = source(req);
    if (!decision.receiptId || decision.receiptId !== req.body?.receiptId) throw new CommandError('请先核对已验收且建议继续的这版研究结论');
    const existingId = req.body.requirementId;
    if (decision.linked) {
      if (!decision.target || (existingId && existingId !== decision.target.id)) throw new CommandError('该结论已办理，请核对已有需求及其权限');
      return decision;
    }
    const actor = workbenchActor(req);
    let targetId: string;
    if (existingId !== undefined) {
      if (typeof existingId !== 'string' || !db.prepare('SELECT id FROM requirements WHERE id=? AND project_id=? AND deleted_at IS NULL').get(existingId,order.project_id))
        throw new CommandError('请选择本项目内有效的需求', 400);
      if (access.allowedRequirementIds && !access.allowedRequirementIds.has(existingId)) throw new CommandError('需求不在授权范围', 403);
      targetId = existingId;
    } else {
      if (!decision.canCreate) throw new CommandError('当前需求授权范围仅允许关联可见需求', 403);
      const title = req.body.title;
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) throw new CommandError('请填写 160 字以内的候选需求标题', 400);
      targetId = createRequirement(db, order.project_id, { title: title.trim(), status: 'draft' }, { source: 'rest', actor });
    }
    const scope = { requirement_id: order.requirement_id, page_id: order.page_id, linked_requirement_ids_json: order.linked_requirement_ids_json,
      linked_page_ids_json: order.linked_page_ids_json, pipeline_json: JSON.stringify({ outputs: pipeline.outputs, acceptanceReceipt: pipeline.acceptanceReceipt }) };
    db.prepare(`INSERT INTO research_requirement_decisions(project_id,work_order_id,receipt_id,requirement_id,order_title,scope_json,report_json,decided_at,decided_by)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(order.project_id,order.id,decision.receiptId,targetId,order.title,JSON.stringify(scope),JSON.stringify(report),nowIso(),actor);
    logAudit(db, { projectId: order.project_id, actor, action: 'research.requirement_linked', entityType: 'work_order', entityId: order.id,
      payload: { requirementId: targetId, receiptId: decision.receiptId, created: !existingId } });
    return reply.code(201).send(source(req).decision);
  }));
  app.get<{ Params: { id: string; reqId: string } }>('/api/projects/:id/requirements/:reqId/research-sources', req => {
    const { id, reqId } = req.params;
    const access = orderAccess(db, req, id);
    if (access.allowedRequirementIds && !access.allowedRequirementIds.has(reqId)) throw new CommandError('需求不在授权范围', 403);
    if (!db.prepare('SELECT 1 FROM requirements WHERE project_id=? AND id=? AND deleted_at IS NULL').get(id, reqId)) throw new CommandError('需求不存在',404);
    const results: ResearchRequirementSource[] = [];
    const rows = db.prepare('SELECT * FROM research_requirement_decisions WHERE project_id=? AND requirement_id=? ORDER BY decided_at DESC').all(id, reqId);
    for (const row of rows) {
      const orderId = String(row.work_order_id);
      if (!workOrderInScope(db,access,JSON.parse(String(row.scope_json)))) continue;
      if (db.prepare('SELECT 1 FROM work_orders WHERE id=? AND project_id=?').get(orderId,id)) {
        try { assertOrderAccess(db, readOrder(db,orderId), access); }
        catch (err) { if (err instanceof CommandError && err.statusCode === 403) continue; throw err; }
      } else if (access.allowedRequirementIds) continue;
      results.push({ workOrderId: orderId, receiptId: String(row.receipt_id), title: String(row.order_title),
        decidedAt: String(row.decided_at), report: JSON.parse(String(row.report_json)) as WorkOrderDeliveryReport });
    }
    return { sources: results };
  });
}
