import type {
  FlowEdgeType,
  FlowLayoutDirection,
  RequirementFlowEdge,
} from '@persim/shared';
import type { ReviewFlowNode, ReviewRequirementFlow } from '../types';
import { flattenFlowNodes } from './flow-links';

export interface DagNodeLayout {
  node: ReviewFlowNode;
  x: number;
  y: number;
  width: number;
  height: number;
  phoneWidth: number;
  phoneHeight: number;
  layer: number;
  track: number;
  indexLabel: string;
  isTerminal: boolean;
}

export interface DagLaneBand {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DagLayoutResult {
  nodes: DagNodeLayout[];
  nodeMap: Map<string, DagNodeLayout>;
  edges: RequirementFlowEdge[];
  lanes: DagLaneBand[];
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
    dasharray?: string;
    pillBg: string;
    pillBorder: string;
    pillText: string;
    markerId: string;
  }
> = {
  main: {
    label: '主干',
    stroke: '#64748b',
    pillBg: '#ffffff',
    pillBorder: '#cbd5e1',
    pillText: '#334155',
    markerId: 'flow-arrow-main',
  },
  branch: {
    label: '分支',
    stroke: '#d97706',
    dasharray: '6 4',
    pillBg: '#fffbeb',
    pillBorder: '#fcd34d',
    pillText: '#b45309',
    markerId: 'flow-arrow-branch',
  },
  merge: {
    label: '合流回主干',
    stroke: '#16a34a',
    pillBg: '#f0fdf4',
    pillBorder: '#86efac',
    pillText: '#15803d',
    markerId: 'flow-arrow-merge',
  },
  loop_back: {
    label: '状态回环',
    stroke: '#2563eb',
    dasharray: '4 3',
    pillBg: '#eff6ff',
    pillBorder: '#93c5fd',
    pillText: '#1d4ed8',
    markerId: 'flow-arrow-loop',
  },
};

const CARD_HEADER_H = 48;
const TERMINAL_EXTRA_H = 34;
const GAP_PRIMARY = 96;
const GAP_SECONDARY = 68;
const CANVAS_PAD = 56;
const LANE_HEADER_SIZE = 38;
const LANE_PAD = 24;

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
  if (node.isTerminal === true) return true;
  if (totalNodeCount <= 1) return true;
  const hasForwardOut = edges.some(
    e =>
      e.sourceNodeId === node.id &&
      (e.edgeType === 'main' || e.edgeType === 'branch' || e.edgeType === 'merge')
  );
  return !hasForwardOut;
}

/** Build readable hierarchical index labels like `1.`, `2.`, `2.1`, `2.1.1`. */
function buildIndexLabels(roots: ReviewFlowNode[]): Map<string, string> {
  const labels = new Map<string, string>();
  const walk = (node: ReviewFlowNode, prefix: string) => {
    labels.set(node.id, prefix);
    const pageBranches = node.branches.filter(b => !b.targetFlowId);
    pageBranches.forEach((child, idx) => {
      walk(child, `${prefix.replace(/\.$/, '')}.${idx + 1}`);
    });
  };
  roots.forEach((root, idx) => walk(root, `${idx + 1}.`));
  return labels;
}

export function computeFlowDagLayout(params: {
  flow: ReviewRequirementFlow;
  edgesOverride?: RequirementFlowEdge[];
  nodeOverrides?: Record<
    string,
    { posX?: number | null; posY?: number | null; isTerminal?: boolean; laneId?: string | null; laneLabel?: string | null }
  >;
  direction: FlowLayoutDirection;
  cardW: number;
  cardH: number;
  calloutW: number;
  ignoreManualPositions?: boolean;
}): DagLayoutResult {
  const { flow, edgesOverride, nodeOverrides, direction, cardW, cardH, calloutW, ignoreManualPositions } = params;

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
    };
  });

  if (flatNodes.length === 0) {
    return {
      nodes: [],
      nodeMap: new Map(),
      edges: [],
      lanes: [],
      canvasWidth: 640,
      canvasHeight: 480,
    };
  }

  const edges = edgesOverride ?? resolveFlowEdges(flow, flatNodes);
  const indexLabels = buildIndexLabels(flow.nodes);
  const nodeById = new Map(flatNodes.map(n => [n.id, n]));

  // 1. Build forward DAG adjacency (only 'main' and 'branch' govern topological layers;
  // 'merge' and 'loop_back' never distort layering or cause cycles).
  const outForward = new Map<string, RequirementFlowEdge[]>();
  const inDegree = new Map<string, number>();
  for (const n of flatNodes) {
    outForward.set(n.id, []);
    inDegree.set(n.id, 0);
  }
  for (const e of edges) {
    if (e.edgeType !== 'main' && e.edgeType !== 'branch') continue;
    if (!nodeById.has(e.sourceNodeId) || !nodeById.has(e.targetNodeId)) continue;
    outForward.get(e.sourceNodeId)!.push(e);
    inDegree.set(e.targetNodeId, (inDegree.get(e.targetNodeId) ?? 0) + 1);
  }

  // 2. Compute longest-path topological layer from roots (cycle-safe with max-depth cap)
  const layerMap = new Map<string, number>();
  const roots = flatNodes.filter(n => (inDegree.get(n.id) ?? 0) === 0);
  const queue: string[] = roots.length > 0 ? roots.map(r => r.id) : [flatNodes[0].id];
  for (const id of queue) layerMap.set(id, 0);

  const maxDepth = flatNodes.length;
  let head = 0;
  let safetySteps = 0;
  const maxSteps = flatNodes.length * flatNodes.length + 16;
  while (head < queue.length && safetySteps < maxSteps) {
    safetySteps++;
    const cur = queue[head++];
    const curLayer = layerMap.get(cur) ?? 0;
    for (const edge of outForward.get(cur) ?? []) {
      const nextLayer = Math.min(maxDepth, curLayer + 1);
      const prev = layerMap.get(edge.targetNodeId);
      if (prev === undefined || nextLayer > prev) {
        layerMap.set(edge.targetNodeId, nextLayer);
        queue.push(edge.targetNodeId);
      }
    }
  }
  for (const n of flatNodes) {
    if (!layerMap.has(n.id)) layerMap.set(n.id, 0);
  }

  // 3. Assign secondary tracks (row in horizontal mode, column in vertical mode)
  // Main spine stays on track 0; branch chains cascade along their own track without colliding!
  const trackMap = new Map<string, number>();
  const occupied = new Set<string>();
  const occupy = (layer: number, track: number) => occupied.add(`${layer}:${track}`);
  const isOccupied = (layer: number, track: number) => occupied.has(`${layer}:${track}`);

  // Root-level spine nodes (parentNodeId === null) get track 0 first
  for (const n of flatNodes) {
    if (!n.parentNodeId) {
      const l = layerMap.get(n.id) ?? 0;
      let t = 0;
      while (isOccupied(l, t)) t++;
      trackMap.set(n.id, t);
      occupy(l, t);
    }
  }

  // Walk branch nodes in layer order so multi-level branches (M-007 -> M-012 -> M-015)
  // inherit their branch parent's track when possible, cascading cleanly in depth.
  const remaining = flatNodes
    .filter(n => !trackMap.has(n.id))
    .sort((a, b) => (layerMap.get(a.id) ?? 0) - (layerMap.get(b.id) ?? 0) || a.sortOrder - b.sortOrder);

  for (const n of remaining) {
    const l = layerMap.get(n.id) ?? 0;
    const parentTrack = n.parentNodeId ? trackMap.get(n.parentNodeId) : undefined;
    const parentNode = n.parentNodeId ? nodeById.get(n.parentNodeId) : undefined;
    // Direct child of a spine node starts at track >= 1; child of a branch node tries to stay on the same track
    let t = parentNode && parentNode.parentNodeId && parentTrack !== undefined ? parentTrack : (parentTrack ?? 0) + 1;
    while (isOccupied(l, t)) t++;
    trackMap.set(n.id, t);
    occupy(l, t);
  }

  // 4. Scenario Lanes (when any node defines a laneLabel)
  const hasLanes = flatNodes.some(n => Boolean(n.laneLabel?.trim()));
  const phoneWidth = cardW + 8;
  const phoneHeight = cardH + CARD_HEADER_H;
  const nodeWidth = calloutW > 0 ? phoneWidth + 12 + calloutW : phoneWidth;
  const nodeHeight = phoneHeight + TERMINAL_EXTRA_H;

  const stepX = direction === 'horizontal' ? nodeWidth + GAP_PRIMARY : nodeWidth + GAP_SECONDARY;
  const stepY = direction === 'horizontal' ? nodeHeight + GAP_SECONDARY : nodeHeight + GAP_PRIMARY;

  const lanes: DagLaneBand[] = [];
  const laneTrackOffset = new Map<string, number>();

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
      // Re-pack tracks locally inside each lane
      const localOcc = new Set<string>();
      let maxLocalTrack = 0;
      for (const m of members) {
        const l = layerMap.get(m.id) ?? 0;
        let lt = 0;
        while (localOcc.has(`${l}:${lt}`)) lt++;
        localOcc.add(`${l}:${lt}`);
        maxLocalTrack = Math.max(maxLocalTrack, lt);
        trackMap.set(m.id, cursor + lt);
      }
      laneTrackOffset.set(label, cursor);
      const span = maxLocalTrack + 1;
      const maxLayer = Math.max(0, ...flatNodes.map(n => layerMap.get(n.id) ?? 0));
      if (direction === 'horizontal') {
        const y = CANVAS_PAD + cursor * stepY - LANE_PAD / 2;
        const height = span * stepY - GAP_SECONDARY + LANE_PAD;
        const width = (maxLayer + 1) * stepX - GAP_PRIMARY + LANE_HEADER_SIZE + LANE_PAD * 2;
        lanes.push({
          id: `lane:${label}`,
          label,
          x: CANVAS_PAD - LANE_PAD / 2,
          y,
          width: Math.max(width, nodeWidth + LANE_HEADER_SIZE + 40),
          height,
        });
      } else {
        const x = CANVAS_PAD + cursor * stepX - LANE_PAD / 2;
        const width = span * stepX - GAP_SECONDARY + LANE_PAD;
        const height = (maxLayer + 1) * stepY - GAP_PRIMARY + LANE_HEADER_SIZE + LANE_PAD * 2;
        lanes.push({
          id: `lane:${label}`,
          label,
          x,
          y: CANVAS_PAD - LANE_PAD / 2,
          width,
          height: Math.max(height, nodeHeight + LANE_HEADER_SIZE + 40),
        });
      }
      cursor += span;
    }
  }

  // 5. Compute final (x, y) coordinates, respecting manual (posX, posY) when present
  const layoutNodes: DagNodeLayout[] = [];
  const nodeMap = new Map<string, DagNodeLayout>();
  const laneOriginShiftX = hasLanes && direction === 'horizontal' ? LANE_HEADER_SIZE + 8 : 0;
  const laneOriginShiftY = hasLanes && direction === 'vertical' ? LANE_HEADER_SIZE + 8 : 0;

  let maxRight = 0;
  let maxBottom = 0;

  for (const n of flatNodes) {
    const layer = layerMap.get(n.id) ?? 0;
    const track = trackMap.get(n.id) ?? 0;
    const autoX =
      direction === 'horizontal'
        ? CANVAS_PAD + laneOriginShiftX + layer * stepX
        : CANVAS_PAD + laneOriginShiftX + track * stepX;
    const autoY =
      direction === 'horizontal'
        ? CANVAS_PAD + laneOriginShiftY + track * stepY
        : CANVAS_PAD + laneOriginShiftY + layer * stepY;

    const useManual = !ignoreManualPositions && n.posX != null && n.posY != null;
    const x = useManual ? Number(n.posX) : autoX;
    const y = useManual ? Number(n.posY) : autoY;

    const item: DagNodeLayout = {
      node: n,
      x,
      y,
      width: nodeWidth,
      height: nodeHeight,
      phoneWidth,
      phoneHeight,
      layer,
      track,
      indexLabel: indexLabels.get(n.id) ?? `${layoutNodes.length + 1}.`,
      isTerminal: isTerminalFlowNode(n, edges, flatNodes.length),
    };
    layoutNodes.push(item);
    nodeMap.set(n.id, item);

    maxRight = Math.max(maxRight, x + nodeWidth);
    maxBottom = Math.max(maxBottom, y + nodeHeight);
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
    canvasWidth: Math.max(760, Math.round(maxRight + CANVAS_PAD * 2)),
    canvasHeight: Math.max(520, Math.round(maxBottom + CANVAS_PAD * 2)),
  };
}

/**
 * Computes crisp SVG bezier curves & non-overlapping pill label anchor positions
 * for all 4 edge types (`main`, `branch`, `merge`, `loop_back`).
 */
export function computeEdgeGeometry(
  edge: RequirementFlowEdge,
  src: DagNodeLayout,
  dst: DagNodeLayout,
  direction: FlowLayoutDirection
): EdgeGeometry {
  const srcMidY = src.y + CARD_HEADER_H + (src.phoneHeight - CARD_HEADER_H) * 0.48;
  const dstMidY = dst.y + CARD_HEADER_H + (dst.phoneHeight - CARD_HEADER_H) * 0.48;
  const srcMidX = src.x + src.phoneWidth * 0.5;
  const dstMidX = dst.x + dst.phoneWidth * 0.5;

  if (edge.edgeType === 'loop_back') {
    if (direction === 'horizontal') {
      // Arc cleanly above both nodes so it never cuts across phone screens
      const sx = src.x + src.phoneWidth * 0.5;
      const sy = src.y + 4;
      const tx = dst.x + dst.phoneWidth * 0.5;
      const ty = dst.y + 4;
      const topY = Math.min(sy, ty) - 48;
      const d = `M ${sx} ${sy} C ${sx} ${topY}, ${tx} ${topY}, ${tx} ${ty}`;
      return { d, labelX: (sx + tx) / 2, labelY: topY + 12 };
    } else {
      // Arc cleanly to the left of both nodes in vertical mode
      const sx = src.x - 4;
      const sy = srcMidY;
      const tx = dst.x - 4;
      const ty = dstMidY;
      const leftX = Math.min(sx, tx) - 56;
      const d = `M ${sx} ${sy} C ${leftX} ${sy}, ${leftX} ${ty}, ${tx} ${ty}`;
      return { d, labelX: leftX + 10, labelY: (sy + ty) / 2 };
    }
  }

  if (edge.edgeType === 'merge') {
    if (direction === 'horizontal') {
      const sx = src.x + src.width;
      const sy = srcMidY;
      const tx = dst.x + dst.phoneWidth * 0.5;
      const ty = dst.y + dst.phoneHeight + 4;
      const ctrlX = Math.max(sx + 52, tx);
      const d = `M ${sx} ${sy} C ${ctrlX} ${sy}, ${tx} ${Math.max(sy, ty + 44)}, ${tx} ${ty}`;
      return {
        d,
        labelX: (sx + tx) * 0.55,
        labelY: (sy + ty) * 0.5 + 14,
      };
    } else {
      const sx = src.x - 4;
      const sy = src.y + src.phoneHeight * 0.65;
      const tx = dst.x + dst.width;
      const ty = dstMidY;
      const midX = (sx + tx) / 2;
      const d = `M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`;
      return { d, labelX: midX, labelY: (sy + ty) / 2 };
    }
  }

  // Standard forward edges: 'main' and 'branch'
  if (direction === 'horizontal') {
    const sx = src.x + src.width;
    const sy = srcMidY;
    const tx = dst.x - 4;
    const ty = dstMidY;
    const dx = Math.max(44, Math.abs(tx - sx) * 0.45);
    const d = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
    return {
      d,
      labelX: (sx + tx) / 2,
      labelY: (sy + ty) / 2 - (edge.edgeType === 'branch' ? 8 : 10),
    };
  } else {
    const sx = srcMidX;
    const sy = src.y + src.phoneHeight + 4;
    const tx = dstMidX;
    const ty = dst.y - 4;
    const dy = Math.max(40, Math.abs(ty - sy) * 0.45);
    const d = `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
    return {
      d,
      labelX: (sx + tx) / 2,
      labelY: (sy + ty) / 2,
    };
  }
}

export function snapToGrid(value: number, grid = 16): number {
  return Math.round(value / grid) * grid;
}
