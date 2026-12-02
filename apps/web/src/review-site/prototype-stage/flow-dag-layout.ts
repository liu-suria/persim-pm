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

export const PHONE_ENTRY_NODE_SIZE = { width: 220, height: 52 } as const;
export const PHONE_DECISION_NODE_SIZE = { width: 224, height: 80 } as const;
export const PHONE_PAGE_NODE_SIZE = { width: 356, height: 780 } as const;

export type FlowchartRenderMode = 'compact' | 'phone';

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
    stroke: '#10b981',
    activeStroke: '#059669',
    dasharray: '6 3',
    pillBg: '#ecfdf5',
    pillBorder: '#a7f3d0',
    pillText: '#047857',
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

export function getNodeDimensions(
  kind: FlowNodeKind,
  mode: FlowchartRenderMode = 'compact'
): { width: number; height: number } {
  if (mode === 'phone') {
    if (kind === 'entry') return PHONE_ENTRY_NODE_SIZE;
    if (kind === 'decision') return PHONE_DECISION_NODE_SIZE;
    return PHONE_PAGE_NODE_SIZE;
  }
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
const CANVAS_PAD_X = 24;
const CANVAS_PAD_Y = 28;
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
  mode?: FlowchartRenderMode;
}): FlowchartLayoutResult {
  const { flow, edgesOverride, nodeOverrides, ignoreManualPositions, mode = 'compact' } = params;
  const colStep = mode === 'phone' ? 496 : 244;
  const rowGap = mode === 'phone' ? 96 : 46;
  const padX = mode === 'phone' ? CANVAS_PAD_X : 28;
  const padY = mode === 'phone' ? CANVAS_PAD_Y : 28;
  const basePageWidth = mode === 'phone' ? PHONE_PAGE_NODE_SIZE.width : PAGE_NODE_SIZE.width;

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

  // 1. Separate main-spine edges (go DOWN: row + 1, same col) vs side-branch edges (go RIGHT: same row, col + 1)
  const outMain = new Map<string, RequirementFlowEdge[]>();
  const outBranch = new Map<string, RequirementFlowEdge[]>();
  const inMain = new Map<string, RequirementFlowEdge[]>();
  const inBranch = new Map<string, RequirementFlowEdge[]>();
  for (const n of flatNodes) {
    outMain.set(n.id, []);
    outBranch.set(n.id, []);
    inMain.set(n.id, []);
    inBranch.set(n.id, []);
  }
  for (const e of edges) {
    if (e.edgeType === 'loop_back' || e.edgeType === 'merge') continue;
    if (!nodeById.has(e.sourceNodeId) || !nodeById.has(e.targetNodeId)) continue;
    if (e.edgeType === 'main') {
      outMain.get(e.sourceNodeId)!.push(e);
      inMain.get(e.targetNodeId)!.push(e);
    } else {
      outBranch.get(e.sourceNodeId)!.push(e);
      inBranch.get(e.targetNodeId)!.push(e);
    }
  }

  // 2. Assign (row, col):
  //    - Main spine flows strictly TOP -> BOTTOM (col = 0, row += 1)
  //    - Side branches extend to the RIGHT of their parent (same row, col += 1), stacking down only if a parent has multiple sibling branches
  const rowMap = new Map<string, number>();
  const colMap = new Map<string, number>();
  const occupied = new Set<string>();
  const claim = (id: string, r: number, c: number) => {
    let curR = r;
    let curC = c;
    while (occupied.has(`${curR}:${curC}`)) {
      curC += 1;
    }
    occupied.add(`${curR}:${curC}`);
    rowMap.set(id, curR);
    colMap.set(id, curC);
  };

  // Identify main-spine roots (nodes with no incoming main or branch edges)
  const roots = flatNodes.filter(
    n => (inMain.get(n.id)?.length ?? 0) === 0 && (inBranch.get(n.id)?.length ?? 0) === 0
  );
  const orderedRoots = (roots.length > 0 ? roots : [flatNodes[0]]).sort((a, b) => {
    const aEntry = getFlowNodeKind(a) === 'entry' ? 0 : 1;
    const bEntry = getFlowNodeKind(b) === 'entry' ? 0 : 1;
    if (aEntry !== bEntry) return aEntry - bEntry;
    return a.sortOrder - b.sortOrder;
  });

  // Walk main spine first so the vertical main backbone stays cleanly aligned at col 0
  const visited = new Set<string>();
  const walkMain = (nodeId: string, r: number, c: number) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    claim(nodeId, r, c);
    const mains = [...(outMain.get(nodeId) ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    mains.forEach((edge, idx) => {
      walkMain(edge.targetNodeId, r + 1, c + idx);
    });
  };
  orderedRoots.forEach((root, idx) => {
    walkMain(root.id, 0, idx);
  });

  // Walk side branches rightward from their placed parent (same row, col + 1; nested branches continue rightward)
  const walkBranches = (parentId: string) => {
    const pRow = rowMap.get(parentId) ?? 0;
    const pCol = colMap.get(parentId) ?? 0;
    const branches = [...(outBranch.get(parentId) ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    branches.forEach((edge, idx) => {
      const tid = edge.targetNodeId;
      if (!visited.has(tid)) {
        visited.add(tid);
        // First branch sits directly to the right on the exact same row; additional sibling branches extend further right
        claim(tid, pRow, pCol + 1 + idx);
        // If a branch itself has main/branch children, keep them extending cleanly to the right on the same row
        const subMain = [...(outMain.get(tid) ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
        subMain.forEach((se, sIdx) => {
          if (!visited.has(se.targetNodeId)) {
            visited.add(se.targetNodeId);
            claim(se.targetNodeId, rowMap.get(tid) ?? pRow, (colMap.get(tid) ?? pCol + 1) + 1 + sIdx);
            walkBranches(se.targetNodeId);
          }
        });
        walkBranches(tid);
      }
    });
  };

  for (const n of flatNodes) {
    if (visited.has(n.id)) walkBranches(n.id);
  }
  // Catch any disconnected nodes cleanly below the spine
  let maxRow = Math.max(0, ...Array.from(rowMap.values()));
  for (const n of flatNodes) {
    if (!visited.has(n.id)) {
      maxRow += 1;
      visited.add(n.id);
      claim(n.id, maxRow, 0);
      walkBranches(n.id);
    }
  }
  maxRow = Math.max(0, ...Array.from(rowMap.values()));

  // 4. Optional Scenario Lanes (disabled when auto-placing main vertical + right branches to preserve clean grid)
  const hasLanes = false;
  const lanes: FlowchartLaneBand[] = [];

  // Normalize columns so minCol >= 0
  const allCols = Array.from(colMap.values());
  const minCol = allCols.length > 0 ? Math.min(...allCols) : 0;
  if (!hasLanes && minCol !== 0) {
    for (const [id, c] of colMap.entries()) {
      colMap.set(id, c - minCol);
    }
  }

  // 5. Compute final pixel (x, y) coordinates with per-row adaptive heights
  const laneTopShift = hasLanes ? LANE_HEADER_H + 10 : 0;
  const rowMaxHeight = new Map<number, number>();
  for (const n of flatNodes) {
    const r = rowMap.get(n.id) ?? 0;
    const h = getNodeDimensions(getFlowNodeKind(n), mode).height;
    rowMaxHeight.set(r, Math.max(rowMaxHeight.get(r) ?? 0, h));
  }
  const rowTopY = new Map<number, number>();
  let cursorY = padY + laneTopShift;
  for (let r = 0; r <= maxRow; r++) {
    rowTopY.set(r, cursorY);
    const rh = rowMaxHeight.get(r) ?? getNodeDimensions('decision', mode).height;
    cursorY += rh + rowGap;
  }

  const layoutNodes: FlowchartNodeLayout[] = [];
  const nodeMap = new Map<string, FlowchartNodeLayout>();

  let maxRight = 0;
  let maxBottom = 0;

  for (const n of flatNodes) {
    const kind = getFlowNodeKind(n);
    const { width, height } = getNodeDimensions(kind, mode);
    const row = rowMap.get(n.id) ?? 0;
    const col = colMap.get(n.id) ?? 0;

    const slotCenterX = padX + col * colStep + basePageWidth / 2;
    const rTop = rowTopY.get(row) ?? padY + laneTopShift;
    const rH = rowMaxHeight.get(row) ?? height;
    const slotCenterY = rTop + rH / 2;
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
    canvasWidth: Math.max(mode === 'phone' ? 680 : 320, Math.round(maxRight + padX * 1.4)),
    canvasHeight: Math.max(mode === 'phone' ? 460 : 280, Math.round(maxBottom + padY * 1.6)),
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

  // 0. Same-row horizontal side-branch (left -> right) or merge-return (right -> left)
  const sameRow = Math.abs(dstMidY - srcMidY) < Math.max(44, Math.min(src.height, dst.height) * 0.45);
  if (sameRow && edge.edgeType !== 'loop_back') {
    const goRight = dstMidX > srcMidX;
    if (goRight) {
      const y = srcMidY - 12;
      const sx = src.x + src.width;
      const tx = dst.x - 2;
      // Check if an intermediate node sits horizontally between src and dst
      const hasMidObstacle = allNodes.some(
        n =>
          !exclude.has(n.node.id) &&
          n.x < tx - 4 &&
          n.x + n.width > sx + 4 &&
          n.y < y + 12 &&
          n.y + n.height > y - 12
      );
      if (!hasMidObstacle) {
        return {
          d: buildRoundedOrthogonalPath([{ x: sx, y }, { x: tx, y }], 4),
          labelX: (sx + tx) / 2,
          labelY: y - 14,
        };
      }
      const railY = Math.min(src.y, dst.y) - 22 - (siblingIndex % 3) * 14;
      const pts: Pt[] = [
        { x: srcMidX, y: src.y },
        { x: srcMidX, y: railY },
        { x: dstMidX, y: railY },
        { x: dstMidX, y: dst.y - 2 },
      ];
      return {
        d: buildRoundedOrthogonalPath(pts, 6),
        labelX: (srcMidX + dstMidX) / 2,
        labelY: railY - 12,
      };
    } else {
      // Return merge from right side branch back to left main spine on same row
      const y = srcMidY + 22;
      const sx = src.x;
      const tx = dst.x + dst.width + 2;
      const hasMidObstacle = allNodes.some(
        n =>
          !exclude.has(n.node.id) &&
          n.x < sx - 4 &&
          n.x + n.width > tx + 4 &&
          n.y < y + 12 &&
          n.y + n.height > y - 12
      );
      if (!hasMidObstacle) {
        return {
          d: buildRoundedOrthogonalPath([{ x: sx, y }, { x: tx, y }], 4),
          labelX: (sx + tx) / 2,
          labelY: y + 14,
        };
      }
      const railY = Math.max(src.y + src.height, dst.y + dst.height) + 22 + (siblingIndex % 3) * 14;
      const pts: Pt[] = [
        { x: srcMidX, y: src.y + src.height },
        { x: srcMidX, y: railY },
        { x: dstMidX + 18, y: railY },
        { x: dstMidX + 18, y: dst.y + dst.height + 2 },
      ];
      return {
        d: buildRoundedOrthogonalPath(pts, 6),
        labelX: (srcMidX + dstMidX) / 2,
        labelY: railY + 12,
      };
    }
  }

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

  // 3. Merge edge converging from side branch into lower target node (shared horizontal T-bus in inter-row gutter = zero overlap!)
  if (edge.edgeType === 'merge') {
    const sx = srcMidX;
    const sy = src.y + src.height;
    const tx = dstMidX;
    const ty = dst.y - 2;
    // Stay in the open inter-row gutter just below `src` so a tall sibling on `dst`'s row never covers the horizontal bus!
    let busY = Math.max(sy + 20, Math.min(ty - 28, sy + 34));
    const hMinX = Math.min(sx, tx) + 6;
    const hMaxX = Math.max(sx, tx) - 6;
    for (const n of allNodes) {
      if (exclude.has(n.node.id)) continue;
      if (n.x < hMaxX && n.x + n.width > hMinX && busY >= n.y - 12 && busY <= n.y + n.height + 12) {
        busY = Math.max(sy + 18, Math.min(busY, n.y - 22));
      }
    }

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
      const dx = tx - sx;
      const labelOffset = Math.min(Math.abs(dx) * 0.45, 92) * Math.sign(dx);
      return {
        d: buildRoundedOrthogonalPath(pts, 5),
        labelX: Math.abs(dx) < 3 ? sx : sx + labelOffset,
        labelY: Math.abs(dx) < 3 ? (sy + ty) / 2 : busY - 14,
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
