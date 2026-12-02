import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Flag,
  GripHorizontal,
  Link2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FlowEdgeType,
  FlowLayoutDirection,
  RequirementFlowEdge,
} from '@persim/shared';
import type { ReviewFlowNode, ReviewRequirementFlow } from '../types';
import {
  computeEdgeGeometry,
  computeFlowDagLayout,
  EDGE_STYLE_META,
  snapToGrid,
  type DagNodeLayout,
} from './flow-dag-layout';

export interface FlowCanvas2DProps {
  flow: ReviewRequirementFlow;
  edges: RequirementFlowEdge[];
  nodeOverrides: Record<
    string,
    { posX?: number | null; posY?: number | null; isTerminal?: boolean; laneId?: string | null; laneLabel?: string | null }
  >;
  direction: FlowLayoutDirection;
  annotationMode: 'minimal' | 'side';
  zoomPct: number;
  onZoomPctChange: (next: number) => void;
  fitViewCounter: number;
  cardW: number;
  cardH: number;
  frameScale: number;
  canEditCanvas: boolean;
  pinMode: boolean;
  highlightedNodeId: string | null;
  loadedSeqCount: number;
  onNodeReady: (idx: number) => void;
  registerScrollToStep?: (fn: ((nodeId: string) => void) | null) => void;
  onPulseNodeHighlight: (nodeId: string) => void;
  onCommitNodePosition: (nodeId: string, posX: number, posY: number) => void;
  onToggleTerminal: (nodeId: string, nextTerminal: boolean) => void;
  onAddEdge: (edge: {
    sourceNodeId: string;
    targetNodeId: string;
    edgeType: FlowEdgeType;
    conditionLabel: string;
    triggerLabel: string;
  }) => void;
  onDeleteEdge: (edgeId: string) => void;
  renderPhoneFrame: (
    node: ReviewFlowNode,
    frameW: number,
    frameH: number,
    frameScale: number,
    indexLabel: string,
    compactHeader?: boolean,
    headerExtra?: ReactNode,
    eagerLoad?: boolean,
    canLoad?: boolean,
    onReady?: () => void
  ) => ReactNode;
}

const CALLOUT_W = 230;
const EDGE_TYPE_OPTIONS: Array<{ value: FlowEdgeType; label: string }> = [
  { value: 'main', label: '主干 (→)' },
  { value: 'branch', label: '分支 (⇢)' },
  { value: 'merge', label: '合流回主干 (↪)' },
  { value: 'loop_back', label: '状态回环 (↺)' },
];

export function FlowCanvas2D({
  flow,
  edges,
  nodeOverrides,
  direction,
  annotationMode,
  zoomPct,
  onZoomPctChange,
  fitViewCounter,
  cardW,
  cardH,
  frameScale,
  canEditCanvas,
  pinMode,
  highlightedNodeId,
  loadedSeqCount,
  onNodeReady,
  registerScrollToStep,
  onPulseNodeHighlight,
  onCommitNodePosition,
  onToggleTerminal,
  onAddEdge,
  onDeleteEdge,
  renderPhoneFrame,
}: FlowCanvas2DProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);

  // Live drag position override so SVG edges re-route smoothly at 60fps while dragging
  const [dragging, setDragging] = useState<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    curX: number;
    curY: number;
  } | null>(null);

  // Connect / Edge Editor popover state
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [newTargetId, setNewTargetId] = useState<string>('');
  const [newEdgeType, setNewEdgeType] = useState<FlowEdgeType>('branch');
  const [newConditionLabel, setNewConditionLabel] = useState<string>('');
  const [newTriggerLabel, setNewTriggerLabel] = useState<string>('');

  const scale = zoomPct / 100;
  const calloutW = annotationMode === 'side' ? CALLOUT_W : 0;

  const effectiveOverrides = useMemo(() => {
    if (!dragging) return nodeOverrides;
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
      computeFlowDagLayout({
        flow,
        edgesOverride: edges,
        nodeOverrides: effectiveOverrides,
        direction,
        cardW,
        cardH,
        calloutW,
      }),
    [flow, edges, effectiveOverrides, direction, cardW, cardH, calloutW]
  );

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
      const nextX = Math.max(16, Math.round(dragging.originX + dx));
      const nextY = Math.max(16, Math.round(dragging.originY + dy));
      setDragging(prev => (prev ? { ...prev, curX: nextX, curY: nextY } : null));
    };
    const onUp = () => {
      const snappedX = Math.max(16, snapToGrid(dragging.curX, 16));
      const snappedY = Math.max(16, snapToGrid(dragging.curY, 16));
      const moved =
        Math.abs(snappedX - dragging.originX) >= 4 || Math.abs(snappedY - dragging.originY) >= 4;
      const nodeId = dragging.nodeId;
      setDragging(null);
      if (moved) {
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

  // Fit View when requested from toolbar
  useEffect(() => {
    if (fitViewCounter === 0) return;
    const el = viewportRef.current;
    if (!el || layout.nodes.length === 0) return;
    const pad = 40;
    const fitScaleX = (el.clientWidth - pad) / Math.max(1, layout.canvasWidth);
    const fitScaleY = (el.clientHeight - pad) / Math.max(1, layout.canvasHeight);
    const nextPct = Math.min(100, Math.max(50, Math.round(Math.min(fitScaleX, fitScaleY) * 100 / 5) * 5));
    onZoomPctChange(nextPct);
    requestAnimationFrame(() => {
      el.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    });
  }, [fitViewCounter]);

  // Register step quick-jump scroll handler
  useEffect(() => {
    if (!registerScrollToStep) return;
    registerScrollToStep((nodeId: string) => {
      const item = layout.nodeMap.get(nodeId);
      const el = viewportRef.current;
      if (!item || !el) return;
      const targetLeft = Math.max(0, item.x * scale - el.clientWidth / 2 + (item.width * scale) / 2);
      const targetTop = Math.max(0, item.y * scale - el.clientHeight / 2 + (item.height * scale) / 2);
      el.scrollTo({ left: targetLeft, top: targetTop, behavior: 'smooth' });
      onPulseNodeHighlight(nodeId);
    });
    return () => registerScrollToStep(null);
  }, [registerScrollToStep, layout.nodeMap, scale, onPulseNodeHighlight]);

  const outgoingByNode = useMemo(() => {
    const map = new Map<string, RequirementFlowEdge[]>();
    for (const e of layout.edges) {
      const list = map.get(e.sourceNodeId) ?? [];
      list.push(e);
      map.set(e.sourceNodeId, list);
    }
    return map;
  }, [layout.edges]);

  const openConnectEditor = (nodeId: string) => {
    if (connectSourceId === nodeId) {
      setConnectSourceId(null);
      return;
    }
    setConnectSourceId(nodeId);
    const firstOther = layout.nodes.find(n => n.node.id !== nodeId);
    setNewTargetId(firstOther?.node.id ?? '');
    setNewEdgeType('branch');
    setNewConditionLabel('');
    setNewTriggerLabel('');
  };

  const handleSaveEdge = () => {
    if (!connectSourceId || !newTargetId || connectSourceId === newTargetId) return;
    onAddEdge({
      sourceNodeId: connectSourceId,
      targetNodeId: newTargetId,
      edgeType: newEdgeType,
      conditionLabel: newConditionLabel.trim(),
      triggerLabel: newTriggerLabel.trim(),
    });
    setNewConditionLabel('');
    setNewTriggerLabel('');
  };

  return (
    <div
      ref={viewportRef}
      onWheel={e => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -10 : 10;
          onZoomPctChange(Math.min(140, Math.max(50, zoomPct + delta)));
        }
      }}
      onMouseDown={e => {
        if (e.button !== 0 || pinMode || dragging) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea, iframe, [role="button"], [data-canvas-interactive]')) {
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
      className={`relative min-h-0 flex-1 overflow-auto bg-[#f5f6f8] ${
        isPanning ? 'cursor-grabbing select-none' : 'cursor-grab'
      }`}
      style={{
        backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
        backgroundSize: '20px 20px',
      }}
    >
      {/* Scaled Canvas Container */}
      <div
        className="relative"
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
          {/* 1. Scenario Swimlane Bands (when laneLabel is present) */}
          {layout.lanes.map((lane, idx) => (
            <div
              key={lane.id}
              className={`pointer-events-none absolute rounded-2xl border border-slate-200/80 ${
                idx % 2 === 0 ? 'bg-white/55' : 'bg-slate-100/55'
              }`}
              style={{
                left: lane.x,
                top: lane.y,
                width: lane.width,
                height: lane.height,
              }}
            >
              <div className="inline-flex items-center gap-1.5 rounded-br-xl rounded-tl-2xl border-b border-r border-slate-200/90 bg-white/95 px-3 py-1 text-[11px] font-bold text-slate-600 shadow-2xs">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                <span>{lane.label}</span>
              </div>
            </div>
          ))}

          {/* 2. SVG Edges Layer */}
          <svg
            width={layout.canvasWidth}
            height={layout.canvasHeight}
            className="pointer-events-none absolute inset-0 overflow-visible"
          >
            <defs>
              {(Object.keys(EDGE_STYLE_META) as FlowEdgeType[]).map(type => {
                const style = EDGE_STYLE_META[type];
                return (
                  <marker
                    key={type}
                    id={style.markerId}
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill={style.stroke} />
                  </marker>
                );
              })}
            </defs>

            {layout.edges.map(edge => {
              const src = layout.nodeMap.get(edge.sourceNodeId);
              const dst = layout.nodeMap.get(edge.targetNodeId);
              if (!src || !dst) return null;
              const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
              const geom = computeEdgeGeometry(edge, src, dst, direction);
              return (
                <path
                  key={edge.id}
                  d={geom.d}
                  fill="none"
                  stroke={style.stroke}
                  strokeWidth={edge.edgeType === 'main' ? 2.2 : 2}
                  strokeDasharray={style.dasharray}
                  markerEnd={`url(#${style.markerId})`}
                  strokeLinecap="round"
                />
              );
            })}
          </svg>

          {/* 3. Crisp HTML Edge Pill Labels (never overlap phone frames) */}
          {layout.edges.map(edge => {
            const src = layout.nodeMap.get(edge.sourceNodeId);
            const dst = layout.nodeMap.get(edge.targetNodeId);
            if (!src || !dst) return null;
            const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
            const rawText = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
            const labelText =
              rawText ||
              (edge.edgeType === 'merge'
                ? '合流回主路径'
                : edge.edgeType === 'loop_back'
                  ? '返回重试'
                  : '');
            if (!labelText) return null;
            const geom = computeEdgeGeometry(edge, src, dst, direction);
            return (
              <div
                key={`lbl:${edge.id}`}
                className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
                style={{ left: geom.labelX, top: geom.labelY }}
              >
                <span
                  className="inline-block max-w-[148px] truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-2xs"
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

          {/* 4. Node Cards + Optional Side Callouts + Terminal Boundary Markers */}
          {layout.nodes.map((item, idx) => {
            const { node } = item;
            const isDraggingThis = dragging?.nodeId === node.id;
            const outgoing = outgoingByNode.get(node.id) ?? [];
            const isConnectOpen = connectSourceId === node.id;

            const headerExtra = (
              <div className="flex items-center gap-0.5">
                {canEditCanvas && (
                  <>
                    <button
                      type="button"
                      data-canvas-interactive
                      onMouseDown={e => {
                        e.stopPropagation();
                        e.preventDefault();
                        setDragging({
                          nodeId: node.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          originX: item.x,
                          originY: item.y,
                          curX: item.x,
                          curY: item.y,
                        });
                      }}
                      title="按住拖动调整节点位置（16px 吸附网格）"
                      className="inline-flex cursor-grab items-center rounded p-0.5 text-slate-400 hover:bg-slate-200/80 hover:text-slate-700 active:cursor-grabbing"
                    >
                      <GripHorizontal className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      data-canvas-interactive
                      onClick={e => {
                        e.stopPropagation();
                        openConnectEditor(node.id);
                      }}
                      title="连线 / 合流 / 终点设置"
                      className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] font-semibold transition ${
                        isConnectOpen
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-500 hover:bg-slate-200/80 hover:text-slate-800'
                      }`}
                    >
                      <Link2 className="h-2.5 w-2.5" />
                      <span>连线</span>
                    </button>
                  </>
                )}
              </div>
            );

            return (
              <div
                key={node.id}
                className={`absolute flex flex-col transition-shadow ${
                  isDraggingThis ? 'z-40' : isConnectOpen ? 'z-30' : 'z-10'
                }`}
                style={{
                  left: item.x,
                  top: item.y,
                  width: item.width,
                }}
              >
                <div className="flex items-start gap-3">
                  {/* Phone Frame Column */}
                  <div
                    className={`flex shrink-0 flex-col items-center rounded-[24px] transition-shadow ${
                      highlightedNodeId === node.id
                        ? 'ring-2 ring-violet-500 ring-offset-4 ring-offset-[#f5f6f8]'
                        : isDraggingThis
                          ? 'ring-2 ring-amber-400/90 ring-offset-2 ring-offset-[#f5f6f8]'
                          : ''
                    }`}
                  >
                    {renderPhoneFrame(
                      node,
                      cardW,
                      cardH,
                      frameScale,
                      item.indexLabel,
                      Boolean(node.parentNodeId),
                      headerExtra,
                      idx === 0,
                      idx < loadedSeqCount,
                      () => onNodeReady(idx)
                    )}

                    {/* Terminal Boundary Marker */}
                    {item.isTerminal && (
                      <div
                        className="mt-2.5 flex w-full items-center justify-center gap-2 text-[10.5px] font-semibold tracking-wide text-slate-400 select-none"
                        title={node.isTerminal ? '已标记为流程闭环终点' : '当前节点无下游主干/分支/合流，自动识别为流程终点'}
                      >
                        <span className="h-px flex-1 bg-slate-300/90" />
                        <span className="shrink-0 rounded-full border border-slate-200 bg-white/90 px-2 py-0.5 text-[9.5px] text-slate-500">
                          流程闭环终点
                        </span>
                        <span className="h-px flex-1 bg-slate-300/90" />
                      </div>
                    )}
                  </div>

                  {/* Inline Side Callout Card (屏旁批注模式, 230px) */}
                  {annotationMode === 'side' && (
                    <SideCalloutCard
                      node={node}
                      outgoingEdges={outgoing}
                      nodeMap={layout.nodeMap}
                    />
                  )}
                </div>

                {/* Inline Connect / Edge Editor Popover */}
                {isConnectOpen && canEditCanvas && (
                  <div
                    data-canvas-interactive
                    onClick={e => e.stopPropagation()}
                    className="mt-2 w-[300px] rounded-xl border border-slate-200 bg-white p-3 text-[11px] shadow-xl"
                  >
                    <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
                      <span className="font-bold text-slate-800">
                        连线与节点设置 · {node.page.code}
                      </span>
                      <button
                        type="button"
                        onClick={() => setConnectSourceId(null)}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Toggle Terminal Marker */}
                    <div className="mb-2.5 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                        <Flag className="h-3 w-3 text-slate-500" />
                        流程闭环终点标记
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
                                  → {target ? `${target.node.page.code} ${target.node.page.title}` : edge.targetNodeId}
                                </span>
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
                        <div className="text-[10px] font-semibold text-slate-400">新增连线 / 合流</div>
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
                                  {n.indexLabel} {n.node.page.code} {n.node.page.title}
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
                            placeholder="条件（如：已实名）"
                            value={newConditionLabel}
                            onChange={e => setNewConditionLabel(e.target.value)}
                            className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
                          />
                          <input
                            type="text"
                            placeholder="触发动作（如：点击提交）"
                            value={newTriggerLabel}
                            onChange={e => setNewTriggerLabel(e.target.value)}
                            className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleSaveEdge}
                          disabled={!newTargetId || newTargetId === node.id}
                          className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-900 disabled:opacity-40"
                        >
                          <Plus className="h-3 w-3" />
                          <span>保存连线</span>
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
  );
}

function SideCalloutCard({
  node,
  outgoingEdges,
  nodeMap,
}: {
  node: ReviewFlowNode;
  outgoingEdges: RequirementFlowEdge[];
  nodeMap: Map<string, DagNodeLayout>;
}) {
  const rules =
    node.page.specBullets && node.page.specBullets.length > 0
      ? node.page.specBullets
      : node.page.changeNote
        ? [node.page.changeNote]
        : node.triggerLabel
          ? [`入口触发：${node.triggerLabel}`]
          : [];

  return (
    <aside
      className="mt-11 flex shrink-0 flex-col gap-2.5 rounded-xl border border-slate-200/90 bg-white/95 p-3 text-[11px] text-slate-700 shadow-xs"
      style={{ width: CALLOUT_W }}
    >
      {/* Outgoing Transitions */}
      <div>
        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          流转与触发
        </div>
        {outgoingEdges.length > 0 ? (
          <ul className="space-y-1.5">
            {outgoingEdges.map(edge => {
              const target = nodeMap.get(edge.targetNodeId);
              const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
              const desc = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
              return (
                <li
                  key={edge.id}
                  className="rounded-lg border border-slate-100 bg-slate-50/80 px-2 py-1.5 leading-snug"
                >
                  <div className="flex items-center gap-1">
                    <span
                      className="shrink-0 rounded px-1 py-0.2 text-[9px] font-bold"
                      style={{
                        backgroundColor: style.pillBg,
                        color: style.pillText,
                      }}
                    >
                      {style.label}
                    </span>
                    <span className="truncate font-semibold text-slate-800">
                      {target ? `${target.node.page.code} ${target.node.page.title}` : edge.targetNodeId}
                    </span>
                  </div>
                  {desc && <div className="mt-0.5 text-[10px] text-slate-500">{desc}</div>}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="text-[10.5px] text-slate-400">流程终点，无后续流转</div>
        )}
      </div>

      {/* Interaction / State / Exception Rules */}
      <div className="border-t border-slate-100 pt-2">
        <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
          关键规则与状态
        </div>
        {rules.length > 0 ? (
          <ul className="space-y-1 text-[10.5px] leading-relaxed text-slate-600">
            {rules.map((line, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-500" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-[10.5px] text-slate-400">暂无补充交互规则</div>
        )}
      </div>
    </aside>
  );
}
