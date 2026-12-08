import type { DatabaseSync } from 'node:sqlite';
import { normalizeEdgeType, normalizeLayoutDirection, normalizeNodeKind, normalizeNodeRole } from './flow-normalize.js';

import type {
  FlowEdgeType,
  FlowLayoutDirection,
  FlowNodeKind,
  FlowNodeRole,
  FlowVersionRef,
  FlowNodeView,
  ProjectFlowBindingSummary,
  ProjectFlowView,
  RequirementFlowEdge,
  RequirementFlowView
} from '@persim/shared';
export type {
  FlowEdgeType,
  FlowLayoutDirection,
  FlowNodeKind,
  FlowNodeRole,
  FlowVersionRef,
  FlowNodeView,
  ProjectFlowBindingSummary,
  ProjectFlowView,
  RequirementFlowEdge,
  RequirementFlowView
};

function extractSpecBullets(specMd: string): string[] {
  if (!specMd || !specMd.trim()) return [];
  const bullets: string[] = [];
  for (const rawLine of specMd.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('```') || line.startsWith('---') || line.startsWith('|')) {
      continue;
    }
    const cleaned = line
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .trim();
    if (cleaned.length < 3) continue;
    bullets.push(cleaned.length > 72 ? cleaned.slice(0, 71) + '…' : cleaned);
    if (bullets.length >= 4) break;
  }
  return bullets;
}

function countFlowNodes(nodes: FlowNodeView[]): number {
  let total = 0;
  for (const node of nodes) {
    total += 1 + countFlowNodes(node.branches);
  }
  return total;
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
              COALESCE(f.layout_direction, 'horizontal') AS layout_direction,
              f.sort_order, f.created_at, f.updated_at,
              r.code AS req_code, r.title AS req_title,
              COALESCE(pf.code, '') AS project_flow_code,
              COALESCE(pf.title, '') AS project_flow_title,
              COALESCE(pf.status, 'active') AS project_flow_status,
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
    status: string;
    review_status: string;
    layout_direction: string;
    sort_order: number;
    created_at: string;
    updated_at: string;
    req_code: string;
    req_title: string;
    project_flow_code: string;
    project_flow_title: string;
    project_flow_status: string;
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
      `SELECT n.id, n.flow_id, n.page_id, n.parent_node_id,
              COALESCE(n.node_kind, 'page') AS node_kind,
              COALESCE(n.node_label, '') AS node_label,
              n.node_role, n.trigger_label, n.target_flow_id, COALESCE(n.view_key, '') AS view_key,
              n.lane_id, n.lane_label, n.pos_x, n.pos_y, COALESCE(n.is_terminal, 0) AS is_terminal,
              n.sort_order,
              p.id AS joined_page_id,
              p.code AS page_code, COALESCE(p.base_code, '') AS base_code,
              COALESCE(p.version_num, 1) AS version_num, p.title AS page_title,
              p.requirement_id AS page_req_id, p.endpoint_id AS page_endpoint_id,
              COALESCE(p.canonical_key, '') AS canonical_key, p.entry_file,
              COALESCE(p.change_note, '') AS page_change_note,
              COALESCE(p.spec_md, '') AS page_spec_md,
              pr.id AS joined_req_id,
              pr.code AS page_req_code, pr.title AS page_req_title
       FROM requirement_flow_nodes n
       LEFT JOIN pages p ON p.id = n.page_id AND p.deleted_at IS NULL AND p.project_id = ?
       LEFT JOIN requirements pr ON pr.id = p.requirement_id AND pr.deleted_at IS NULL AND pr.project_id = p.project_id
       WHERE n.flow_id IN (${placeholders})
         AND (n.page_id IS NULL OR (p.id IS NOT NULL AND pr.id IS NOT NULL))
       ORDER BY n.sort_order ASC, n.created_at ASC`
    )
    .all(projectId, ...flowIds) as Array<{
    id: string;
    flow_id: string;
    page_id: string | null;
    parent_node_id: string | null;
    node_kind: string;
    view_key: string;
    node_label: string;
    node_role: FlowNodeRole;
    trigger_label: string;
    target_flow_id: string | null;
    lane_id: string | null;
    lane_label: string | null;
    pos_x: number | null;
    pos_y: number | null;
    is_terminal: number;
    sort_order: number;
    joined_page_id: string | null;
    page_code: string | null;
    base_code: string;
    version_num: number;
    page_title: string | null;
    page_req_id: string | null;
    page_endpoint_id: string | null;
    canonical_key: string;
    entry_file: string | null;
    page_change_note: string;
    page_spec_md: string;
    joined_req_id: string | null;
    page_req_code: string | null;
    page_req_title: string | null;
  }>;

  const edgeRows = db
    .prepare(
      `SELECT id, flow_id, source_node_id, target_node_id, edge_type, condition_label, trigger_label, sort_order
       FROM requirement_flow_edges
       WHERE flow_id IN (${placeholders})
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(...flowIds) as Array<{
    id: string;
    flow_id: string;
    source_node_id: string;
    target_node_id: string;
    edge_type: string;
    condition_label: string;
    trigger_label: string;
    sort_order: number;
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
  const allNodesByFlow = new Map<string, FlowNodeView[]>();
  const nodeIdsByFlow = new Map<string, Set<string>>();
  const branchesByParent = new Map<string, FlowNodeView[]>();

  for (const row of nodeRows) {
    const nodeKind = normalizeNodeKind(row.node_kind);
    const hasPage = Boolean(row.page_id && row.joined_page_id && row.page_req_id);
    if (hasPage && options?.allowedRequirementIds && !options.allowedRequirementIds.has(row.page_req_id!)) {
      continue;
    }

    let rawChain: FlowVersionRef[] = [];
    let latestVersion: FlowVersionRef | null = null;
    let previousVersion: FlowVersionRef | null = null;
    let pageObj: FlowNodeView['page'] = null;

    if (hasPage && row.page_id && row.page_req_id) {
      const key = row.canonical_key
        ? `ck:${row.canonical_key}`
        : row.base_code
          ? `bc:${row.base_code.toUpperCase()}`
          : '';
      rawChain = (key ? chainByKey.get(key) : undefined) ?? [
        {
          pageId: row.page_id,
          code: row.page_code ?? '',
          versionNum: Number(row.version_num || 1),
          title: row.page_title ?? '',
          requirementId: row.page_req_id,
          requirementCode: row.page_req_code ?? '',
          requirementTitle: row.page_req_title ?? '',
          updatedAt: ''
        }
      ];
      const currentIdx = rawChain.findIndex(v => v.pageId === row.page_id);
      const highest = rawChain.length > 0 ? rawChain[rawChain.length - 1] : null;
      latestVersion =
        highest && highest.pageId !== row.page_id && highest.versionNum >= Number(row.version_num || 1)
          ? highest
          : null;
      previousVersion = currentIdx > 0 ? rawChain[currentIdx - 1] : null;
      const specBullets = extractSpecBullets(row.page_spec_md);

      pageObj = {
        id: row.page_id,
        code: row.page_code ?? '',
        baseCode: row.base_code,
        versionNum: Number(row.version_num || 1),
        title: row.page_title ?? '',
        requirementId: row.page_req_id,
        requirementCode: row.page_req_code ?? '',
        requirementTitle: row.page_req_title ?? '',
        endpointId: row.page_endpoint_id,
        canonicalKey: row.canonical_key,
        entryFile: row.entry_file ?? 'index.html',
        ...(row.page_change_note ? { changeNote: row.page_change_note } : {}),
        ...(specBullets.length > 0 ? { specBullets } : {})
      };
    }

    const view: FlowNodeView = {
      id: row.id,
      flowId: row.flow_id,
      pageId: hasPage ? row.page_id : null,
      parentNodeId: row.parent_node_id,
      nodeKind,
      nodeLabel: row.node_label ?? '',
      viewKey: row.view_key || null,
      nodeRole: normalizeNodeRole(row.node_role),
      triggerLabel: row.trigger_label,
      targetFlowId: row.target_flow_id ?? null,
      sortOrder: Number(row.sort_order || 0),
      laneId: row.lane_id ?? null,
      laneLabel: row.lane_label ?? null,
      posX: row.pos_x != null && Number.isFinite(Number(row.pos_x)) ? Number(row.pos_x) : null,
      posY: row.pos_y != null && Number.isFinite(Number(row.pos_y)) ? Number(row.pos_y) : null,
      isTerminal: Boolean(row.is_terminal),
      page: pageObj,
      versionChain: rawChain,
      latestVersion,
      previousVersion,
      branches: []
    };

    const flowAll = allNodesByFlow.get(row.flow_id) ?? [];
    flowAll.push(view);
    allNodesByFlow.set(row.flow_id, flowAll);
    const idSet = nodeIdsByFlow.get(row.flow_id) ?? new Set<string>();
    idSet.add(view.id);
    nodeIdsByFlow.set(row.flow_id, idSet);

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

  // Recursively attach branches across arbitrary parent_node_id depth (e.g. M-007 -> M-012 -> M-015)
  const attachBranches = (node: FlowNodeView, ancestors: Set<string>) => {
    const children = (branchesByParent.get(node.id) ?? []).filter(c => !ancestors.has(c.id));
    node.branches = children;
    for (const child of children) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(child.id);
      attachBranches(child, nextAncestors);
    }
  };
  for (const list of nodesByFlow.values()) {
    for (const node of list) {
      attachBranches(node, new Set([node.id]));
    }
  }

  // Group stored edges by flow
  const storedEdgesByFlow = new Map<string, RequirementFlowEdge[]>();
  for (const er of edgeRows) {
    const visibleNodeIds = nodeIdsByFlow.get(er.flow_id);
    if (!visibleNodeIds || !visibleNodeIds.has(er.source_node_id) || !visibleNodeIds.has(er.target_node_id)) {
      continue;
    }
    const list = storedEdgesByFlow.get(er.flow_id) ?? [];
    list.push({
      id: er.id,
      flowId: er.flow_id,
      sourceNodeId: er.source_node_id,
      targetNodeId: er.target_node_id,
      edgeType: normalizeEdgeType(er.edge_type),
      conditionLabel: er.condition_label ?? '',
      triggerLabel: er.trigger_label ?? '',
      sortOrder: Number(er.sort_order || 0)
    });
    storedEdgesByFlow.set(er.flow_id, list);
  }

  const synthesizeEdges = (flowId: string, roots: FlowNodeView[], allFlowNodes: FlowNodeView[]): RequirementFlowEdge[] => {
    const edges: RequirementFlowEdge[] = [];
    const validIds = new Set(allFlowNodes.map(n => n.id));
    let sort = 0;
    for (let i = 0; i < roots.length - 1; i++) {
      const src = roots[i];
      const dst = roots[i + 1];
      edges.push({
        id: `virt:main:${src.id}:${dst.id}`,
        flowId,
        sourceNodeId: src.id,
        targetNodeId: dst.id,
        edgeType: 'main',
        conditionLabel: '',
        triggerLabel: dst.triggerLabel || '',
        sortOrder: sort++
      });
    }
    for (const node of allFlowNodes) {
      if (node.parentNodeId && validIds.has(node.parentNodeId)) {
        edges.push({
          id: `virt:branch:${node.parentNodeId}:${node.id}`,
          flowId,
          sourceNodeId: node.parentNodeId,
          targetNodeId: node.id,
          edgeType: 'branch',
          conditionLabel: '',
          triggerLabel: node.triggerLabel || '',
          sortOrder: sort++
        });
      }
    }
    return edges;
  };

  const visibleCountByProjectFlow = new Map<string, number>();
  for (const f of visibleFlows) {
    if (f.project_flow_id) visibleCountByProjectFlow.set(f.project_flow_id, (visibleCountByProjectFlow.get(f.project_flow_id) ?? 0) + 1);
  }

  return visibleFlows.map(f => {
    const vMeta = versionMetaByFlowId.get(f.id);
    const roots = nodesByFlow.get(f.id) ?? [];
    const allFlowNodes = allNodesByFlow.get(f.id) ?? [];
    const stored = storedEdgesByFlow.get(f.id);
    const edges = stored && stored.length > 0 ? stored : synthesizeEdges(f.id, roots, allFlowNodes);
    return {
      id: f.id,
      projectId: f.project_id,
      requirementId: f.requirement_id,
      requirementCode: f.req_code,
      requirementTitle: f.req_title,
      projectFlowId: f.project_flow_id ?? null,
      projectFlowCode: f.project_flow_code ?? '',
      projectFlowTitle: f.project_flow_title || f.title,
      projectFlowStatus: f.project_flow_status === 'archived' ? 'archived' : 'active',
      flowVersionNum: vMeta?.num ?? 1,
      flowVersionCode: vMeta?.code ?? (f.project_flow_code ? `${f.project_flow_code}-v1` : ''),
      flowVersionCount: f.project_flow_id ? visibleCountByProjectFlow.get(f.project_flow_id) ?? 1 : 1,
      endpointId: f.endpoint_id,
      endpointName: f.endpoint_name,
      title: f.title,
      description: f.description,
      reviewStatus: f.review_status || 'ready',
      layoutDirection: normalizeLayoutDirection(f.layout_direction),
      edges,
      sortOrder: Number(f.sort_order || 0),
      createdAt: f.created_at,
      updatedAt: f.updated_at,
      nodes: roots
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
              COALESCE(pf.status, 'active') AS status,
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
    status: string;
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
    ? new Map(listProjectFlows(db, projectId, options).map(f => [f.id, countFlowNodes(f.nodes)]))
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
    status: r.status === 'archived' ? 'archived' : 'active',
    sortOrder: Number(r.sort_order || 0),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    bindings: bindingsByPf.get(r.id) ?? []
  }));
}

export interface FlowVersionMeta {
  projectFlowId: string;
  requirementId: string;
  /** Permanent version number within the project flow (gaps remain after a hard delete). */
  num: number;
  /** e.g. F-C-01-v2; `v2` when the project flow has no code. */
  code: string;
  /** False when the owning requirement is in the trash; its number is kept so later versions do not shift. */
  live: boolean;
}

/**
 * The one definition of a main-flow version: each requirement flow that joins a project flow gets
 * the next number when it is created and keeps it for good (db/flow-version-numbers.ts). Display
 * order, edits, trash round trips, binding an older requirement and hard deletes never renumber.
 */
export function flowVersionIndex(db: DatabaseSync, projectId: string): Map<string, FlowVersionMeta> {
  const rows = db
    .prepare(
      `SELECT f.id, f.project_flow_id, f.requirement_id, f.version_no, r.deleted_at AS req_deleted,
              COALESCE(pf.code, '') AS pf_code
       FROM requirement_flows f
       JOIN requirements r ON r.id = f.requirement_id AND r.project_id = f.project_id
       LEFT JOIN project_flows pf ON pf.id = f.project_flow_id AND pf.project_id = f.project_id
       WHERE f.project_id = ? AND f.project_flow_id IS NOT NULL`
    )
    .all(projectId) as Array<{ id: string; project_flow_id: string; requirement_id: string; version_no: number | null; req_deleted: string | null; pf_code: string }>;
  const index = new Map<string, FlowVersionMeta>();
  for (const row of rows) {
    // version_no is assigned on insert (db/flow-version-numbers.ts) and never changes.
    const num = Number(row.version_no ?? 1);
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
