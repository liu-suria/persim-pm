import { CommandError } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import type { RequirementOutcomeResponse } from '@persim/shared';
import { workOrderInScope } from '../auth/content-scope.js';
import { assertOrderAccess, readOrder, type OrderAccess } from '../work-order-model/order-access.js';
import { foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

export function visibleOutcomeFollowUps(db: DatabaseSync, projectId: string, requirementId: string, allowed: Set<string> | null): RequirementOutcomeResponse['followUps'] {
  const rows = db.prepare(`SELECT wo.*,f.outcome_revision FROM work_orders wo
    JOIN requirement_outcome_followups f ON f.work_order_id=wo.id
    WHERE wo.project_id=? AND f.requirement_id=? ORDER BY f.outcome_revision DESC`).all(projectId, requirementId) as unknown as
    Array<WorkOrderRow & { outcome_revision: number }>;
  const foreign = foreignWorkOrderReferences(db, projectId, rows);
  return rows.filter(row => !foreign.has(row.id) && workOrderInScope(db, { allowedRequirementIds: allowed }, row))
    .map(row => ({ revision: row.outcome_revision, workOrderId: row.id, title: row.title }));
}

// Called inside the regular work-order creation transaction, before any side effects.
export function prepareOutcomeFollowUp(db: DatabaseSync, projectId: string, requirementId: string | null | undefined,
  revision: unknown, action: string, access: OrderAccess): { note: string } | { existing: WorkOrderRow } {
  if (!requirementId || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 ||
      !action || action.length > 500) throw new CommandError('请核对来源需求和回看版本，并填写 500 字以内的后续动作', 400);
  if (access.allowedRequirementIds && !access.allowedRequirementIds.has(requirementId)) throw new CommandError('需求不在授权范围', 403);
  const source = db.prepare(`SELECT o.revision,o.decision,o.expectation,o.actual,o.evidence_url,r.code
    FROM requirement_outcomes o JOIN requirements r ON r.id=o.requirement_id
    WHERE r.project_id=? AND r.id=? AND r.deleted_at IS NULL`).get(projectId, requirementId);
  if (!source) throw new CommandError('该需求尚无回看记录', 409);
  const prior = db.prepare('SELECT work_order_id,action FROM requirement_outcome_followups WHERE requirement_id=? AND outcome_revision=?')
    .get(requirementId, revision);
  if (prior) {
    const existing = readOrder(db, String(prior.work_order_id));
    assertOrderAccess(db, existing, access);
    if (prior.action !== action) throw new CommandError('此版回看已有后续工单，请重新加载查看');
    return { existing };
  }
  if (db.prepare("SELECT 1 FROM imported_outcome_sources WHERE requirement_id=? AND revision=? AND status='accepted'").get(requirementId,revision))
    throw new CommandError('此版回看已有验收的后续工单');
  if (source.revision !== revision || source.decision !== 'adjust') throw new CommandError('请核对最新回看，仅已保存的“调整”决定可创建后续工单');
  return { note: [
    `来源：需求 ${source.code} 的上线结果回看（第 ${revision} 版）`,
    '原预期：' + source.expectation, '实际结果：' + source.actual, '来源证据：' + source.evidence_url
  ].join('\n') };
}
