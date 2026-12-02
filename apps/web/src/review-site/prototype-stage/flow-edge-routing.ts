import type { RequirementFlowEdge } from '@persim/shared';
import type { EdgeGeometry, FlowchartLayoutResult, FlowchartNodeLayout } from './flow-dag-layout';

/**
 * Edge routing for the Flow Canvas: crisp orthogonal paths with rounded corners that step around the
 * nodes in their way. Layout (where nodes sit) lives in flow-dag-layout; this only draws between them.
 */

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
function computeOrthogonalEdgeGeometry(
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

/** Every drawable edge of a layout with its path; edges into the same node get spread apart (sibling index). */
export function computeEdgeGeometries(layout: FlowchartLayoutResult) {
  const targetCount = new Map<string, number>();
  return layout.edges.map(edge => {
    const src = layout.nodeMap.get(edge.sourceNodeId);
    const dst = layout.nodeMap.get(edge.targetNodeId);
    if (!src || !dst) return null;
    const sibIdx = targetCount.get(edge.targetNodeId) ?? 0;
    targetCount.set(edge.targetNodeId, sibIdx + 1);
    return { edge, src, dst, geom: computeOrthogonalEdgeGeometry(edge, src, dst, layout.nodes, sibIdx) };
  }).filter((x): x is NonNullable<typeof x> => Boolean(x));
}
