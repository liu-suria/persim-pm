import { Crosshair } from 'lucide-react';
import { FlowCanvas2D } from './FlowCanvas2D';
import { AppPanoramaMapView } from './AppPanoramaMapView';
import { getFlowNodeKind } from './flow-dag-layout';
import { useEffect, useMemo, useState } from 'react';
import type { EndpointKind, RequirementFlowView, FlowNodeRole } from '@persim/shared';
import { useFlowCanvasEditor } from './useFlowCanvasEditor';
import { FlowBoardToolbar, type BoardViewMode } from './FlowBoardToolbar';
import { useImmersiveBoardMode, useNodePulse } from './useStoryboardState';
import type { PendingPin, ReviewAnnotation } from '../types';
import { flattenFlowNodes, flowContainsPage, resolveFlowGraphLinks, isNewestFlowVersion } from './flow-links';
import type { StoryboardZoom } from './FlowPortalCards';

interface FlowStoryboardCanvasProps {
  projectId?: string;
  canEditCanvas?: boolean;
  flows: RequirementFlowView[];
  /** All flows across the project (including other endpoints) for cross-flow & cross-endpoint links */
  allProjectFlows?: RequirementFlowView[];
  activePageId?: string;
  preferredFlowId?: string;
  zoom?: StoryboardZoom;
  registerScrollToStep?: (fn: ((nodeId: string) => void) | null) => void;
  onSelectFlowId?: (flowId: string) => void;
  onJumpToFlow?: (targetFlow: RequirementFlowView, targetPageId?: string) => void;
  roleFilter?: FlowNodeRole | 'all';
  viewLatestPreview?: boolean;
  /** Product Asset Map mode (viewMode === 'pages'): hide diff role badges and colored diff borders */
  assetMapMode?: boolean;
  annotations?: ReviewAnnotation[];
  pinMode?: boolean;
  canAnnotate?: boolean;
  onTogglePinMode?: () => void;
  onCapturePin?: (pin: PendingPin) => void;
  onOpenAnnotations?: () => void;
  onImmersiveChange?: (immersive: boolean) => void;
  boardViewMode?: BoardViewMode;
  onBoardViewModeChange?: (mode: BoardViewMode) => void;
  flowBadgeCode?: string;
  flowHeaderTitle?: string;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onOpenSingle: (pageId: string) => void;
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
  endpointKind?: EndpointKind;
}

export function FlowStoryboardCanvas({
  projectId,
  canEditCanvas = false,
  flows,
  allProjectFlows,
  activePageId,
  preferredFlowId,
  zoom: zoomProp,
  registerScrollToStep,
  onSelectFlowId,
  onJumpToFlow,
  roleFilter = 'all',
  viewLatestPreview = false,
  assetMapMode = false,
  annotations = [],
  pinMode = false,
  canAnnotate = false,
  onTogglePinMode,
  onCapturePin,
  onOpenAnnotations,
  onImmersiveChange,
  boardViewMode: boardViewModeProp,
  onBoardViewModeChange,
  flowBadgeCode,
  flowHeaderTitle,
  buildRenderUrl,
  onOpenSingle,
  viewportWidth,
  viewportHeight,
  isTablet = false,
  endpointKind,
}: FlowStoryboardCanvasProps) {
  const defaultFlowId = useMemo(() => {
    if (preferredFlowId && flows.some(f => f.id === preferredFlowId)) return preferredFlowId;
    const matched = flows.find(f => flowContainsPage(f, activePageId));
    return matched?.id ?? flows[0]?.id ?? '';
  }, [flows, activePageId, preferredFlowId]);

  const [selectedFlowId, setSelectedFlowId] = useState<string>(defaultFlowId);
  const { boardViewMode, setBoardViewMode, immersiveMode, setImmersiveMode, handleViewModeChange } = useImmersiveBoardMode(
    onImmersiveChange,
    boardViewModeProp,
    onBoardViewModeChange,
  );
  const [canvasZoomPct, setCanvasZoomPct] = useState<number>(100);
  const [fitWidthCounter, setFitWidthCounter] = useState<number>(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectEditorNodeId, setConnectEditorNodeId] = useState<string | null>(null);

  const { highlightedNodeId, pulseNodeHighlight } = useNodePulse();



  useEffect(() => {
    if (preferredFlowId && flows.some(f => f.id === preferredFlowId)) {
      setSelectedFlowId(preferredFlowId);
    } else if (!flows.some(f => f.id === selectedFlowId)) {
      setSelectedFlowId(defaultFlowId);
    }
  }, [flows, selectedFlowId, defaultFlowId, preferredFlowId]);

  const propActiveFlow = useMemo(
    () => flows.find(f => f.id === selectedFlowId) ?? flows[0],
    [flows, selectedFlowId]
  );


  const editor = useFlowCanvasEditor({ projectId, canEdit: canEditCanvas, serverFlow: propActiveFlow });
  const { activeFlow, edges: localEdges, nodeOverrides } = editor;

  const allNodes = useMemo(() => {
    if (!activeFlow) return [];
    return flattenFlowNodes(activeFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
  }, [activeFlow]);

  const pageNodesOnly = useMemo(
    () => allNodes.filter(n => getFlowNodeKind(n) === 'page' && Boolean(n.page && n.pageId)),
    [allNodes]
  );

  // Sync Flow Canvas 2.0 state when switching active flow or when server updates arrive
  useEffect(() => {
    if (!propActiveFlow) return;
    const flat = flattenFlowNodes(propActiveFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
    setConnectEditorNodeId(null);

    // Auto-select matching activePageId or first page node
    const matched = activePageId ? flat.find(n => n.pageId === activePageId) : undefined;
    const firstPage = flat.find(n => getFlowNodeKind(n) === 'page' && Boolean(n.pageId));
    setSelectedNodeId(matched?.id ?? firstPage?.id ?? flat[0]?.id ?? null);
  }, [propActiveFlow?.id, propActiveFlow?.updatedAt]);

  const handleResetLayout = () => {
    editor.resetPositions(allNodes.map(n => n.id));
    setCanvasZoomPct(100);
  };

  const handleDeleteNode = (nodeId: string) => {
    editor.deleteNode(nodeId);
    if (selectedNodeId === nodeId) setSelectedNodeId(pageNodesOnly.find(n => n.id !== nodeId)?.id ?? null);
  };


  const { jumpsByNodeId, trailingNextFlows } = useMemo(() => {
    if (!activeFlow) {
      return {
        jumpsByNodeId: new Map(),
        trailingNextFlows: [],
      };
    }
    return resolveFlowGraphLinks(activeFlow, allProjectFlows?.length ? allProjectFlows : flows);
  }, [activeFlow, allProjectFlows, flows]);

  const previewNewerScreens = useMemo(
    () => viewLatestPreview && isNewestFlowVersion(activeFlow, allProjectFlows?.length ? allProjectFlows : flows),
    [viewLatestPreview, activeFlow, allProjectFlows, flows]
  );

  const handleJumpToFlow = (targetFlow: RequirementFlowView, targetPageId?: string) => {
    if (onJumpToFlow) {
      onJumpToFlow(targetFlow, targetPageId);
      return;
    }
    setSelectedFlowId(targetFlow.id);
    onSelectFlowId?.(targetFlow.id);
  };

  if (!activeFlow) return null;

  const effectiveCanEdit = canEditCanvas && Boolean(projectId);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f5f4f0]">
      <FlowBoardToolbar key={`${propActiveFlow?.id ?? 'none'}:${propActiveFlow?.updatedAt ?? ''}`} viewMode={boardViewMode} onViewMode={handleViewModeChange}
        immersive={immersiveMode}
        flowBadgeCode={flowBadgeCode || activeFlow.projectFlowCode || ''}
        flowHeaderTitle={flowHeaderTitle || activeFlow.projectFlowTitle || activeFlow.title}
        canAnnotate={canAnnotate}
        pinMode={pinMode}
        onTogglePinMode={onTogglePinMode}
        onToggleSidebarDrawer={() =>
          window.dispatchEvent(new CustomEvent('persim:review-immersion', { detail: { toggleDrawer: true } }))
        }
        onEnterImmersive={() => setImmersiveMode(true)}
        onExitImmersive={() => setImmersiveMode(false)}
        canEdit={effectiveCanEdit} selectedNodeId={selectedNodeId}
        connectOpen={Boolean(connectEditorNodeId && connectEditorNodeId === selectedNodeId)}
        onToggleConnect={() => { if (selectedNodeId) setConnectEditorNodeId(prev => (prev === selectedNodeId ? null : selectedNodeId)); }}
        nodes={allNodes} defaultTargetId={pageNodesOnly[0]?.id ?? ''}
        onCreateNode={editor.createSpecialNode} saving={editor.saving} error={editor.error}
        zoomPct={canvasZoomPct} onZoomPct={setCanvasZoomPct} onFitWidth={() => setFitWidthCounter(c => c + 1)}
        onResetLayout={handleResetLayout} />

      {/* Pin Mode Guidance Banner */}
      {pinMode && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11.5px] font-semibold text-amber-900">
          <Crosshair className="h-3.5 w-3.5 text-amber-600" />
          <span>打点模式已开启：请直接点击手机屏幕内的目标位置落点（单屏查看时自动原位同步）</span>
        </div>
      )}

      {boardViewMode === 'panorama' ? (
        <AppPanoramaMapView
          activeFlow={activeFlow}
          allEndpointFlows={allProjectFlows ?? flows}
          assetMapMode={assetMapMode}
          buildRenderUrl={buildRenderUrl}
          onRoamPage={pageId => {
            setBoardViewMode('flowchart');
            onOpenSingle(pageId);
          }}
          onOpenSingle={pageId => {
            setBoardViewMode('flowchart');
            onOpenSingle(pageId);
          }}
          onSelectFlow={targetFlow => {
            handleJumpToFlow(targetFlow);
            setBoardViewMode('flowchart');
          }}
          viewportWidth={viewportWidth}
          viewportHeight={viewportHeight}
          isTablet={isTablet}
          endpointKind={endpointKind}
        />
      ) : (
        <FlowCanvas2D
          flow={activeFlow}
          edges={localEdges}
          nodeOverrides={nodeOverrides}
          zoomPct={canvasZoomPct}
          onZoomPctChange={setCanvasZoomPct}
          fitWidthCounter={fitWidthCounter}
          canEditCanvas={effectiveCanEdit}
          roleFilter={roleFilter}
          assetMapMode={assetMapMode}
          previewNewerScreens={previewNewerScreens}
          pinMode={pinMode}
          annotations={annotations}
          onCapturePin={onCapturePin}
          onOpenAnnotations={onOpenAnnotations}
          highlightedNodeId={highlightedNodeId}
          selectedNodeId={selectedNodeId}
          onSelectNodeId={setSelectedNodeId}
          connectEditorNodeId={connectEditorNodeId}
          onSetConnectEditorNodeId={setConnectEditorNodeId}
          registerScrollToStep={registerScrollToStep}
          onPulseNodeHighlight={pulseNodeHighlight}
          onCommitNodePosition={editor.commitPosition}
          onToggleTerminal={editor.toggleTerminal}
          onRenameNodeLabel={editor.renameLabel}
          onDeleteNode={handleDeleteNode}
          onAddEdge={editor.addEdge}
          onDeleteEdge={editor.deleteEdge}
          buildRenderUrl={buildRenderUrl}
          onOpenSingle={onOpenSingle}
          jumpsByNodeId={jumpsByNodeId}
          trailingNextFlows={trailingNextFlows}
          allFlows={allProjectFlows ?? flows}
          onJumpToFlow={handleJumpToFlow}
          viewportWidth={viewportWidth}
          viewportHeight={viewportHeight}
          isTablet={isTablet}
          endpointKind={endpointKind}
        />
      )}

    </div>
  );
}
