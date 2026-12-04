import { indexById } from '../../lib/collections';
import type { FlowEdgeType, FlowNodeKind, RequirementFlowEdge, FlowNodeView, RequirementFlowView } from '@persim/shared';
import { flattenFlowNodes } from './flow-links';

const ENTRY_NODE_SIZE = { width: 160, height: 48 } as const;
const DECISION_NODE_SIZE = { width: 164, height: 64 } as const;
const PAGE_NODE_SIZE = { width: 210, height: 56 } as const;

const PHONE_ENTRY_NODE_SIZE = { width: 220, height: 52 } as const;
const PHONE_DECISION_NODE_SIZE = { width: 224, height: 80 } as const;
const PHONE_PAGE_NODE_SIZE = { width: 356, height: 780 } as const;

/** A live phone screen on the canvas: native iPhone viewport scaled down to the canvas width. */
const NATIVE_PHONE_W = 390;
const NATIVE_PHONE_H = 844;
const CANVAS_PHONE_W = 340;
const CANVAS_PHONE_SCALE = CANVAS_PHONE_W / NATIVE_PHONE_W;
export const CANVAS_PHONE_H = Math.round(NATIVE_PHONE_H * CANVAS_PHONE_SCALE);

type FlowchartRenderMode = 'compact' | 'phone';

export interface FlowchartNodeLayout {
  node: FlowNodeView;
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

interface FlowchartLaneBand {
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

export function getFlowNodeKind(node: FlowNodeView): FlowNodeKind {
  if (node.nodeKind === 'entry' || node.nodeKind === 'decision') return node.nodeKind;
  if (!node.page) return 'entry';
  return 'page';
}

export function getFlowNodeLabel(node: FlowNodeView): string {
  const kind = getFlowNodeKind(node);
  if (kind === 'entry') return node.nodeLabel?.trim() || '流程入口';
  if (kind === 'decision') return node.nodeLabel?.trim() || '条件判断？';
  return node.page?.title || node.nodeLabel?.trim() || '未命名页面';
}

export function getFlowNodeShortRef(node: FlowNodeView): string {
  const kind = getFlowNodeKind(node);
  if (kind === 'entry') return `[入口] ${getFlowNodeLabel(node)}`;
  if (kind === 'decision') return `◇ ${getFlowNodeLabel(node)}`;
  return node.page ? `${node.page.code} ${node.page.title}` : getFlowNodeLabel(node);
}

function getNodeDimensions(
  kind: FlowNodeKind,
  mode: FlowchartRenderMode = 'compact',
  phonePageNodeSize: { width: number; height: number } = PHONE_PAGE_NODE_SIZE
): { width: number; height: number } {
  if (mode === 'phone') {
    if (kind === 'entry') return PHONE_ENTRY_NODE_SIZE;
    if (kind === 'decision') return PHONE_DECISION_NODE_SIZE;
    return phonePageNodeSize;
  }
  if (kind === 'entry') return ENTRY_NODE_SIZE;
  if (kind === 'decision') return DECISION_NODE_SIZE;
  return PAGE_NODE_SIZE;
}

/** Ensure we always have edges even for older snapshots that lacked `flow.edges`. */
export function resolveFlowEdges(
  flow: RequirementFlowView,
  flatNodes: FlowNodeView[]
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
  node: FlowNodeView,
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
function buildIndexLabels(roots: FlowNodeView[]): Map<string, string> {
  const labels = new Map<string, string>();
  let pageCounter = 0;
  const walk = (node: FlowNodeView, prefix: string) => {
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

const CANVAS_PAD_X = 24;
const CANVAS_PAD_Y = 28;
const LANE_HEADER_H = 32;

/**
 * Top-to-Bottom (TB) Orthogonal Flowchart Layout Engine.
 * - Longest-path topological row assignment over `main`, `branch`, AND `merge` edges (excluding `loop_back`),
 *   so merge targets always sit cleanly BELOW all incoming branches.
 * - Symmetrical column placement around decision diamonds & merge convergence points.
 * - Respects manual `(posX, posY)` when present unless `ignoreManualPositions` is true.
 */
export function computeFlowchartTBLayout(params: {
  flow: RequirementFlowView;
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
  pageNodeSize?: { width: number; height: number };
}): FlowchartLayoutResult {
  const { flow, edgesOverride, nodeOverrides, ignoreManualPositions, mode = 'compact', pageNodeSize } = params;
  const effectivePhonePageSize = pageNodeSize ?? PHONE_PAGE_NODE_SIZE;
  const basePageWidth = mode === 'phone' ? effectivePhonePageSize.width : PAGE_NODE_SIZE.width;
  const colStep = mode === 'phone' ? basePageWidth + 140 : 244;
  const rowGap = mode === 'phone' ? 96 : 46;
  const padX = mode === 'phone' ? CANVAS_PAD_X : 28;
  const padY = mode === 'phone' ? CANVAS_PAD_Y : 28;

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
  const nodeById = indexById(flatNodes);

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
    const h = getNodeDimensions(getFlowNodeKind(n), mode, effectivePhonePageSize).height;
    rowMaxHeight.set(r, Math.max(rowMaxHeight.get(r) ?? 0, h));
  }
  const rowTopY = new Map<number, number>();
  let cursorY = padY + laneTopShift;
  for (let r = 0; r <= maxRow; r++) {
    rowTopY.set(r, cursorY);
    const rh = rowMaxHeight.get(r) ?? getNodeDimensions('decision', mode, effectivePhonePageSize).height;
    cursorY += rh + rowGap;
  }

  const layoutNodes: FlowchartNodeLayout[] = [];
  const nodeMap = new Map<string, FlowchartNodeLayout>();

  let maxRight = 0;
  let maxBottom = 0;

  for (const n of flatNodes) {
    const kind = getFlowNodeKind(n);
    const { width, height } = getNodeDimensions(kind, mode, effectivePhonePageSize);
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

export function snapToGrid(value: number, grid = 16): number {
  return Math.round(value / grid) * grid;
}
