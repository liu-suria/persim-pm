import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { ArrowUpRight, Maximize2, PanelRightOpen } from 'lucide-react';
import type { EndpointKind, FlowEdgeType, RequirementFlowEdge, RequirementFlowView, FlowNodeRole } from '@persim/shared';
import type { PendingPin, ReviewAnnotation } from '../types';
import { CHANGE_ROLE_META } from '../../lib/flow-roles';
import { LazyStoryboardFrame } from './LazyStoryboardFrame';
import type { ResolvedFlowJump } from './flow-links';
import {
  computeFlowchartTBLayout,
  EDGE_STYLE_META,
  getFlowNodeLabel,
  type FlowchartNodeLayout,
} from './flow-dag-layout';
import { resolveStoryboardFrameMetrics } from './stage-viewport';
import { computeEdgeGeometries } from './flow-edge-routing';
import { GlobalFlowNavigatorPane } from './GlobalFlowNavigatorPane';
import { FlowNodeEditor } from './FlowNodeEditor';
import { computePortalLayout } from './flow-portal-layout';
import { useBackgroundPan, useNodeDrag, useViewportFocus } from './useCanvasPointer';
import type { FlowNodeOverride } from './useFlowCanvasEditor';

interface FlowCanvas2DProps {
  flow: RequirementFlowView;
  edges: RequirementFlowEdge[];
  nodeOverrides: Record<string, FlowNodeOverride>;
  zoomPct: number;
  onZoomPctChange: (next: number) => void;
  fitWidthCounter: number;
  canEditCanvas: boolean;
  roleFilter?: FlowNodeRole | 'all';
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
  allFlows?: RequirementFlowView[];
  onJumpToFlow?: (targetFlow: RequirementFlowView, targetPageId?: string) => void;
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
  endpointKind?: EndpointKind;
}



const ROLE_ACCENT_COLOR: Record<FlowNodeRole, string> = {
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
  allFlows,
  onJumpToFlow,
  viewportWidth,
  viewportHeight,
  isTablet = false,
  endpointKind,
}: FlowCanvas2DProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [rightPaneOpen, setRightPaneOpen] = useState(false);

  // Track last selected page node so clicking an entry/decision node doesn't blank the phone preview
  const [lastPageNodeId, setLastPageNodeId] = useState<string | null>(null);


  // Connect / Edge Editor form state

  const scale = zoomPct / 100;
  const { isPanning, startPan } = useBackgroundPan(viewportRef);
  const { dragging, startDrag: beginNodeDrag } = useNodeDrag(scale, onCommitNodePosition);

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
  const [measuredEntryRects, setMeasuredEntryRects] = useState<
    Record<string, { top: string; left: string; width: string; height: string }>
  >({});
  const [measuredPortalYs, setMeasuredPortalYs] = useState<Record<string, number>>({});

  const frameMetrics = useMemo(
    () => resolveStoryboardFrameMetrics({ viewportWidth, viewportHeight, isTablet }),
    [viewportWidth, viewportHeight, isTablet]
  );

  const layout = useMemo(
    () =>
      computeFlowchartTBLayout({
        flow,
        edgesOverride: edges,
        nodeOverrides: effectiveOverrides,
        mode: 'phone',
        pageNodeSize: frameMetrics.canvasNodeSize,
      }),
    [flow, edges, effectiveOverrides, frameMetrics.canvasNodeSize]
  );

  // Compute standalone Cross-Flow Portal Blocks connected by orthogonal dashed indigo arrows (zero overlap!)
  const portalLayout = useMemo(
    () => computePortalLayout({ layout, jumpsByNodeId, trailingNextFlows, enabled: Boolean(onJumpToFlow), measuredPortalYs, frameHeight: frameMetrics.canvasFrameH }),
    [layout, jumpsByNodeId, trailingNextFlows, onJumpToFlow, measuredPortalYs, frameMetrics.canvasFrameH],
  );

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


  const { visibleNodeIds, viewportFocusNodeId } = useViewportFocus(viewportRef, layout.nodes, scale);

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




  // Auto fit-to-width on flow entry and when requested from toolbar (100% identical formula)
  const lastFitCounterRef = useRef<number>(fitWidthCounter);
  const autoFitFlowRef = useRef<string | null>(null);
  const lastAutoAppliedPctRef = useRef<number | null>(null);
  const userManuallyZoomedRef = useRef<boolean>(false);

  useEffect(() => {
    if (autoFitFlowRef.current !== flow.id) {
      autoFitFlowRef.current = flow.id;
      userManuallyZoomedRef.current = false;
      lastAutoAppliedPctRef.current = null;
    }
  }, [flow.id]);

  useEffect(() => {
    if (lastAutoAppliedPctRef.current !== null && zoomPct !== lastAutoAppliedPctRef.current) {
      userManuallyZoomedRef.current = true;
    }
  }, [zoomPct]);

  useEffect(() => {
    const isManual = fitWidthCounter !== lastFitCounterRef.current;
    if (isManual) {
      lastFitCounterRef.current = fitWidthCounter;
      userManuallyZoomedRef.current = false;
    }
    if (!isManual && userManuallyZoomedRef.current) return;
    const el = viewportRef.current;
    if (!el || layout.nodes.length === 0) return;
    const runFit = () => {
      // Use border-box width (invariant to vertical scrollbar presence) so entry == manual fit-width
      const boxWidth = el.getBoundingClientRect().width;
      if (boxWidth < 320) return;
      const pad = 48;
      const contentW = Math.max(1, portalLayout.canvasWidth || layout.canvasWidth);
      const fitScaleX = (boxWidth - pad) / contentW;
      const nextPct = Math.min(100, Math.max(55, Math.round((fitScaleX * 100) / 5) * 5));
      lastAutoAppliedPctRef.current = nextPct;
      onZoomPctChange(nextPct);
      requestAnimationFrame(() => {
        el.scrollTo({ left: 0, top: 0, behavior: isManual ? 'smooth' : 'auto' });
      });
    };
    const raf = requestAnimationFrame(runFit);
    return () => cancelAnimationFrame(raf);
  }, [fitWidthCounter, flow.id, portalLayout.canvasWidth, layout.canvasWidth, layout.nodes.length]);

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

  const edgeGeometries = useMemo(() => computeEdgeGeometries(layout), [layout]);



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

  const handleJumpToTargetNode = (targetId: string) => {
    onSelectNodeId(targetId);
    scrollToNode(targetId);
  };

  // Bind in-prototype button clicks (v2 data-nav & legacy data-page-code) as live anchors on the 2D flowchart:
  // scroll & highlight target node if in this flow, or jump across flows if on another flow.
  useEffect(() => {
    const normalizeKey = (raw: string) => raw.trim().toUpperCase().replace(/-V\d+$/i, '');
    const matchPage = (pg: { code: string; baseCode?: string | null; entryFile?: string | null }, key: string, rawCode: string, cleanHref: string) => {
      const pgCode = pg.code.trim().toUpperCase();
      const pgBase = (pg.baseCode ?? '').trim().toUpperCase();
      if (rawCode && (pgCode === rawCode || pgBase === rawCode)) return true;
      if (key && (normalizeKey(pgCode) === key || (pgBase && normalizeKey(pgBase) === key))) return true;
      if (cleanHref && (pg.entryFile ?? '').trim().toLowerCase() === cleanHref) return true;
      return false;
    };
    const onMessage = (ev: MessageEvent) => {
      if (pinMode) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || msg.type !== 'suria:navigate-page') return;
      const refPageKey =
        msg.ref && typeof msg.ref === 'object' && msg.ref.kind === 'page' && typeof msg.ref.pageKey === 'string'
          ? msg.ref.pageKey.trim().toUpperCase()
          : '';
      const rawCode = (refPageKey || (typeof msg.pageCode === 'string' ? msg.pageCode : '')).trim().toUpperCase();
      const key = rawCode ? normalizeKey(rawCode) : '';
      const rawHref = typeof msg.href === 'string' ? msg.href.trim() : '';
      const cleanHref = rawHref.split(/[?#]/)[0].replace(/^\.\//, '').toLowerCase();
      if (!rawCode && !cleanHref) return;
      const localMatch = layout.nodes.find(
        item => item.kind === 'page' && item.node.page && matchPage(item.node.page, key, rawCode, cleanHref)
      );
      if (localMatch) {
        onSelectNodeId(localMatch.node.id);
        scrollToNode(localMatch.node.id);
        return;
      }
      if (onJumpToFlow && allFlows && allFlows.length > 0) {
        const candidates = allFlows
          .filter(f => f.id !== flow.id && f.projectFlowStatus !== 'archived' && (!flow.endpointId || f.endpointId === flow.endpointId))
          .sort((a, b) => (b.flowVersionNum ?? 0) - (a.flowVersionNum ?? 0));
        for (const fl of candidates) {
          const stack = [...fl.nodes];
          while (stack.length) {
            const n = stack.shift()!;
            if (n.page && n.pageId && matchPage(n.page, key, rawCode, cleanHref)) {
              onJumpToFlow(fl, n.pageId);
              return;
            }
            if (n.branches?.length) stack.push(...n.branches);
          }
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [pinMode, layout.nodes, allFlows, flow.id, flow.endpointId, onJumpToFlow, onSelectNodeId, scrollToNode]);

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
          if (!dragging) startPan(e);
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
                beginNodeDrag(node.id, item.x, item.y, e);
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
                        entryFile: isPreviewingNewer ? undefined : node.page!.entryFile,
                      });
                    };

                    const roleShellHalo = assetMapMode
                      ? 'shadow-[0_6px_20px_rgba(15,23,42,0.08)] hover:shadow-[0_10px_24px_rgba(15,23,42,0.13)]'
                      : isPreviewingNewer
                        ? 'shadow-[0_0_0_2.5px_rgba(14,165,233,0.42),0_10px_24px_rgba(14,165,233,0.14)]'
                        : role === 'new'
                          ? 'shadow-[0_0_0_2.5px_rgba(16,185,129,0.42),0_10px_24px_rgba(16,185,129,0.14)]'
                          : role === 'modified'
                            ? 'shadow-[0_0_0_2.5px_rgba(245,158,11,0.45),0_10px_24px_rgba(245,158,11,0.14)]'
                            : 'shadow-[0_4px_14px_rgba(15,23,42,0.06)] opacity-[0.82] hover:opacity-100';

                    const rolePillClass =
                      role === 'new'
                        ? 'bg-emerald-500 text-white shadow-2xs'
                        : role === 'modified'
                          ? 'bg-amber-500 text-white shadow-2xs'
                          : 'bg-slate-200/80 text-slate-500';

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
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none ${rolePillClass}`}
                              >
                                {role === 'new' ? '+ 新增' : roleMeta.shortLabel}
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

                        {/* Clean Single Titanium Phone Bezel (role highlighted via ambient halo + solid header pill, no double borders) */}
                        <div
                          className={`relative flex flex-1 items-center justify-center rounded-[26px] transition ${
                            isSelected
                              ? 'shadow-[0_12px_30px_rgba(2,132,199,0.26)] ring-[3px] ring-[#0284c7]/45'
                              : isHighlighted
                                ? 'shadow-lg ring-[3px] ring-violet-400/50'
                                : roleShellHalo
                          }`}
                        >
                          <div
                            className={`relative overflow-hidden rounded-[26px] border-[4px] border-[#20242c] bg-white ${
                              pinMode ? 'ring-2 ring-amber-400/80' : ''
                            }`}
                            style={{ width: frameMetrics.canvasFrameW, height: frameMetrics.canvasFrameH }}
                          >
                            <LazyStoryboardFrame
                              src={displaySrc}
                              title={`${displayCode} ${node.page.title}`}
                              scale={frameMetrics.canvasScale}
                              nativeWidth={frameMetrics.nativeW}
                              nativeHeight={frameMetrics.nativeH}
                              canLoad
                              interactive={!pinMode && !dragging}
                              endpointKind={endpointKind}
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

                  {isConnectOpen && canEditCanvas && (
                    <FlowNodeEditor node={node} kind={kind} nodes={layout.nodes} nodeMap={layout.nodeMap} outgoing={outgoing}
                      onClose={() => onSetConnectEditorNodeId(null)} onRenameNodeLabel={onRenameNodeLabel} onDeleteNode={onDeleteNode}
                      onToggleTerminal={onToggleTerminal} onAddEdge={onAddEdge} onDeleteEdge={onDeleteEdge} />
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
