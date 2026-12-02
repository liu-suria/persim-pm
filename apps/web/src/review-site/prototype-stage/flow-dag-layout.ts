import type {
  FlowEdgeType,
  FlowNodeKind,
  RequirementFlowEdge,
} from '@persim/shared';
import type { ReviewFlowNode, ReviewRequirementFlow } from '../types';
import { flattenFlowNodes } from './flow-links';

export const ENTRY_NODE_SIZE = { width: 160, height: 48 } as const;
export const DECISION_NODE_SIZE = { width: 164, height: 64 } as const;
export const PAGE_NODE_SIZE = { width: 210, height: 56 } as const;

export interface FlowchartNodeLayout {
  node: ReviewFlowNode;
  kind: FlowNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  row: number;
  col: number;
  indexLabel: string;
  isTerminal: boolean;
}

export interface FlowchartLaneBand {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowchartLayoutResult {
  nodes: FlowchartNodeLayout[];
  nodeMap: Map<string, FlowchartNodeLayout>;
  edges: RequirementFlowEdge[];
  lanes: FlowchartLaneBand[];
  canvasWidth: number;
  canvasHeight: number;
}

export interface EdgeGeometry {
  d: string;
  labelX: number;
  labelY: number;
}

export const EDGE_STYLE_META: Record<
  FlowEdgeType,
  {
    label: string;
    stroke: string;
    activeStroke: string;
    dasharray?: string;
    pillBg: string;
    pillBorder: string;
    pillText: string;
    markerId: string;
    activeMarkerId: string;
  }
> = {
  main: {
    label: '主干',
    stroke: '#0ea5e9',
    activeStroke: '#0284c7',
    pillBg: '#ffffff',
    pillBorder: '#bae6fd',
    pillText: '#0369a1',
    markerId: 'flow-arrow-main',
    activeMarkerId: 'flow-arrow-main-active',
  },
  branch: {
    label: '分支',
    stroke: '#0ea5e9',
    activeStroke: '#0284c7',
    pillBg: '#ffffff',
    pillBorder: '#bae6fd',
    pillText: '#0369a1',
    markerId: 'flow-arrow-branch',
    activeMarkerId: 'flow-arrow-branch-active',
  },
  merge: {
    label: '合流',
    stroke: '#0284c7',
    activeStroke: '#0369a1',
    pillBg: '#f0f9ff',
    pillBorder: '#7dd3fc',
    pillText: '#0369a1',
    markerId: 'flow-arrow-merge',
    activeMarkerId: 'flow-arrow-merge-active',
  },
  loop_back: {
    label: '回环',
    stroke: '#6366f1',
    activeStroke: '#4f46e5',
    dasharray: '5 3',
    pillBg: '#eef2ff',
    pillBorder: '#c7d2fe',
    pillText: '#4338ca',
    markerId: 'flow-arrow-loop',
    activeMarkerId: 'flow-arrow-loop-active',
  },
};

export function getFlowNodeKind(node: ReviewFlowNode): FlowNodeKind {
  if (node.nodeKind === 'entry' || node.nodeKind === 'decision') return node.nodeKind;
  if (!node.page) return 'entry';
  return 'page';
}

export function getFlowNodeLabel(node: ReviewFlowNode): string {
  const kind = getFlowNodeKind(node);
  if (kind === 'entry') return node.nodeLabel?.trim() || '流程入口';
  if (kind === 'decision') return node.nodeLabel?.trim() || '条件判断？';
  return node.page?.title || node.nodeLabel?.trim() || '未命名页面';
}

export function getFlowNodeShortRef(node: ReviewFlowNode): string {
  const kind = getFlowNodeKind(node);
  if (kind === 'entry') return `[入口] ${getFlowNodeLabel(node)}`;
  if (kind === 'decision') return `◇ ${getFlowNodeLabel(node)}`;
  return node.page ? `${node.page.code} ${node.page.title}` : getFlowNodeLabel(node);
}

export function getNodeDimensions(kind: FlowNodeKind): { width: number; height: number } {
  if (kind === 'entry') return ENTRY_NODE_SIZE;
  if (kind === 'decision') return DECISION_NODE_SIZE;
  return PAGE_NODE_SIZE;
}

/** Ensure we always have edges even for older snapshots that lacked `flow.edges`. */
export function resolveFlowEdges(
  flow: ReviewRequirementFlow,
  flatNodes: ReviewFlowNode[]
): RequirementFlowEdge[] {
  const validIds = new Set(flatNodes.map(n => n.id));
  if (flow.edges && flow.edges.length > 0) {
    return flow.edges.filter(
      e => validIds.has(e.sourceNodeId) && validIds.has(e.targetNodeId) && e.sourceNodeId !== e.targetNodeId
    );
  }
  const synthesized: RequirementFlowEdge[] = [];
  let sort = 0;
  for (let i = 0; i < flow.nodes.length - 1; i++) {
    const src = flow.nodes[i];
    const dst = flow.nodes[i + 1];
    synthesized.push({
      id: `virt:main:${src.id}:${dst.id}`,
      flowId: flow.id,
      sourceNodeId: src.id,
      targetNodeId: dst.id,
      edgeType: 'main',
      conditionLabel: '',
      triggerLabel: dst.triggerLabel || '',
      sortOrder: sort++,
    });
  }
  for (const node of flatNodes) {
    if (node.parentNodeId && validIds.has(node.parentNodeId) && !node.targetFlowId) {
      synthesized.push({
        id: `virt:branch:${node.parentNodeId}:${node.id}`,
        flowId: flow.id,
        sourceNodeId: node.parentNodeId,
        targetNodeId: node.id,
        edgeType: 'branch',
        conditionLabel: '',
        triggerLabel: node.triggerLabel || '',
        sortOrder: sort++,
      });
    }
  }
  return synthesized;
}

export function isTerminalFlowNode(
  node: ReviewFlowNode,
  edges: RequirementFlowEdge[],
  totalNodeCount: number
): boolean {
  const kind = getFlowNodeKind(node);
  if (kind === 'entry' || kind === 'decision') return false;
  if (node.isTerminal === true) return true;
  if (totalNodeCount <= 1) return true;
  const hasForwardOut = edges.some(
    e =>
      e.sourceNodeId === node.id &&
      (e.edgeType === 'main' || e.edgeType === 'branch' || e.edgeType === 'merge')
  );
  return !hasForwardOut;
}

/** Build readable hierarchical index labels like `1.`, `2.`, `2.1` for page nodes. */
function buildIndexLabels(roots: ReviewFlowNode[]): Map<string, string> {
  const labels = new Map<string, string>();
  let pageCounter = 0;
  const walk = (node: ReviewFlowNode, prefix: string) => {
    labels.set(node.id, prefix);
    const pageBranches = node.branches.filter(b => !b.targetFlowId);
    pageBranches.forEach((child, idx) => {
      walk(child, `${prefix.replace(/\.$/, '')}.${idx + 1}`);
    });
  };
  for (const root of roots) {
    if (getFlowNodeKind(root) === 'page') {
      pageCounter++;
      walk(root, `${pageCounter}.`);
    } else {
      labels.set(root.id, '');
    }
  }
  return labels;
}

const COL_STEP = 256;
const ROW_STEP = 114;
const CANVAS_PAD_X = 72;
const CANVAS_PAD_Y = 52;
const LANE_HEADER_H = 32;
const LANE_PAD = 18;

/**
 * Top-to-Bottom (TB) Orthogonal Flowchart Layout Engine.
 * - Longest-path topological row assignment over `main`, `branch`, AND `merge` edges (excluding `loop_back`),
 *   so merge targets always sit cleanly BELOW all incoming branches.
 * - Symmetrical column placement around decision diamonds & merge convergence points.
 * - Respects manual `(posX, posY)` when present unless `ignoreManualPositions` is true.
 */
export function computeFlowchartTBLayout(params: {
  flow: ReviewRequirementFlow;
  edgesOverride?: RequirementFlowEdge[];
  nodeOverrides?: Record<
    string,
    {
      posX?: number | null;
      posY?: number | null;
      isTerminal?: boolean;
      laneId?: string | null;
      laneLabel?: string | null;
      nodeLabel?: string;
    }
  >;
  ignoreManualPositions?: boolean;
}): FlowchartLayoutResult {
  const { flow, edgesOverride, nodeOverrides, ignoreManualPositions } = params;

  const rawFlat = flattenFlowNodes(flow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
  const flatNodes = rawFlat.map(n => {
    const ov = nodeOverrides?.[n.id];
    if (!ov) return n;
    return {
      ...n,
      ...(ov.posX !== undefined ? { posX: ov.posX } : {}),
      ...(ov.posY !== undefined ? { posY: ov.posY } : {}),
      ...(ov.isTerminal !== undefined ? { isTerminal: ov.isTerminal } : {}),
      ...(ov.laneId !== undefined ? { laneId: ov.laneId } : {}),
      ...(ov.laneLabel !== undefined ? { laneLabel: ov.laneLabel } : {}),
      ...(ov.nodeLabel !== undefined ? { nodeLabel: ov.nodeLabel } : {}),
    };
  });

  if (flatNodes.length === 0) {
    return {
      nodes: [],
      nodeMap: new Map(),
      edges: [],
      lanes: [],
      canvasWidth: 640,
      canvasHeight: 420,
    };
  }

  const edges = edgesOverride ?? resolveFlowEdges(flow, flatNodes);
  const indexLabels = buildIndexLabels(flow.nodes);
  const nodeById = new Map(flatNodes.map(n => [n.id, n]));

  // 1. Forward DAG adjacency over `main`, `branch`, AND `merge` edges (excluding only `loop_back`)
  const outForward = new Map<string, RequirementFlowEdge[]>();
  const inForward = new Map<string, RequirementFlowEdge[]>();
  for (const n of flatNodes) {
    outForward.set(n.id, []);
    inForward.set(n.id, []);
  }
  for (const e of edges) {
    if (e.edgeType === 'loop_back') continue;
    if (!nodeById.has(e.sourceNodeId) || !nodeById.has(e.targetNodeId)) continue;
    outForward.get(e.sourceNodeId)!.push(e);
    inForward.get(e.targetNodeId)!.push(e);
  }

  // 2. Longest-Path Topological Row Assignment (cycle-safe)
  const rowMap = new Map<string, number>();
  const roots = flatNodes.filter(n => (inForward.get(n.id)?.length ?? 0) === 0);
  const queue: string[] = roots.length > 0 ? roots.map(r => r.id) : [flatNodes[0].id];
  for (const id of queue) rowMap.set(id, 0);

  const maxDepth = flatNodes.length;
  let head = 0;
  let safety = 0;
  const maxSteps = flatNodes.length * flatNodes.length + 24;
  while (head < queue.length && safety < maxSteps) {
    safety++;
    const cur = queue[head++];
    const curRow = rowMap.get(cur) ?? 0;
    for (const edge of outForward.get(cur) ?? []) {
      const nextRow = Math.min(maxDepth, curRow + 1);
      const prev = rowMap.get(edge.targetNodeId);
      if (prev === undefined || nextRow > prev) {
        rowMap.set(edge.targetNodeId, nextRow);
        queue.push(edge.targetNodeId);
      }
    }
  }
  for (const n of flatNodes) {
    if (!rowMap.has(n.id)) rowMap.set(n.id, 0);
  }

  // 3. Balanced Column Assignment (row by row, top to bottom)
  const maxRow = Math.max(0, ...Array.from(rowMap.values()));
  const nodesByRow = new Map<number, ReviewFlowNode[]>();
  for (const n of flatNodes) {
    const r = rowMap.get(n.id) ?? 0;
    const list = nodesByRow.get(r) ?? [];
    list.push(n);
    nodesByRow.set(r, list);
  }

  const colMap = new Map<string, number>();

  // Row 0: place entry/root nodes left-to-right, centered around 0
  const row0 = nodesByRow.get(0) ?? [];
  row0.sort((a, b) => {
    const aEntry = getFlowNodeKind(a) === 'entry' ? 0 : 1;
    const bEntry = getFlowNodeKind(b) === 'entry' ? 0 : 1;
    if (aEntry !== bEntry) return aEntry - bEntry;
    return a.sortOrder - b.sortOrder;
  });
  const half0 = (row0.length - 1) / 2;
  row0.forEach((n, i) => {
    colMap.set(n.id, i - half0);
  });

  // Subsequent rows: position under parents, spreading decision branches symmetrically
  for (let r = 1; r <= maxRow; r++) {
    const members = nodesByRow.get(r) ?? [];
    const desired = new Map<string, number>();

    for (const n of members) {
      const incoming = inForward.get(n.id) ?? [];
      if (incoming.length === 0) {
        desired.set(n.id, 0);
        continue;
      }
      if (incoming.length === 1) {
        const edge = incoming[0];
        const parent = nodeById.get(edge.sourceNodeId);
        const parentCol = colMap.get(edge.sourceNodeId) ?? 0;
        const siblings = (outForward.get(edge.sourceNodeId) ?? []).filter(
          e => (rowMap.get(e.targetNodeId) ?? 0) === r
        );
        if (siblings.length > 1) {
          // Order siblings: main edge centered if 2-3 siblings, branches flanking
          const ordered = [...siblings].sort((a, b) => {
            if (parent && getFlowNodeKind(parent) === 'decision') {
              if (a.edgeType === 'main' && b.edgeType !== 'main') return -1;
              if (b.edgeType === 'main' && a.edgeType !== 'main') return 1;
            }
            return a.sortOrder - b.sortOrder;
          });
          const idx = ordered.findIndex(e => e.targetNodeId === n.id);
          if (ordered.length === 2) {
            if (ordered[0].edgeType === 'main' && ordered[1].edgeType !== 'main') {
              desired.set(n.id, idx === 0 ? parentCol : parentCol + 1);
            } else {
              desired.set(n.id, idx === 0 ? parentCol - 0.55 : parentCol + 0.55);
            }
          } else {
            const offset = idx - (ordered.length - 1) / 2;
            desired.set(n.id, parentCol + offset);
          }
        } else {
          desired.set(n.id, parentCol);
        }
      } else {
        // Merge node: center under all incoming parents
        let sum = 0;
        let count = 0;
        for (const edge of incoming) {
          const pc = colMap.get(edge.sourceNodeId);
          if (pc !== undefined) {
            sum += pc;
            count++;
          }
        }
        desired.set(n.id, count > 0 ? sum / count : 0);
      }
    }

    // Sort by desired column and enforce minimum separation of 1.0 unit
    members.sort((a, b) => (desired.get(a.id) ?? 0) - (desired.get(b.id) ?? 0) || a.sortOrder - b.sortOrder);
    const placed: number[] = [];
    for (let i = 0; i < members.length; i++) {
      let c = desired.get(members[i].id) ?? 0;
      if (i > 0 && c < placed[i - 1] + 1) {
        c = placed[i - 1] + 1;
      }
      placed.push(c);
    }
    // Re-center row if collision resolution shifted it heavily rightward
    if (members.length > 1) {
      const avgDesired = members.reduce((acc, m) => acc + (desired.get(m.id) ?? 0), 0) / members.length;
      const avgPlaced = placed.reduce((acc, c) => acc + c, 0) / placed.length;
      const shift = avgDesired - avgPlaced;
      if (Math.abs(shift) > 0.1) {
        for (let i = 0; i < placed.length; i++) placed[i] += shift;
      }
    }
    members.forEach((m, i) => colMap.set(m.id, placed[i]));
  }

  // 4. Optional Scenario Lanes (vertical bands when laneLabel is set)
  const hasLanes = flatNodes.some(n => Boolean(n.laneLabel?.trim()));
  const lanes: FlowchartLaneBand[] = [];
  if (hasLanes) {
    const laneOrder: string[] = [];
    const nodesByLane = new Map<string, ReviewFlowNode[]>();
    for (const n of flatNodes) {
      const label = n.laneLabel?.trim() || '主路径';
      if (!nodesByLane.has(label)) {
        laneOrder.push(label);
        nodesByLane.set(label, []);
      }
      nodesByLane.get(label)!.push(n);
    }

    let cursor = 0;
    for (const label of laneOrder) {
      const members = nodesByLane.get(label) ?? [];
      const localOcc = new Set<string>();
      let maxLocalCol = 0;
      for (const m of members) {
        const r = rowMap.get(m.id) ?? 0;
        let lc = 0;
        while (localOcc.has(`${r}:${lc}`)) lc++;
        localOcc.add(`${r}:${lc}`);
        maxLocalCol = Math.max(maxLocalCol, lc);
        colMap.set(m.id, cursor + lc);
      }
      const span = maxLocalCol + 1;
      const x = CANVAS_PAD_X + cursor * COL_STEP - LANE_PAD;
      const width = span * COL_STEP - (COL_STEP - PAGE_NODE_SIZE.width) + LANE_PAD * 2;
      const height = (maxRow + 1) * ROW_STEP + LANE_HEADER_H + LANE_PAD;
      lanes.push({
        id: `lane:${label}`,
        label,
        x,
        y: CANVAS_PAD_Y - LANE_PAD / 2,
        width: Math.max(width, PAGE_NODE_SIZE.width + LANE_PAD * 2),
        height: Math.max(height, 260),
      });
      cursor += span;
    }
  }

  // Normalize columns so minCol >= 0
  const allCols = Array.from(colMap.values());
  const minCol = allCols.length > 0 ? Math.min(...allCols) : 0;
  if (!hasLanes && minCol !== 0) {
    for (const [id, c] of colMap.entries()) {
      colMap.set(id, c - minCol);
    }
  }

  // 5. Compute final pixel (x, y) coordinates
  const laneTopShift = hasLanes ? LANE_HEADER_H + 10 : 0;
  const layoutNodes: FlowchartNodeLayout[] = [];
  const nodeMap = new Map<string, FlowchartNodeLayout>();

  let maxRight = 0;
  let maxBottom = 0;

  for (const n of flatNodes) {
    const kind = getFlowNodeKind(n);
    const { width, height } = getNodeDimensions(kind);
    const row = rowMap.get(n.id) ?? 0;
    const col = colMap.get(n.id) ?? 0;

    const slotCenterX = CANVAS_PAD_X + col * COL_STEP + PAGE_NODE_SIZE.width / 2;
    const slotCenterY = CANVAS_PAD_Y + laneTopShift + row * ROW_STEP + DECISION_NODE_SIZE.height / 2;
    const autoX = Math.round(slotCenterX - width / 2);
    const autoY = Math.round(slotCenterY - height / 2);

    const useManual = !ignoreManualPositions && n.posX != null && n.posY != null;
    const x = useManual ? Number(n.posX) : autoX;
    const y = useManual ? Number(n.posY) : autoY;

    const item: FlowchartNodeLayout = {
      node: n,
      kind,
      x,
      y,
      width,
      height,
      row,
      col,
      indexLabel: indexLabels.get(n.id) ?? '',
      isTerminal: isTerminalFlowNode(n, edges, flatNodes.length),
    };
    layoutNodes.push(item);
    nodeMap.set(n.id, item);

    maxRight = Math.max(maxRight, x + width);
    maxBottom = Math.max(maxBottom, y + height);
  }

  for (const lane of lanes) {
    maxRight = Math.max(maxRight, lane.x + lane.width);
    maxBottom = Math.max(maxBottom, lane.y + lane.height);
  }

  return {
    nodes: layoutNodes,
    nodeMap,
    edges,
    lanes,
    canvasWidth: Math.max(680, Math.round(maxRight + CANVAS_PAD_X * 1.5)),
    canvasHeight: Math.max(460, Math.round(maxBottom + CANVAS_PAD_Y * 2)),
  };
}

interface Pt {
  x: number;
  y: number;
}

/** Builds a crisp 90° orthogonal SVG path with subtle rounded corners (default 4px). */
function buildRoundedOrthogonalPath(rawPoints: Pt[], radius = 4): string {
  // Collapse near-duplicate consecutive points
  const pts: Pt[] = [];
  for (const p of rawPoints) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.abs(prev.x - p.x) > 0.5 || Math.abs(prev.y - p.y) > 0.5) {
      pts.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    }
  }
  if (pts.length < 2) return '';
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  }

  // Remove collinear intermediate points
  const clean: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = clean[clean.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5;
    const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5;
    if (!sameX && !sameY) {
      clean.push(b);
    }
  }
  clean.push(pts[pts.length - 1]);

  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  let d = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const d1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const d2 = Math.hypot(v2x, v2y);

    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 0.5) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }
    const p1x = curr.x - (v1x / d1) * r;
    const p1y = curr.y - (v1y / d1) * r;
    const p2x = curr.x + (v2x / d2) * r;
    const p2y = curr.y + (v2y / d2) * r;

    d += ` L ${p1x} ${p1y} Q ${curr.x} ${curr.y} ${p2x} ${p2y}`;
  }
  const last = clean[clean.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/** Check if a vertical line at `x` from `y1` to `y2` intersects any obstacle node. */
function findBlockingObstacle(
  x: number,
  y1: number,
  y2: number,
  allNodes: FlowchartNodeLayout[],
  excludeIds: Set<string>
): FlowchartNodeLayout | null {
  const top = Math.min(y1, y2) + 4;
  const bottom = Math.max(y1, y2) - 4;
  if (bottom <= top) return null;
  for (const n of allNodes) {
    if (excludeIds.has(n.node.id)) continue;
    if (x >= n.x - 10 && x <= n.x + n.width + 10 && n.y < bottom && n.y + n.height > top) {
      return n;
    }
  }
  return null;
}

/**
 * Computes crisp 90° orthogonal bus routes & non-overlapping pill label anchor positions
 * for classic ProcessOn/Visio top-to-bottom business flowcharts.
 */
export function computeOrthogonalEdgeGeometry(
  edge: RequirementFlowEdge,
  src: FlowchartNodeLayout,
  dst: FlowchartNodeLayout,
  allNodes: FlowchartNodeLayout[],
  siblingIndex = 0
): EdgeGeometry {
  const srcMidX = src.x + src.width / 2;
  const srcMidY = src.y + src.height / 2;
  const dstMidX = dst.x + dst.width / 2;
  const dstMidY = dst.y + dst.height / 2;
  const exclude = new Set([src.node.id, dst.node.id]);

  // 1. Loop-back edge (routes cleanly along outer gutter outside all nodes in vertical span)
  if (edge.edgeType === 'loop_back' || dst.y + dst.height <= src.y + 4) {
    const minY = Math.min(src.y, dst.y) - 8;
    const maxY = Math.max(src.y + src.height, dst.y + dst.height) + 8;
    const spanNodes = allNodes.filter(n => n.y < maxY && n.y + n.height > minY);
    const minLeft = Math.min(src.x, dst.x, ...spanNodes.map(n => n.x));
    const maxRight = Math.max(src.x + src.width, dst.x + dst.width, ...spanNodes.map(n => n.x + n.width));

    // Prefer left gutter if source is on left half, else right gutter
    const useLeft = srcMidX <= (minLeft + maxRight) / 2;
    const gutterOffset = 34 + (siblingIndex % 3) * 14;
    if (useLeft) {
      const gx = Math.max(16, minLeft - gutterOffset);
      const pts: Pt[] = [
        { x: src.x, y: srcMidY },
        { x: gx, y: srcMidY },
        { x: gx, y: dstMidY },
        { x: dst.x - 2, y: dstMidY },
      ];
      return {
        d: buildRoundedOrthogonalPath(pts, 6),
        labelX: gx,
        labelY: (srcMidY + dstMidY) / 2,
      };
    } else {
      const gx = maxRight + gutterOffset;
      const pts: Pt[] = [
        { x: src.x + src.width, y: srcMidY },
        { x: gx, y: srcMidY },
        { x: gx, y: dstMidY },
        { x: dst.x + dst.width + 2, y: dstMidY },
      ];
      return {
        d: buildRoundedOrthogonalPath(pts, 6),
        labelX: gx,
        labelY: (srcMidY + dstMidY) / 2,
      };
    }
  }

  // 2. Decision diamond side-branch exit (left / right vertices of diamond!)
  if (src.kind === 'decision') {
    const dx = dstMidX - srcMidX;
    if (Math.abs(dx) > 36) {
      const goRight = dx > 0;
      const sx = goRight ? src.x + src.width : src.x;
      const sy = srcMidY;

      // Same row horizontal connection
      if (Math.abs(dstMidY - srcMidY) < 28) {
        const tx = goRight ? dst.x - 2 : dst.x + dst.width + 2;
        const pts: Pt[] = [
          { x: sx, y: sy },
          { x: tx, y: dstMidY },
        ];
        return {
          d: buildRoundedOrthogonalPath(pts, 4),
          labelX: (sx + tx) / 2,
          labelY: sy - 12,
        };
      }

      // Classic Visio/ProcessOn L-bend: exit side vertex -> horizontal to target center -> 90° down into top of target
      const tx = dstMidX;
      const ty = dst.y - 2;
      const blocker = findBlockingObstacle(tx, sy, ty, allNodes, exclude);
      if (!blocker) {
        const pts: Pt[] = [
          { x: sx, y: sy },
          { x: tx, y: sy },
          { x: tx, y: ty },
        ];
        return {
          d: buildRoundedOrthogonalPath(pts, 5),
          labelX: sx + (tx - sx) * 0.55,
          labelY: sy - 11,
        };
      }
      // If an obstacle sits vertically above dst, route around it via gutter
      const detourX = goRight ? blocker.x + blocker.width + 22 : blocker.x - 22;
      const busY = dst.y - 22;
      const pts: Pt[] = [
        { x: sx, y: sy },
        { x: detourX, y: sy },
        { x: detourX, y: busY },
        { x: tx, y: busY },
        { x: tx, y: ty },
      ];
      return {
        d: buildRoundedOrthogonalPath(pts, 5),
        labelX: (sx + detourX) / 2,
        labelY: sy - 11,
      };
    }

    // Center / bottom vertex exit
    const sx = srcMidX;
    const sy = src.y + src.height;
    const tx = dstMidX;
    const ty = dst.y - 2;
    const midY = sy + Math.max(18, (ty - sy) * 0.5);
    const pts: Pt[] =
      Math.abs(tx - sx) < 3
        ? [
            { x: sx, y: sy },
            { x: tx, y: ty },
          ]
        : [
            { x: sx, y: sy },
            { x: sx, y: midY },
            { x: tx, y: midY },
            { x: tx, y: ty },
          ];
    return {
      d: buildRoundedOrthogonalPath(pts, 4),
      labelX: Math.abs(tx - sx) < 3 ? sx : (sx + tx) / 2,
      labelY: Math.abs(tx - sx) < 3 ? (sy + ty) / 2 : midY,
    };
  }

  // 3. Merge edge converging from side branch into lower target node
  if (edge.edgeType === 'merge') {
    const sx = srcMidX;
    const sy = src.y + src.height;
    const tx = dstMidX;
    const ty = dst.y - 2;
    const busY = Math.max(sy + 18, ty - 24 - (siblingIndex % 2) * 8);

    const blocker = findBlockingObstacle(sx, sy, busY, allNodes, exclude);
    if (!blocker) {
      const pts: Pt[] =
        Math.abs(tx - sx) < 3
          ? [
              { x: sx, y: sy },
              { x: tx, y: ty },
            ]
          : [
              { x: sx, y: sy },
              { x: sx, y: busY },
              { x: tx, y: busY },
              { x: tx, y: ty },
            ];
      return {
        d: buildRoundedOrthogonalPath(pts, 5),
        labelX: Math.abs(tx - sx) < 3 ? sx : sx + (tx - sx) * 0.42,
        labelY: Math.abs(tx - sx) < 3 ? (sy + ty) / 2 : busY,
      };
    }
    const detourX = sx <= dstMidX ? blocker.x - 22 : blocker.x + blocker.width + 22;
    const pts: Pt[] = [
      { x: sx, y: sy },
      { x: sx, y: sy + 14 },
      { x: detourX, y: sy + 14 },
      { x: detourX, y: busY },
      { x: tx, y: busY },
      { x: tx, y: ty },
    ];
    return {
      d: buildRoundedOrthogonalPath(pts, 5),
      labelX: detourX,
      labelY: (sy + busY) / 2,
    };
  }

  // 4. Standard forward edges (`main` and `branch`) from entry or page nodes
  const sx = srcMidX;
  const sy = src.y + src.height;
  const tx = dstMidX;
  const ty = dst.y - 2;

  // Aligned vertically
  if (Math.abs(tx - sx) < 4) {
    const blocker = findBlockingObstacle(sx, sy, ty, allNodes, exclude);
    if (!blocker) {
      return {
        d: buildRoundedOrthogonalPath(
          [
            { x: sx, y: sy },
            { x: tx, y: ty },
          ],
          4
        ),
        labelX: sx,
        labelY: (sy + ty) / 2,
      };
    }
    const detourX = blocker.x + blocker.width + 24;
    const exitY = sy + 16;
    const entryY = ty - 18;
    const pts: Pt[] = [
      { x: sx, y: sy },
      { x: sx, y: exitY },
      { x: detourX, y: exitY },
      { x: detourX, y: entryY },
      { x: tx, y: entryY },
      { x: tx, y: ty },
    ];
    return {
      d: buildRoundedOrthogonalPath(pts, 5),
      labelX: detourX,
      labelY: (exitY + entryY) / 2,
    };
  }

  // Different column: crisp orthogonal Z-step
  const midY = Math.round(sy + Math.max(18, Math.min(ty - sy - 18, (ty - sy) * 0.48)));
  const blockerDown = findBlockingObstacle(sx, sy, midY, allNodes, exclude);
  const blockerUp = findBlockingObstacle(tx, midY, ty, allNodes, exclude);
  if (!blockerDown && !blockerUp) {
    const pts: Pt[] = [
      { x: sx, y: sy },
      { x: sx, y: midY },
      { x: tx, y: midY },
      { x: tx, y: ty },
    ];
    return {
      d: buildRoundedOrthogonalPath(pts, 5),
      labelX: (sx + tx) / 2,
      labelY: midY,
    };
  }

  // Obstacle avoidance detour
  const obstacle = blockerDown ?? blockerUp!;
  const detourX = tx > sx ? obstacle.x + obstacle.width + 22 : obstacle.x - 22;
  const busY = ty - 20;
  const pts: Pt[] = [
    { x: sx, y: sy },
    { x: sx, y: sy + 14 },
    { x: detourX, y: sy + 14 },
    { x: detourX, y: busY },
    { x: tx, y: busY },
    { x: tx, y: ty },
  ];
  return {
    d: buildRoundedOrthogonalPath(pts, 5),
    labelX: detourX,
    labelY: (sy + busY) / 2,
  };
}

export function snapToGrid(value: number, grid = 16): number {
  return Math.round(value / grid) * grid;
}
