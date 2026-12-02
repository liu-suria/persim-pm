import type { FastifyInstance } from 'fastify';
import type { CollaborationActivity } from '@persim/shared';
import { projectScopeSql } from '../auth/project-scope.js';
import { workOrderInScope } from '../auth/content-scope.js';
import { decisionsForOrder, pendingDecisionTaskIds } from './owner-decisions.js';
import { firstDecisionProgress } from './decision-progress.js';
import { currentStepActivity } from './step-executions.js';
import { orderAccess, type OrderAccess } from '../work-order-model/order-access.js';
import { foreignWorkOrderReferences, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

export function registerCollaborationActivity(app: FastifyInstance) {
  app.get('/api/workbench/collaboration-activity', (request) => {
    const db = app.db;
    const scope = projectScopeSql(request.workbenchProjectScope, 'w.project_id');
    const orders = db
      .prepare(
        `SELECT w.*, p.name AS project_name FROM work_orders w JOIN projects p ON p.id=w.project_id
      WHERE p.deleted_at IS NULL AND ${scope.sql} AND w.status IN ('open','in_progress','rework')
      AND (EXISTS (SELECT 1 FROM work_order_delegations g WHERE g.work_order_id=w.id AND g.agent!='')
        OR EXISTS (SELECT 1 FROM work_order_step_attempts a WHERE a.work_order_id=w.id AND a.state IN ('active','delivered','handed_off'))
        OR EXISTS (SELECT 1 FROM work_order_decisions d WHERE d.source_order_id=w.id AND d.blocking=1 AND d.answered_at!=''))`
      )
      .all(...scope.params) as unknown as Array<WorkOrderRow & { project_name: string }>;
    const accessByProject = new Map<string, OrderAccess>();
    const activity: CollaborationActivity[] = [];
    for (const order of orders) {
      let access = accessByProject.get(order.project_id);
      if (!access) {
        access = orderAccess(db, request, order.project_id);
        accessByProject.set(order.project_id, access);
      }
      if (!workOrderInScope(db, access, order) || foreignWorkOrderReferences(db, order.project_id, [order]).size)
        continue;
      const blocked = new Set(pendingDecisionTaskIds(db, order.id));
      const answers = decisionsForOrder(db, order.id, access)
        .filter((d) => d.sourceOrderId === order.id && d.blocking && d.answeredAt)
        .sort((a, b) => b.answeredAt.localeCompare(a.answeredAt));
      const progressByDecision = firstDecisionProgress(db, order.id, access);
      for (const { step, attempt, assignedAgent, assignedAt } of currentStepActivity(db, order, access)) {
        if (blocked.has(step.id)) continue;
        const answer = answers.find(d => d.taskId === step.id);
        const progress = answer && progressByDecision.get(answer.id);
        const base = {
          projectId: order.project_id,
          projectName: order.project_name,
          workOrderId: order.id,
          title: order.title,
          taskId: step.id,
          taskName: step.name,
          agent: assignedAgent || attempt?.agent || '',
          attemptId: attempt?.id
        };
        if (attempt?.state === 'delivered') {
          activity.push({ ...base, state: 'review', at: attempt.finishedAt });
        } else if (attempt?.state === 'handed_off' && assignedAgent === attempt.handedTo) {
          activity.push({ ...base, state: 'handoff', at: assignedAt ?? attempt.finishedAt });
        } else if (answer && answer.answeredAt >= (assignedAt ?? '') &&
            (!attempt || attempt.state === 'active' || answer.answeredAt >= attempt.finishedAt)) {
          // A read, a claim or an owner editing the step is not progress on the answer.
          activity.push({ ...base, state: progress ? 'resumed' : 'answered', at: progress?.at ?? answer.answeredAt });
        } else if (attempt?.state === 'active') {
          activity.push({ ...base, state: 'executing', at: attempt.writes?.at(-1)?.at ?? attempt.startedAt });
        } else if (assignedAgent) {
          activity.push({ ...base, state: 'assigned', at: assignedAt });
        }
      }
    }
    activity.sort(
      (a, b) =>
        (b.at ?? '').localeCompare(a.at ?? '') || a.workOrderId.localeCompare(b.workOrderId) || a.taskId.localeCompare(b.taskId)
    );
    return { activity };
  });
}
