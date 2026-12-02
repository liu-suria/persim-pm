import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../../utils/primitives.js';
import { runTransaction } from '../../../db/connection.js';
import { createId, nowIso } from '../../../utils/ids.js';
import {
  listProjectFlows
} from '../../flows/service.js';
import {
  checkBoardEndpoint,
  boardSortOrder,
  validateBoardNodes,
  nextBoardRevision,
  type FlowNodeInput,
  replaceFlowNodes
} from '../../flows/board-writes.js';
import { pageInScope } from '../../auth/content-scope.js';
import { logAudit } from '../../../utils/crypto.js';
import { recordWorkOrderOutput, type WorkOrderRow } from '../../work-order-model/work-order-pipeline.js';
import { checkExecutionWrite, activeTargetRequiresAttempt, recordStepWrite } from '../../work-orders/step-executions.js';
import { executionActor, workOrderEditError, toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';

export function handleListRequirementFlows(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const requirementId = typeof args.requirementId === 'string' ? args.requirementId.trim() : '';
  let projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  if (!projectId && requirementId) {
    const reqRow = ctx.db
      .prepare('SELECT project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as { project_id: string } | undefined;
    if (reqRow) projectId = reqRow.project_id;
  }
  if (!projectId) return toolResult({ error: '缺少 projectId' }, true);
  const project = resolveActiveProject(ctx.db, projectId);
  if (!project) return toolResult({ error: PROJECT_NOT_FOUND }, true);

  const endpointId = typeof args.endpointId === 'string' ? args.endpointId.trim() : undefined;
  const flows = listProjectFlows(ctx.db, project.id, {
    requirementId: requirementId || undefined,
    endpointId: endpointId || undefined,
    allowedRequirementIds: ctx.auth.allowedRequirementIds
  });
  return toolResult({ ok: true, count: flows.length, flows });
}

export function handleSaveRequirementFlow(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const requirementId = typeof args.requirementId === 'string' ? args.requirementId.trim() : '';
  let projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  if (!projectId && requirementId) {
    const reqRow = ctx.db
      .prepare('SELECT project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(requirementId) as { project_id: string } | undefined;
    if (reqRow) projectId = reqRow.project_id;
  }
  const flowIdArg = typeof args.flowId === 'string' ? args.flowId.trim() : '';
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  const description = typeof args.description === 'string' ? args.description.trim() : '';
  const endpointId =
    typeof args.endpointId === 'string' && args.endpointId.trim() ? args.endpointId.trim() : null;
  const nodes = Array.isArray(args.nodes) ? (args.nodes as FlowNodeInput[]) : [];

  if (!projectId || !requirementId) {
    return toolResult({ error: '缺少 projectId 或 requirementId' }, true);
  }
  const project = resolveActiveProject(ctx.db, projectId);
  if (!project) return toolResult({ error: PROJECT_NOT_FOUND }, true);
  const req = ctx.db
    .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
    .get(requirementId, project.id) as { id: string } | undefined;
  if (!req) return toolResult({ error: '需求不存在' }, true);
  if (!flowIdArg && !title) {
    return toolResult({ error: '新建流程必须提供 title' }, true);
  }

  const workOrderId = typeof args.workOrderId === 'string' ? args.workOrderId : '';
  const denial = workOrderEditError(ctx.db, workOrderId, { projectId: project.id, requirementId });
  if (denial) return toolResult({error: denial}, true);
  let ts = nowIso();
  let targetFlowId = flowIdArg;
  try {
    runTransaction(ctx.db, () => {
      if (workOrderId) {
        const wo = ctx.db.prepare('SELECT * FROM work_orders WHERE id=?').get(workOrderId) as unknown as WorkOrderRow;
        const editError = workOrderEditError(ctx.db, workOrderId, {projectId:project.id,requirementId});
        if (editError) throw new Error(editError);
        checkExecutionWrite(ctx.db, wo, 'save_requirement_flow', args, executionActor(ctx.auth));
      }
      if (!args.attemptId && activeTargetRequiresAttempt(ctx.db,'save_requirement_flow',args))
        throw new Error('此交付对象已有执行，请携带 workOrderId 和当前 attemptId');
      checkBoardEndpoint(ctx.db, project.id, args.endpointId);
      if (args.nodes !== undefined) validateBoardNodes(args.nodes);
      for (const node of nodes) {
        for (const item of [node, ...(node?.branches ?? [])]) {
          if (!item || typeof item.pageId !== 'string' || !pageInScope(ctx.db, ctx.auth, item.pageId))
            throw new Error('画板引用的页面超出可编辑范围');
        }
      }
      if (targetFlowId) {
        const existing = ctx.db
          .prepare('SELECT id, title, description, endpoint_id, sort_order, updated_at FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
          .get(targetFlowId, project.id, req.id) as
          | { id: string; title: string; description: string; endpoint_id: string | null; sort_order: number; updated_at: string }
          | undefined;
        if (!existing) throw new Error('指定的 flowId 不存在');
        if (Array.isArray(args.nodes) && ctx.auth.allowedRequirementIds) {
          const pages = ctx.db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE flow_id=? AND page_id IS NOT NULL').all(targetFlowId);
          if (pages.some(p => !pageInScope(ctx.db, ctx.auth, String(p.page_id)))) throw new Error('画板含有授权范围外的页面，无法替换');
        }
        ts = nextBoardRevision(existing.updated_at, args.expectedUpdatedAt, args.nodes !== undefined);
        ctx.db
          .prepare(
            `UPDATE requirement_flows
             SET title = ?, description = ?, endpoint_id = ?, sort_order = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            title || existing.title,
            args.description !== undefined ? description : existing.description,
            args.endpointId !== undefined ? endpointId : existing.endpoint_id,
            boardSortOrder(args.sortOrder, existing.sort_order),
            ts,
            existing.id
          );
      } else {
        targetFlowId = createId('flw');
        const maxSort = ctx.db
          .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flows WHERE requirement_id = ?')
          .get(req.id) as { m: number };
        ctx.db
          .prepare(
            `INSERT INTO requirement_flows
               (id, project_id, requirement_id, endpoint_id, title, description, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            targetFlowId,
            project.id,
            req.id,
            endpointId,
            title,
            description,
            boardSortOrder(args.sortOrder, Number(maxSort.m) + 1),
            ts,
            ts
          );
      }

      if (Array.isArray(args.nodes)) {
        replaceFlowNodes(ctx.db, project.id, targetFlowId, nodes);
      }
      const boardTitle = String(ctx.db.prepare('SELECT title FROM requirement_flows WHERE id=?').get(targetFlowId)!.title);
      if (workOrderId) {
        recordWorkOrderOutput(ctx.db, workOrderId, { type: 'requirement_flow', requirementId, id: targetFlowId, title: boardTitle, updatedAt: ts });
        if (typeof args.attemptId === 'string') {
          const wo = ctx.db.prepare('SELECT * FROM work_orders WHERE id=?').get(workOrderId) as unknown as WorkOrderRow;
          recordStepWrite(ctx.db, wo, args.attemptId, 'save_requirement_flow', JSON.stringify({flow:{id:targetFlowId}, revision:ts}), args, ctx.auth);
        }
      }
      logAudit(ctx.db, {projectId:project.id, actor:ctx.auth.actor, action:'mcp.save_requirement_flow',
        entityType:'requirement_flow',entityId:targetFlowId, payload:{requirementId,workOrderId,updatedAt:ts}});
    });
  } catch (err) {
    return toolResult({ error: (err as Error).message, status:(err as {statusCode?:number}).statusCode ?? 400 }, true);
  }

  const [saved] = listProjectFlows(ctx.db, project.id, { requirementId: req.id, allowedRequirementIds: ctx.auth.allowedRequirementIds }).filter(
    f => f.id === targetFlowId
  );
  return toolResult({ ok: true, flow: saved });
}
