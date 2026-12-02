import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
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
import {
  computeFlowchartTBLayout,
  computeOrthogonalEdgeGeometry,
  EDGE_STYLE_META,
  getFlowNodeKind,
  getFlowNodeLabel,
  getFlowNodeShortRef,
  snapToGrid,
  type FlowchartNodeLayout,
} from './flow-dag-layout';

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
}

const EDGE_TYPE_OPTIONS: Array<{ value: FlowEdgeType; label: string }> = [
  { value: 'main', label: '主干 (↓)' },
  { value: 'branch', label: '分支 (↳)' },
  { value: 'merge', label: '合流 (↪)' },
  { value: 'loop_back', label: '回环 (↺)' },
];

const NATIVE_PHONE_W = 390;
const NATIVE_PHONE_H = 844;
const PREVIEW_PHONE_W = 304;
const PREVIEW_PHONE_SCALE = PREVIEW_PHONE_W / NATIVE_PHONE_W;
const PREVIEW_PHONE_H = Math.round(NATIVE_PHONE_H * PREVIEW_PHONE_SCALE);

const ROLE_ACCENT_COLOR: Record<PageChangeRole, string> = {
  new: '#16a34a',
  modified: '#f59e0b',
  reused: '#94a3b8',
};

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

  const layout = useMemo(
    () =>
      computeFlowchartTBLayout({
        flow,
        edgesOverride: edges,
        nodeOverrides: effectiveOverrides,
      }),
    [flow, edges, effectiveOverrides]
  );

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
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#f8fafc]">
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
        {/* Scaled Canvas Container (centered horizontally when narrower than viewport) */}
        <div
          className="relative mx-auto"
          style={{
            width: Math.round(layout.canvasWidth * scale),
            height: Math.round(layout.canvasHeight * scale),
          }}
        >
          <div
            className="relative origin-top-left"
            style={{
              width: layout.canvasWidth,
              height: layout.canvasHeight,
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

            {/* 2. SVG 90° Orthogonal Blue Bus Edges */}
            <svg
              width={layout.canvasWidth}
              height={layout.canvasHeight}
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
                      {canEditCanvas && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onSelectNodeId(node.id);
                            onSetConnectEditorNodeId(isConnectOpen ? null : node.id);
                          }}
                          title="连线 / 编辑入口"
                          className="absolute -right-2 -top-2 hidden h-5 w-5 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-xs hover:border-sky-400 hover:text-sky-600 group-hover:flex"
                        >
                          <Link2 className="h-2.5 w-2.5" />
                        </button>
                      )}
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
                      {canEditCanvas && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onSelectNodeId(node.id);
                            onSetConnectEditorNodeId(isConnectOpen ? null : node.id);
                          }}
                          title="连线 / 编辑判断节点"
                          className="absolute -right-1 -top-1 z-20 hidden h-5 w-5 items-center justify-center rounded-full border border-sky-200 bg-white text-sky-600 shadow-xs hover:bg-sky-50 group-hover:flex"
                        >
                          <Link2 className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* PAGE NODE (210 × 56 compact card with 4px left status accent bar) */}
                  {kind === 'page' && node.page && (
                    <div
                      onMouseDown={startDrag}
                      onClick={handleClick}
                      onDoubleClick={handleDoubleClick}
                      title={`单击预览「${node.page.title}」，双击进入全屏精审`}
                      className={`group relative flex cursor-pointer overflow-hidden rounded-[8px] border bg-white transition ${
                        isSelected
                          ? 'border-[#0284c7] shadow-[0_4px_14px_rgba(2,132,199,0.18)] ring-2 ring-[#0284c7]/25'
                          : isHighlighted
                            ? 'border-violet-500 shadow-md ring-2 ring-violet-400/35'
                            : 'border-slate-200/95 shadow-[0_1px_4px_rgba(15,23,42,0.06)] hover:border-sky-300 hover:shadow-[0_3px_10px_rgba(15,23,42,0.09)]'
                      }`}
                      style={{ width: item.width, height: item.height }}
                    >
                      {/* Left 4px status accent bar */}
                      <div
                        className="h-full w-1 shrink-0"
                        style={{
                          backgroundColor: assetMapMode ? '#94a3b8' : ROLE_ACCENT_COLOR[role],
                        }}
                      />
                      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-2.5 py-1.5">
                        {/* Top row: code pill + change badge */}
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-1">
                            <span className="truncate rounded bg-slate-100 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-slate-600">
                              {previewNewerScreens && node.latestVersion
                                ? node.latestVersion.code
                                : node.page.code}
                            </span>
                            {!assetMapMode && (
                              <span
                                className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-bold ${roleMeta.badgeClass}`}
                              >
                                {roleMeta.shortLabel}
                              </span>
                            )}
                          </div>
                          {item.isTerminal && (
                            <span
                              className="shrink-0 rounded bg-slate-100 px-1 py-0.2 text-[8.5px] font-semibold text-slate-500"
                              title="流程终点"
                            >
                              终点
                            </span>
                          )}
                        </div>
                        {/* Bottom row: bold truncated title */}
                        <div className="truncate text-[12px] font-bold text-slate-800">
                          {node.page.title}
                        </div>
                      </div>
                      {canEditCanvas && (
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onSelectNodeId(node.id);
                            onSetConnectEditorNodeId(isConnectOpen ? null : node.id);
                          }}
                          title="连线 / 终点设置"
                          className="absolute right-1 top-1 hidden h-5 w-5 items-center justify-center rounded border border-slate-200 bg-white/95 text-slate-500 shadow-2xs hover:border-sky-400 hover:text-sky-600 group-hover:flex"
                        >
                          <Link2 className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  )}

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
          </div>
        </div>
      </div>

      {/* RIGHT AREA: Linked Live Phone Preview + Rules & Transitions Pane (collapsible) */}
      {!rightPaneOpen ? (
        <div className="flex shrink-0 flex-col items-center border-l border-slate-200 bg-white px-1.5 py-3">
          <button
            type="button"
            onClick={() => setRightPaneOpen(true)}
            title="展开右侧真机预览面板"
            className="flex flex-col items-center gap-1.5 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <PanelRightOpen className="h-4 w-4" />
            <span className="text-[10px] font-semibold [writing-mode:vertical-rl]">真机预览</span>
          </button>
        </div>
      ) : (
        <aside className="flex w-[390px] xl:w-[420px] shrink-0 flex-col border-l border-slate-200/90 bg-white">
          {previewNode && previewNode.page && previewNode.pageId ? (
            <LinkedPhonePreviewPane
              node={previewNode}
              outgoingEdges={previewOutgoing}
              nodeMap={layout.nodeMap}
              assetMapMode={assetMapMode}
              previewNewerScreens={previewNewerScreens}
              pinMode={pinMode}
              annotations={annotations}
              onCapturePin={onCapturePin}
              onOpenAnnotations={onOpenAnnotations}
              buildRenderUrl={buildRenderUrl}
              onOpenSingle={onOpenSingle}
              onJumpToNode={handleJumpToTargetNode}
              onCollapse={() => setRightPaneOpen(false)}
            />
          ) : (
            <div className="flex flex-1 flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                <span className="text-[12px] font-bold text-slate-700">联动真机预览</span>
                <button
                  type="button"
                  onClick={() => setRightPaneOpen(false)}
                  title="收起右侧面板"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <PanelRightClose className="h-4 w-4" />
                </button>
              </div>
              <div className="flex flex-1 items-center justify-center p-6 text-center text-[12px] text-slate-400">
                点击左侧任意页面卡片即可在此查看实时真机原型与规则说明
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}

function LinkedPhonePreviewPane({
  node,
  outgoingEdges,
  nodeMap,
  assetMapMode,
  previewNewerScreens,
  pinMode,
  annotations,
  onCapturePin,
  onOpenAnnotations,
  buildRenderUrl,
  onOpenSingle,
  onJumpToNode,
  onCollapse,
}: {
  node: ReviewFlowNode;
  outgoingEdges: RequirementFlowEdge[];
  nodeMap: Map<string, FlowchartNodeLayout>;
  assetMapMode: boolean;
  previewNewerScreens: boolean;
  pinMode: boolean;
  annotations: ReviewAnnotation[];
  onCapturePin?: (pin: PendingPin) => void;
  onOpenAnnotations?: () => void;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onOpenSingle: (pageId: string) => void;
  onJumpToNode: (nodeId: string) => void;
  onCollapse: () => void;
}) {
  if (!node.page || !node.pageId) return null;

  const page = node.page;
  const roleMeta = CHANGE_ROLE_META[node.nodeRole];
  const isPreviewingNewer = previewNewerScreens && Boolean(node.latestVersion);
  const displayPageId = isPreviewingNewer && node.latestVersion ? node.latestVersion.pageId : node.pageId;
  const displayCode = isPreviewingNewer && node.latestVersion ? node.latestVersion.code : page.code;
  const displaySrc = buildRenderUrl(displayPageId, isPreviewingNewer ? undefined : page.entryFile);

  const pagePins = annotations.filter(
    a =>
      a.pageId === displayPageId &&
      a.status !== 'dismissed' &&
      a.xPct != null &&
      a.yPct != null &&
      (a.xPct > 0 || a.yPct > 0)
  );

  const rules =
    page.specBullets && page.specBullets.length > 0
      ? page.specBullets
      : page.changeNote
        ? [page.changeNote]
        : node.triggerLabel
          ? [`入口触发：${node.triggerLabel}`]
          : [];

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
      pageTitle: page.title,
      entryFile: isPreviewingNewer ? undefined : page.entryFile,
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Sticky Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-600">
              {displayCode}
            </span>
            {!assetMapMode && (
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold ${roleMeta.badgeClass}`}>
                {roleMeta.shortLabel}
              </span>
            )}
            {pagePins.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenAnnotations?.()}
                className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-100"
              >
                <MessageSquare className="h-2.5 w-2.5" />
                <span>{pagePins.length}</span>
              </button>
            )}
          </div>
          <h3 className="mt-0.5 truncate text-[13px] font-bold text-slate-900" title={page.title}>
            {page.title}
          </h3>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onOpenSingle(node.pageId!)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-800"
            title="打开全屏单屏精审与完整规格说明"
          >
            <Maximize2 className="h-3 w-3" />
            <span>全屏精审</span>
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="收起右侧真机面板"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body: Live Phone Frame + Linked Rules & Transitions */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3.5">
        {/* Live Interactive Phone Frame */}
        <div className="flex justify-center">
          <div className="relative overflow-hidden rounded-[26px] border-[4px] border-slate-800 bg-white shadow-[0_12px_32px_rgba(15,23,42,0.14)]">
            <div
              className={`relative overflow-hidden bg-white ${pinMode ? 'ring-2 ring-inset ring-amber-400/80' : ''}`}
              style={{ width: PREVIEW_PHONE_W, height: PREVIEW_PHONE_H }}
            >
              <LazyStoryboardFrame
                key={displaySrc}
                src={displaySrc}
                title={`${displayCode} ${page.title}`}
                scale={PREVIEW_PHONE_SCALE}
                eager
                canLoad
              />

              {/* Existing pins */}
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
                  className={`absolute z-20 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[9.5px] font-bold text-white shadow-md transition hover:scale-110 ${
                    pin.status === 'resolved' ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                >
                  {pIdx + 1}
                </button>
              ))}

              {/* Pin capture overlay */}
              {pinMode && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={handlePhonePinClick}
                  title={`点击在 ${displayCode} ${page.title} 上打点`}
                  className="absolute inset-0 z-30 cursor-crosshair bg-amber-400/[0.06] transition hover:bg-amber-400/[0.14]"
                />
              )}
            </div>
          </div>
        </div>

        {/* Linked Rules & Transitions Section */}
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3.5">
          {/* Outgoing Transitions */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                后续流转与分支 ({outgoingEdges.length})
              </span>
            </div>
            {outgoingEdges.length > 0 ? (
              <div className="space-y-1.5">
                {outgoingEdges.map(edge => {
                  const target = nodeMap.get(edge.targetNodeId);
                  const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
                  const condText = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => onJumpToNode(edge.targetNodeId)}
                      className="group flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-left transition hover:border-sky-300 hover:bg-sky-50/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="shrink-0 rounded border px-1.5 py-0.2 text-[9.5px] font-bold"
                            style={{
                              backgroundColor: style.pillBg,
                              borderColor: style.pillBorder,
                              color: style.pillText,
                            }}
                          >
                            {condText || style.label}
                          </span>
                          <span className="truncate text-[11.5px] font-semibold text-slate-800 group-hover:text-sky-700">
                            {target ? getFlowNodeShortRef(target.node) : edge.targetNodeId}
                          </span>
                        </div>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-sky-600" />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-3 py-2 text-[11px] text-slate-400">
                当前节点为流程终点，无后续流转
              </div>
            )}
          </div>

          {/* Key Rules / Spec Bullets */}
          <div>
            <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
              关键规则与交互说明
            </div>
            {rules.length > 0 ? (
              <ul className="space-y-1.5 rounded-lg border border-slate-200/70 bg-slate-50/60 p-2.5 text-[11.5px] leading-relaxed text-slate-700">
                {rules.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-3 py-2 text-[11px] text-slate-400">
                暂无补充交互规则，可点击「全屏精审」查看完整文档
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
