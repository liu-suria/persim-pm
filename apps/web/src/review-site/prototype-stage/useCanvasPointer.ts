import { useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { snapToGrid, type FlowchartNodeLayout } from './flow-dag-layout';

/**
 * Which canvas nodes are on screen, and the one nearest the viewport centre (the navigator marks it as
 * "where you are"). Recomputed on scroll and resize, at most once per frame.
 */
export function useViewportFocus(viewportRef: RefObject<HTMLDivElement | null>, nodes: FlowchartNodeLayout[], scale: number) {
  const [visibleNodeIds, setVisibleNodeIds] = useState<Set<string>>(() => new Set());
  const [viewportFocusNodeId, setViewportFocusNodeId] = useState<string | null>(null);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let raf = 0;
    const syncViewport = () => {
      raf = 0;
      const vLeft = el.scrollLeft / scale;
      const vTop = el.scrollTop / scale;
      const vRight = (el.scrollLeft + el.clientWidth) / scale;
      const vBottom = (el.scrollTop + el.clientHeight) / scale;
      const centerX = (vLeft + vRight) / 2;
      const centerY = (vTop + vBottom) / 2;
      const vis = new Set<string>();
      let bestId: string | null = null;
      let bestDist = Infinity;
      for (const item of nodes) {
        const overlaps = item.x + item.width > vLeft && item.x < vRight && item.y + item.height > vTop && item.y < vBottom;
        if (!overlaps) continue;
        vis.add(item.node.id);
        const dist = Math.hypot(item.x + item.width / 2 - centerX, item.y + item.height / 2 - centerY);
        if (dist < bestDist) {
          bestDist = dist;
          bestId = item.node.id;
        }
      }
      setVisibleNodeIds(vis);
      if (bestId) setViewportFocusNodeId(bestId);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(syncViewport);
    };
    syncViewport();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [viewportRef, nodes, scale]);
  return { visibleNodeIds, viewportFocusNodeId };
}

const PAN_IGNORE = 'button, a, input, select, textarea, [role="button"], [data-canvas-interactive]';

/** Drag the empty canvas to scroll it. Presses on anything matching `ignore` (controls by default) are left alone. */
export function useBackgroundPan(viewportRef: RefObject<HTMLDivElement | null>, ignore: string = PAN_IGNORE) {
  const [isPanning, setIsPanning] = useState(false);
  const panRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: globalThis.MouseEvent) => {
      const pan = panRef.current;
      const el = viewportRef.current;
      if (!pan || !el) return;
      el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
      el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
    };
    const onUp = () => {
      panRef.current = null;
      setIsPanning(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isPanning, viewportRef]);
  const startPan = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(ignore)) return;
    const el = viewportRef.current;
    if (!el) return;
    panRef.current = { startX: e.clientX, startY: e.clientY, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop };
    setIsPanning(true);
  };
  return { isPanning, startPan };
}

type NodeDrag = {
  nodeId: string;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  curX: number;
  curY: number;
  moved: boolean;
};

/**
 * Drag a node: it only counts as a drag after 5px (otherwise it was a click), follows the pointer at the
 * current zoom, then snaps to a 16px grid and commits if it moved at least 4px from where it started.
 */
export function useNodeDrag(scale: number, onCommit: (nodeId: string, posX: number, posY: number) => void) {
  const [dragging, setDragging] = useState<NodeDrag | null>(null);
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: globalThis.MouseEvent) => {
      const dx = (e.clientX - dragging.startClientX) / scale;
      const dy = (e.clientY - dragging.startClientY) / scale;
      const moved = dragging.moved || Math.hypot(e.clientX - dragging.startClientX, e.clientY - dragging.startClientY) >= 5;
      if (!moved) return;
      const nextX = Math.max(16, Math.round(dragging.originX + dx));
      const nextY = Math.max(16, Math.round(dragging.originY + dy));
      setDragging(prev => (prev ? { ...prev, curX: nextX, curY: nextY, moved: true } : null));
    };
    const onUp = () => {
      const wasMoved = dragging.moved;
      const snappedX = Math.max(16, snapToGrid(dragging.curX, 16));
      const snappedY = Math.max(16, snapToGrid(dragging.curY, 16));
      const nodeId = dragging.nodeId;
      setDragging(null);
      if (wasMoved && (Math.abs(snappedX - dragging.originX) >= 4 || Math.abs(snappedY - dragging.originY) >= 4)) {
        onCommit(nodeId, snappedX, snappedY);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, scale, onCommit]);
  const startDrag = (nodeId: string, x: number, y: number, e: MouseEvent<HTMLDivElement>) =>
    setDragging({ nodeId, startClientX: e.clientX, startClientY: e.clientY, originX: x, originY: y, curX: x, curY: y, moved: false });
  return { dragging, startDrag };
}
