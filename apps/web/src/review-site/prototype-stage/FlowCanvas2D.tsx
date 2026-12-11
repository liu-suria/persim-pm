import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { PanelRightOpen } from 'lucide-react';
import type { EndpointKind, FlowEdgeType, RequirementFlowEdge, RequirementFlowView, FlowNodeRole } from '@persim/shared';
import type { PendingPin, ReviewAnnotation } from '../types';
import type { ResolvedFlowJump } from './flow-links';
import { computeFlowchartTBLayout, type FlowchartNodeLayout } from './flow-dag-layout';
import { resolveStoryboardFrameMetrics } from './stage-viewport';
import { computeEdgeGeometries } from './flow-edge-routing';
import { GlobalFlowNavigatorPane } from './GlobalFlowNavigatorPane';
import { FlowNodeEditor } from './FlowNodeEditor';
import { computePortalLayout } from './flow-portal-layout';
import { useBackgroundPan, useNodeDrag, useViewportFocus } from './useCanvasPointer';
import type { FlowNodeOverride } from './useFlowCanvasEditor';
import { useAutoFitZoom, useFlowNavigateAnchors } from './useFlowCanvasViewport';
import { collectCardJumps, findFinalPageNodeId } from './flow-canvas-cards';
import { FlowCanvasEdgeLayer } from './FlowCanvasEdgeLayer';
import { FlowCanvasPageCard } from './FlowCanvasPageCard';
import { FlowCanvasPortalBlocks } from './FlowCanvasPortalBlocks';
import { FlowCanvasShapeNode } from './FlowCanvasShapeNode';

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

  useAutoFitZoom({
    viewportRef, flowId: flow.id, zoomPct, fitWidthCounter, onZoomPctChange,
    contentWidth: portalLayout.canvasWidth || layout.canvasWidth, nodeCount: layout.nodes.length,
  });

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
  const finalPageNodeId = useMemo(() => findFinalPageNodeId(layout.nodes), [layout.nodes]);

  const handleEntryRect = useCallback((nodeId: string, rect: { top: string; left: string; width: string; height: string }) => {
    setMeasuredEntryRects(prev => {
      const cur = prev[nodeId];
      if (cur && cur.top === rect.top && cur.left === rect.left && cur.width === rect.width && cur.height === rect.height) {
        return prev;
      }
      return { ...prev, [nodeId]: rect };
    });
  }, []);

  const handlePortalAnchorYs = useCallback((anchors: Record<string, number>) => {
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
  }, []);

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

  useFlowNavigateAnchors({
    pinMode, nodes: layout.nodes, flow, allFlows, onJumpToFlow,
    onLocalMatch: nodeId => { onSelectNodeId(nodeId); scrollToNode(nodeId); },
  });

  return (
    <div className="relative m-2 flex min-h-0 flex-1 overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50 shadow-xs">
      {/* LEFT AREA: Top-to-Bottom Orthogonal Flowchart Canvas */}
      <div
        ref={viewportRef}
        onWheel={e => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const delta = e.deltaY > 0 ? -10 : 10;
            onZoomPctChange(Math.min(150, Math.max(40, zoomPct + delta)));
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

            {/* 2-3. Orthogonal edges, cross-flow connectors and edge pills */}
            <FlowCanvasEdgeLayer
              width={portalLayout.canvasWidth}
              height={portalLayout.canvasHeight}
              edgeGeometries={edgeGeometries}
              portalBlocks={portalLayout.blocks}
              selectedNodeId={selectedNodeId}
            />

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
                  const displayPageId = previewNewerScreens && node.latestVersion ? node.latestVersion.pageId : node.pageId;
                  onOpenSingle(displayPageId);
                }
              };

              const dimmed = kind === 'page' && roleFilter !== 'all' && node.nodeRole !== roleFilter;

              return (
                <div
                  key={node.id}
                  data-canvas-interactive
                  className={`absolute transition-opacity ${
                    isDraggingThis ? 'z-40' : isConnectOpen ? 'z-30' : isSelected ? 'z-20' : 'z-10'
                  } ${dimmed ? 'opacity-30' : ''}`}
                  style={{ left: item.x, top: item.y, width: item.width }}
                >
                  {kind === 'page' ? (
                    <FlowCanvasPageCard
                      item={item}
                      isSelected={isSelected}
                      isHighlighted={isHighlighted}
                      isDragging={Boolean(dragging)}
                      cardJumps={collectCardJumps(jumpsByNodeId?.get(node.id), trailingNextFlows, finalPageNodeId === node.id)}
                      frameMetrics={frameMetrics}
                      assetMapMode={assetMapMode}
                      previewNewerScreens={previewNewerScreens}
                      pinMode={pinMode}
                      annotations={annotations}
                      measuredEntryRect={measuredEntryRects[node.id]}
                      endpointKind={endpointKind}
                      buildRenderUrl={buildRenderUrl}
                      onCapturePin={onCapturePin}
                      onOpenAnnotations={onOpenAnnotations}
                      onOpenSingle={onOpenSingle}
                      onEntryRect={handleEntryRect}
                      onPortalAnchorYs={handlePortalAnchorYs}
                      onMouseDown={startDrag}
                      onClick={handleClick}
                      onDoubleClick={handleDoubleClick}
                    />
                  ) : (
                    <FlowCanvasShapeNode
                      item={item}
                      isSelected={isSelected}
                      isHighlighted={isHighlighted}
                      onMouseDown={startDrag}
                      onClick={handleClick}
                    />
                  )}

                  {isConnectOpen && canEditCanvas && (
                    <FlowNodeEditor node={node} kind={kind} nodes={layout.nodes} nodeMap={layout.nodeMap} outgoing={outgoing}
                      onClose={() => onSetConnectEditorNodeId(null)} onRenameNodeLabel={onRenameNodeLabel} onDeleteNode={onDeleteNode}
                      onToggleTerminal={onToggleTerminal} onAddEdge={onAddEdge} onDeleteEdge={onDeleteEdge} />
                  )}
                </div>
              );
            })}

            {/* 5. Standalone Cross-Flow Portal Blocks (connected by dashed indigo lines) */}
            {onJumpToFlow && <FlowCanvasPortalBlocks blocks={portalLayout.blocks} onJumpToFlow={onJumpToFlow} />}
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
