import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Crosshair,
  GitBranch,
  History,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Minus,
  Plus,
  RotateCcw,
  Rows3,
  StickyNote,
} from 'lucide-react';
import { LazyStoryboardFrame } from './LazyStoryboardFrame';
import { FlowVersionBar } from './FlowVersionBar';
import { FlowVersionCompareModal } from './FlowVersionCompareModal';
import { FlowCanvas2D } from './FlowCanvas2D';
import { resolveFlowEdges } from './flow-dag-layout';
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
  const [boardViewMode, setBoardViewMode] = useState<'canvas2d' | 'classic'>('canvas2d');
  const [annotationMode, setAnnotationMode] = useState<'minimal' | 'side'>('minimal');
  const [canvasZoomPct, setCanvasZoomPct] = useState<number>(100);
  const [fitViewCounter, setFitViewCounter] = useState<number>(0);
  const [layoutDirection, setLayoutDirection] = useState<FlowLayoutDirection>('horizontal');
  const [localEdges, setLocalEdges] = useState<RequirementFlowEdge[]>([]);
  const [nodeOverrides, setNodeOverrides] = useState<
    Record<string, { posX?: number | null; posY?: number | null; isTerminal?: boolean; laneId?: string | null; laneLabel?: string | null }>
  >({});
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
    if (!registerScrollToStep || boardViewMode !== 'classic') return;
    registerScrollToStep((nodeId: string) => {
      const el = stepRefs.current[nodeId];
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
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

  const activeFlow = useMemo(
    () => flows.find(f => f.id === selectedFlowId) ?? flows[0],
    [flows, selectedFlowId]
  );

  const allNodes = useMemo(() => {
    if (!activeFlow) return [];
    return flattenFlowNodes(activeFlow.nodes).filter(n => !n.parentNodeId || !n.targetFlowId);
  }, [activeFlow]);

  // Sync Flow Canvas 2.0 state when switching active flow or when server updates arrive
  useEffect(() => {
    if (!activeFlow) return;
    setLayoutDirection(activeFlow.layoutDirection === 'vertical' ? 'vertical' : 'horizontal');
    setLocalEdges(resolveFlowEdges(activeFlow, allNodes));
    setNodeOverrides({});
    setCanvasError('');
  }, [activeFlow?.id, activeFlow?.updatedAt]);

  const persistCanvas = useCallback(
    async (payload: {
      layoutDirection?: FlowLayoutDirection;
      nodes?: Array<{
        id: string;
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
      if (!projectId || !canEditCanvas || !activeFlow) return;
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
        if (res.flow?.edges) {
          setLocalEdges(res.flow.edges);
        }
        if (res.flow?.layoutDirection) {
          setLayoutDirection(res.flow.layoutDirection);
        }
      } catch (err) {
        setCanvasError(err instanceof Error ? err.message : '画布保存失败');
      } finally {
        setCanvasSaving(false);
      }
    },
    [projectId, canEditCanvas, activeFlow]
  );

  const handleToggleDirection = (next: FlowLayoutDirection) => {
    setLayoutDirection(next);
    void persistCanvas({ layoutDirection: next });
  };

  const handleResetLayout = () => {
    const cleared: Record<string, { posX: null; posY: null }> = {};
    for (const n of allNodes) {
      cleared[n.id] = { posX: null, posY: null };
    }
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

  // Anchor scroll to the target step when entering a flow on a non-first page (e.g. clicking an Upstream chip)
  useEffect(() => {
    if (!activeFlow) return;
    if (!activePageId) {
      canvasScrollRef.current?.scrollTo({ left: 0, top: 0 });
      return;
    }
    const idx = activeFlow.nodes.findIndex(
      n => n.pageId === activePageId || n.branches.some(b => !b.targetFlowId && b.pageId === activePageId)
    );
    if (idx > 0) {
      const targetNode = activeFlow.nodes[idx];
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
  }, [activeFlow?.id, activePageId]);

  const handleJumpToFlow = (targetFlow: ReviewRequirementFlow, targetPageId?: string) => {
    if (onJumpToFlow) {
      onJumpToFlow(targetFlow, targetPageId);
      return;
    }
    setSelectedFlowId(targetFlow.id);
    onSelectFlowId?.(targetFlow.id);
  };

  const counts = useMemo(() => {
    let n = 0;
    let m = 0;
    let r = 0;
    let updatable = 0;
    for (const node of allNodes) {
      if (node.nodeRole === 'new') n++;
      else if (node.nodeRole === 'modified') m++;
      else r++;
      if (node.latestVersion) updatable++;
    }
    return { total: allNodes.length, new: n, modified: m, reused: r, updatable };
  }, [allNodes]);

  if (!activeFlow) return null;

  const openCompareModal = (node: ReviewFlowNode, preferredTarget?: ReviewFlowVersionRef | null) => {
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
    const role = node.nodeRole;
    const meta = CHANGE_ROLE_META[role];
    const dimmed = roleFilter !== 'all' && role !== roleFilter;
    const isPreviewingNewer = previewNewerScreens && Boolean(node.latestVersion);
    const displayPageId = isPreviewingNewer && node.latestVersion ? node.latestVersion.pageId : node.pageId;
    const displayCode = isPreviewingNewer && node.latestVersion ? node.latestVersion.code : node.page.code;
    const displaySrc = buildRenderUrl(displayPageId, isPreviewingNewer ? undefined : node.page.entryFile);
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
        pageTitle: node.page.title,
        entryFile: isPreviewingNewer ? undefined : node.page.entryFile,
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
        {/* Compact Card Header: Row 1 = full-width title; Row 2 = fixed-width code + role + actions. Whole area opens single-screen. */}
        <div
          onClick={() => onOpenSingle(node.pageId)}
          title={`点击进入「${node.page.title}」单屏视图`}
          className="group/hdr mb-1 flex cursor-pointer flex-col gap-0.5 rounded-lg px-1 py-0.5 transition hover:bg-slate-200/60"
        >
          <div
            className={`truncate font-bold text-slate-800 transition group-hover/hdr:text-amber-700 ${
              compactHeader ? 'text-[12px]' : 'text-[12.5px]'
            }`}
          >
            {indexLabel} {node.page.title}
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

            <div
              className="flex shrink-0 items-center gap-1"
              onClick={e => e.stopPropagation()}
            >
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
                onClick={() => onOpenSingle(node.pageId)}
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
              title={`${node.page.code} ${node.page.title}`}
              scale={frameScale}
              eager={eagerLoad}
              canLoad={canLoad}
              onReady={onReady}
            />

            {/* Storyboard interaction layer: allows drag-panning over phones + double-click to enter single-screen */}
            {!pinMode && (
              <div
                onDoubleClick={() => onOpenSingle(node.pageId)}
                title={`双击进入「${node.page.title}」单屏视图，按住拖动可平移画布`}
                className="group/phone absolute inset-0 z-10 flex items-end justify-center pb-3 transition hover:bg-slate-900/[0.02]"
              >
                <span className="pointer-events-none rounded-full bg-slate-900/75 px-2.5 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover/phone:opacity-100">
                  双击进入单屏
                </span>
              </div>
            )}

            {/* Existing pins on this real page (synced 1:1 with single-screen view) */}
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

            {/* Strict in-screen pin capture overlay: pins can ONLY land on real phone screens */}
            {pinMode && (
              <div
                role="button"
                tabIndex={0}
                onClick={handlePhonePinClick}
                title={`点击在 ${displayCode} ${node.page.title} 上打点`}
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

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f5f6f8]">
      <FlowVersionBar
        activeFlow={activeFlow}
        allProjectFlows={allProjectFlows}
        flows={flows}
        onSelectVersion={vf => {
          if (onJumpToFlow) {
            onJumpToFlow(vf, vf.nodes[0]?.pageId);
          } else {
            setSelectedFlowId(vf.id);
            onSelectFlowId?.(vf.id);
          }
        }}
      />

      {/* Flow Canvas 2.0 Compact Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-4 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          {/* View Switch: 2D Canvas vs Classic Horizontal */}
          <div
            className="inline-flex items-center rounded-lg bg-slate-100 p-0.5"
            role="group"
            aria-label="流程视图模式"
          >
            <button
              type="button"
              onClick={() => setBoardViewMode('canvas2d')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                boardViewMode === 'canvas2d'
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutGrid className="h-3 w-3" />
              <span>二维画布</span>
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

          {boardViewMode === 'canvas2d' && (
            <>
              {/* Layout Direction Toggle */}
              <div
                className="inline-flex items-center rounded-lg bg-slate-100 p-0.5"
                role="group"
                aria-label="布局方向"
              >
                <button
                  type="button"
                  onClick={() => handleToggleDirection('horizontal')}
                  className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-semibold transition ${
                    layoutDirection === 'horizontal'
                      ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>横向 (→)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleDirection('vertical')}
                  className={`inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-semibold transition ${
                    layoutDirection === 'vertical'
                      ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>纵向 (↓)</span>
                </button>
              </div>

              {/* Annotation Mode Toggle */}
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
            </>
          )}
        </div>

        {/* Right-Side Zoom & Layout Controls (2D Canvas mode) */}
        {boardViewMode === 'canvas2d' && (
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
                onClick={() => setCanvasZoomPct(prev => Math.min(140, prev + 10))}
                disabled={canvasZoomPct >= 140}
                title="放大画布"
                className="px-1.5 py-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setFitViewCounter(c => c + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <Maximize2 className="h-3 w-3" />
              <span>适应画布</span>
            </button>
            <button
              type="button"
              onClick={handleResetLayout}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              title="清除手动拖拽坐标，恢复自动 2D DAG 排版"
            >
              <RotateCcw className="h-3 w-3" />
              <span>一键重排</span>
            </button>
          </div>
        )}
      </div>

      {/* Pin Mode Guidance Banner */}
      {pinMode && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11.5px] font-semibold text-amber-900">
          <Crosshair className="h-3.5 w-3.5 text-amber-600" />
          <span>打点模式已开启：请直接点击任意一台手机屏幕内的目标位置落点（仅真实页面可打点，单屏查看时自动原位同步）</span>
        </div>
      )}

      {/* 2D DAG Interactive Canvas (default) OR Classic Horizontal Storyboard */}
      {boardViewMode === 'canvas2d' ? (
        <FlowCanvas2D
          flow={activeFlow}
          edges={localEdges}
          nodeOverrides={nodeOverrides}
          direction={layoutDirection}
          annotationMode={annotationMode}
          zoomPct={canvasZoomPct}
          onZoomPctChange={setCanvasZoomPct}
          fitViewCounter={fitViewCounter}
          cardW={cardW}
          cardH={cardH}
          frameScale={mainScale}
          canEditCanvas={canEditCanvas && Boolean(projectId)}
          pinMode={pinMode}
          highlightedNodeId={highlightedNodeId}
          loadedSeqCount={loadedSeqCount}
          onNodeReady={idx => setLoadedSeqCount(prev => Math.max(prev, idx === 0 ? 4 : idx + 2))}
          registerScrollToStep={registerScrollToStep}
          onPulseNodeHighlight={pulseNodeHighlight}
          onCommitNodePosition={handleCommitNodePosition}
          onToggleTerminal={handleToggleTerminal}
          onAddEdge={handleAddEdge}
          onDeleteEdge={handleDeleteEdge}
          renderPhoneFrame={renderPhoneFrame}
        />
      ) : (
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
          {activeFlow.nodes.map((node, idx) => {
            const branches = partitionPageBranches(node);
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
                          loadedSeqCount > Math.min(idx + 2, activeFlow.nodes.length)
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Tight Horizontal Connector */}
                {idx < activeFlow.nodes.length - 1 && (
                  <div
                    className="flex shrink-0 flex-col items-center justify-center px-1"
                    style={{ marginTop: Math.round(cardH * 0.45) + 28, width: 42 }}
                  >
                    <div className="flex items-center">
                      <div className="h-[2px] w-4 bg-slate-300" />
                      <ArrowRight className=" -ml-1 h-3.5 w-3.5 text-slate-400" />
                    </div>
                    {activeFlow.nodes[idx + 1]?.triggerLabel && (
                      <span
                        className="mt-1 max-w-[40px] truncate text-center text-[9.5px] font-semibold text-slate-500"
                        title={activeFlow.nodes[idx + 1].triggerLabel}
                      >
                        {activeFlow.nodes[idx + 1].triggerLabel}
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

      {/* Multi-Version Compare Modal (Chronological Left=Before -> Right=After) */}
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
