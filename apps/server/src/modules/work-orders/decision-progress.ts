import type { DatabaseSync } from 'node:sqlite';
import type { DecisionProgress } from '@persim/shared';
import { workOrderInScope, workOrderRequirementIds, type AgentContentScope } from '../auth/content-scope.js';
import { decisionsForOrder } from './owner-decisions.js';
import { foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

type EvidenceScope = { requirements: string[]; wide: boolean; prd: boolean };
function canRead(scope: EvidenceScope, access: AgentContentScope) {
  return (
    (!scope.prd || access.canViewPrd !== false) &&
    (!access.allowedRequirementIds ||
      (!scope.wide &&
        scope.requirements.length > 0 &&
        scope.requirements.every((id) => access.allowedRequirementIds!.has(id))))
  );
}

export function recordDecisionProgress(
  db: DatabaseSync,
  wo: WorkOrderRow,
  access: AgentContentScope,
  event: DecisionProgress,
  decisionId?: string,
) {
  const pending = db
    .prepare(
      `SELECT 1 FROM work_order_decisions d WHERE source_order_id=? AND task_id=? AND answered_at!='' AND answered_at<=?
    AND NOT EXISTS(SELECT 1 FROM decision_first_progress g WHERE g.decision_id=d.id) LIMIT 1`,
    )
    .get(wo.id, event.taskId, event.at);
  if (!pending) return;
  const answers = decisionsForOrder(db, wo.id, access).filter(
    (d) =>
      (!decisionId || d.id === decisionId) &&
      d.sourceOrderId === wo.id &&
      d.taskId === event.taskId &&
      d.answeredAt &&
      d.answeredAt <= event.at,
  );
  if (!answers.length) return;
  const ids = workOrderRequirementIds(db, wo);
  const scope: EvidenceScope = { requirements: ids ?? [], wide: !ids?.length, prd: access.canViewPrd !== false };
  if (event.attemptId) {
    const row = db
      .prepare('SELECT visibility FROM work_order_step_attempts WHERE work_order_id=? AND id=?')
      .get(wo.id, event.attemptId);
    if (!row) return;
    const previous = JSON.parse(String(row.visibility)) as EvidenceScope;
    scope.requirements = [...new Set([...scope.requirements, ...previous.requirements])];
    scope.wide ||= previous.wide || !previous.requirements.length;
    scope.prd ||= previous.prd;
  }
  const insert = db.prepare(
    'INSERT INTO decision_first_progress(decision_id,event,visibility) VALUES(?,?,?) ON CONFLICT(decision_id) DO NOTHING',
  );
  for (const decision of answers) insert.run(decision.id, JSON.stringify(event), JSON.stringify(scope));
}

export function firstDecisionProgress(db: DatabaseSync, orderId: string, access: AgentContentScope) {
  const result = new Map<string, DecisionProgress>();
  const wo = db.prepare('SELECT * FROM work_orders WHERE id=?').get(orderId) as unknown as
    WorkOrderRow | undefined;
  if (!wo || !workOrderInScope(db, access, wo) || foreignWorkOrderReferences(db, wo.project_id, [wo]).size)
    return result;
  const decisions = new Set(decisionsForOrder(db, orderId, access).map((d) => d.id));
  const rows = db
    .prepare(
      `SELECT g.* FROM decision_first_progress g JOIN work_order_decisions d ON d.id=g.decision_id WHERE d.source_order_id=?`,
    )
    .all(orderId);
  for (const row of rows) {
    if (decisions.has(String(row.decision_id)) && canRead(JSON.parse(String(row.visibility)), access))
      result.set(String(row.decision_id), JSON.parse(String(row.event)) as DecisionProgress);
  }
  return result;
}

/** A general conversation needs no claim. A report directed at a delegated step belongs to its active credential. */
export function conversationStepOwner(db:DatabaseSync,orderId:string,taskId:string,identityKey:string,access:AgentContentScope):
  {ok:true;attemptId:string|null} | {ok:false} {
  const last=db.prepare('SELECT id,identity_key,state,visibility FROM work_order_step_attempts WHERE work_order_id=? AND task_id=? ORDER BY ordinal DESC LIMIT 1')
    .get(orderId,taskId);
  if(last) {
    if(last.state!=='active' || last.identity_key!==identityKey || !canRead(JSON.parse(String(last.visibility)),access))return {ok:false};
    return {ok:true,attemptId:String(last.id)};
  }
  const assigned=db.prepare("SELECT 1 FROM work_order_delegations WHERE work_order_id=? AND agent!='' AND task_id IN (?, '')").get(orderId,taskId);
  return assigned ? {ok:false} : {ok:true,attemptId:null};
}
