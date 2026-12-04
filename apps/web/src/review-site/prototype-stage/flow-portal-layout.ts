import type { ResolvedFlowJump } from './flow-links';
import { CANVAS_PHONE_H, type FlowchartLayoutResult } from './flow-dag-layout';

/**
 * Where the cross-flow jump blocks go on the canvas, and the dashed connector to each: beside the screen
 * that jumps (or below it), aligned to the measured jump button when known, never overlapping a card or
 * another block. Grows the canvas to fit. Returns no blocks when jumping to other flows is unavailable.
 */
export function computePortalLayout({ layout, jumpsByNodeId, trailingNextFlows, enabled, measuredPortalYs, frameHeight = CANVAS_PHONE_H }: {
  layout: FlowchartLayoutResult;
  jumpsByNodeId?: Map<string, ResolvedFlowJump[]>;
  trailingNextFlows?: ResolvedFlowJump[];
  enabled: boolean;
  measuredPortalYs: Record<string, number>;
  frameHeight?: number;
}) {
  const blocks: Array<{
    key: string;
    jump: ResolvedFlowJump;
    sourceLabel?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    pathD: string;
    labelX: number;
    labelY: number;
  }> = [];
  let maxRight = layout.canvasWidth;
  let maxBottom = layout.canvasHeight;
  if (!enabled) return { blocks, canvasWidth: maxRight, canvasHeight: maxBottom };

  const PORTAL_W = 280;
  const PORTAL_H_ROW = 104;
  const PORTAL_H_STACK = 88;
  const lastPageLayout = [...layout.nodes]
    .filter(n => n.kind === 'page')
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .pop();
  const hasDownstreamMain = new Set(
    layout.edges.filter(e => e.edgeType === 'main').map(e => e.sourceNodeId)
  );

  // Global 2D AABB occupied rectangles (all layout nodes + already-placed portal blocks)
  // Guarantees mathematically ZERO overlap between any portal block and any card/portal!
  const occupied: Array<{ left: number; top: number; right: number; bottom: number }> =
    layout.nodes.map(n => ({
      left: n.x - 16,
      top: n.y - 16,
      right: n.x + n.width + 16,
      bottom: n.y + n.height + 16,
    }));
  const overlaps = (l: number, t: number, r: number, b: number) =>
    occupied.find(o => l < o.right && r > o.left && t < o.bottom && b > o.top);

  // Track rightmost X occupied on each layout row so right-side portals never overlap branch cards
  const rowMaxRight = new Map<number, number>();
  for (const n of layout.nodes) {
    rowMaxRight.set(n.row, Math.max(rowMaxRight.get(n.row) ?? 0, n.x + n.width));
  }

  // Sort page & decision nodes left-to-right, top-to-bottom for deterministic, tidy placement
  const sortedPortalHosts = [...layout.nodes]
    .filter(n => n.kind === 'page' || n.kind === 'decision')
    .sort((a, b) => a.row - b.row || a.x - b.x);

  let belowGroupIdx = 0;
  for (const item of sortedPortalHosts) {
    const isLast = lastPageLayout?.node.id === item.node.id;
    const rawJumps = [
      ...(jumpsByNodeId?.get(item.node.id) ?? []),
      ...(isLast ? (trailingNextFlows ?? []) : []),
    ].filter(j => j.source === 'explicit');
    const deduped = rawJumps.filter(
      (j, idx, arr) => arr.findIndex(x => x.targetFlow.id === j.targetFlow.id) === idx
    );
    if (deduped.length === 0) continue;

    const placeBelow = item.kind === 'decision' || isLast || !hasDownstreamMain.has(item.node.id);
    if (placeBelow) {
      // Pull line DOWN from bottom center of phone card into a non-overlapping horizontal row
      const startX = Math.round(item.x + item.width / 2);
      const startY = Math.round(item.y + item.height);
      const busY = startY + 46 + (belowGroupIdx % 3) * 10;
      const targetY = startY + 86;
      belowGroupIdx += 1;
      const gap = 24;
      let cursorX = Math.max(24, item.x);
      deduped.forEach(jump => {
        let bx = cursorX;
        const by = targetY;
        // Slide right until guaranteed collision-free with all cards & earlier portal blocks
        for (let guard = 0; guard < 40; guard++) {
          const hit = overlaps(bx, by, bx + PORTAL_W, by + PORTAL_H_ROW);
          if (!hit) break;
          bx = Math.ceil(hit.right + gap);
        }
        occupied.push({
          left: bx - 8,
          top: by - 8,
          right: bx + PORTAL_W + 8,
          bottom: by + PORTAL_H_ROW + 8,
        });
        cursorX = bx + PORTAL_W + gap;
        const endX = Math.round(bx + PORTAL_W / 2);
        const pathD =
          Math.abs(endX - startX) <= 2
            ? `M ${startX} ${startY} L ${endX} ${by}`
            : `M ${startX} ${startY} L ${startX} ${busY} L ${endX} ${busY} L ${endX} ${by}`;
        blocks.push({
          key: `portal:${item.node.id}:${jump.id}`,
          jump,
          x: bx,
          y: by,
          width: PORTAL_W,
          height: PORTAL_H_ROW,
          pathD,
          labelX: Math.round((startX + endX) / 2),
          labelY: busY,
        });
        maxRight = Math.max(maxRight, bx + PORTAL_W + 48);
        maxBottom = Math.max(maxBottom, by + PORTAL_H_ROW + 56);
      });
    } else {
      // Place portal stack right beside the REAL button's vertical center (measured via DOM getBoundingClientRect!)
      // If a sibling card occupies the right slot on the same row, drop right below that sibling cleanly.
      const rightEdge = rowMaxRight.get(item.row) ?? item.x + item.width;
      const hasRightSiblings = rightEdge > item.x + item.width + 20;
      const bx = item.x + item.width + 68;
      const busX = bx - 30;
      const gap = 16;
      const phoneTopY = item.y + 34;

      // Sort portals by their measured button Y ratio top-to-bottom so connectors never cross!
      const orderedJumps = [...deduped].sort((a, b) => {
        const ya = measuredPortalYs[`portal:${item.node.id}:${a.id}`] ?? 0.35;
        const yb = measuredPortalYs[`portal:${item.node.id}:${b.id}`] ?? 0.35;
        return ya - yb;
      });

      let cursorY = hasRightSiblings ? item.y + item.height + 36 : item.y + 32;
      const dropY = Math.round(item.y + item.height + 24);

      orderedJumps.forEach(jump => {
        const pKey = `portal:${item.node.id}:${jump.id}`;
        const yRatio = measuredPortalYs[pKey];
        const anchorY =
          !hasRightSiblings && yRatio != null
            ? Math.round(phoneTopY + frameHeight * yRatio)
            : Math.round(item.y + Math.min(200, item.height * 0.3));

        let by =
          !hasRightSiblings && yRatio != null
            ? Math.max(
                item.y + 28,
                Math.min(item.y + item.height - PORTAL_H_STACK, Math.round(anchorY - PORTAL_H_STACK / 2))
              )
            : cursorY;

        for (let guard = 0; guard < 40; guard++) {
          const hit = overlaps(bx, by, bx + PORTAL_W, by + PORTAL_H_STACK);
          if (!hit) break;
          by = Math.ceil(hit.bottom + gap);
        }
        occupied.push({
          left: bx - 8,
          top: by - 8,
          right: bx + PORTAL_W + 8,
          bottom: by + PORTAL_H_STACK + 8,
        });
        cursorY = Math.max(cursorY, by + PORTAL_H_STACK + gap);
        const endY = Math.round(by + PORTAL_H_STACK / 2);

        const startX = hasRightSiblings
          ? Math.round(item.x + item.width - 36)
          : Math.round(item.x + item.width);
        const startY = hasRightSiblings ? Math.round(item.y + item.height) : anchorY;

        const pathD = hasRightSiblings
          ? `M ${startX} ${startY} L ${startX} ${dropY} L ${busX} ${dropY} L ${busX} ${endY} L ${bx} ${endY}`
          : Math.abs(endY - startY) <= 4
            ? `M ${startX} ${endY} L ${bx} ${endY}`
            : `M ${startX} ${startY} L ${busX} ${startY} L ${busX} ${endY} L ${bx} ${endY}`;
        blocks.push({
          key: pKey,
          jump,
          sourceLabel: item.node.page ? `${item.node.page.code} ${item.node.page.title}` : '',
          x: bx,
          y: by,
          width: PORTAL_W,
          height: PORTAL_H_STACK,
          pathD,
          labelX: Math.round((startX + busX) / 2),
          labelY: hasRightSiblings ? dropY : startY,
        });
        maxRight = Math.max(maxRight, bx + PORTAL_W + 48);
        maxBottom = Math.max(maxBottom, by + PORTAL_H_STACK + 48);
      });
    }
  }

  return { blocks, canvasWidth: maxRight, canvasHeight: maxBottom };
}
