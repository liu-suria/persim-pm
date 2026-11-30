import { runTransaction } from '../../../db/connection.js';
import { createId, nowIso } from '../../../utils/ids.js';
import {
  type FlowNodeInput,
  listProjectFlows,
  replaceFlowNodes
} from '../../flows/service.js';
import { toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';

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
  const project = ctx.db
    .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) return toolResult({ error: '项目不存在' }, true);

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
  const project = ctx.db
    .prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .get(projectId, projectId) as { id: string } | undefined;
  if (!project) return toolResult({ error: '项目不存在' }, true);
  const req = ctx.db
    .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
    .get(requirementId, project.id) as { id: string } | undefined;
  if (!req) return toolResult({ error: '需求不存在' }, true);
  if (!flowIdArg && !title) {
    return toolResult({ error: '新建流程必须提供 title' }, true);
  }

  const ts = nowIso();
  let targetFlowId = flowIdArg;
  try {
    runTransaction(ctx.db, () => {
      if (targetFlowId) {
        const existing = ctx.db
          .prepare('SELECT id, title, description, endpoint_id, sort_order FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
          .get(targetFlowId, project.id, req.id) as
          | { id: string; title: string; description: string; endpoint_id: string | null; sort_order: number }
          | undefined;
        if (!existing) throw new Error('指定的 flowId 不存在');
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
            typeof args.sortOrder === 'number' ? args.sortOrder : existing.sort_order,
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
            typeof args.sortOrder === 'number' ? args.sortOrder : Number(maxSort.m) + 1,
            ts,
            ts
          );
      }

      if (Array.isArray(args.nodes)) {
        replaceFlowNodes(ctx.db, project.id, targetFlowId, nodes);
      }
    });
  } catch (err) {
    return toolResult({ error: (err as Error).message }, true);
  }

  const [saved] = listProjectFlows(ctx.db, project.id, { requirementId: req.id }).filter(
    f => f.id === targetFlowId
  );
  return toolResult({ ok: true, flow: saved });
}
