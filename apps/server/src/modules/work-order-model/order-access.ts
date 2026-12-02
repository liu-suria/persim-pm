import { CommandError } from '../../utils/command.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { workOrderInScope, type AgentContentScope } from '../auth/content-scope.js';
import { resolveReviewActor } from '../review-access/review-actor.js';
import { foreignWorkOrderReferences, WORK_ORDER_SELECT, type WorkOrderRow } from './work-order-pipeline.js';

export interface OrderAccess extends AgentContentScope {
  projectScope?: ReadonlySet<string> | null;
}

export function readOrder(db: DatabaseSync, id: string) {
  const row = db.prepare(`${WORK_ORDER_SELECT} WHERE wo.id = ?`).get(id) as unknown as WorkOrderRow | undefined;
  if (!row) throw new CommandError('工单不存在', 404);
  return row;
}

export function orderAccess(db: DatabaseSync, request: FastifyRequest, projectId: string) {
  assertWorkbenchProjectAccess(request.workbenchProjectScope, projectId);
  const actor = resolveReviewActor(db, request, projectId);
  return {
    projectScope: request.workbenchProjectScope,
    allowedRequirementIds: actor.allowedRequirementIds,
    canViewPrd: actor.memberPermissions?.canViewPrd
  };
}

export function assertOrderAccess(db: DatabaseSync, wo: WorkOrderRow, access: OrderAccess) {
  if ((access.projectScope && !access.projectScope.has(wo.project_id))
      || !workOrderInScope(db, access, wo)
      || foreignWorkOrderReferences(db, wo.project_id, [wo]).size) {
    throw new CommandError('工单或交付物不在授权范围内', 403);
  }
}

/** Flat workbench routes resolve the order's project before checking the session and its visible deliveries. */
export function readRequestedOrder(db: DatabaseSync, request: FastifyRequest, id: string) {
  const order = readOrder(db, id);
  const access = orderAccess(db, request, order.project_id);
  assertOrderAccess(db, order, access);
  return { order, access };
}
