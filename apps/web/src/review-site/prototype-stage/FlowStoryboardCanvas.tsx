import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Crosshair,
  Diamond,
  GitBranch,
  History,
  LayoutGrid,
  Link2,
  LogIn,
  Maximize2,
  MessageSquare,
  Minus,
  Network,
  Plus,
  RotateCcw,
  Rows3,
  StickyNote,
  X,
} from 'lucide-react';
import { LazyStoryboardFrame } from './LazyStoryboardFrame';
import { FlowVersionBar } from './FlowVersionBar';
import { FlowVersionCompareModal } from './FlowVersionCompareModal';
import { FlowCanvas2D } from './FlowCanvas2D';
import {
  EDGE_STYLE_META,
  getFlowNodeKind,
  getFlowNodeShortRef,
  isTerminalFlowNode,
  resolveFlowEdges,
} from './flow-dag-layout';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type {
  FlowEdgeType,
  FlowLayoutDirection,
  RequirementFlowEdge,
} from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import type {
  PendingPin,
  ReviewAnnotation,
  ReviewFlowNode,
  ReviewFlowVersionRef,
  ReviewRequirementFlow,
} from '../types';
import { CHANGE_ROLE_META, type PageChangeRole } from '../../lib/flow-roles';
import { flattenFlowNodes, partitionPageBranches, resolveFlowGraphLinks, isNewestFlowVersion } from './flow-links';
import {
  STORYBOARD_ZOOM_PRESETS,
  StepInlineActionBadges,
  TrailingFlowBranchPortals,
  type StoryboardZoom,
} from './FlowPortalCards';

export interface FlowStoryboardCanvasProps {
  projectId?: string;
  canEditCanvas?: boolean;
  flows: ReviewRequirementFlow[];
  /** All flows across the project (including other endpoints) for cross-flow & cross-endpoint links */
  allProjectFlows?: ReviewRequirementFlow[];
  activePageId?: string;
  preferredFlowId?: string;
  zoom?: StoryboardZoom;
  registerScrollToStep?: (fn: ((nodeId: string) => void) | null) => void;
  onSelectFlowId?: (flowId: string) => void;
  onJumpToFlow?: (targetFlow: ReviewRequirementFlow, targetPageId?: string) => void;
  roleFilter?: PageChangeRole | 'all';
  viewLatestPreview?: boolean;
  /** Product Asset Map mode (viewMode === 'pages'): hide diff role badges and colored diff borders */
  assetMapMode?: boolean;
  annotations?: ReviewAnnotation[];
  pinMode?: boolean;
  onCapturePin?: (pin: PendingPin) => void;
  onOpenAnnotations?: () => void;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  onOpenSingle: (pageId: string) => void;
}

const NATIVE_W = 390;
const NATIVE_H = 844;

function flowContainsPage(flow: ReviewRequirementFlow, pageId?: string): boolean {
  if (!pageId) return false;
  return flow.nodes.some(
    n => n.pageId === pageId || n.branches.some(b => b.pageId === pageId)
  );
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
  onCapturePin,
  onOpenAnnotations,
  buildRenderUrl,
  onOpenSingle,
}: FlowStoryboardCanvasProps) {
  const defaultFlowId = useMemo(() => {
    if (preferredFlowId && flows.some(f => f.id === preferredFlowId)) return preferredFlowId;
    const matched = flows.find(f => flowContainsPage(f, activePageId));
    return matched?.id ?? flows[0]?.id ?? '';
  }, [flows, activePageId, preferredFlowId]);

  const [selectedFlowId, setSelectedFlowId] = useState<string>(defaultFlowId);
  const [boardViewMode, setBoardViewMode] = useState<'flowchart' | 'gallery' | 'classic'>('flowchart');
  const [annotationMode, setAnnotationMode] = useState<'minimal' | 'side'>('minimal');
  const [canvasZoomPct, setCanvasZoomPct] = useState<number>(100);
  const [fitWidthCounter, setFitWidthCounter] = useState<number>(0);
  const [localFlowOverride, setLocalFlowOverride] = useState<ReviewRequirementFlow | null>(null);
  const [localEdges, setLocalEdges] = useState<RequirementFlowEdge[]>([]);
  const [nodeOverrides, setNodeOverrides] = useState<
    Record<
      string,
      {
        posX?: number | null;
        posY?: number | null;
        isTerminal?: boolean;
        laneId?: string | null;
        laneLabel?: string | null;
        nodeLabel?: string;
      }
    >
  >({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectEditorNodeId, setConnectEditorNodeId] = useState<string | null>(null);
  const [addNodePopover, setAddNodePopover] = useState<'entry' | 'decision' | null>(null);
  const [addNodeLabel, setAddNodeLabel] = useState('');
  const [addNodeTargetId, setAddNodeTargetId] = useState('');
  const [canvasSaving, setCanvasSaving] = useState(false);
  const [canvasError, setCanvasError] = useState('');

  const zoom: StoryboardZoom = zoomProp ?? 'lg';
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const panStateRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
  const [activeBranchIdx, setActiveBranchIdx] = useState<Record<string, number>>({});
  const [loadedSeqCount, setLoadedSeqCount] = useState(1);
  const [compareNode, setCompareNode] = useState<ReviewFlowNode | null>(null);
  const [compareTargetPageId, setCompareTargetPageId] = useState<string>('');
  const [compareMode, setCompareMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [sliderPct, setSliderPct] = useState<number>(50);
  const stepRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const branchRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: globalThis.MouseEvent) => {
      const pan = panStateRef.current;
      const el = canvasScrollRef.current;
      if (!pan || !el) return;
      el.scrollLeft = pan.scrollLeft - (e.clientX - pan.startX);
      el.scrollTop = pan.scrollTop - (e.clientY - pan.startY);
    };
    const onUp = () => {
      panStateRef.current = null;
      setIsPanning(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isPanning]);

  const pulseNodeHighlight = useCallback((nodeId: string) => {
    setHighlightedNodeId(nodeId);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedNodeId(prev => (prev === nodeId ? null : prev));
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!registerScrollToStep || boardViewMode === 'flowchart') return;
    registerScrollToStep((nodeId: string) => {
      const el = stepRefs.current[nodeId];
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'center' });
      pulseNodeHighlight(nodeId);
    });
    return () => registerScrollToStep(null);
  }, [registerScrollToStep, boardViewMode, pulseNodeHighlight]);

  const { mainScale, branchScale } = STORYBOARD_ZOOM_PRESETS[zoom];
  const cardW = Math.round(NATIVE_W * mainScale);
  const cardH = Math.round(NATIVE_H * mainScale);
  const branchW = Math.round(NATIVE_W * branchScale);
  const branchH = Math.round(NATIVE_H * branchScale);

  useEffect(() => {
    if (preferredFlowId && flows.some(f => f.id === preferredFlowId)) {
      setSelectedFlowId(preferredFlowId);
      setActiveBranchIdx({});
    } else if (!flows.some(f => f.id === selectedFlowId)) {
      setSelectedFlowId(defaultFlowId);
    }
  }, [flows, selectedFlowId, defaultFlowId, preferredFlowId]);

  const propActiveFlow = useMemo(
    () => flows.find(f => f.id === selectedFlowId) ?? flows[0],
    [flows, selectedFlowId]
  );

  // Use localFlowOverride when it matches the currently selected flow and is newer or equal
  const activeFlow = useMemo(() => {
    if (
      localFlowOverride &&
      propActiveFlow &&
      localFlowOverride.id === propActiveFlow.id &&
      localFlowOverride.updatedAt >= propActiveFlow.updatedAt
    ) {
      return localFlowOverride;
    }
    return propActiveFlow;
  }, [localFlowOverride, propActiveFlow]);

  const allNodes = useMemo(() => {
    if (!activeFlow) return [];
    return flattenFlowNodes(activeFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
  }, [activeFlow]);

  const pageNodesOnly = useMemo(
    () => allNodes.filter(n => getFlowNodeKind(n) === 'page' && Boolean(n.page && n.pageId)),
    [allNodes]
  );

  const classicRootPageNodes = useMemo(
    () => (activeFlow ? activeFlow.nodes.filter(n => getFlowNodeKind(n) === 'page' && Boolean(n.page && n.pageId)) : []),
    [activeFlow]
  );

  // Sync Flow Canvas 2.0 state when switching active flow or when server updates arrive
  useEffect(() => {
    if (!propActiveFlow) return;
    setLocalFlowOverride(null);
    const flat = flattenFlowNodes(propActiveFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
    setLocalEdges(resolveFlowEdges(propActiveFlow, flat));
    setNodeOverrides({});
    setConnectEditorNodeId(null);
    setAddNodePopover(null);
    setCanvasError('');

    // Auto-select matching activePageId or first page node
    const matched = activePageId ? flat.find(n => n.pageId === activePageId) : undefined;
    const firstPage = flat.find(n => getFlowNodeKind(n) === 'page' && Boolean(n.pageId));
    setSelectedNodeId(matched?.id ?? firstPage?.id ?? flat[0]?.id ?? null);
  }, [propActiveFlow?.id, propActiveFlow?.updatedAt]);

  const persistCanvas = useCallback(
    async (payload: {
      layoutDirection?: FlowLayoutDirection;
      createNodes?: Array<{
        tempId?: string;
        nodeKind: 'entry' | 'decision';
        nodeLabel: string;
        laneId?: string | null;
        laneLabel?: string | null;
        posX?: number | null;
        posY?: number | null;
      }>;
      deleteNodeIds?: string[];
      nodes?: Array<{
        id: string;
        nodeLabel?: string;
        laneId?: string | null;
        laneLabel?: string | null;
        posX?: number | null;
        posY?: number | null;
        isTerminal?: boolean;
      }>;
      edges?: Array<{
        sourceNodeId: string;
        targetNodeId: string;
        edgeType: FlowEdgeType;
        conditionLabel?: string;
        triggerLabel?: string;
      }>;
      resetPositions?: boolean;
    }) => {
      if (!projectId || !canEditCanvas || !activeFlow) return null;
      setCanvasSaving(true);
      setCanvasError('');
      try {
        const res = await requestJson<{ flow: ReviewRequirementFlow }>(
          `/api/projects/${encodeURIComponent(projectId)}/requirement-flows/${encodeURIComponent(activeFlow.id)}/canvas`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        );
        if (res.flow) {
          setLocalFlowOverride(res.flow);
          if (res.flow.edges) {
            setLocalEdges(res.flow.edges);
          }
          setNodeOverrides({});
        }
        return res.flow ?? null;
      } catch (err) {
        setCanvasError(err instanceof Error ? err.message : '画布保存失败');
        return null;
      } finally {
        setCanvasSaving(false);
      }
    },
    [projectId, canEditCanvas, activeFlow]
  );

  const handleResetLayout = () => {
    setNodeOverrides(prev => {
      const next = { ...prev };
      for (const n of allNodes) {
        next[n.id] = { ...(next[n.id] ?? {}), posX: null, posY: null };
      }
      return next;
    });
    setCanvasZoomPct(100);
    void persistCanvas({ resetPositions: true });
  };

  const handleCommitNodePosition = useCallback(
    (nodeId: string, posX: number, posY: number) => {
      setNodeOverrides(prev => ({
        ...prev,
        [nodeId]: { ...(prev[nodeId] ?? {}), posX, posY },
      }));
      void persistCanvas({ nodes: [{ id: nodeId, posX, posY }] });
    },
    [persistCanvas]
  );

  const handleToggleTerminal = useCallback(
    (nodeId: string, nextTerminal: boolean) => {
      setNodeOverrides(prev => ({
        ...prev,
        [nodeId]: { ...(prev[nodeId] ?? {}), isTerminal: nextTerminal },
      }));
      void persistCanvas({ nodes: [{ id: nodeId, isTerminal: nextTerminal }] });
    },
    [persistCanvas]
  );

  const handleRenameNodeLabel = useCallback(
    (nodeId: string, nextLabel: string) => {
      setNodeOverrides(prev => ({
        ...prev,
        [nodeId]: { ...(prev[nodeId] ?? {}), nodeLabel: nextLabel },
      }));
      void persistCanvas({ nodes: [{ id: nodeId, nodeLabel: nextLabel }] });
    },
    [persistCanvas]
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const remainingEdges = localEdges.filter(e => e.sourceNodeId !== nodeId && e.targetNodeId !== nodeId);
      setLocalEdges(remainingEdges);
      if (selectedNodeId === nodeId) {
        const nextPage = pageNodesOnly.find(n => n.id !== nodeId);
        setSelectedNodeId(nextPage?.id ?? null);
      }
      void persistCanvas({
        deleteNodeIds: [nodeId],
        edges: remainingEdges.map(e => ({
          sourceNodeId: e.sourceNodeId,
          targetNodeId: e.targetNodeId,
          edgeType: e.edgeType,
          conditionLabel: e.conditionLabel,
          triggerLabel: e.triggerLabel,
        })),
      });
    },
    [localEdges, selectedNodeId, pageNodesOnly, persistCanvas]
  );

  const handleCreateSpecialNode = async () => {
    if (!addNodePopover || !addNodeLabel.trim() || !activeFlow) return;
    const tempId = `tmp:${Date.now()}`;
    const existingEdgePayloads = localEdges.map(e => ({
      sourceNodeId: e.sourceNodeId,
      targetNodeId: e.targetNodeId,
      edgeType: e.edgeType,
      conditionLabel: e.conditionLabel,
      triggerLabel: e.triggerLabel,
    }));
    const nextEdgePayloads = addNodeTargetId
      ? [
          ...existingEdgePayloads,
          {
            sourceNodeId: tempId,
            targetNodeId: addNodeTargetId,
            edgeType: 'main' as FlowEdgeType,
            conditionLabel: '',
            triggerLabel: '',
          },
        ]
      : undefined;

    const updated = await persistCanvas({
      createNodes: [
        {
          tempId,
          nodeKind: addNodePopover,
          nodeLabel: addNodeLabel.trim(),
        },
      ],
      ...(nextEdgePayloads ? { edges: nextEdgePayloads } : {}),
    });
    if (updated) {
      setAddNodePopover(null);
      setAddNodeLabel('');
      setAddNodeTargetId('');
    }
  };

  const handleAddEdge = useCallback(
    (edgeInput: {
      sourceNodeId: string;
      targetNodeId: string;
      edgeType: FlowEdgeType;
      conditionLabel: string;
      triggerLabel: string;
    }) => {
      if (!activeFlow) return;
      const tempEdge: RequirementFlowEdge = {
        id: `local:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
        flowId: activeFlow.id,
        sourceNodeId: edgeInput.sourceNodeId,
        targetNodeId: edgeInput.targetNodeId,
        edgeType: edgeInput.edgeType,
        conditionLabel: edgeInput.conditionLabel,
        triggerLabel: edgeInput.triggerLabel,
        sortOrder: localEdges.length,
      };
      const nextEdges = [...localEdges, tempEdge];
      setLocalEdges(nextEdges);
      void persistCanvas({
        edges: nextEdges.map(e => ({
          sourceNodeId: e.sourceNodeId,
          targetNodeId: e.targetNodeId,
          edgeType: e.edgeType,
          conditionLabel: e.conditionLabel,
          triggerLabel: e.triggerLabel,
        })),
      });
    },
    [activeFlow, localEdges, persistCanvas]
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const nextEdges = localEdges.filter(e => e.id !== edgeId);
      setLocalEdges(nextEdges);
      void persistCanvas({
        edges: nextEdges.map(e => ({
          sourceNodeId: e.sourceNodeId,
          targetNodeId: e.targetNodeId,
          edgeType: e.edgeType,
          conditionLabel: e.conditionLabel,
          triggerLabel: e.triggerLabel,
        })),
      });
    },
    [localEdges, persistCanvas]
  );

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

  useEffect(() => {
    setLoadedSeqCount(1);
  }, [activeFlow?.id]);

  // Anchor scroll to target step in classic/gallery view
  useEffect(() => {
    if (!activeFlow || boardViewMode === 'flowchart') return;
    if (!activePageId) {
      canvasScrollRef.current?.scrollTo({ left: 0, top: 0 });
      return;
    }
    const idx = classicRootPageNodes.findIndex(
      n => n.pageId === activePageId || n.branches.some(b => !b.targetFlowId && b.pageId === activePageId)
    );
    if (idx > 0) {
      const targetNode = classicRootPageNodes[idx];
      const raf = requestAnimationFrame(() => {
        stepRefs.current[targetNode.id]?.scrollIntoView({
          behavior: 'smooth',
          inline: 'center',
          block: 'nearest',
        });
        pulseNodeHighlight(targetNode.id);
      });
      return () => cancelAnimationFrame(raf);
    }
    canvasScrollRef.current?.scrollTo({ left: 0, top: 0 });
  }, [activeFlow?.id, activePageId, boardViewMode]);

  const handleJumpToFlow = (targetFlow: ReviewRequirementFlow, targetPageId?: string) => {
    if (onJumpToFlow) {
      onJumpToFlow(targetFlow, targetPageId);
      return;
    }
    setSelectedFlowId(targetFlow.id);
    onSelectFlowId?.(targetFlow.id);
  };

  const nodeById = useMemo(() => new Map(allNodes.map(n => [n.id, n])), [allNodes]);
  const outgoingByNode = useMemo(() => {
    const map = new Map<string, RequirementFlowEdge[]>();
    for (const e of localEdges) {
      const list = map.get(e.sourceNodeId) ?? [];
      list.push(e);
      map.set(e.sourceNodeId, list);
    }
    return map;
  }, [localEdges]);

  if (!activeFlow) return null;

  const openCompareModal = (node: ReviewFlowNode, preferredTarget?: ReviewFlowVersionRef | null) => {
    if (!node.page || !node.pageId) return;
    const defaultTarget =
      preferredTarget ??
      node.latestVersion ??
      node.previousVersion ??
      node.versionChain.find(v => v.pageId !== node.pageId) ??
      null;
    if (!defaultTarget) return;
    setCompareNode(node);
    setCompareTargetPageId(defaultTarget.pageId);
    setCompareMode('side-by-side');
    setSliderPct(50);
  };

  const renderPhoneFrame = (
    node: ReviewFlowNode,
    frameW: number,
    frameH: number,
    frameScale: number,
    indexLabel: string,
    compactHeader?: boolean,
    headerExtra?: ReactNode,
    eagerLoad?: boolean,
    canLoad = true,
    onReady?: () => void
  ) => {
    if (!node.page || !node.pageId) return null;
    const page = node.page;
    const pageId = node.pageId;
    const role = node.nodeRole;
    const meta = CHANGE_ROLE_META[role];
    const dimmed = roleFilter !== 'all' && role !== roleFilter;
    const isPreviewingNewer = previewNewerScreens && Boolean(node.latestVersion);
    const displayPageId = isPreviewingNewer && node.latestVersion ? node.latestVersion.pageId : pageId;
    const displayCode = isPreviewingNewer && node.latestVersion ? node.latestVersion.code : page.code;
    const displaySrc = buildRenderUrl(displayPageId, isPreviewingNewer ? undefined : page.entryFile);
    const hasHistory = node.versionChain.length > 1;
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
        pageTitle: page.title,
        entryFile: isPreviewingNewer ? undefined : page.entryFile,
      });
    };

    const bezelClass = assetMapMode
      ? 'border-[3px] border-slate-300/90 shadow-[0_6px_18px_rgba(15,23,42,0.08)]'
      : isPreviewingNewer
        ? 'border-[4px] border-sky-500 shadow-[0_8px_22px_rgba(14,165,233,0.18)]'
        : role === 'new'
          ? 'border-[4px] border-emerald-500 shadow-[0_8px_20px_rgba(16,185,129,0.12)]'
          : role === 'modified'
            ? 'border-[4px] border-dashed border-amber-500 shadow-[0_8px_20px_rgba(245,158,11,0.12)]'
            : 'border-[3px] border-slate-300 shadow-[0_4px_12px_rgba(15,23,42,0.06)]';

    return (
      <div
        className={`flex shrink-0 flex-col transition-opacity ${dimmed ? 'opacity-25' : ''}`}
        style={{ width: frameW + 8 }}
      >
        <div
          onClick={() => onOpenSingle(pageId)}
          title={`点击进入「${page.title}」单屏视图`}
          className="group/hdr mb-1 flex cursor-pointer flex-col gap-0.5 rounded-lg px-1 py-0.5 transition hover:bg-slate-200/60"
        >
          <div
            className={`truncate font-bold text-slate-800 transition group-hover/hdr:text-amber-700 ${
              compactHeader ? 'text-[12px]' : 'text-[12.5px]'
            }`}
          >
            {indexLabel} {page.title}
          </div>
          <div className="flex min-h-[20px] items-center justify-between gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <span className="shrink-0 font-mono text-[10px] font-semibold text-slate-500">
                {displayCode}
              </span>
              {!assetMapMode && (
                <span className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-bold ${meta.badgeClass}`}>
                  {meta.shortLabel}
                </span>
              )}
              {node.latestVersion ? (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    openCompareModal(node, node.latestVersion);
                  }}
                  className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1 py-0.5 text-[9.5px] font-bold text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100"
                  title={`该页面在 ${node.latestVersion.requirementCode}（${node.latestVersion.requirementTitle}）已演进至 v${node.latestVersion.versionNum}，点击对比`}
                >
                  <ArrowUpRight className="h-2.5 w-2.5" />
                  <span>
                    {node.latestVersion.requirementCode} v{node.latestVersion.versionNum}
                  </span>
                </button>
              ) : hasHistory ? (
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    openCompareModal(node, node.previousVersion);
                  }}
                  className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1 py-0.5 text-[9.5px] font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-200"
                  title="查看并对比该页面的历史版本"
                >
                  <History className="h-2.5 w-2.5" />
                  <span>版本链({node.versionChain.length})</span>
                </button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1" onClick={e => e.stopPropagation()}>
              {headerExtra}
              {pagePins.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenAnnotations?.()}
                  className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-100"
                  title={`该页有 ${pagePins.length} 条打点评论，点击查看`}
                >
                  <MessageSquare className="h-2.5 w-2.5" />
                  <span>{pagePins.length}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenSingle(pageId)}
                className="shrink-0 rounded px-1 py-0.5 text-[10.5px] font-semibold text-amber-700 hover:bg-amber-100/70"
              >
                单屏
              </button>
            </div>
          </div>
        </div>

        {/* Phone Frame */}
        <div className={`relative overflow-hidden rounded-[22px] bg-white ${bezelClass}`}>
          {isPreviewingNewer && node.latestVersion && (
            <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between bg-sky-600/95 px-2.5 py-0.5 text-[9.5px] font-semibold text-white">
              <span>演进预览：{node.latestVersion.requirementCode}</span>
              <button
                type="button"
                onClick={() => openCompareModal(node, node.latestVersion)}
                className="underline hover:text-sky-100"
              >
                对比
              </button>
            </div>
          )}

          <div
            className={`relative overflow-hidden bg-white ${pinMode ? 'ring-2 ring-inset ring-amber-400/80' : ''}`}
            style={{ width: frameW, height: frameH }}
          >
            <LazyStoryboardFrame
              src={displaySrc}
              title={`${page.code} ${page.title}`}
              scale={frameScale}
              eager={eagerLoad}
              canLoad={canLoad}
              onReady={onReady}
            />

            {!pinMode && (
              <div
                onDoubleClick={() => onOpenSingle(pageId)}
                title={`双击进入「${page.title}」单屏视图`}
                className="group/phone absolute inset-0 z-10 flex items-end justify-center pb-3 transition hover:bg-slate-900/[0.02]"
              >
                <span className="pointer-events-none rounded-full bg-slate-900/75 px-2.5 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover/phone:opacity-100">
                  双击进入单屏
                </span>
              </div>
            )}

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
    );
  };

  const compareTarget = useMemo(() => {
    if (!compareNode) return null;
    return (
      compareNode.versionChain.find(v => v.pageId === compareTargetPageId) ??
      compareNode.latestVersion ??
      compareNode.previousVersion ??
      null
    );
  }, [compareNode, compareTargetPageId]);

  const effectiveCanEdit = canEditCanvas && Boolean(projectId);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f5f6f8]">
      <FlowVersionBar
        activeFlow={activeFlow}
        allProjectFlows={allProjectFlows}
        flows={flows}
        onSelectVersion={vf => {
          const firstPageId = vf.nodes.find(n => Boolean(n.pageId))?.pageId ?? undefined;
          if (onJumpToFlow) {
            onJumpToFlow(vf, firstPageId);
          } else {
            setSelectedFlowId(vf.id);
            onSelectFlowId?.(vf.id);
          }
        }}
      />

      {/* Flow Canvas 2.0 Compact Toolbar */}
      <div className="relative flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-4 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          {/* 3-Way View Switcher: 全景流程图 (default) | 纵向真机画廊 | 经典横排 */}
          <div
            className="inline-flex items-center rounded-lg bg-slate-100 p-0.5"
            role="group"
            aria-label="流程视图模式"
          >
            <button
              type="button"
              onClick={() => setBoardViewMode('flowchart')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                boardViewMode === 'flowchart'
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Network className="h-3 w-3" />
              <span>全景流程图</span>
            </button>
            <button
              type="button"
              onClick={() => setBoardViewMode('gallery')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                boardViewMode === 'gallery'
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3 w-3" />
              <span>纵向真机画廊</span>
            </button>
            <button
              type="button"
              onClick={() => setBoardViewMode('classic')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                boardViewMode === 'classic'
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Rows3 className="h-3 w-3" />
              <span>经典横排</span>
            </button>
          </div>

          {/* Flowchart Quick Edit Actions: + 入口 | + 判断 ◇ | 连线 */}
          {boardViewMode === 'flowchart' && effectiveCanEdit && (
            <div className="relative flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAddNodePopover(prev => (prev === 'entry' ? null : 'entry'));
                  setAddNodeLabel('');
                  setAddNodeTargetId(pageNodesOnly[0]?.id ?? '');
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
                  addNodePopover === 'entry'
                    ? 'border-sky-500 bg-sky-50 text-sky-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <LogIn className="h-3 w-3" />
                <span>+ 入口</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddNodePopover(prev => (prev === 'decision' ? null : 'decision'));
                  setAddNodeLabel('');
                  setAddNodeTargetId(pageNodesOnly[0]?.id ?? '');
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
                  addNodePopover === 'decision'
                    ? 'border-sky-500 bg-sky-50 text-sky-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Diamond className="h-3 w-3 text-sky-600" />
                <span>+ 判断 ◇</span>
              </button>
              <button
                type="button"
                disabled={!selectedNodeId}
                onClick={() => {
                  if (!selectedNodeId) return;
                  setConnectEditorNodeId(prev => (prev === selectedNodeId ? null : selectedNodeId));
                }}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition disabled:opacity-40 ${
                  connectEditorNodeId && connectEditorNodeId === selectedNodeId
                    ? 'border-slate-800 bg-slate-800 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title="编辑当前选中节点的连线、合流与属性"
              >
                <Link2 className="h-3 w-3" />
                <span>连线</span>
              </button>

              {/* Inline Add Entry / Decision Popover */}
              {addNodePopover && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-[290px] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-bold text-slate-800">
                      {addNodePopover === 'entry' ? '添加流程入口框' : '添加条件判断菱形 ◇'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAddNodePopover(null)}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="space-y-2">
                    <input
                      type="text"
                      autoFocus
                      value={addNodeLabel}
                      onChange={e => setAddNodeLabel(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') void handleCreateSpecialNode();
                      }}
                      placeholder={
                        addNodePopover === 'entry'
                          ? '入口名称（如：首页 Banner / 服务包）'
                          : '判断问题（如：是否有默认地址？）'
                      }
                      className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-sky-400"
                    />
                    {allNodes.length > 0 && (
                      <div>
                        <label className="mb-0.5 block text-[10px] font-semibold text-slate-400">
                          默认连向目标节点（可选）
                        </label>
                        <select
                          value={addNodeTargetId}
                          onChange={e => setAddNodeTargetId(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
                        >
                          <option value="">暂不连线</option>
                          {allNodes.map(n => (
                            <option key={n.id} value={n.id}>
                              {getFlowNodeShortRef(n)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={!addNodeLabel.trim() || canvasSaving}
                      onClick={() => void handleCreateSpecialNode()}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-sky-700 disabled:opacity-40"
                    >
                      <Plus className="h-3 w-3" />
                      <span>添加到流程图</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Gallery Annotation Toggle */}
          {boardViewMode === 'gallery' && (
            <div
              className="inline-flex items-center rounded-lg bg-slate-100 p-0.5"
              role="group"
              aria-label="批注显示模式"
            >
              <button
                type="button"
                onClick={() => setAnnotationMode('minimal')}
                className={`rounded-md px-2 py-0.5 font-semibold transition ${
                  annotationMode === 'minimal'
                    ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                极简画面
              </button>
              <button
                type="button"
                onClick={() => setAnnotationMode('side')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                  annotationMode === 'side'
                    ? 'bg-amber-50 text-amber-800 shadow-2xs ring-1 ring-amber-200'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <StickyNote className="h-3 w-3" />
                <span>屏旁批注</span>
              </button>
            </div>
          )}
        </div>

        {/* Right-Side Zoom & Layout Controls (Flowchart mode) */}
        {boardViewMode === 'flowchart' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {canvasSaving && (
              <span className="text-[10.5px] font-medium text-slate-400">保存中…</span>
            )}
            {canvasError && (
              <span className="text-[10.5px] font-medium text-rose-600" role="alert">
                {canvasError}
              </span>
            )}
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setCanvasZoomPct(prev => Math.max(50, prev - 10))}
                disabled={canvasZoomPct <= 50}
                title="缩小画布"
                className="px-1.5 py-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setCanvasZoomPct(100)}
                title="重置为 100%"
                className="min-w-[40px] border-x border-slate-200 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                {canvasZoomPct}%
              </button>
              <button
                type="button"
                onClick={() => setCanvasZoomPct(prev => Math.min(150, prev + 10))}
                disabled={canvasZoomPct >= 150}
                title="放大画布"
                className="px-1.5 py-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setFitWidthCounter(c => c + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <Maximize2 className="h-3 w-3" />
              <span>适应宽度</span>
            </button>
            <button
              type="button"
              onClick={handleResetLayout}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              title="清除手动拖拽坐标，恢复自动自顶向下排版"
            >
              <RotateCcw className="h-3 w-3" />
              <span>重置排布</span>
            </button>
          </div>
        )}
      </div>

      {/* Pin Mode Guidance Banner */}
      {pinMode && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11.5px] font-semibold text-amber-900">
          <Crosshair className="h-3.5 w-3.5 text-amber-600" />
          <span>打点模式已开启：请直接点击手机屏幕内的目标位置落点（单屏查看时自动原位同步）</span>
        </div>
      )}

      {/* VIEW 1 (DEFAULT): Top-to-Bottom Panoramic Flowchart + Linked Live Phone Preview */}
      {boardViewMode === 'flowchart' ? (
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
          onCommitNodePosition={handleCommitNodePosition}
          onToggleTerminal={handleToggleTerminal}
          onRenameNodeLabel={handleRenameNodeLabel}
          onDeleteNode={handleDeleteNode}
          onAddEdge={handleAddEdge}
          onDeleteEdge={handleDeleteEdge}
          buildRenderUrl={buildRenderUrl}
          onOpenSingle={onOpenSingle}
        />
      ) : boardViewMode === 'gallery' ? (
        /* VIEW 2: Vertical Phone Gallery (zero horizontal overflow, responsive 2-3 cols) */
        <div
          ref={canvasScrollRef}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-5"
        >
          <div
            className={`mx-auto grid max-w-[1440px] gap-6 pb-10 ${
              annotationMode === 'side'
                ? 'grid-cols-1 lg:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
            }`}
          >
            {pageNodesOnly.map((node, idx) => {
              const outgoing = outgoingByNode.get(node.id) ?? [];
              const terminal = isTerminalFlowNode(node, localEdges, allNodes.length);
              const galleryScale = annotationMode === 'side' ? 0.64 : 0.72;
              const gw = Math.round(NATIVE_W * galleryScale);
              const gh = Math.round(NATIVE_H * galleryScale);
              const rules =
                node.page?.specBullets && node.page.specBullets.length > 0
                  ? node.page.specBullets
                  : node.page?.changeNote
                    ? [node.page.changeNote]
                    : node.triggerLabel
                      ? [`入口触发：${node.triggerLabel}`]
                      : [];

              return (
                <div
                  key={node.id}
                  ref={el => {
                    stepRefs.current[node.id] = el;
                  }}
                  className={`flex flex-col rounded-2xl border border-slate-200/80 bg-white/85 p-4 shadow-2xs transition ${
                    highlightedNodeId === node.id ? 'ring-2 ring-violet-500' : ''
                  }`}
                >
                  <div className="flex items-start justify-center gap-3.5">
                    <div className="flex shrink-0 flex-col items-center">
                      {renderPhoneFrame(
                        node,
                        gw,
                        gh,
                        galleryScale,
                        `${idx + 1}.`,
                        false,
                        undefined,
                        idx < 2,
                        idx < Math.max(loadedSeqCount, 3),
                        () => setLoadedSeqCount(prev => Math.max(prev, idx + 3))
                      )}
                    </div>

                    {annotationMode === 'side' && (
                      <div className="mt-10 min-w-0 flex-1 space-y-2.5 text-[11px] text-slate-700">
                        <div>
                          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            流转与分支
                          </div>
                          {outgoing.length > 0 ? (
                            <ul className="space-y-1">
                              {outgoing.map(edge => {
                                const target = nodeById.get(edge.targetNodeId);
                                const style = EDGE_STYLE_META[edge.edgeType] ?? EDGE_STYLE_META.main;
                                const desc = [edge.conditionLabel, edge.triggerLabel].filter(Boolean).join(' · ');
                                return (
                                  <li
                                    key={edge.id}
                                    className="rounded-lg border border-slate-100 bg-slate-50/80 px-2 py-1.5"
                                  >
                                    <div className="flex items-center gap-1">
                                      <span
                                        className="shrink-0 rounded px-1 py-0.2 text-[9px] font-bold"
                                        style={{ backgroundColor: style.pillBg, color: style.pillText }}
                                      >
                                        {style.label}
                                      </span>
                                      <span className="truncate font-semibold text-slate-800">
                                        {target ? getFlowNodeShortRef(target) : edge.targetNodeId}
                                      </span>
                                    </div>
                                    {desc && <div className="mt-0.5 text-[10px] text-slate-500">{desc}</div>}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <div className="text-[10.5px] text-slate-400">无后续流转</div>
                          )}
                        </div>

                        <div className="border-t border-slate-100 pt-2">
                          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            关键规则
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
                      </div>
                    )}
                  </div>

                  {terminal && (
                    <div className="mt-3 flex items-center justify-center gap-2 text-[10px] font-semibold text-slate-400 select-none">
                      <span className="h-px flex-1 bg-slate-200" />
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[9.5px] text-slate-500">
                        流程闭环终点
                      </span>
                      <span className="h-px flex-1 bg-slate-200" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* VIEW 3: Classic Horizontal Storyboard */
        <div
          ref={canvasScrollRef}
          onMouseDown={e => {
            if (e.button !== 0 || pinMode) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest('button, a, input, select, textarea, iframe, [role="button"]')) return;
            const el = canvasScrollRef.current;
            if (!el) return;
            panStateRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              scrollLeft: el.scrollLeft,
              scrollTop: el.scrollTop,
            };
            setIsPanning(true);
          }}
          className={`min-h-0 flex-1 overflow-auto px-5 py-4 ${
            isPanning ? 'cursor-grabbing select-none' : 'cursor-grab'
          }`}
        >
          <div className="inline-flex items-start gap-0 pb-8">
            {classicRootPageNodes.map((node, idx) => {
              const branches = partitionPageBranches(node).filter(b => Boolean(b.page && b.pageId));
              const hasBranches = branches.length > 0;
              const stepJumps = jumpsByNodeId.get(node.id) ?? [];
              const currentBranchIdx = Math.min(
                activeBranchIdx[node.id] ?? 0,
                Math.max(0, branches.length - 1)
              );
              const activeBranch = hasBranches ? branches[currentBranchIdx] : null;

              return (
                <div
                  key={node.id}
                  ref={el => {
                    stepRefs.current[node.id] = el;
                  }}
                  className="flex shrink-0 items-start"
                >
                  <div
                    className={`flex shrink-0 flex-col items-center transition-shadow ${
                      highlightedNodeId === node.id
                        ? 'rounded-[24px] ring-2 ring-violet-500 ring-offset-4 ring-offset-[#f5f6f8]'
                        : ''
                    }`}
                  >
                    {renderPhoneFrame(
                      node,
                      cardW,
                      cardH,
                      mainScale,
                      `${idx + 1}.`,
                      false,
                      <StepInlineActionBadges
                        branches={branches}
                        jumps={stepJumps}
                        onScrollToBranches={() =>
                          branchRefs.current[node.id]?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'center',
                            inline: 'center',
                          })
                        }
                        onJumpToFlow={handleJumpToFlow}
                      />,
                      idx === 0,
                      idx < loadedSeqCount,
                      () => setLoadedSeqCount(prev => Math.max(prev, idx === 0 ? 4 : idx + 2))
                    )}

                    {/* Column-Anchored Branch Directly Underneath */}
                    {hasBranches && activeBranch && (
                      <div
                        ref={el => {
                          branchRefs.current[node.id] = el;
                        }}
                        className="mt-1.5 flex flex-col items-center"
                      >
                        <div className="flex flex-col items-center">
                          <div className="h-4 w-[2px] bg-indigo-300" />
                          <div className="flex max-w-[260px] flex-wrap items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50/90 px-2 py-1 shadow-xs">
                            <GitBranch className="h-3 w-3 shrink-0 text-indigo-600" />
                            {branches.length === 1 ? (
                              <span className="text-[10.5px] font-bold text-indigo-800">
                                {activeBranch.triggerLabel || '分支'}
                              </span>
                            ) : (
                              branches.map((b, bIdx) => (
                                <button
                                  key={b.id}
                                  type="button"
                                  onClick={() =>
                                    setActiveBranchIdx(prev => ({ ...prev, [node.id]: bIdx }))
                                  }
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition-all ${
                                    bIdx === currentBranchIdx
                                      ? 'bg-indigo-600 text-white shadow-xs'
                                      : 'bg-white text-indigo-700 hover:bg-indigo-100'
                                  }`}
                                >
                                  {b.triggerLabel || `分支 ${bIdx + 1}`}
                                </button>
                              ))
                            )}
                          </div>
                          <ArrowDown className="my-0.5 h-3.5 w-3.5 text-indigo-400" />
                        </div>

                        <div className="rounded-2xl border border-dashed border-indigo-200 bg-indigo-50/40 p-2">
                          {renderPhoneFrame(
                            activeBranch,
                            branchW,
                            branchH,
                            branchScale,
                            `${idx + 1}.${currentBranchIdx + 1}`,
                            true,
                            undefined,
                            false,
                            loadedSeqCount > Math.min(idx + 2, classicRootPageNodes.length)
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Tight Horizontal Connector */}
                  {idx < classicRootPageNodes.length - 1 && (
                    <div
                      className="flex shrink-0 flex-col items-center justify-center px-1"
                      style={{ marginTop: Math.round(cardH * 0.45) + 28, width: 42 }}
                    >
                      <div className="flex items-center">
                        <div className="h-[2px] w-4 bg-slate-300" />
                        <ArrowRight className="-ml-1 h-3.5 w-3.5 text-slate-400" />
                      </div>
                      {classicRootPageNodes[idx + 1]?.triggerLabel && (
                        <span
                          className="mt-1 max-w-[40px] truncate text-center text-[9.5px] font-semibold text-slate-500"
                          title={classicRootPageNodes[idx + 1].triggerLabel}
                        >
                          {classicRootPageNodes[idx + 1].triggerLabel}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Trailing Right-Side Dashed Branch Portals */}
            <TrailingFlowBranchPortals
              jumps={trailingNextFlows}
              cardHeight={cardH}
              onJumpToFlow={handleJumpToFlow}
            />
          </div>
        </div>
      )}

      {/* Multi-Version Compare Modal */}
      {compareNode && compareTarget && (
        <FlowVersionCompareModal
          compareNode={compareNode}
          compareTarget={compareTarget}
          activeRequirementCode={activeFlow.requirementCode}
          activeRequirementTitle={activeFlow.requirementTitle}
          compareMode={compareMode}
          sliderPct={sliderPct}
          onChangeTargetPageId={setCompareTargetPageId}
          onChangeMode={setCompareMode}
          onChangeSliderPct={setSliderPct}
          onClose={() => setCompareNode(null)}
          buildRenderUrl={buildRenderUrl}
        />
      )}
    </div>
  );
}
