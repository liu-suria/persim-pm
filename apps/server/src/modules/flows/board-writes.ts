import type { DatabaseSync } from 'node:sqlite';
import { VIEW_KEY_RE, type FlowEdgeType, type FlowLayoutDirection, type FlowNodeRole } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { VALID_EDGE_TYPES, normalizeNodeRole } from './flow-normalize.js';
import { CommandError } from '../../utils/command.js';

/**
 * Writing requirement flow boards: input checks shared by routes and MCP, node replacement, and the
 * Flow Canvas 2.0 layout update (special nodes, positions, lanes, edges). Reads live in service.ts.
 */

export interface FlowCanvasUpdateInput {
  /** Required when the save replaces the edge list or deletes nodes, so a stale canvas cannot overwrite them. */
  expectedUpdatedAt?: string;
  layoutDirection?: FlowLayoutDirection;
  createNodes?: Array<{
    tempId?: string;
    nodeKind: 'entry' | 'decision';
    nodeLabel: string;
    laneId?: string | null;
    laneLabel?: string | null;
    posX?: number | null;
    posY?: number | null;
  }>;
  deleteNodeIds?: string[];
  nodes?: Array<{
    id: string;
    nodeLabel?: string;
    laneId?: string | null;
    laneLabel?: string | null;
    posX?: number | null;
    posY?: number | null;
    isTerminal?: boolean;
  }>;
  edges?: Array<{
    sourceNodeId: string;
    targetNodeId: string;
    edgeType: FlowEdgeType;
    conditionLabel?: string;
    triggerLabel?: string;
  }>;
  resetPositions?: boolean;
}


export interface FlowNodeInput {
  id?: string;
  pageId: string;
  nodeRole?: FlowNodeRole;
  triggerLabel?: string;
  targetFlowId?: string | null;
  /** v2 view the node opens; omitted keeps the stored value of the node with the same id. */
  viewKey?: string | null;
  sortOrder?: number;
  branches?: Array<{
    id?: string;
    pageId: string;
    nodeRole?: FlowNodeRole;
    triggerLabel?: string;
    targetFlowId?: string | null;
    viewKey?: string | null;
    sortOrder?: number;
  }>;
}


function invalidBoardInput(message: string): never {
  throw new CommandError(message, 400);
}

export function boardSortOrder(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) invalidBoardInput('sortOrder 必须是安全整数');
  return value;
}

export function blueprintCode(value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim()) invalidBoardInput('蓝图编号 code 必须是非空文本');
  return value.trim().toUpperCase();
}

export function validateBoardNodes(value: unknown): asserts value is FlowNodeInput[] {
  if (!Array.isArray(value)) invalidBoardInput('nodes 必须是数组');
  function node(value: unknown): FlowNodeInput {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalidBoardInput('画板节点必须是对象');
    const item = value as FlowNodeInput;
    if (typeof item.pageId !== 'string' || !item.pageId.trim()) invalidBoardInput('节点缺少有效的 pageId');
    if (item.id !== undefined && typeof item.id !== 'string') invalidBoardInput('节点 id 必须是文本');
    if (item.nodeRole !== undefined && !['new','modified','reused'].includes(item.nodeRole)) invalidBoardInput('节点角色 nodeRole 无效');
    if (item.triggerLabel !== undefined && typeof item.triggerLabel !== 'string') invalidBoardInput('triggerLabel 必须是文本');
    if (item.targetFlowId !== undefined && item.targetFlowId !== null && typeof item.targetFlowId !== 'string') invalidBoardInput('targetFlowId 必须是文本');
    if (item.viewKey !== undefined && item.viewKey !== null && (typeof item.viewKey !== 'string' || (item.viewKey !== '' && !VIEW_KEY_RE.test(item.viewKey))))
      invalidBoardInput('viewKey 无效：应为小写字母开头、仅含小写字母数字和连字符的视图标识');
    boardSortOrder(item.sortOrder, 0);
    if (item.branches !== undefined && !Array.isArray(item.branches)) invalidBoardInput('branches 必须是数组');
    return item;
  }
  for (const entry of value) {
    for (const branch of node(entry).branches ?? []) {
      if (node(branch).branches?.length) invalidBoardInput('分支节点不能再包含子分支');
    }
  }
}

export function checkBoardEndpoint(db: DatabaseSync, projectId: string, endpoint: unknown) {
  if (endpoint == null) return;
  if (typeof endpoint !== 'string' || !db.prepare('SELECT 1 FROM endpoints WHERE project_id=? AND id=?').get(projectId, endpoint))
    throw new CommandError('端不存在或不属于本项目', 400);
}

export function nextBoardRevision(current: string, expected: unknown, required = false) {
  if (required && expected === undefined)
    throw new CommandError('请先读取画板，再携带 expectedUpdatedAt 提交结构变更', 428);
  if (expected !== undefined && expected !== current)
    throw new CommandError('画板已更新，请重新读取后再保存', 409);
  return new Date(Math.max(Date.now(), (Date.parse(current) || 0) + 1)).toISOString();
}

export function replaceFlowNodes(
  db: DatabaseSync,
  projectId: string,
  flowId: string,
  nodes: FlowNodeInput[]
): void {
  validateBoardNodes(nodes);
  const seen = new Set<string>();
  const existingNode = db.prepare('SELECT flow_id, node_kind FROM requirement_flow_nodes WHERE id=?');
  const validateId = (node: FlowNodeInput) => {
    const id = node.id?.trim();
    if (!id) return;
    const owner = existingNode.get(id) as { flow_id: string; node_kind: string } | undefined;
    if (seen.has(id) || (owner && owner.flow_id !== flowId))
      throw new CommandError('节点标识重复或已被其他画板占用', 400);
    if (owner && owner.node_kind !== 'page') throw new CommandError('入口和判断节点只能在画布中编辑', 400);
    seen.add(id);
  };
  for (const node of nodes) {
    validateId(node);
    for (const branch of node.branches ?? []) validateId(branch);
  }
  const ts = nowIso();
  const pageExistsStmt = db.prepare(
    `SELECT p.id FROM pages p JOIN requirements r ON r.id=p.requirement_id AND r.project_id=p.project_id
     WHERE p.id=? AND p.project_id=? AND p.deleted_at IS NULL AND r.deleted_at IS NULL`
  );
  const flowExistsStmt = db.prepare(
    `SELECT id FROM requirement_flows WHERE id=? AND project_id=?`
  );
  const resolveTargetFlowId = (raw: string | null | undefined): string | null => {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id) return null;
    if (id === flowId) {
      throw new CommandError('流程不能跳转到自身', 400);
    }
    const target = flowExistsStmt.get(id, projectId) as { id: string } | undefined;
    if (!target) {
      throw new CommandError(`目标流程不存在或不属于当前项目：${id}`, 400);
    }
    return target.id;
  };
  // Upsert by id: a delete-and-reinsert would cascade away the board's edges, and the canvas-only fields
  // (position, lane, label, terminal flag) of every node the caller kept.
  const insertStmt = db.prepare(
    `INSERT INTO requirement_flow_nodes
       (id, flow_id, page_id, parent_node_id, node_role, trigger_label, target_flow_id, view_key, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       page_id = excluded.page_id, parent_node_id = excluded.parent_node_id, node_role = excluded.node_role,
       trigger_label = excluded.trigger_label, target_flow_id = excluded.target_flow_id, view_key = excluded.view_key,
       sort_order = excluded.sort_order, updated_at = excluded.updated_at`
  );
  const keptIds = new Set<string>();
  const existedIds = new Set(
    (db.prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id = ?').all(flowId) as Array<{ id: string }>).map((r) => r.id)
  );
  const mainIds: string[] = [];
  const addedBranches: Array<{ parentId: string; id: string; triggerLabel: string }> = [];

  // Most board callers do not send view keys (set by migration, import or MCP); keep them for nodes that survive.
  const storedViewKeys = new Map(
    (
      db
        .prepare("SELECT id, view_key FROM requirement_flow_nodes WHERE flow_id = ? AND view_key <> ''")
        .all(flowId) as Array<{ id: string; view_key: string }>
    ).map((r) => [r.id, r.view_key])
  );
  const viewKeyFor = (id: string, input: string | null | undefined) =>
    input === undefined ? (storedViewKeys.get(id) ?? '') : (input ?? '');

  nodes.forEach((node, idx) => {
    const page = pageExistsStmt.get(node.pageId, projectId) as { id: string } | undefined;
    if (!page) {
      throw new CommandError(`页面不存在或不属于当前项目：${node.pageId}`, 400);
    }
    const mainId = node.id && node.id.trim() ? node.id.trim() : createId('fln');
    keptIds.add(mainId);
    mainIds.push(mainId);
    insertStmt.run(
      mainId,
      flowId,
      node.pageId,
      null,
      normalizeNodeRole(node.nodeRole),
      String(node.triggerLabel ?? '').trim(),
      resolveTargetFlowId(node.targetFlowId),
      viewKeyFor(mainId, node.viewKey),
      Number.isFinite(node.sortOrder) ? Number(node.sortOrder) : idx,
      ts,
      ts
    );

    const branches = Array.isArray(node.branches) ? node.branches : [];
    branches.forEach((branch, bIdx) => {
      const branchPage = pageExistsStmt.get(branch.pageId, projectId) as { id: string } | undefined;
      if (!branchPage) {
        throw new CommandError(`分支页面不存在或不属于当前项目：${branch.pageId}`, 400);
      }
      const branchId = branch.id && branch.id.trim() ? branch.id.trim() : createId('fln');
      keptIds.add(branchId);
      if (!existedIds.has(branchId)) addedBranches.push({ parentId: mainId, id: branchId, triggerLabel: String(branch.triggerLabel ?? '').trim() });
      insertStmt.run(
        branchId,
        flowId,
        branch.pageId,
        mainId,
        normalizeNodeRole(branch.nodeRole),
        String(branch.triggerLabel ?? '').trim(),
        resolveTargetFlowId(branch.targetFlowId),
        viewKeyFor(branchId, branch.viewKey),
        Number.isFinite(branch.sortOrder) ? Number(branch.sortOrder) : bIdx,
        ts,
        ts
      );
    });
  });

  // Page nodes the caller left out are removed (their edges and descendants go with them). The input holds
  // two levels (steps and their branches), so deeper descendants of a kept node, and canvas-only entry and
  // decision nodes, are never in it and stay.
  const dropStmt = db.prepare('DELETE FROM requirement_flow_nodes WHERE id = ?');
  const pageNodes = db
    .prepare(
      `SELECT n.id, p.parent_node_id AS grandparent FROM requirement_flow_nodes n
       LEFT JOIN requirement_flow_nodes p ON p.id = n.parent_node_id
       WHERE n.flow_id = ? AND n.node_kind = 'page'`
    )
    .all(flowId) as Array<{ id: string; grandparent: string | null }>;
  for (const { id, grandparent } of pageNodes) if (!keptIds.has(id) && !grandparent) dropStmt.run(id);

  linkAddedSteps(db, flowId, nodes, mainIds, existedIds, addedBranches);
}

/**
 * A board whose route was drawn by hand keeps it on a form save, so steps the form added would float
 * unconnected: each new step joins the step before it (the first joins the next), each new branch its parent.
 * A board with no stored edges needs nothing; its route is derived from the step order.
 */
function linkAddedSteps(
  db: DatabaseSync,
  flowId: string,
  nodes: FlowNodeInput[],
  mainIds: string[],
  existedIds: Set<string>,
  addedBranches: Array<{ parentId: string; id: string; triggerLabel: string }>
) {
  const stored = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m, COUNT(*) AS n FROM requirement_flow_edges WHERE flow_id = ?').get(flowId) as {
    m: number;
    n: number;
  };
  if (!Number(stored.n)) return;
  let sort = Number(stored.m) + 1;
  const ts = nowIso();
  const insert = db.prepare(
    `INSERT INTO requirement_flow_edges
       (id, flow_id, source_node_id, target_node_id, edge_type, condition_label, trigger_label, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
  );
  mainIds.forEach((id, idx) => {
    if (existedIds.has(id)) return;
    const trigger = String(nodes[idx]?.triggerLabel ?? '').trim();
    if (idx > 0) insert.run(createId('fle'), flowId, mainIds[idx - 1]!, id, 'main', trigger, sort++, ts, ts);
    // The next step links back to this one itself when it is new too.
    else if (mainIds.length > 1 && existedIds.has(mainIds[1]!)) insert.run(createId('fle'), flowId, id, mainIds[1]!, 'main', String(nodes[1]?.triggerLabel ?? '').trim(), sort++, ts, ts);
  });
  for (const b of addedBranches) insert.run(createId('fle'), flowId, b.parentId, b.id, 'branch', b.triggerLabel, sort++, ts, ts);
}

/**
 * Checks whether a page is referenced by any active requirement's flow board outside
 * the page's own requirement (used to guard against accidental deletion).
 */

export function updateFlowCanvas(
  db: DatabaseSync,
  projectId: string,
  flowId: string,
  input: FlowCanvasUpdateInput
): void {
  const existing = db
    .prepare('SELECT id, updated_at FROM requirement_flows WHERE id = ? AND project_id = ?')
    .get(flowId, projectId) as { id: string; updated_at: string } | undefined;
  if (!existing) {
    throw new CommandError('流程不存在', 404);
  }
  // A stale canvas hears "re-read the board" before any check against nodes another editor already changed.
  const structural = input.edges !== undefined || (Array.isArray(input.deleteNodeIds) && input.deleteNodeIds.length > 0);
  nextBoardRevision(existing.updated_at, input.expectedUpdatedAt, structural);

  if (
    input.layoutDirection !== undefined &&
    input.layoutDirection !== 'horizontal' &&
    input.layoutDirection !== 'vertical'
  ) {
    invalidBoardInput('layoutDirection 必须是 horizontal 或 vertical');
  }
  if (input.createNodes !== undefined && !Array.isArray(input.createNodes)) {
    invalidBoardInput('createNodes 必须是数组');
  }
  if (input.deleteNodeIds !== undefined && !Array.isArray(input.deleteNodeIds)) {
    invalidBoardInput('deleteNodeIds 必须是数组');
  }
  if (input.nodes !== undefined && !Array.isArray(input.nodes)) {
    invalidBoardInput('nodes 必须是数组');
  }
  if (input.edges !== undefined && !Array.isArray(input.edges)) {
    invalidBoardInput('edges 必须是数组');
  }

  const flowNodeRows = db
    .prepare('SELECT id FROM requirement_flow_nodes WHERE flow_id = ?')
    .all(flowId) as Array<{ id: string }>;
  const flowNodeIds = new Set(flowNodeRows.map(r => r.id));
  const effectiveNodeIds = new Set(flowNodeIds);

  const deleteIds: string[] = [];
  if (input.deleteNodeIds) {
    for (const rawId of input.deleteNodeIds) {
      if (typeof rawId !== 'string' || !flowNodeIds.has(rawId)) {
        invalidBoardInput(`待删除节点不存在或不属于当前流程：${String(rawId ?? '')}`);
      }
      deleteIds.push(rawId);
      effectiveNodeIds.delete(rawId);
    }
  }

  const tempIdMap = new Map<string, string>();
  const preparedCreates: Array<{
    id: string;
    nodeKind: 'entry' | 'decision';
    nodeLabel: string;
    laneId: string | null;
    laneLabel: string | null;
    posX: number | null;
    posY: number | null;
  }> = [];

  if (input.createNodes) {
    for (const item of input.createNodes) {
      if (!item || typeof item !== 'object') {
        invalidBoardInput('新增节点定义必须是对象');
      }
      if (item.nodeKind !== 'entry' && item.nodeKind !== 'decision') {
        invalidBoardInput(`新增节点类型仅支持 entry 或 decision：${String(item.nodeKind ?? '')}`);
      }
      const label = typeof item.nodeLabel === 'string' ? item.nodeLabel.trim() : '';
      if (!label) {
        invalidBoardInput('新增节点缺少有效的 nodeLabel');
      }
      if (item.posX !== undefined && item.posX !== null && (typeof item.posX !== 'number' || !Number.isFinite(item.posX))) {
        invalidBoardInput('posX 必须是有效数字或 null');
      }
      if (item.posY !== undefined && item.posY !== null && (typeof item.posY !== 'number' || !Number.isFinite(item.posY))) {
        invalidBoardInput('posY 必须是有效数字或 null');
      }
      const realId = createId('fln');
      if (item.tempId !== undefined) {
        if (typeof item.tempId !== 'string' || !item.tempId.trim()) {
          invalidBoardInput('tempId 必须是非空文本');
        }
        const key = item.tempId.trim();
        if (tempIdMap.has(key)) {
          invalidBoardInput(`tempId 重复：${key}`);
        }
        tempIdMap.set(key, realId);
      }
      effectiveNodeIds.add(realId);
      preparedCreates.push({
        id: realId,
        nodeKind: item.nodeKind,
        nodeLabel: label,
        laneId: item.laneId ? String(item.laneId).trim() || null : null,
        laneLabel: item.laneLabel ? String(item.laneLabel).trim() || null : null,
        posX: item.posX != null ? Number(item.posX) : null,
        posY: item.posY != null ? Number(item.posY) : null
      });
    }
  }

  const resolveNodeId = (raw: string): string => tempIdMap.get(raw) ?? raw;

  if (input.nodes) {
    for (const item of input.nodes) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') {
        invalidBoardInput(`节点不存在或不属于当前流程：${String(item?.id ?? '')}`);
      }
      const resolvedId = resolveNodeId(item.id);
      if (!effectiveNodeIds.has(resolvedId)) {
        invalidBoardInput(`节点不存在或不属于当前流程：${item.id}`);
      }
      if (item.nodeLabel !== undefined && typeof item.nodeLabel !== 'string') {
        invalidBoardInput('nodeLabel 必须是文本');
      }
      if (item.posX !== undefined && item.posX !== null && (typeof item.posX !== 'number' || !Number.isFinite(item.posX))) {
        invalidBoardInput('posX 必须是有效数字或 null');
      }
      if (item.posY !== undefined && item.posY !== null && (typeof item.posY !== 'number' || !Number.isFinite(item.posY))) {
        invalidBoardInput('posY 必须是有效数字或 null');
      }
    }
  }

  const resolvedEdges: Array<{
    sourceNodeId: string;
    targetNodeId: string;
    edgeType: FlowEdgeType;
    conditionLabel: string;
    triggerLabel: string;
  }> = [];

  if (input.edges) {
    for (const edge of input.edges) {
      if (!edge || typeof edge !== 'object') {
        invalidBoardInput('边定义必须是对象');
      }
      if (typeof edge.sourceNodeId !== 'string') {
        invalidBoardInput(`连线起点节点不存在或不属于当前流程：${String(edge.sourceNodeId ?? '')}`);
      }
      if (typeof edge.targetNodeId !== 'string') {
        invalidBoardInput(`连线终点节点不存在或不属于当前流程：${String(edge.targetNodeId ?? '')}`);
      }
      const srcId = resolveNodeId(edge.sourceNodeId);
      const dstId = resolveNodeId(edge.targetNodeId);
      if (!effectiveNodeIds.has(srcId)) {
        invalidBoardInput(`连线起点节点不存在或不属于当前流程：${edge.sourceNodeId}`);
      }
      if (!effectiveNodeIds.has(dstId)) {
        invalidBoardInput(`连线终点节点不存在或不属于当前流程：${edge.targetNodeId}`);
      }
      if (srcId === dstId) {
        invalidBoardInput('连线起点和终点不能是同一个节点');
      }
      if (!VALID_EDGE_TYPES.has(edge.edgeType)) {
        invalidBoardInput(`无效的连线类型 edgeType：${String(edge.edgeType ?? '')}`);
      }
      resolvedEdges.push({
        sourceNodeId: srcId,
        targetNodeId: dstId,
        edgeType: edge.edgeType,
        conditionLabel: String(edge.conditionLabel ?? '').trim(),
        triggerLabel: String(edge.triggerLabel ?? '').trim()
      });
    }
  }

  // Edge saves replace the whole list and deletes cascade to edges: both must be based on the current board.
  const ts = nextBoardRevision(
    existing.updated_at,
    input.expectedUpdatedAt,
    input.edges !== undefined || deleteIds.length > 0
  );

  if (input.layoutDirection !== undefined) {
    db.prepare('UPDATE requirement_flows SET layout_direction = ?, updated_at = ? WHERE id = ?').run(
      input.layoutDirection,
      ts,
      flowId
    );
  } else {
    db.prepare('UPDATE requirement_flows SET updated_at = ? WHERE id = ?').run(ts, flowId);
  }

  if (deleteIds.length > 0) {
    const deleteNodeStmt = db.prepare('DELETE FROM requirement_flow_nodes WHERE id = ? AND flow_id = ?');
    for (const id of deleteIds) {
      deleteNodeStmt.run(id, flowId);
    }
  }

  if (preparedCreates.length > 0) {
    const maxSortRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM requirement_flow_nodes WHERE flow_id = ?')
      .get(flowId) as { m: number };
    let nextSort = Number(maxSortRow?.m ?? -1) + 1;
    const insertNodeStmt = db.prepare(
      `INSERT INTO requirement_flow_nodes
         (id, flow_id, page_id, parent_node_id, node_kind, node_label, node_role, trigger_label,
          target_flow_id, lane_id, lane_label, pos_x, pos_y, is_terminal, sort_order, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, ?, 'reused', '', NULL, ?, ?, ?, ?, 0, ?, ?, ?)`
    );
    for (const item of preparedCreates) {
      insertNodeStmt.run(
        item.id,
        flowId,
        item.nodeKind,
        item.nodeLabel,
        item.laneId,
        item.laneLabel,
        item.posX,
        item.posY,
        nextSort++,
        ts,
        ts
      );
    }
  }

  if (input.resetPositions === true) {
    db.prepare('UPDATE requirement_flow_nodes SET pos_x = NULL, pos_y = NULL, updated_at = ? WHERE flow_id = ?').run(
      ts,
      flowId
    );
  }

  if (input.nodes && input.nodes.length > 0) {
    for (const item of input.nodes) {
      const resolvedId = resolveNodeId(item.id);
      const sets: string[] = ['updated_at = ?'];
      const params: Array<string | number | null> = [ts];
      if (item.nodeLabel !== undefined) {
        sets.push('node_label = ?');
        params.push(String(item.nodeLabel).trim());
      }
      if (item.laneId !== undefined) {
        sets.push('lane_id = ?');
        params.push(item.laneId === null ? null : String(item.laneId).trim() || null);
      }
      if (item.laneLabel !== undefined) {
        sets.push('lane_label = ?');
        params.push(item.laneLabel === null ? null : String(item.laneLabel).trim() || null);
      }
      if (item.posX !== undefined) {
        sets.push('pos_x = ?');
        params.push(item.posX === null ? null : Number(item.posX));
      }
      if (item.posY !== undefined) {
        sets.push('pos_y = ?');
        params.push(item.posY === null ? null : Number(item.posY));
      }
      if (item.isTerminal !== undefined) {
        sets.push('is_terminal = ?');
        params.push(item.isTerminal ? 1 : 0);
      }
      params.push(resolvedId, flowId);
      db.prepare(`UPDATE requirement_flow_nodes SET ${sets.join(', ')} WHERE id = ? AND flow_id = ?`).run(...params);
    }
  }

  if (input.edges !== undefined) {
    db.prepare('DELETE FROM requirement_flow_edges WHERE flow_id = ?').run(flowId);
    const insertEdge = db.prepare(
      `INSERT INTO requirement_flow_edges
         (id, flow_id, source_node_id, target_node_id, edge_type, condition_label, trigger_label, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    resolvedEdges.forEach((edge, idx) => {
      insertEdge.run(
        createId('fle'),
        flowId,
        edge.sourceNodeId,
        edge.targetNodeId,
        edge.edgeType,
        edge.conditionLabel,
        edge.triggerLabel,
        idx,
        ts,
        ts
      );
    });
  }
}
