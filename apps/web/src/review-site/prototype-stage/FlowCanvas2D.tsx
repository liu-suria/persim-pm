import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Flag,
  Link2,
  Maximize2,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FlowEdgeType,
  RequirementFlowEdge,
} from '@persim/shared';
import type {
  PendingPin,
  ReviewAnnotation,
  ReviewFlowNode,
  ReviewRequirementFlow,
} from '../types';
import { CHANGE_ROLE_META, type PageChangeRole } from '../../lib/flow-roles';
import { LazyStoryboardFrame } from './LazyStoryboardFrame';
import type { ResolvedFlowJump } from './flow-links';
import {
  computeFlowchartTBLayout,
  EDGE_STYLE_META,
  getFlowNodeKind,
  getFlowNodeLabel,
  getFlowNodeShortRef,
  snapToGrid,
  type FlowchartNodeLayout,
} from './flow-dag-layout';
import { computeOrthogonalEdgeGeometry } from './flow-edge-routing';

export interface FlowCanvas2DProps {
  flow: ReviewRequirementFlow;
  edges: RequirementFlowEdge[];
  nodeOverrides: Record<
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
  zoomPct: number;
  onZoomPctChange: (next: number) => void;
  fitWidthCounter: number;
  canEditCanvas: boolean;
  roleFilter?: PageChangeRole | 'all';
  assetMapMode?: boolean;
  previewNewerScreens?: boolean;
  pinMode: boolean;
  annotations?: ReviewAnnotation[];
  onCapturePin?: (pin: PendingPin) => void;
  onOpenAnnotations?: () => void;
  highlightedNodeId: string | null;
  selectedNodeId: string | null;
  onSelectNodeId: (nodeId: string | null) => void;
  connectEditorNodeId: string | null;
  onSetConnectEditorNodeId: (nodeId: string | null) => void;
  registerScrollToStep?: (fn: ((nodeId: string) => void) | null) => void;
  onPulseNodeHighlight: (nodeId: string) => void;
  onCommitNodePosition: (nodeId: string, posX: number, posY: number) => void;
  onToggleTerminal: (nodeId: string, nextTerminal: boolean) => void;
  onRenameNodeLabel: (nodeId: string, nextLabel: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onAddEdge: (edge: {
    sourceNodeId: string;
    targetNodeId: string;
    edgeType: FlowEdgeType;
    conditionLabel: string;
    triggerLabel: string;
  }) => void;
  onDeleteEdge: (edgeId: string) => void;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onOpenSingle: (pageId: string) => void;
  jumpsByNodeId?: Map<string, ResolvedFlowJump[]>;
  trailingNextFlows?: ResolvedFlowJump[];
  onJumpToFlow?: (targetFlow: ReviewRequirementFlow, targetPageId?: string) => void;
}

const EDGE_TYPE_OPTIONS: Array<{ value: FlowEdgeType; label: string }> = [
  { value: 'main', label: '主干 (↓)' },
  { value: 'branch', label: '分支 (↳)' },
  { value: 'merge', label: '合流 (↪)' },
  { value: 'loop_back', label: '回环 (↺)' },
];

const NATIVE_PHONE_W = 390;
const NATIVE_PHONE_H = 844;
const CANVAS_PHONE_W = 340;
const CANVAS_PHONE_SCALE = CANVAS_PHONE_W / NATIVE_PHONE_W;
const CANVAS_PHONE_H = Math.round(NATIVE_PHONE_H * CANVAS_PHONE_SCALE);

const ROLE_ACCENT_COLOR: Record<PageChangeRole, string> = {
  new: '#16a34a',
  modified: '#f59e0b',
  reused: '#94a3b8',
};

/** Resolve entry spotlight caption, DOM-lookup keywords, and fallback coordinates (`nodeLabel` starts with `入口：`). */
function resolveEntryHighlight(nodeLabel?: string | null): {
  caption: string;
  keywords: string[];
  style: { top: string; left: string; width: string; height: string };
} | null {
  const raw = (nodeLabel ?? '').trim();
  if (!raw.startsWith('入口：') && !raw.startsWith('入口:')) return null;
  const caption = raw.replace(/^入口[:：]\s*/, '') || '流程入口';
  const parts = caption.split(/[·・\-\s/]+/).map(s => s.trim()).filter(Boolean);
  const tail = parts[parts.length - 1] || caption;
  if (/家庭维修/.test(caption)) {
    return { caption, keywords: ['家庭维修', tail], style: { top: '50.5%', left: '3%', width: '19.5%', height: '10.5%' } };
  }
  if (/服务包/.test(caption) && /首页/.test(caption)) {
    return { caption, keywords: ['服务包', tail], style: { top: '31%', left: '4%', width: '92%', height: '17%' } };
  }
  if (/服务包/.test(caption)) {
    return { caption, keywords: ['我的服务包', '服务包', '优惠券与服务包', tail], style: { top: '46%', left: '3%', width: '94%', height: '15.5%' } };
  }
  if (/订单/.test(caption)) {
    return { caption, keywords: ['全部订单', '我的订单', tail], style: { top: '27.5%', left: '3%', width: '94%', height: '16.5%' } };
  }
  if (/创建维修报价|报价/.test(caption)) {
    return { caption, keywords: ['创建维修报价', tail], style: { top: '87.5%', left: '42%', width: '54%', height: '9.5%' } };
  }
  return { caption, keywords: [tail, caption], style: { top: '16%', left: '6%', width: '88%', height: '14%' } };
}

export function FlowCanvas2D({
  flow,
  edges,
  nodeOverrides,
  zoomPct,
  onZoomPctChange,
  fitWidthCounter,
  canEditCanvas,
  roleFilter = 'all',
  assetMapMode = false,
  previewNewerScreens = false,
  pinMode,
  annotations = [],
  onCapturePin,
  onOpenAnnotations,
  highlightedNodeId,
  selectedNodeId,
  onSelectNodeId,
  connectEditorNodeId,
  onSetConnectEditorNodeId,
  registerScrollToStep,
  onPulseNodeHighlight,
  onCommitNodePosition,
  onToggleTerminal,
  onRenameNodeLabel,
  onDeleteNode,
  onAddEdge,
  onDeleteEdge,
  buildRenderUrl,
  onOpenSingle,
  jumpsByNodeId,
  trailingNextFlows,
  onJumpToFlow,
}: FlowCanvas2DProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
  const [rightPaneOpen, setRightPaneOpen] = useState(true);

  // Track last selected page node so clicking an entry/decision node doesn't blank the phone preview
  const [lastPageNodeId, setLastPageNodeId] = useState<string | null>(null);

  // Live drag position override (distinguishes click vs drag via 4px threshold)
  const [dragging, setDragging] = useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    curX: number;
    curY: number;
    moved: boolean;
  } | null>(null);

  // Connect / Edge Editor form state
  const [newTargetId, setNewTargetId] = useState<string>('');
  const [newEdgeType, setNewEdgeType] = useState<FlowEdgeType>('branch');
  const [newConditionLabel, setNewConditionLabel] = useState<string>('');
  const [newTriggerLabel, setNewTriggerLabel] = useState<string>('');
  const [labelDraft, setLabelDraft] = useState<string>('');

  const scale = zoomPct / 100;

  const effectiveOverrides = useMemo(() => {
    if (!dragging || !dragging.moved) return nodeOverrides;
    return {
      ...nodeOverrides,
      [dragging.nodeId]: {
        ...(nodeOverrides[dragging.nodeId] ?? {}),
        posX: dragging.curX,
        posY: dragging.curY,
      },
    };
  }, [nodeOverrides, dragging]);

  // Real-time viewport tracking so the right-side Global Module Map highlights where you are
  const [visibleNodeIds, setVisibleNodeIds] = useState<Set<string>>(() => new Set());
  const [viewportFocusNodeId, setViewportFocusNodeId] = useState<string | null>(null);
  const [measuredEntryRects, setMeasuredEntryRects] = useState<
    Record<string, { top: string; left: string; width: string; height: string }>
  >({});
  const [measuredPortalYs, setMeasuredPortalYs] = useState<Record<string, number>>({});

  const layout = useMemo(
    () =>
      computeFlowchartTBLayout({
        flow,
        edgesOverride: edges,
        nodeOverrides: effectiveOverrides,
        mode: 'phone',
      }),
    [flow, edges, effectiveOverrides]
  );

  // Compute standalone Cross-Flow Portal Blocks connected by orthogonal dashed indigo arrows (zero overlap!)
  const portalLayout = useMemo(() => {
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
    if (!onJumpToFlow) return { blocks, canvasWidth: maxRight, canvasHeight: maxBottom };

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
              ? Math.round(phoneTopY + CANVAS_PHONE_H * yRatio)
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
  }, [layout, jumpsByNodeId, trailingNextFlows, onJumpToFlow, measuredPortalYs]);

  // Compact module-box layout for the Right Global Navigator Map
  const navLayout = useMemo(
    () =>
      computeFlowchartTBLayout({
        flow,
        edgesOverride: edges,
        ignoreManualPositions: true,
        mode: 'compact',
      }),
    [flow, edges]
  );

  // Track which phone nodes are currently visible in the left canvas viewport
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

      for (const item of layout.nodes) {
        const overlaps =
          item.x + item.width > vLeft &&
          item.x < vRight &&
          item.y + item.height > vTop &&
          item.y < vBottom;
        if (overlaps) {
          vis.add(item.node.id);
          const dist = Math.hypot(
            item.x + item.width / 2 - centerX,
            item.y + item.height / 2 - centerY
          );
          if (dist < bestDist) {
            bestDist = dist;
            bestId = item.node.id;
          }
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
  }, [layout.nodes, scale]);

  // Keep lastPageNodeId synced whenever a page node is selected or flow changes
  useEffect(() => {
    const selectedLayout = selectedNodeId ? layout.nodeMap.get(selectedNodeId) : undefined;
    if (selectedLayout && selectedLayout.kind === 'page' && selectedLayout.node.pageId) {
      setLastPageNodeId(selectedLayout.node.id);
      return;
    }
    if (!lastPageNodeId || !layout.nodeMap.has(lastPageNodeId)) {
      const firstPage = layout.nodes.find(n => n.kind === 'page' && n.node.pageId);
      setLastPageNodeId(firstPage?.node.id ?? null);
    }
  }, [selectedNodeId, layout.nodeMap, layout.nodes, lastPageNodeId]);

  // Reset connect editor fields when opening for a node
  useEffect(() => {
    if (!connectEditorNodeId) return;
    const item = layout.nodeMap.get(connectEditorNodeId);
    if (!item) return;
    const firstOther = layout.nodes.find(n => n.node.id !== connectEditorNodeId);
    setNewTargetId(firstOther?.node.id ?? '');
    setNewEdgeType(item.kind === 'decision' ? 'branch' : 'main');
    setNewConditionLabel('');
    setNewTriggerLabel('');
    setLabelDraft(getFlowNodeLabel(item.node));
  }, [connectEditorNodeId]);

  // Background drag-to-pan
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
  }, [isPanning]);

  // Live node dragging with 16px snap grid on mouseup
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
        onCommitNodePosition(nodeId, snappedX, snappedY);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, scale, onCommitNodePosition]);

  // Fit-to-width when requested from toolbar
  useEffect(() => {
    if (fitWidthCounter === 0) return;
    const el = viewportRef.current;
    if (!el || layout.nodes.length === 0) return;
    const pad = 48;
    const fitScaleX = (el.clientWidth - pad) / Math.max(1, layout.canvasWidth);
    const nextPct = Math.min(110, Math.max(55, Math.round((fitScaleX * 100) / 5) * 5));
    onZoomPctChange(nextPct);
    requestAnimationFrame(() => {
      el.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    });
  }, [fitWidthCounter]);

  const scrollToNode = (nodeId: string) => {
    const item = layout.nodeMap.get(nodeId);
    const el = viewportRef.current;
    if (!item || !el) return;
    const targetLeft = Math.max(0, item.x * scale - el.clientWidth / 2 + (item.width * scale) / 2);
    const targetTop = Math.max(0, item.y * scale - el.clientHeight / 2 + (item.height * scale) / 2);
    el.scrollTo({ left: targetLeft, top: targetTop, behavior: 'smooth' });
    onPulseNodeHighlight(nodeId);
  };

  // Register step quick-jump scroll handler
  useEffect(() => {
    if (!registerScrollToStep) return;
    registerScrollToStep((nodeId: string) => {
      onSelectNodeId(nodeId);
      scrollToNode(nodeId);
    });
    return () => registerScrollToStep(null);
  }, [registerScrollToStep, layout.nodeMap, scale, onPulseNodeHighlight, onSelectNodeId]);

  const outgoingByNode = useMemo(() => {
    const map = new Map<string, RequirementFlowEdge[]>();
    for (const e of layout.edges) {
      const list = map.get(e.sourceNodeId) ?? [];
      list.push(e);
      map.set(e.sourceNodeId, list);
    }
    return map;
  }, [layout.edges]);

  // Precompute edge geometries with sibling indices for clean bus spacing
  const edgeGeometries = useMemo(() => {
    const targetCount = new Map<string, number>();
    return layout.edges.map(edge => {
      const src = layout.nodeMap.get(edge.sourceNodeId);
      const dst = layout.nodeMap.get(edge.targetNodeId);
      if (!src || !dst) return null;
      const sibIdx = targetCount.get(edge.targetNodeId) ?? 0;
      targetCount.set(edge.targetNodeId, sibIdx + 1);
      const geom = computeOrthogonalEdgeGeometry(edge, src, dst, layout.nodes, sibIdx);
      return { edge, src, dst, geom };
    }).filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [layout.edges, layout.nodeMap, layout.nodes]);

  const handleSaveEdge = () => {
    if (!connectEditorNodeId || !newTargetId || connectEditorNodeId === newTargetId) return;
    onAddEdge({
      sourceNodeId: connectEditorNodeId,
      targetNodeId: newTargetId,
      edgeType: newEdgeType,
      conditionLabel: newConditionLabel.trim(),
      triggerLabel: newTriggerLabel.trim(),
    });
    setNewConditionLabel('');
    setNewTriggerLabel('');
  };

  // Resolve active page node for the Right Live Phone Preview Pane
  const activePreviewNodeLayout: FlowchartNodeLayout | null = useMemo(() => {
    if (selectedNodeId) {
      const sel = layout.nodeMap.get(selectedNodeId);
      if (sel && sel.kind === 'page' && sel.node.page) return sel;
    }
    if (lastPageNodeId) {
      const last = layout.nodeMap.get(lastPageNodeId);
      if (last && last.kind === 'page' && last.node.page) return last;
    }
    return layout.nodes.find(n => n.kind === 'page' && Boolean(n.node.page)) ?? null;
  }, [selectedNodeId, lastPageNodeId, layout.nodeMap, layout.nodes]);

  const previewNode = activePreviewNodeLayout?.node ?? null;
  const previewOutgoing = previewNode ? outgoingByNode.get(previewNode.id) ?? [] : [];

  const handleJumpToTargetNode = (targetId: string) => {
    onSelectNodeId(targetId);
    scrollToNode(targetId);
  };

  return (
    <div className="relative m-2 flex min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-200/90 bg-[#f8fafc] shadow-xs">
      {/* LEFT AREA: Top-to-Bottom Orthogonal Flowchart Canvas */}
      <div
        ref={viewportRef}
        onWheel={e => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const delta = e.deltaY > 0 ? -10 : 10;
            onZoomPctChange(Math.min(150, Math.max(50, zoomPct + delta)));
          }
        }}
        onMouseDown={e => {
          if (e.button !== 0 || dragging) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a, input, select, textarea, [role="button"], [data-canvas-interactive]')) {
            return;
          }
          const el = viewportRef.current;
          if (!el) return;
          panRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            scrollLeft: el.scrollLeft,
            scrollTop: el.scrollTop,
          };
          setIsPanning(true);
        }}
        className={`relative min-h-0 min-w-0 flex-1 overflow-auto ${
          isPanning ? 'cursor-grabbing select-none' : 'cursor-grab'
        }`}
        style={{
          backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Scaled Canvas Container (left-aligned with subtle margin) */}
        <div
          className="relative"
          style={{
            width: Math.round(portalLayout.canvasWidth * scale),
            height: Math.round(portalLayout.canvasHeight * scale),
          }}
        >
          <div
            className="relative origin-top-left"
            style={{
              width: portalLayout.canvasWidth,
              height: portalLayout.canvasHeight,
              transform: `scale(${scale})`,
            }}
          >
            {/* 1. Optional Scenario Swimlane Bands */}
            {layout.lanes.map((lane, idx) => (
              <div
                key={lane.id}
                className={`pointer-events-none absolute rounded-xl border border-slate-200/80 ${
                  idx % 2 === 0 ? 'bg-white/60' : 'bg-slate-100/50'
                }`}
                style={{
                  left: lane.x,
                  top: lane.y,
                  width: lane.width,
                  height: lane.height,
                }}
              >
                <div className="inline-flex items-center gap-1.5 rounded-br-lg rounded-tl-xl border-b border-r border-slate-200/90 bg-white/95 px-2.5 py-1 text-[10.5px] font-bold text-slate-600">
                  <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                  <span>{lane.label}</span>
                </div>
              </div>
            ))}

            {/* 2. SVG 90° Orthogonal Blue Bus Edges + Cross-Flow Portal Connectors */}
            <svg
              width={portalLayout.canvasWidth}
              height={portalLayout.canvasHeight}
              className="pointer-events-none absolute inset-0 overflow-visible"
            >
              <defs>
                {(Object.keys(EDGE_STYLE_META) as FlowEdgeType[]).map(type => {
                  const style = EDGE_STYLE_META[type];
                  return (
                    <g key={type}>
                      <marker
                        id={style.markerId}
                        viewBox="0 0 10 10"
                        refX="8.5"
                        refY="5"
                        markerWidth="6.5"
                        markerHeight="6.5"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1.4 L 8.8 5 L 0 8.6 z" fill={style.stroke} />
                      </marker>
                      <marker
                        id={style.activeMarkerId}
                        viewBox="0 0 10 10"
                        refX="8.5"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1.4 L 8.8 5 L 0 8.6 z" fill={style.activeStroke} />
                      </marker>
                    </g>
                  );
                })}
              </defs>

              {edgeGeometries.map(({ edge, geom }) => {
                const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
                const isConnectedToSelection =
                  Boolean(selectedNodeId) &&
                  (edge.sourceNodeId === selectedNodeId || edge.targetNodeId === selectedNodeId);
                return (
                  <path
                    key={edge.id}
                    d={geom.d}
                    fill="none"
                    stroke={isConnectedToSelection ? style.activeStroke : style.stroke}
                    strokeWidth={isConnectedToSelection ? 2.2 : 1.75}
                    strokeDasharray={style.dasharray}
                    markerEnd={`url(#${isConnectedToSelection ? style.activeMarkerId : style.markerId})`}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}

              {/* Cross-Flow Portal Dashed Indigo Connectors */}
              {portalLayout.blocks.map(pb => (
                <path
                  key={`line:${pb.key}`}
                  d={pb.pathD}
                  fill="none"
                  stroke="#6366f1"
                  strokeWidth={1.85}
                  strokeDasharray="6 4"
                  markerEnd="url(#flow-arrow-loop)"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </svg>

            {/* 3. Crisp White Condition / Trigger Pill Labels */}
            {edgeGeometries.map(({ edge, geom }) => {
              const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
              const rawText = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
              const labelText =
                rawText ||
                (edge.edgeType === 'merge'
                  ? '合流'
                  : edge.edgeType === 'loop_back'
                    ? '返回'
                    : '');
              if (!labelText) return null;
              return (
                <div
                  key={`lbl:${edge.id}`}
                  className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
                  style={{ left: geom.labelX, top: geom.labelY }}
                >
                  <span
                    className="inline-block max-w-[140px] truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-2xs"
                    style={{
                      backgroundColor: style.pillBg,
                      borderColor: style.pillBorder,
                      color: style.pillText,
                    }}
                    title={labelText}
                  >
                    {labelText}
                  </span>
                </div>
              );
            })}

            {/* 4. Compact Flowchart Nodes (entry / decision / page) */}
            {layout.nodes.map(item => {
              const { node, kind } = item;
              const isSelected = selectedNodeId === node.id || (kind === 'page' && activePreviewNodeLayout?.node.id === node.id && !selectedNodeId);
              const isHighlighted = highlightedNodeId === node.id;
              const isDraggingThis = dragging?.nodeId === node.id && dragging.moved;
              const isConnectOpen = connectEditorNodeId === node.id;
              const outgoing = outgoingByNode.get(node.id) ?? [];

              const startDrag = (e: MouseEvent<HTMLDivElement>) => {
                if (!canEditCanvas || e.button !== 0) return;
                const target = e.target as HTMLElement | null;
                if (target?.closest('button, input, select, textarea')) return;
                e.stopPropagation();
                setDragging({
                  nodeId: node.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  originX: item.x,
                  originY: item.y,
                  curX: item.x,
                  curY: item.y,
                  moved: false,
                });
              };

              const handleClick = (e: MouseEvent<HTMLDivElement>) => {
                e.stopPropagation();
                onSelectNodeId(node.id);
                if (kind === 'page' && node.pageId) {
                  setLastPageNodeId(node.id);
                }
              };

              const handleDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
                e.stopPropagation();
                if (kind === 'page' && node.pageId) {
                  onOpenSingle(node.pageId);
                }
              };

              const role = node.nodeRole;
              const roleMeta = CHANGE_ROLE_META[role];
              const dimmed = kind === 'page' && roleFilter !== 'all' && role !== roleFilter;

              return (
                <div
                  key={node.id}
                  data-canvas-interactive
                  className={`absolute transition-opacity ${
                    isDraggingThis ? 'z-40' : isConnectOpen ? 'z-30' : isSelected ? 'z-20' : 'z-10'
                  } ${dimmed ? 'opacity-30' : ''}`}
                  style={{ left: item.x, top: item.y, width: item.width }}
                >
                  {/* ENTRY NODE (160 × 48) */}
                  {kind === 'entry' && (
                    <div
                      onMouseDown={startDrag}
                      onClick={handleClick}
                      title={getFlowNodeLabel(node)}
                      className={`group relative flex cursor-pointer items-center justify-center rounded-[6px] border px-3 text-center transition ${
                        isSelected
                          ? 'border-[#0284c7] bg-[#e2e8f0] ring-2 ring-[#0284c7]/30'
                          : isHighlighted
                            ? 'border-violet-500 bg-[#f1f5f9] ring-2 ring-violet-400/40'
                            : 'border-[#cbd5e1] bg-[#f1f5f9] hover:border-slate-400 hover:bg-[#e5e7eb]'
                      }`}
                      style={{ width: item.width, height: item.height }}
                    >
                      <span className="line-clamp-2 text-[12px] font-bold leading-tight text-slate-700">
                        {getFlowNodeLabel(node)}
                      </span>
                    </div>
                  )}

                  {/* DECISION NODE (164 × 64 crisp SVG diamond) */}
                  {kind === 'decision' && (
                    <div
                      onMouseDown={startDrag}
                      onClick={handleClick}
                      title={getFlowNodeLabel(node)}
                      className="group relative flex cursor-pointer items-center justify-center"
                      style={{ width: item.width, height: item.height }}
                    >
                      <svg
                        width={item.width}
                        height={item.height}
                        viewBox={`0 0 ${item.width} ${item.height}`}
                        className="absolute inset-0 overflow-visible drop-shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                      >
                        <polygon
                          points={`${item.width / 2},2 ${item.width - 2},${item.height / 2} ${item.width / 2},${item.height - 2} 2,${item.height / 2}`}
                          fill="#ffffff"
                          stroke={isSelected ? '#0284c7' : isHighlighted ? '#7c3aed' : '#0ea5e9'}
                          strokeWidth={isSelected ? 2.4 : 1.75}
                        />
                      </svg>
                      <span className="relative z-10 line-clamp-2 max-w-[116px] px-1 text-center text-[11px] font-semibold leading-tight text-slate-800">
                        {getFlowNodeLabel(node)}
                      </span>
                    </div>
                  )}

                  {/* PAGE NODE: Real Live Phone Screen + Header + Terminal Marker */}
                  {kind === 'page' && node.page && node.pageId && (() => {
                    const isPreviewingNewer = previewNewerScreens && Boolean(node.latestVersion);
                    const displayPageId =
                      isPreviewingNewer && node.latestVersion ? node.latestVersion.pageId : node.pageId;
                    const displayCode =
                      isPreviewingNewer && node.latestVersion ? node.latestVersion.code : node.page.code;
                    const displaySrc = buildRenderUrl(
                      displayPageId,
                      isPreviewingNewer ? undefined : node.page.entryFile
                    );
                    const pagePins = annotations.filter(
                      a =>
                        a.pageId === displayPageId &&
                        a.status !== 'dismissed' &&
                        a.xPct != null &&
                        a.yPct != null &&
                        (a.xPct > 0 || a.yPct > 0)
                    );
                    const handlePhonePinClick = (e: MouseEvent<HTMLDivElement>) => {
                      if (!pinMode || !onCapturePin) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      if (rect.width <= 0 || rect.height <= 0) return;
                      const xPct = Math.min(98, Math.max(2, ((e.clientX - rect.left) / rect.width) * 100));
                      const yPct = Math.min(98, Math.max(2, ((e.clientY - rect.top) / rect.height) * 100));
                      onCapturePin({
                        xPct,
                        yPct,
                        pageId: displayPageId,
                        pageCode: displayCode,
                        pageTitle: node.page!.title,
                        entryFile: isPreviewingNewer ? undefined : node.page!.entryFile,
                      });
                    };

                    const roleBorderClass = assetMapMode
                      ? 'border-[2.5px] border-slate-300/90'
                      : isPreviewingNewer
                        ? 'border-[3px] border-sky-500'
                        : role === 'new'
                          ? 'border-[3px] border-emerald-500'
                          : role === 'modified'
                            ? 'border-[3px] border-dashed border-amber-500'
                            : 'border-[2.5px] border-slate-300';

                    const entryHighlight = resolveEntryHighlight(node.nodeLabel);
                    const lastPageLayout = [...layout.nodes]
      .filter(n => n.kind === 'page')
      .sort((a, b) => a.row - b.row || a.col - b.col)
      .pop();
                    const isLastPageNode = lastPageLayout?.node.id === node.id;
                    const cardJumps = [
                      ...(jumpsByNodeId?.get(node.id) ?? []),
                      ...(isLastPageNode ? (trailingNextFlows ?? []) : []),
                    ]
                      .filter(j => j.source === 'explicit')
                      .filter((j, idx, arr) => arr.findIndex(x => x.targetFlow.id === j.targetFlow.id) === idx);

                    return (
                      <div
                        onMouseDown={startDrag}
                        onClick={handleClick}
                        onDoubleClick={handleDoubleClick}
                        className="group relative flex flex-col overflow-visible"
                        style={{ width: item.width, height: item.height }}
                      >
                        {/* External Title Bar (outside the phone bezel so the phone keeps true iPhone proportions) */}
                        <div className="mb-1 flex h-[26px] shrink-0 cursor-grab items-center justify-between gap-1 px-0.5 active:cursor-grabbing">
                          <div className="flex min-w-0 flex-1 items-center gap-1">
                            <span
                              className="h-2.5 w-1 shrink-0 rounded-full"
                              style={{
                                backgroundColor: entryHighlight
                                  ? '#cc1f1f'
                                  : assetMapMode
                                    ? '#94a3b8'
                                    : ROLE_ACCENT_COLOR[role],
                              }}
                            />
                            <span className="shrink-0 rounded bg-white/90 px-1 py-0.2 font-mono text-[9.5px] font-semibold text-slate-600 ring-1 ring-slate-200/80">
                              {displayCode}
                            </span>
                            <span className="truncate text-[11px] font-bold text-slate-800" title={node.page.title}>
                              {node.page.title}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            {entryHighlight && (
                              <span className="rounded bg-rose-50 px-1 py-0.2 text-[8.5px] font-bold text-rose-700 ring-1 ring-rose-300/80">
                                入口
                              </span>
                            )}
                            {!assetMapMode && (
                              <span
                                className={`rounded px-1 py-0.2 text-[8.5px] font-bold ${roleMeta.badgeClass}`}
                              >
                                {roleMeta.shortLabel}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                onOpenSingle(node.pageId!);
                              }}
                              title="双击或点击进入全屏单屏精审"
                              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                            >
                              <Maximize2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        {/* Phone-Only Bordered Bezel */}
                        <div
                          className={`relative flex flex-1 items-center justify-center rounded-[18px] bg-white p-1.5 transition ${roleBorderClass} ${
                            isSelected
                              ? 'shadow-[0_12px_30px_rgba(2,132,199,0.24)] ring-4 ring-[#0284c7]/25'
                              : isHighlighted
                                ? 'shadow-lg ring-4 ring-violet-400/35'
                                : 'shadow-[0_6px_20px_rgba(15,23,42,0.08)] hover:shadow-[0_10px_24px_rgba(15,23,42,0.13)]'
                          }`}
                        >
                          <div
                            className={`relative overflow-hidden rounded-[12px] border border-slate-200/80 bg-white ${
                              pinMode ? 'ring-2 ring-amber-400/80' : ''
                            }`}
                            style={{ width: CANVAS_PHONE_W, height: CANVAS_PHONE_H }}
                          >
                            <LazyStoryboardFrame
                              src={displaySrc}
                              title={`${displayCode} ${node.page.title}`}
                              scale={CANVAS_PHONE_SCALE}
                              canLoad
                              entryKeywords={entryHighlight?.keywords}
                              onEntryRect={
                                entryHighlight
                                  ? rect => {
                                      if (!rect) return;
                                      setMeasuredEntryRects(prev => {
                                        const cur = prev[node.id];
                                        if (
                                          cur &&
                                          cur.top === rect.top &&
                                          cur.left === rect.left &&
                                          cur.width === rect.width &&
                                          cur.height === rect.height
                                        ) {
                                          return prev;
                                        }
                                        return { ...prev, [node.id]: rect };
                                      });
                                    }
                                  : undefined
                              }
                              portalTargets={
                                cardJumps.length > 0
                                  ? cardJumps.map(j => {
                                      const raw = (j.triggerLabel || '').replace(/[›>→]/g, '').trim();
                                      const parts = raw
                                        .split(/[·・\-\s/]+/)
                                        .map(s => s.trim())
                                        .filter(s => s.length >= 2);
                                      const kws = [...new Set([raw, ...parts].filter(Boolean))];
                                      return { key: `portal:${node.id}:${j.id}`, keywords: kws };
                                    })
                                  : undefined
                              }
                              onPortalAnchorYs={
                                cardJumps.length > 0
                                  ? anchors => {
                                      setMeasuredPortalYs(prev => {
                                        let changed = false;
                                        const next = { ...prev };
                                        for (const [k, v] of Object.entries(anchors)) {
                                          if (next[k] == null || Math.abs(next[k] - v) > 0.005) {
                                            next[k] = v;
                                            changed = true;
                                          }
                                        }
                                        return changed ? next : prev;
                                      });
                                    }
                                  : undefined
                              }
                            />
                            {entryHighlight && (() => {
                              const rect = measuredEntryRects[node.id] ?? entryHighlight.style;
                              const alignRight = parseFloat(rect.left) > 45;
                              return (
                                <div
                                  className="pointer-events-none absolute z-10 rounded-lg border-2 border-dashed border-rose-500 bg-transparent transition-all duration-150"
                                  style={{
                                    ...rect,
                                    boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.44)',
                                  }}
                                >
                                  <span
                                    className={`absolute -top-5 ${
                                      alignRight ? 'right-0' : 'left-0'
                                    } inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-600 px-2 py-0.5 text-[9px] font-bold text-white shadow-sm`}
                                  >
                                    <span>入口</span>
                                    <span className="opacity-75">·</span>
                                    <span>{entryHighlight.caption}</span>
                                  </span>
                                </div>
                              );
                            })()}
                            {pagePins.map((pin, pIdx) => (
                              <button
                                key={pin.id}
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  onOpenAnnotations?.();
                                }}
                                title={`${pin.authorName}: ${pin.content}`}
                                style={{ left: `${pin.xPct}%`, top: `${pin.yPct}%` }}
                                className={`absolute z-20 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white text-[8.5px] font-bold text-white shadow ${
                                  pin.status === 'resolved' ? 'bg-emerald-500' : 'bg-rose-500'
                                }`}
                              >
                                {pIdx + 1}
                              </button>
                            ))}
                            {pinMode && (
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={handlePhonePinClick}
                                title={`点击在 ${displayCode} ${node.page.title} 上打点`}
                                className="absolute inset-0 z-30 cursor-crosshair bg-amber-400/[0.06] transition hover:bg-amber-400/[0.15]"
                              />
                            )}
                          </div>
                        </div>

                        {/* Terminal Divider Badge */}
                        {item.isTerminal && cardJumps.length === 0 && (
                          <div className="pointer-events-none absolute -bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap text-[9.5px] font-semibold text-slate-400">
                            <span className="h-px w-4 bg-slate-300" />
                            <span>流程闭环终点</span>
                            <span className="h-px w-4 bg-slate-300" />
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Inline Connect & Node Editor Popover */}
                  {isConnectOpen && canEditCanvas && (
                    <div
                      data-canvas-interactive
                      onClick={e => e.stopPropagation()}
                      onMouseDown={e => e.stopPropagation()}
                      className="mt-2 w-[304px] rounded-xl border border-slate-200 bg-white p-3 text-[11px] shadow-xl"
                    >
                      <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
                        <span className="truncate font-bold text-slate-800">
                          {getFlowNodeShortRef(node)}
                        </span>
                        <button
                          type="button"
                          onClick={() => onSetConnectEditorNodeId(null)}
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Entry / Decision Label Editor + Delete */}
                      {kind !== 'page' && (
                        <div className="mb-2.5 space-y-1.5 rounded-lg bg-slate-50 p-2">
                          <div className="text-[10px] font-semibold text-slate-500">
                            {kind === 'decision' ? '判断条件文案' : '入口名称'}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={labelDraft}
                              onChange={e => setLabelDraft(e.target.value)}
                              className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = labelDraft.trim();
                                if (trimmed) onRenameNodeLabel(node.id, trimmed);
                              }}
                              title="保存名称"
                              className="inline-flex items-center gap-0.5 rounded-md bg-sky-600 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-sky-700"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteNode(node.id);
                                onSetConnectEditorNodeId(null);
                              }}
                              title="删除该节点"
                              className="inline-flex items-center rounded-md border border-rose-200 bg-white p-1 text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Page Node Terminal Marker */}
                      {kind === 'page' && (
                        <div className="mb-2.5 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                            <Flag className="h-3 w-3 text-slate-500" />
                            流程闭环终点
                          </span>
                          <button
                            type="button"
                            onClick={() => onToggleTerminal(node.id, !node.isTerminal)}
                            className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                              node.isTerminal
                                ? 'bg-slate-800 text-white'
                                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {node.isTerminal ? '已设为终点' : '设为终点'}
                          </button>
                        </div>
                      )}

                      {/* Existing Outgoing Edges */}
                      {outgoing.length > 0 && (
                        <div className="mb-2.5 space-y-1">
                          <div className="text-[10px] font-semibold text-slate-400">当前发出连线</div>
                          {outgoing.map(edge => {
                            const target = layout.nodeMap.get(edge.targetNodeId);
                            const style = EDGE_STYLE_META[edge.edgeType];
                            return (
                              <div
                                key={edge.id}
                                className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-100 bg-slate-50/70 px-2 py-1"
                              >
                                <div className="min-w-0 flex-1 truncate">
                                  <span
                                    className="mr-1 inline-block rounded px-1 py-0.2 text-[9.5px] font-bold"
                                    style={{
                                      backgroundColor: style.pillBg,
                                      color: style.pillText,
                                    }}
                                  >
                                    {style.label}
                                  </span>
                                  <span className="font-medium text-slate-700">
                                    → {target ? getFlowNodeShortRef(target.node) : edge.targetNodeId}
                                  </span>
                                  {edge.conditionLabel && (
                                    <span className="ml-1 text-[10px] text-slate-400">
                                      ({edge.conditionLabel})
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onDeleteEdge(edge.id)}
                                  title="删除该连线"
                                  className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Add New Edge Form */}
                      {layout.nodes.length > 1 && (
                        <div className="space-y-1.5 border-t border-slate-100 pt-2">
                          <div className="text-[10px] font-semibold text-slate-400">新增连线</div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <select
                              aria-label="目标节点"
                              value={newTargetId}
                              onChange={e => setNewTargetId(e.target.value)}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
                            >
                              {layout.nodes
                                .filter(n => n.node.id !== node.id)
                                .map(n => (
                                  <option key={n.node.id} value={n.node.id}>
                                    {getFlowNodeShortRef(n.node)}
                                  </option>
                                ))}
                            </select>
                            <select
                              aria-label="连线类型"
                              value={newEdgeType}
                              onChange={e => setNewEdgeType(e.target.value as FlowEdgeType)}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
                            >
                              {EDGE_TYPE_OPTIONS.map(opt => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              placeholder="条件（如：有 / 无）"
                              value={newConditionLabel}
                              onChange={e => setNewConditionLabel(e.target.value)}
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
                            />
                            <input
                              type="text"
                              placeholder="触发（如：点击提交）"
                              value={newTriggerLabel}
                              onChange={e => setNewTriggerLabel(e.target.value)}
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={handleSaveEdge}
                            disabled={!newTargetId || newTargetId === node.id}
                            className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-sky-700 disabled:opacity-40"
                          >
                            <Plus className="h-3 w-3" />
                            <span>添加连线</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* 5. Standalone Cross-Flow Portal Blocks (connected by dashed indigo lines) */}
            {onJumpToFlow &&
              portalLayout.blocks.map(pb => {
                const target = pb.jump.targetFlow;
                const pageCount = target.nodes.filter(n => Boolean(n.pageId)).length;
                return (
                  <button
                    key={pb.key}
                    type="button"
                    data-canvas-interactive
                    onClick={e => {
                      e.stopPropagation();
                      onJumpToFlow(target);
                    }}
                    onMouseDown={e => e.stopPropagation()}
                    style={{
                      left: pb.x,
                      top: pb.y,
                      width: pb.width,
                      height: pb.height,
                    }}
                    title={`点击跳转到流程：${target.projectFlowCode ?? ''} ${target.title}`}
                    className="group absolute z-20 flex flex-col justify-between rounded-2xl border-2 border-dashed border-indigo-300 bg-white/95 px-3.5 py-2.5 text-left shadow-[0_6px_18px_rgba(79,70,229,0.08)] transition hover:-translate-y-0.5 hover:border-solid hover:border-indigo-500 hover:bg-indigo-50/40 hover:shadow-[0_10px_24px_rgba(79,70,229,0.16)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200/80">
                        <span>跳转流程</span>
                        {target.projectFlowCode && <span>· {target.projectFlowCode}</span>}
                      </span>
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100/80 text-indigo-600 transition group-hover:bg-indigo-600 group-hover:text-white">
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <div className="truncate text-[12.5px] font-bold text-slate-900 group-hover:text-indigo-700">
                      {target.title}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
                      <span className="truncate">
                        {pb.sourceLabel ? `${pb.sourceLabel} → ` : ''}
                        {pb.jump.triggerLabel || '点击进入下游流程'}
                      </span>
                      {pageCount > 0 && <span className="shrink-0 font-medium text-slate-400">{pageCount} 屏</span>}
                    </div>
                  </button>
                );
              })}
          </div>
        </div>
      </div>

      {/* RIGHT AREA: Global Module Flowchart Navigator Map (shows where you are in the global flow!) */}
      {!rightPaneOpen ? (
        <div className="flex shrink-0 flex-col items-center border-l border-slate-200 bg-white px-1.5 py-3">
          <button
            type="button"
            onClick={() => setRightPaneOpen(true)}
            title="展开右侧全局流程导航"
            className="flex flex-col items-center gap-1.5 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <PanelRightOpen className="h-4 w-4" />
            <span className="text-[10px] font-semibold [writing-mode:vertical-rl]">全局导航</span>
          </button>
        </div>
      ) : (
        <aside className="flex w-[264px] xl:w-[280px] shrink-0 flex-col border-l border-slate-200/90 bg-white">
          <GlobalFlowNavigatorPane
            navLayout={navLayout}
            activeNodeId={selectedNodeId || viewportFocusNodeId}
            visibleNodeIds={visibleNodeIds}
            selectedPageNode={previewNode}
            assetMapMode={assetMapMode}
            previewNewerScreens={previewNewerScreens}
            onJumpToNode={handleJumpToTargetNode}
            onOpenSingle={onOpenSingle}
            onCollapse={() => setRightPaneOpen(false)}
            jumpsByNodeId={jumpsByNodeId}
            trailingNextFlows={trailingNextFlows}
            onJumpToFlow={onJumpToFlow}
          />
        </aside>
      )}
    </div>
  );
}

interface NavTreeRow {
  node: ReviewFlowNode;
  kind: 'page' | 'entry' | 'decision';
  depth: number;
  stepTag: string;
  incomingCondition: string;
  incomingEdgeType: FlowEdgeType | null;
  mergeTargets: Array<{ targetRef: string; condition: string }>;
}

function GlobalFlowNavigatorPane({
  navLayout,
  activeNodeId,
  visibleNodeIds,
  selectedPageNode,
  assetMapMode,
  previewNewerScreens,
  onJumpToNode,
  onOpenSingle,
  onCollapse,
  jumpsByNodeId,
  trailingNextFlows,
  onJumpToFlow,
}: {
  navLayout: ReturnType<typeof computeFlowchartTBLayout>;
  activeNodeId: string | null;
  visibleNodeIds: Set<string>;
  selectedPageNode: ReviewFlowNode | null;
  assetMapMode: boolean;
  previewNewerScreens: boolean;
  onJumpToNode: (nodeId: string) => void;
  onOpenSingle: (pageId: string) => void;
  onCollapse: () => void;
  jumpsByNodeId?: Map<string, ResolvedFlowJump[]>;
  trailingNextFlows?: ResolvedFlowJump[];
  onJumpToFlow?: (targetFlow: ReviewRequirementFlow, targetPageId?: string) => void;
}) {
  // Build a crisp, 1:1 native-scale vertical flow outline (zero horizontal clipping, zero tiny text!)
  const rows = useMemo<NavTreeRow[]>(() => {
    const outMain = new Map<string, RequirementFlowEdge[]>();
    const outBranch = new Map<string, RequirementFlowEdge[]>();
    const outMerge = new Map<string, RequirementFlowEdge[]>();
    const inMainOrBranch = new Set<string>();

    for (const e of navLayout.edges) {
      if (e.edgeType === 'main') {
        const l = outMain.get(e.sourceNodeId) ?? [];
        l.push(e);
        outMain.set(e.sourceNodeId, l);
        inMainOrBranch.add(e.targetNodeId);
      } else if (e.edgeType === 'branch') {
        const l = outBranch.get(e.sourceNodeId) ?? [];
        l.push(e);
        outBranch.set(e.sourceNodeId, l);
        inMainOrBranch.add(e.targetNodeId);
      } else {
        const l = outMerge.get(e.sourceNodeId) ?? [];
        l.push(e);
        outMerge.set(e.sourceNodeId, l);
      }
    }

    const result: NavTreeRow[] = [];
    const visited = new Set<string>();
    let mainStepCounter = 0;

    const visit = (
      nodeId: string,
      depth: number,
      parentStepTag: string,
      branchOrdinal: number,
      incomingCondition: string,
      incomingEdgeType: FlowEdgeType | null
    ) => {
      if (visited.has(nodeId)) return;
      const item = navLayout.nodeMap.get(nodeId);
      if (!item) return;
      visited.add(nodeId);

      let stepTag = '';
      if (item.kind === 'page') {
        if (depth === 0) {
          mainStepCounter += 1;
          stepTag = String(mainStepCounter);
        } else {
          const base = parentStepTag || String(Math.max(1, mainStepCounter));
          stepTag = `${base}.${branchOrdinal}`;
        }
      }

      const merges = (outMerge.get(nodeId) ?? []).map(me => {
        const tgt = navLayout.nodeMap.get(me.targetNodeId);
        return {
          targetRef: tgt ? getFlowNodeLabel(tgt.node) : me.targetNodeId,
          condition: [me.conditionLabel, me.triggerLabel].filter(Boolean).join(' · ') || '合流回主干',
        };
      });

      result.push({
        node: item.node,
        kind: item.kind,
        depth,
        stepTag,
        incomingCondition,
        incomingEdgeType,
        mergeTargets: merges,
      });

      // Side branches first (indented under current step)
      const branchBase = stepTag || parentStepTag || String(Math.max(1, mainStepCounter));
      (outBranch.get(nodeId) ?? []).forEach((be, idx) => {
        const cond = [be.conditionLabel, be.triggerLabel].filter(Boolean).join(' · ');
        visit(be.targetNodeId, Math.min(3, depth + 1), branchBase, idx + 1, cond, 'branch');
      });
      // Then continue down the main spine at same depth
      for (const me of outMain.get(nodeId) ?? []) {
        const cond = [me.conditionLabel, me.triggerLabel].filter(Boolean).join(' · ');
        visit(me.targetNodeId, depth, parentStepTag, branchOrdinal, cond, 'main');
      }
    };

    const roots = navLayout.nodes.filter(n => !inMainOrBranch.has(n.node.id));
    for (const r of roots.length > 0 ? roots : navLayout.nodes.slice(0, 1)) {
      visit(r.node.id, 0, '', 0, '', null);
    }
    for (const n of navLayout.nodes) {
      if (!visited.has(n.node.id)) visit(n.node.id, 0, '', 0, '', null);
    }
    return result;
  }, [navLayout]);

  const pageNodesTotal = navLayout.nodes.filter(n => n.kind === 'page').length;
  const visiblePageCount = navLayout.nodes.filter(n => n.kind === 'page' && visibleNodeIds.has(n.node.id)).length;

  const rules =
    selectedPageNode?.page?.specBullets && selectedPageNode.page.specBullets.length > 0
      ? selectedPageNode.page.specBullets.slice(0, 3)
      : selectedPageNode?.page?.changeNote
        ? [selectedPageNode.page.changeNote]
        : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Slim Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            <h3 className="text-[12px] font-bold text-slate-900">全局流程导航</h3>
            <span className="rounded bg-sky-50 px-1.5 py-0.2 text-[10px] font-semibold text-sky-700">
              {visiblePageCount}/{pageNodesTotal}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          title="收起全局导航"
          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <PanelRightClose className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Crisp 1:1 Native-Scale Vertical Module Flow Outline */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#f8fafc] px-2.5 py-2.5">
        <div className="space-y-1.5">
          {rows.map(row => {
            const { node, kind, depth, stepTag, incomingCondition, incomingEdgeType, mergeTargets } = row;
            const isActive = node.id === activeNodeId;
            const isVisible = visibleNodeIds.has(node.id);
            const indentPx = depth * 14;

            return (
              <div key={node.id} style={{ paddingLeft: indentPx }}>
                {/* Edge condition tag above card when present */}
                {incomingCondition && (
                  <div className="mb-1 flex items-center gap-1 pl-1.5 text-[10px] font-semibold text-sky-700">
                    <span className="text-sky-400">{incomingEdgeType === 'branch' ? '↳' : '↓'}</span>
                    <span className="truncate rounded bg-sky-50 px-1.5 py-0.2 ring-1 ring-sky-200/80">
                      {incomingCondition}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onJumpToNode(node.id)}
                  title={`点击定位：${getFlowNodeShortRef(node)}`}
                  className={`group flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                    kind === 'entry'
                      ? isActive
                        ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-400/30'
                        : 'border-slate-300 bg-slate-200/75 hover:border-sky-400'
                      : kind === 'decision'
                        ? isActive
                          ? 'border-sky-600 bg-sky-50 ring-2 ring-sky-400/35'
                          : 'border-sky-300 bg-white hover:border-sky-500'
                        : isActive
                          ? 'border-sky-600 bg-sky-50/80 shadow-xs ring-2 ring-sky-400/35'
                          : isVisible
                            ? 'border-sky-300 bg-white shadow-2xs'
                            : 'border-slate-200/90 bg-white hover:border-sky-300'
                  }`}
                >
                  {/* Kind / Status Marker */}
                  {kind === 'entry' && (
                    <span className="shrink-0 rounded bg-slate-500 px-1 py-0.5 text-[9px] font-bold text-white">
                      入口
                    </span>
                  )}
                  {kind === 'decision' && (
                    <span className="shrink-0 text-[12px] font-bold leading-none text-sky-600">◇</span>
                  )}
                  {kind === 'page' && (
                    <span
                      title={depth === 0 ? `主流程第 ${stepTag} 步` : `第 ${depth + 1} 层分支 (${stepTag})`}
                      className={`inline-flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded-md px-1 font-mono text-[10px] font-bold ${
                        depth === 0
                          ? 'bg-slate-800 text-white'
                          : depth === 1
                            ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-200'
                            : 'bg-indigo-100 text-indigo-800 ring-1 ring-indigo-200'
                      }`}
                    >
                      {stepTag || '•'}
                    </span>
                  )}

                  {/* Label + Code */}
                  <div className="min-w-0 flex-1">
                    {kind === 'page' && node.page ? (
                      <>
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-mono text-[10px] font-semibold text-slate-500">
                            {previewNewerScreens && node.latestVersion ? node.latestVersion.code : node.page.code}
                          </span>
                          {isActive ? (
                            <span className="shrink-0 rounded bg-sky-600 px-1.5 py-0.2 text-[9px] font-bold text-white">
                              当前
                            </span>
                          ) : isVisible ? (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" title="当前视野内" />
                          ) : null}
                        </div>
                        <div className="truncate text-[12px] font-bold text-slate-800 group-hover:text-sky-700">
                          {node.page.title}
                        </div>
                      </>
                    ) : (
                      <div className="truncate text-[11.5px] font-bold text-slate-800">
                        {getFlowNodeLabel(node)}
                      </div>
                    )}
                  </div>
                </button>

                {/* Merge-back hint chip */}
                {mergeTargets.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1 pl-2">
                    {mergeTargets.map((m, i) => (
                      <span
                        key={i}
                        className="inline-flex max-w-full items-center gap-0.5 truncate rounded bg-emerald-50 px-1.5 py-0.2 text-[9.5px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80"
                      >
                        ↪ {m.condition} → {m.targetRef}
                      </span>
                    ))}
                  </div>
                )}

                {/* Outgoing Cross-Flow Jump Chips in Navigator */}
                {onJumpToFlow && (jumpsByNodeId?.get(node.id)?.filter(j => j.source === 'explicit').length ?? 0) > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1 pl-2">
                    {(jumpsByNodeId?.get(node.id) ?? [])
                      .filter(j => j.source === 'explicit')
                      .map(jump => (
                      <button
                        key={jump.id}
                        type="button"
                        onClick={() => onJumpToFlow(jump.targetFlow)}
                        title={`跳转至 ${jump.targetFlow.projectFlowCode ?? ''} ${jump.targetFlow.title}`}
                        className="inline-flex max-w-full items-center gap-0.5 truncate rounded bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-indigo-700 ring-1 ring-indigo-200/80 transition hover:bg-indigo-600 hover:text-white"
                      >
                        <ArrowUpRight className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">
                          {jump.targetFlow.projectFlowCode ? `${jump.targetFlow.projectFlowCode} ` : ''}
                          {jump.targetFlow.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Trailing Next-Flow Handoffs */}
          {onJumpToFlow && (trailingNextFlows?.filter(j => j.source === 'explicit').length ?? 0) > 0 && (
            <div className="mt-2 rounded-lg border border-indigo-200/80 bg-indigo-50/50 p-2">
              <div className="mb-1 text-[10px] font-bold text-indigo-700">下游衔接流程</div>
              <div className="space-y-1">
                {trailingNextFlows!
                  .filter(j => j.source === 'explicit')
                  .map(jump => (
                  <button
                    key={jump.id}
                    type="button"
                    onClick={() => onJumpToFlow(jump.targetFlow)}
                    className="flex w-full items-center justify-between gap-1.5 rounded-md border border-indigo-200/80 bg-white px-2 py-1 text-left text-[10.5px] font-semibold text-indigo-800 transition hover:bg-indigo-600 hover:text-white"
                  >
                    <span className="truncate">
                      {jump.targetFlow.projectFlowCode ? `${jump.targetFlow.projectFlowCode} · ` : ''}
                      {jump.targetFlow.title}
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Compact Active Page Quick Card */}
      {selectedPageNode?.page && selectedPageNode.pageId && (
        <div className="shrink-0 border-t border-slate-200/80 bg-white px-3 py-2">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[11.5px] font-bold text-slate-900">
              {selectedPageNode.page.code} · {selectedPageNode.page.title}
            </span>
            <button
              type="button"
              onClick={() => onOpenSingle(selectedPageNode.pageId!)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[10px] font-semibold text-white hover:bg-slate-800"
            >
              <Maximize2 className="h-2.5 w-2.5" />
              <span>精审</span>
            </button>
          </div>
          {rules.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[10px] leading-snug text-slate-500">
              {rules.map((r, i) => (
                <li key={i} className="truncate">· {r}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
