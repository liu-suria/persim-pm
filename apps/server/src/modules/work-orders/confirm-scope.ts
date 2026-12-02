import { CommandError } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import { assertNoPendingDecision } from './owner-decisions.js';
import { ensureStepsClosed } from './step-executions.js';
import { ensureWorkOrderPipeline, selectDeliveryKind, type WorkOrderRow, type WorkOrderScope } from '../work-order-model/work-order-pipeline.js';

export function assertNoActiveProposal(db: DatabaseSync, orderId: string) {
  if (db.prepare("SELECT 1 FROM proposal_rounds WHERE work_order_id=? AND state='active'").get(orderId))
    throw new CommandError('本单有进行中的竞稿，请先由负责人核对并签发合稿');
}

export function confirmedScopePipeline(
  db: DatabaseSync,
  wo: WorkOrderRow,
  scope: Partial<WorkOrderScope> | undefined,
  ts: string,
) {
  const pipeline = ensureWorkOrderPipeline(db, wo);
  const discovery = pipeline.tasks
    .filter((t) => t.phase === 'discovery' || (scope?.deliveryKind && scope.deliveryKind !== pipeline.deliveryKind))
    .map((t) => t.id);
  assertNoPendingDecision(db, wo.id, discovery);
  ensureStepsClosed(db, wo.id, discovery);
  selectDeliveryKind(pipeline, scope?.deliveryKind);
  if (scope) pipeline.scope = { ...pipeline.scope, ...scope };
  pipeline.tasks = pipeline.tasks.map((t) => {
    if (t.phase === 'discovery') return { ...t, status: 'completed', updatedAt: ts };
    if ((t.id === 'prototype' || t.id === 'apply_fix') && t.status === 'pending')
      return { ...t, status: 'working', updatedAt: ts };
    return t;
  });
  pipeline.scopeConfirmed = true;
  pipeline.deliveryAuthorized = true;
  pipeline.phase = 'delivery';
  return pipeline;
}
