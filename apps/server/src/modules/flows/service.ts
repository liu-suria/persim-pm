import type { DatabaseSync } from 'node:sqlite';
import { createId, nowIso } from '../../utils/ids.js';

import type { FlowNodeRole, FlowVersionRef, FlowNodeView, ProjectFlowBindingSummary, ProjectFlowView, RequirementFlowView } from '@persim/shared';
export type { FlowNodeRole, FlowVersionRef, FlowNodeView, ProjectFlowBindingSummary, ProjectFlowView, RequirementFlowView };

export interface FlowNodeInput {
  id?: string;
  pageId: string;
  nodeRole?: FlowNodeRole;
  triggerLabel?: string;
  targetFlowId?: string | null;
  sortOrder?: number;
  branches?: Array<{
    id?: string;
    pageId: string;
    nodeRole?: FlowNodeRole;
    triggerLabel?: string;
    targetFlowId?: string | null;
    sortOrder?: number;
  }>;
}

function normalizeNodeRole(value: unknown): FlowNodeRole {
  if (value === 'new' || value === 'modified' || value === 'reused') return value;
  return 'reused';
}

export function listProjectFlows(
  db: DatabaseSync,
  projectId: string,
  options?: {
    requirementId?: string;
    endpointId?: string;
    allowedRequirementIds?: ReadonlySet<string> | null;
  }
): RequirementFlowView[] {
  const where: string[] = ['f.project_id = ?', 'r.deleted_at IS NULL'];
  const params: Array<string> = [projectId];
  if (options?.requirementId) {
    where.push('f.requirement_id = ?');
    params.push(options.requirementId);
  }
  if (options?.endpointId) {
    where.push('f.endpoint_id = ?');
    params.push(options.endpointId);
  }

  const flowRows = db
    .prepare(
      `SELECT f.id, f.project_id, f.requirement_id, f.project_flow_id, f.endpoint_id,
              COALESCE(NULLIF(f.title, ''), pf.title, '') AS title,
              COALESCE(NULLIF(f.description, ''), pf.description, '') AS description,
              COALESCE(f.review_status, 'ready') AS review_status,
              f.sort_order, f.created_at, f.updated_at,
              r.code AS req_code, r.title AS req_title,
              COALESCE(pf.code, '') AS project_flow_code,
              COALESCE(pf.title, '') AS project_flow_title,
              COALESCE(e.name, '') AS endpoint_name
       FROM requirement_flows f
       JOIN requirements r ON r.id = f.requirement_id AND r.project_id = f.project_id
       LEFT JOIN project_flows pf ON pf.id = f.project_flow_id AND pf.project_id = f.project_id
       LEFT JOIN endpoints e ON e.id = f.endpoint_id AND e.project_id = f.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY f.sort_order ASC, f.created_at ASC`
    )
    .all(...params) as Array<{
    id: string;
    project_id: string;
    requirement_id: string;
    project_flow_id: string | null;
    endpoint_id: string | null;
    title: string;
    description: string;
    review_status: string;
    sort_order: number;
    created_at: string;
    updated_at: string;
    req_code: string;
    req_title: string;
    project_flow_code: string;
    project_flow_title: string;
    endpoint_name: string;
  }>;

  const versionMetaByFlowId = flowVersionIndex(db, projectId);

  const visibleFlows = options?.allowedRequirementIds
    ? flowRows.filter(f => options.allowedRequirementIds!.has(f.requirement_id))
    : flowRows;

  if (visibleFlows.length === 0) return [];

  const flowIds = visibleFlows.map(f => f.id);
  const placeholders = flowIds.map(() => '?').join(',');
  const nodeRows = db
    .prepare(
      `SELECT n.id, n.flow_id, n.page_id, n.parent_node_id, n.node_role, n.trigger_label, n.target_flow_id, n.sort_order,
              p.code AS page_code, COALESCE(p.base_code, '') AS base_code,
              COALESCE(p.version_num, 1) AS version_num, p.title AS page_title,
              p.requirement_id AS page_req_id, p.endpoint_id AS page_endpoint_id,
              COALESCE(p.canonical_key, '') AS canonical_key, p.entry_file,
              pr.code AS page_req_code, pr.title AS page_req_title
       FROM requirement_flow_nodes n
       JOIN pages p ON p.id = n.page_id AND p.deleted_at IS NULL
       JOIN requirements pr ON pr.id = p.requirement_id AND pr.deleted_at IS NULL AND pr.project_id = p.project_id
       WHERE p.project_id = ? AND n.flow_id IN (${placeholders})
       ORDER BY n.sort_order ASC, n.created_at ASC`
    )
    .all(projectId, ...flowIds) as Array<{
    id: string;
    flow_id: string;
    page_id: string;
    parent_node_id: string | null;
    node_role: FlowNodeRole;
    trigger_label: string;
    target_flow_id: string | null;
    sort_order: number;
    page_code: string;
    base_code: string;
    version_num: number;
    page_title: string;
    page_req_id: string;
    page_endpoint_id: string | null;
    canonical_key: string;
    entry_file: string;
    page_req_code: string;
    page_req_title: string;
  }>;

  // Build version chains grouped by canonical_key (falling back to base_code when canonical_key is empty).
  const canonicalKeys = new Set<string>();
  const baseCodes = new Set<string>();
  for (const n of nodeRows) {
    if (n.canonical_key) canonicalKeys.add(n.canonical_key);
    else if (n.base_code) baseCodes.add(n.base_code.toUpperCase());
  }

  const chainByKey = new Map<string, FlowVersionRef[]>();
  if (canonicalKeys.size > 0 || baseCodes.size > 0) {
    const allProjectPages = db
      .prepare(
        `SELECT p.id, p.code, COALESCE(p.base_code, '') AS base_code, COALESCE(p.version_num, 1) AS version_num,
                p.title, p.requirement_id, COALESCE(p.canonical_key, '') AS canonical_key, p.updated_at,
                r.code AS req_code, r.title AS req_title
         FROM pages p
         JOIN requirements r ON r.id = p.requirement_id AND r.project_id = p.project_id AND r.deleted_at IS NULL
         WHERE p.project_id = ? AND p.deleted_at IS NULL
         ORDER BY COALESCE(p.version_num, 1) ASC, p.created_at ASC`
      )
      .all(projectId) as Array<{
      id: string;
      code: string;
      base_code: string;
      version_num: number;
      title: string;
      requirement_id: string;
      canonical_key: string;
      updated_at: string;
      req_code: string;
      req_title: string;
    }>;

    for (const p of allProjectPages) {
      if (options?.allowedRequirementIds && !options.allowedRequirementIds.has(p.requirement_id)) continue;
      const key = p.canonical_key
        ? `ck:${p.canonical_key}`
        : p.base_code
          ? `bc:${p.base_code.toUpperCase()}`
          : '';
      if (!key) continue;
      if (p.canonical_key && !canonicalKeys.has(p.canonical_key)) continue;
      if (!p.canonical_key && !baseCodes.has(p.base_code.toUpperCase())) continue;
      const list = chainByKey.get(key) ?? [];
      list.push({
        pageId: p.id,
        code: p.code,
        versionNum: Number(p.version_num || 1),
        title: p.title,
        requirementId: p.requirement_id,
        requirementCode: p.req_code,
        requirementTitle: p.req_title,
        updatedAt: p.updated_at
      });
      chainByKey.set(key, list);
    }
  }

  const nodesByFlow = new Map<string, FlowNodeView[]>();
  const branchesByParent = new Map<string, FlowNodeView[]>();

  for (const row of nodeRows) {
    if (options?.allowedRequirementIds && !options.allowedRequirementIds.has(row.page_req_id)) continue;
    const key = row.canonical_key
      ? `ck:${row.canonical_key}`
      : row.base_code
        ? `bc:${row.base_code.toUpperCase()}`
        : '';
    const rawChain = (key ? chainByKey.get(key) : undefined) ?? [
      {
        pageId: row.page_id,
        code: row.page_code,
        versionNum: Number(row.version_num || 1),
        title: row.page_title,
        requirementId: row.page_req_id,
        requirementCode: row.page_req_code,
        requirementTitle: row.page_req_title,
        updatedAt: ''
      }
    ];
    const currentIdx = rawChain.findIndex(v => v.pageId === row.page_id);
    const highest = rawChain.length > 0 ? rawChain[rawChain.length - 1] : null;
    const latestVersion =
      highest && highest.pageId !== row.page_id && highest.versionNum >= Number(row.version_num || 1)
        ? highest
        : null;
    const previousVersion = currentIdx > 0 ? rawChain[currentIdx - 1] : null;

    const view: FlowNodeView = {
      id: row.id,
      flowId: row.flow_id,
      pageId: row.page_id,
      parentNodeId: row.parent_node_id,
      nodeRole: normalizeNodeRole(row.node_role),
      triggerLabel: row.trigger_label,
      targetFlowId: row.target_flow_id ?? null,
      sortOrder: Number(row.sort_order || 0),
      page: {
        id: row.page_id,
        code: row.page_code,
        baseCode: row.base_code,
        versionNum: Number(row.version_num || 1),
        title: row.page_title,
        requirementId: row.page_req_id,
        requirementCode: row.page_req_code,
        requirementTitle: row.page_req_title,
        endpointId: row.page_endpoint_id,
        canonicalKey: row.canonical_key,
        entryFile: row.entry_file
      },
      versionChain: rawChain,
      latestVersion,
      previousVersion,
      branches: []
    };

    if (row.parent_node_id) {
      const list = branchesByParent.get(row.parent_node_id) ?? [];
      list.push(view);
      branchesByParent.set(row.parent_node_id, list);
    } else {
      const list = nodesByFlow.get(row.flow_id) ?? [];
      list.push(view);
      nodesByFlow.set(row.flow_id, list);
    }
  }

  for (const list of nodesByFlow.values()) {
    for (const node of list) {
      node.branches = branchesByParent.get(node.id) ?? [];
    }
  }

  const visibleCountByProjectFlow = new Map<string, number>();
  for (const f of visibleFlows) {
    if (f.project_flow_id) visibleCountByProjectFlow.set(f.project_flow_id, (visibleCountByProjectFlow.get(f.project_flow_id) ?? 0) + 1);
  }

  return visibleFlows.map(f => {
    const vMeta = versionMetaByFlowId.get(f.id);
    return {
      id: f.id,
      projectId: f.project_id,
      requirementId: f.requirement_id,
      requirementCode: f.req_code,
      requirementTitle: f.req_title,
      projectFlowId: f.project_flow_id ?? null,
      projectFlowCode: f.project_flow_code ?? '',
      projectFlowTitle: f.project_flow_title || f.title,
      flowVersionNum: vMeta?.num ?? 1,
      flowVersionCode: vMeta?.code ?? (f.project_flow_code ? `${f.project_flow_code}-v1` : ''),
      flowVersionCount: f.project_flow_id ? visibleCountByProjectFlow.get(f.project_flow_id) ?? 1 : 1,
      endpointId: f.endpoint_id,
      endpointName: f.endpoint_name,
      title: f.title,
      description: f.description,
      reviewStatus: f.review_status || 'ready',
      sortOrder: Number(f.sort_order || 0),
      createdAt: f.created_at,
      updatedAt: f.updated_at,
      nodes: nodesByFlow.get(f.id) ?? []
    };
  });
}

export function listProjectFlowBlueprints(
  db: DatabaseSync,
  projectId: string,
  options?: {
    endpointId?: string;
    allowedRequirementIds?: ReadonlySet<string> | null;
  }
): ProjectFlowView[] {
  const where: string[] = ['pf.project_id = ?'];
  const params: string[] = [projectId];
  if (options?.endpointId) {
    where.push('pf.endpoint_id = ?');
    params.push(options.endpointId);
  }
  const rows = db
    .prepare(
      `SELECT pf.id, pf.project_id, pf.endpoint_id, pf.code, pf.title, pf.description,
              pf.sort_order, pf.created_at, pf.updated_at,
              COALESCE(e.name, '') AS endpoint_name
       FROM project_flows pf
       LEFT JOIN endpoints e ON e.id = pf.endpoint_id AND e.project_id = pf.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY pf.sort_order ASC, pf.created_at ASC`
    )
    .all(...params) as Array<{
    id: string;
    project_id: string;
    endpoint_id: string | null;
    code: string;
    title: string;
    description: string;
    review_status: string;
    sort_order: number;
    created_at: string;
    updated_at: string;
    endpoint_name: string;
  }>;

  if (rows.length === 0) return [];

  const bindingRows = db
    .prepare(
      `SELECT rf.id AS req_flow_id, rf.project_flow_id, rf.requirement_id, rf.updated_at,
              r.code AS req_code, r.title AS req_title,
              (SELECT COUNT(*) FROM requirement_flow_nodes n WHERE n.flow_id = rf.id) AS node_count
       FROM requirement_flows rf
       JOIN requirements r ON r.id = rf.requirement_id AND r.project_id = rf.project_id AND r.deleted_at IS NULL
       WHERE rf.project_id = ? AND rf.project_flow_id IS NOT NULL
       ORDER BY r.code ASC, rf.created_at ASC`
    )
    .all(projectId) as Array<{
    req_flow_id: string;
    project_flow_id: string;
    requirement_id: string;
    updated_at: string;
    req_code: string;
    req_title: string;
    node_count: number;
  }>;

  const scopedCounts = options?.allowedRequirementIds
    ? new Map(listProjectFlows(db, projectId, options).map(f =>
        [f.id, f.nodes.reduce((count, node) => count + 1 + node.branches.length, 0)]))
    : null;
  const bindingsByPf = new Map<string, ProjectFlowBindingSummary[]>();
  for (const b of bindingRows) {
    if (options?.allowedRequirementIds && !options.allowedRequirementIds.has(b.requirement_id)) {
      continue;
    }
    const list = bindingsByPf.get(b.project_flow_id) ?? [];
    list.push({
      requirementFlowId: b.req_flow_id,
      requirementId: b.requirement_id,
      requirementCode: b.req_code,
      requirementTitle: b.req_title,
      nodeCount: scopedCounts?.get(b.req_flow_id) ?? Number(b.node_count || 0),
      updatedAt: b.updated_at
    });
    bindingsByPf.set(b.project_flow_id, list);
  }

  return rows.filter(r => !options?.allowedRequirementIds || bindingsByPf.has(r.id)).map(r => ({
    id: r.id,
    projectId: r.project_id,
    endpointId: r.endpoint_id,
    endpointName: r.endpoint_name,
    code: r.code,
    title: r.title,
    description: r.description,
    sortOrder: Number(r.sort_order || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    bindings: bindingsByPf.get(r.id) ?? []
  }));
}

function invalidBoardInput(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400 });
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
    throw Object.assign(new Error('端不存在或不属于本项目'), { statusCode: 400 });
}

export function nextBoardRevision(current: string, expected: unknown, required = false) {
  if (required && expected === undefined)
    throw Object.assign(new Error('请先读取画板，再携带 expectedUpdatedAt 提交结构变更'), { statusCode: 428 });
  if (expected !== undefined && expected !== current)
    throw Object.assign(new Error('画板已更新，请重新读取后再保存'), { statusCode: 409 });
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
  const existingNode = db.prepare('SELECT flow_id FROM requirement_flow_nodes WHERE id=?');
  const validateId = (node: FlowNodeInput) => {
    const id = node.id?.trim();
    if (!id) return;
    const owner = existingNode.get(id);
    if (seen.has(id) || (owner && owner.flow_id !== flowId))
      throw Object.assign(new Error('节点标识重复或已被其他画板占用'), {statusCode:400});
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
      throw Object.assign(new Error('流程不能跳转到自身'), { statusCode: 400 });
    }
    const target = flowExistsStmt.get(id, projectId) as { id: string } | undefined;
    if (!target) {
      throw Object.assign(new Error(`目标流程不存在或不属于当前项目：${id}`), { statusCode: 400 });
    }
    return target.id;
  };
  const insertStmt = db.prepare(
    `INSERT INTO requirement_flow_nodes
       (id, flow_id, page_id, parent_node_id, node_role, trigger_label, target_flow_id, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  db.prepare('DELETE FROM requirement_flow_nodes WHERE flow_id = ?').run(flowId);

  nodes.forEach((node, idx) => {
    const page = pageExistsStmt.get(node.pageId, projectId) as { id: string } | undefined;
    if (!page) {
      throw Object.assign(new Error(`页面不存在或不属于当前项目：${node.pageId}`), { statusCode: 400 });
    }
    const mainId = node.id && node.id.trim() ? node.id.trim() : createId('fln');
    insertStmt.run(
      mainId,
      flowId,
      node.pageId,
      null,
      normalizeNodeRole(node.nodeRole),
      String(node.triggerLabel ?? '').trim(),
      resolveTargetFlowId(node.targetFlowId),
      Number.isFinite(node.sortOrder) ? Number(node.sortOrder) : idx,
      ts,
      ts
    );

    const branches = Array.isArray(node.branches) ? node.branches : [];
    branches.forEach((branch, bIdx) => {
      const branchPage = pageExistsStmt.get(branch.pageId, projectId) as { id: string } | undefined;
      if (!branchPage) {
        throw Object.assign(new Error(`分支页面不存在或不属于当前项目：${branch.pageId}`), {
          statusCode: 400
        });
      }
      const branchId = branch.id && branch.id.trim() ? branch.id.trim() : createId('fln');
      insertStmt.run(
        branchId,
        flowId,
        branch.pageId,
        mainId,
        normalizeNodeRole(branch.nodeRole),
        String(branch.triggerLabel ?? '').trim(),
        resolveTargetFlowId(branch.targetFlowId),
        Number.isFinite(branch.sortOrder) ? Number(branch.sortOrder) : bIdx,
        ts,
        ts
      );
    });
  });
}

/**
 * Checks whether a page is referenced by any active requirement's flow board outside
 * the page's own requirement (used to guard against accidental deletion).
 */
export function findExternalFlowReferences(
  db: DatabaseSync,
  pageId: string,
  ownerRequirementId: string
): Array<{ flowId: string; flowTitle: string; requirementId: string; requirementCode: string }> {
  return db
    .prepare(
      `SELECT f.id AS flowId, f.title AS flowTitle, r.id AS requirementId, r.code AS requirementCode
       FROM requirement_flow_nodes n
       JOIN requirement_flows f ON f.id = n.flow_id
       JOIN requirements r ON r.id = f.requirement_id AND r.deleted_at IS NULL
       WHERE n.page_id = ? AND f.requirement_id != ?`
    )
    .all(pageId, ownerRequirementId) as Array<{
    flowId: string;
    flowTitle: string;
    requirementId: string;
    requirementCode: string;
  }>;
}

export interface FlowVersionMeta {
  projectFlowId: string;
  requirementId: string;
  /** 1-based position in the project flow's version chain. */
  num: number;
  /** e.g. F-C-01-v2; `v2` when the project flow has no code. */
  code: string;
  /** False when the owning requirement is in the trash; its number is kept so later versions do not shift. */
  live: boolean;
}

/**
 * The one definition of a main-flow version: each requirement that binds a project flow adds the
 * next version, ordered by requirement code (GM-007 before GM-023), which never changes. Display
 * order (sort_order) and edit time do not affect numbers, and a requirement moved to the trash
 * keeps its number so later versions do not shift.
 */
export function flowVersionIndex(db: DatabaseSync, projectId: string): Map<string, FlowVersionMeta> {
  const rows = db
    .prepare(
      `SELECT f.id, f.project_flow_id, f.requirement_id, f.created_at, r.code AS req_code, r.deleted_at AS req_deleted,
              COALESCE(pf.code, '') AS pf_code
       FROM requirement_flows f
       JOIN requirements r ON r.id = f.requirement_id AND r.project_id = f.project_id
       LEFT JOIN project_flows pf ON pf.id = f.project_flow_id AND pf.project_id = f.project_id
       WHERE f.project_id = ? AND f.project_flow_id IS NOT NULL`
    )
    .all(projectId) as Array<{ id: string; project_flow_id: string; requirement_id: string; created_at: string; req_code: string; req_deleted: string | null; pf_code: string }>;
  rows.sort((a, b) =>
    a.req_code.localeCompare(b.req_code, 'en', { numeric: true }) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)
  );
  const next = new Map<string, number>();
  const index = new Map<string, FlowVersionMeta>();
  for (const row of rows) {
    const num = (next.get(row.project_flow_id) ?? 0) + 1;
    next.set(row.project_flow_id, num);
    index.set(row.id, {
      projectFlowId: row.project_flow_id,
      requirementId: row.requirement_id,
      num,
      code: row.pf_code ? `${row.pf_code}-v${num}` : `v${num}`,
      live: !row.req_deleted
    });
  }
  return index;
}

/** The newest live version of a project flow, optionally ignoring one requirement's own version. */
export function latestFlowVersionId(db: DatabaseSync, projectId: string, projectFlowId: string, exceptRequirementId?: string): string | null {
  let latest: { id: string; num: number } | null = null;
  for (const [id, meta] of flowVersionIndex(db, projectId)) {
    if (meta.projectFlowId !== projectFlowId || !meta.live || meta.requirementId === exceptRequirementId) continue;
    if (!latest || meta.num > latest.num) latest = { id, num: meta.num };
  }
  return latest?.id ?? null;
}
