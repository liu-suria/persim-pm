import type { DatabaseSync } from 'node:sqlite';
import { resolveActiveProject, PROJECT_NOT_FOUND, requirementInProject } from '../../../utils/primitives.js';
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
import { loadWorkOrder, recordWorkOrderOutput } from '../../work-order-model/work-order-pipeline.js';
import { checkExecutionWrite, activeTargetRequiresAttempt, recordStepWrite } from '../../work-orders/step-executions.js';
import { executionActor, workOrderEditError, toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';
import { ensureRequirementEndpoint } from '../../requirements/requirement-commands.js';

function allocateProjectFlow(
  db: DatabaseSync,
  projectId: string,
  endpointId: string | null,
  title: string,
  description: string,
  ts: string,
  actor: string
): { id: string; code: string } {
  const maxSort = db
    .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM project_flows WHERE project_id = ?')
    .get(projectId) as { m: number };
  const ep = endpointId
    ? (db.prepare('SELECT code_prefix FROM endpoints WHERE id = ? AND project_id = ?').get(endpointId, projectId) as
        | { code_prefix: string | null }
        | undefined)
    : undefined;
  const prefix = ep?.code_prefix ? `F-${ep.code_prefix.toUpperCase()}` : 'F';
  const used = new Set(
    (db.prepare('SELECT code FROM project_flows WHERE project_id = ? AND endpoint_id IS ?').all(projectId, endpointId) as Array<{ code: string }>)
      .map(row => String(row.code).toUpperCase())
  );
  let num = 1;
  let code = '';
  do {
    code = `${prefix}-${String(num++).padStart(2, '0')}`;
  } while (used.has(code));
  const pfId = createId('pfl');
  db.prepare(
    `INSERT INTO project_flows
       (id, project_id, endpoint_id, code, title, description, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(pfId, projectId, endpointId, code, title, description, Number(maxSort.m) + 1, ts, ts);
  logAudit(db, {
    projectId,
    actor,
    action: 'project_flow.created',
    entityType: 'project_flow',
    entityId: pfId,
    payload: { code, title, endpointId, source: 'mcp.save_requirement_flow' }
  });
  return { id: pfId, code };
}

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
  const projectFlowIdArg =
    args.projectFlowId === null
      ? null
      : typeof args.projectFlowId === 'string' && args.projectFlowId.trim()
        ? args.projectFlowId.trim()
        : undefined;
  const projectFlowCodeArg =
    typeof args.projectFlowCode === 'string' && args.projectFlowCode.trim()
      ? args.projectFlowCode.trim()
      : undefined;
  const hasExplicitProjectFlow = projectFlowIdArg !== undefined || projectFlowCodeArg !== undefined;
  const nodes = Array.isArray(args.nodes) ? (args.nodes as FlowNodeInput[]) : [];

  if (!projectId || !requirementId) {
    return toolResult({ error: '缺少 projectId 或 requirementId' }, true);
  }
  const project = resolveActiveProject(ctx.db, projectId);
  if (!project) return toolResult({ error: PROJECT_NOT_FOUND }, true);
  if (!requirementInProject(ctx.db, project.id, requirementId)) return toolResult({ error: '需求不存在' }, true);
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
        const wo = loadWorkOrder(ctx.db, workOrderId)!;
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
      let resolvedProjectFlowId: string | null | undefined = undefined;
      if (projectFlowIdArg === null) {
        resolvedProjectFlowId = null;
      } else if (projectFlowIdArg) {
        const pf = ctx.db
          .prepare('SELECT id FROM project_flows WHERE id = ? AND project_id = ?')
          .get(projectFlowIdArg, project.id) as { id: string } | undefined;
        if (!pf) throw new Error('指定的 projectFlowId 不存在');
        resolvedProjectFlowId = pf.id;
      } else if (projectFlowCodeArg) {
        const pf = ctx.db
          .prepare('SELECT id FROM project_flows WHERE LOWER(code) = LOWER(?) AND project_id = ?')
          .get(projectFlowCodeArg, project.id) as { id: string } | undefined;
        if (!pf) throw new Error(`指定的 projectFlowCode 不存在：${projectFlowCodeArg}`);
        resolvedProjectFlowId = pf.id;
      }
      if (targetFlowId) {
        const existing = ctx.db
          .prepare('SELECT id, title, description, endpoint_id, project_flow_id, version_no, sort_order, updated_at FROM requirement_flows WHERE id = ? AND project_id = ? AND requirement_id = ?')
          .get(targetFlowId, project.id, requirementId) as
          | { id: string; title: string; description: string; endpoint_id: string | null; project_flow_id: string | null; version_no: number | null; sort_order: number; updated_at: string }
          | undefined;
        if (!existing) throw new Error('指定的 flowId 不存在');
        if (Array.isArray(args.nodes) && ctx.auth.allowedRequirementIds) {
          const pages = ctx.db.prepare('SELECT page_id FROM requirement_flow_nodes WHERE flow_id=? AND page_id IS NOT NULL').all(targetFlowId);
          if (pages.some(p => !pageInScope(ctx.db, ctx.auth, String(p.page_id)))) throw new Error('画板含有授权范围外的页面，无法替换');
        }
        let nextProjectFlowId = hasExplicitProjectFlow ? (resolvedProjectFlowId ?? null) : existing.project_flow_id;
        if (!hasExplicitProjectFlow && !nextProjectFlowId) {
          const effEndpoint = args.endpointId !== undefined ? endpointId : existing.endpoint_id;
          const effTitle = title || existing.title;
          const effDesc = args.description !== undefined ? description : existing.description;
          const createdPf = allocateProjectFlow(ctx.db, project.id, effEndpoint, effTitle, effDesc, ts, ctx.auth.actor);
          nextProjectFlowId = createdPf.id;
        }
        if (nextProjectFlowId && nextProjectFlowId !== existing.project_flow_id) {
          const dup = ctx.db
            .prepare('SELECT id FROM requirement_flows WHERE requirement_id = ? AND project_flow_id = ? AND id != ?')
            .get(requirementId, nextProjectFlowId, existing.id) as { id: string } | undefined;
          if (dup) throw new Error('当前需求已绑定该主流程，无法重复绑定');
        }
        let nextVersionNo = existing.version_no;
        if (nextProjectFlowId !== existing.project_flow_id) {
          if (nextProjectFlowId) {
            const maxVer = ctx.db
              .prepare('SELECT COALESCE(MAX(version_no), 0) AS n FROM requirement_flows WHERE project_flow_id = ?')
              .get(nextProjectFlowId) as { n: number };
            nextVersionNo = Number(maxVer.n) + 1;
          } else {
            nextVersionNo = null;
          }
        }
        ts = nextBoardRevision(existing.updated_at, args.expectedUpdatedAt, args.nodes !== undefined);
        ctx.db
          .prepare(
            `UPDATE requirement_flows
             SET title = ?, description = ?, endpoint_id = ?, project_flow_id = ?, version_no = ?, sort_order = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            title || existing.title,
            args.description !== undefined ? description : existing.description,
            args.endpointId !== undefined ? endpointId : existing.endpoint_id,
            nextProjectFlowId,
            nextVersionNo,
            boardSortOrder(args.sortOrder, existing.sort_order),
            ts,
            existing.id
          );
      } else {
        let insertProjectFlowId: string | null = resolvedProjectFlowId ?? null;
        if (!hasExplicitProjectFlow && title) {
          const matched = ctx.db
            .prepare(
              `SELECT pf.id FROM project_flows pf
               WHERE pf.project_id = ? AND pf.endpoint_id IS ? AND pf.title = ?
                 AND NOT EXISTS (
                   SELECT 1 FROM requirement_flows rf
                   WHERE rf.requirement_id = ? AND rf.project_flow_id = pf.id
                 )
               LIMIT 1`
            )
            .get(project.id, endpointId, title, requirementId) as { id: string } | undefined;
          if (matched) insertProjectFlowId = matched.id;
        }
        if (!hasExplicitProjectFlow && !insertProjectFlowId && title) {
          const createdPf = allocateProjectFlow(ctx.db, project.id, endpointId, title, description, ts, ctx.auth.actor);
          insertProjectFlowId = createdPf.id;
        }
        if (insertProjectFlowId) {
          const dup = ctx.db
            .prepare('SELECT id FROM requirement_flows WHERE requirement_id = ? AND project_flow_id = ?')
            .get(requirementId, insertProjectFlowId) as { id: string } | undefined;
          if (dup) throw new Error('当前需求已绑定该主流程，无法重复绑定');
        }
        let insertVersionNo: number | null = null;
        if (insertProjectFlowId) {
          const maxVer = ctx.db
            .prepare('SELECT COALESCE(MAX(version_no), 0) AS n FROM requirement_flows WHERE project_flow_id = ?')
            .get(insertProjectFlowId) as { n: number };
          insertVersionNo = Number(maxVer.n) + 1;
        }
        targetFlowId = createId('flw');
        const maxSort = ctx.db
          .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flows WHERE requirement_id = ?')
          .get(requirementId) as { m: number };
        ctx.db
          .prepare(
            `INSERT INTO requirement_flows
               (id, project_id, requirement_id, project_flow_id, version_no, endpoint_id, title, description, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            targetFlowId,
            project.id,
            requirementId,
            insertProjectFlowId,
            insertVersionNo,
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
      const savedFlowRow = ctx.db
        .prepare('SELECT title, endpoint_id FROM requirement_flows WHERE id = ?')
        .get(targetFlowId) as { title: string; endpoint_id: string | null };
      if (savedFlowRow.endpoint_id) {
        ensureRequirementEndpoint(ctx.db, requirementId, savedFlowRow.endpoint_id, ts);
      }
      const boardTitle = String(savedFlowRow.title);
      if (workOrderId) {
        recordWorkOrderOutput(ctx.db, workOrderId, { type: 'requirement_flow', requirementId, id: targetFlowId, title: boardTitle, updatedAt: ts });
        if (typeof args.attemptId === 'string') {
          const wo = loadWorkOrder(ctx.db, workOrderId)!;
          recordStepWrite(ctx.db, wo, args.attemptId, 'save_requirement_flow', JSON.stringify({flow:{id:targetFlowId}, revision:ts}), args, ctx.auth);
        }
      }
      logAudit(ctx.db, {projectId:project.id, actor:ctx.auth.actor, action:'mcp.save_requirement_flow',
        entityType:'requirement_flow',entityId:targetFlowId, payload:{requirementId,workOrderId,updatedAt:ts}});
    });
  } catch (err) {
    return toolResult({ error: (err as Error).message, status:(err as {statusCode?:number}).statusCode ?? 400 }, true);
  }

  const [saved] = listProjectFlows(ctx.db, project.id, { requirementId: requirementId, allowedRequirementIds: ctx.auth.allowedRequirementIds }).filter(
    f => f.id === targetFlowId
  );
  return toolResult({ ok: true, flow: saved });
}
