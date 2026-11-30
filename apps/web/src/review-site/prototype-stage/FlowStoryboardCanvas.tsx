import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Columns2,
  Crosshair,
  GitBranch,
  History,
  MessageSquare,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type {
  PendingPin,
  ReviewAnnotation,
  ReviewFlowNode,
  ReviewFlowVersionRef,
  ReviewRequirementFlow,
} from '../types';
import { CHANGE_ROLE_META, type PageChangeRole } from '../../lib/flow-roles';

export interface FlowStoryboardCanvasProps {
  flows: ReviewRequirementFlow[];
  activePageId?: string;
  preferredFlowId?: string;
  onSelectFlowId?: (flowId: string) => void;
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
const MAIN_SCALE = 0.68;
const BRANCH_SCALE = 0.6;
const CARD_W = Math.round(NATIVE_W * MAIN_SCALE);
const CARD_H = Math.round(NATIVE_H * MAIN_SCALE);
const BRANCH_W = Math.round(NATIVE_W * BRANCH_SCALE);
const BRANCH_H = Math.round(NATIVE_H * BRANCH_SCALE);

function flowContainsPage(flow: ReviewRequirementFlow, pageId?: string): boolean {
  if (!pageId) return false;
  return flow.nodes.some(
    n => n.pageId === pageId || n.branches.some(b => b.pageId === pageId)
  );
}

export function FlowStoryboardCanvas({
  flows,
  activePageId,
  preferredFlowId,
  onSelectFlowId,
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
  const [activeBranchIdx, setActiveBranchIdx] = useState<Record<string, number>>({});
  const [compareNode, setCompareNode] = useState<ReviewFlowNode | null>(null);
  const [compareTargetPageId, setCompareTargetPageId] = useState<string>('');
  const [compareMode, setCompareMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [sliderPct, setSliderPct] = useState<number>(50);
  const stepRefs = useRef<Record<string, HTMLDivElement | null>>({});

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
    const arr: ReviewFlowNode[] = [];
    for (const m of activeFlow.nodes) {
      arr.push(m);
      if (m.branches.length > 0) arr.push(...m.branches);
    }
    return arr;
  }, [activeFlow]);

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
    compactHeader?: boolean
  ) => {
    const role = node.nodeRole;
    const meta = CHANGE_ROLE_META[role];
    const dimmed = roleFilter !== 'all' && role !== roleFilter;
    const isPreviewingNewer = viewLatestPreview && Boolean(node.latestVersion);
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
        {/* Compact Card Header */}
        <div className="mb-1 flex items-start justify-between gap-1 px-0.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span
                className={`truncate font-bold text-slate-800 ${
                  compactHeader ? 'text-[12px]' : 'text-[12.5px]'
                }`}
              >
                {indexLabel} {node.page.title}
              </span>
              {!assetMapMode && (
                <span className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-bold ${meta.badgeClass}`}>
                  {meta.shortLabel}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              <span className="font-mono text-[10px] font-semibold text-slate-500">{displayCode}</span>
              {node.latestVersion ? (
                <button
                  type="button"
                  onClick={() => openCompareModal(node, node.latestVersion)}
                  className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1 py-0.5 text-[9.5px] font-bold text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100"
                  title={`该页面在 ${node.latestVersion.requirementCode}（${node.latestVersion.requirementTitle}）已演进至 v${node.latestVersion.versionNum}，点击对比`}
                >
                  <ArrowUpRight className="h-2.5 w-2.5" />
                  <span>
                    {node.latestVersion.requirementCode} 有 v{node.latestVersion.versionNum} · 对比
                  </span>
                </button>
              ) : hasHistory ? (
                <button
                  type="button"
                  onClick={() => openCompareModal(node, node.previousVersion)}
                  className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1 py-0.5 text-[9.5px] font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-200"
                  title="查看并对比该页面的历史版本"
                >
                  <History className="h-2.5 w-2.5" />
                  <span>版本链({node.versionChain.length}) · 对比</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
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
              className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700 hover:bg-amber-50"
            >
              单屏
            </button>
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
            <IsolatedPrototypeFrame
              key={displaySrc}
              src={displaySrc}
              title={`${node.page.code} ${node.page.title}`}
              className={`border-0 bg-white ${pinMode ? 'pointer-events-none' : 'pointer-events-auto'}`}
              style={{
                width: NATIVE_W,
                height: NATIVE_H,
                transform: `scale(${frameScale})`,
                transformOrigin: 'top left',
              }}
            />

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
                className={`absolute z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[9.5px] font-bold text-white shadow-md transition hover:scale-110 ${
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
                className="absolute inset-0 z-20 cursor-crosshair bg-amber-400/[0.06] transition hover:bg-amber-400/[0.14]"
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f5f6f8]">
      {/* Pin Mode Guidance Banner */}
      {pinMode && (
        <div className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[11.5px] font-semibold text-amber-900">
          <Crosshair className="h-3.5 w-3.5 text-amber-600" />
          <span>打点模式已开启：请直接点击任意一台手机屏幕内的目标位置落点（仅真实页面可打点，单屏查看时自动原位同步）</span>
        </div>
      )}

      {/* Horizontal Column-Anchored Storyboard */}
      <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
        <div className="inline-flex items-start gap-0 pb-8">
          {activeFlow.nodes.map((node, idx) => {
            const branches = node.branches;
            const hasBranches = branches.length > 0;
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
                <div className="flex shrink-0 flex-col items-center">
                  {renderPhoneFrame(node, CARD_W, CARD_H, MAIN_SCALE, `${idx + 1}.`)}

                  {/* Column-Anchored Branch Directly Underneath */}
                  {hasBranches && activeBranch && (
                    <div className="mt-1.5 flex flex-col items-center">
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
                          BRANCH_W,
                          BRANCH_H,
                          BRANCH_SCALE,
                          `${idx + 1}.${currentBranchIdx + 1}`,
                          true
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Tight Horizontal Connector */}
                {idx < activeFlow.nodes.length - 1 && (
                  <div
                    className="flex shrink-0 flex-col items-center justify-center px-1"
                    style={{ marginTop: Math.round(CARD_H * 0.45) + 28, width: 42 }}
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
        </div>
      </div>

      {/* P0.4: Step Quick-Jump Bar for long flows (>= 4 steps) */}
      {activeFlow.nodes.length >= 4 && (
        <div className="pointer-events-none sticky bottom-3 z-20 mx-auto -mt-10 mb-2 flex justify-center px-4">
          <div className="pointer-events-auto inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-slate-200/90 bg-white/95 px-2 py-1 shadow-md backdrop-blur-xs">
            <span className="shrink-0 pl-1 pr-1 text-[10px] font-semibold text-slate-400">步骤快跳</span>
            {activeFlow.nodes.map((node, idx) => (
              <button
                key={node.id}
                type="button"
                title={`${idx + 1}. ${node.page.title} (${node.page.code})`}
                onClick={() =>
                  stepRefs.current[node.id]?.scrollIntoView({
                    behavior: 'smooth',
                    inline: 'center',
                    block: 'nearest',
                  })
                }
                className="inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10.5px] font-bold text-slate-600 transition hover:bg-slate-900 hover:text-white cursor-pointer"
              >
                {idx + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Version Compare Modal (Side-by-Side & Slider) */}
      {compareNode && compareTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[2px]"
          onClick={() => setCompareNode(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-[920px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-bold text-slate-900">
                    页面版本对比 · {compareNode.page.title}
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                    {compareNode.page.code} ({activeFlow.requirementCode})
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <select
                    value={compareTarget.pageId}
                    onChange={e => setCompareTargetPageId(e.target.value)}
                    className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-700 outline-none"
                  >
                    {compareNode.versionChain
                      .filter(v => v.pageId !== compareNode.pageId)
                      .map(v => (
                        <option key={v.pageId} value={v.pageId}>
                          {v.code} · v{v.versionNum} ({v.requirementCode})
                        </option>
                      ))}
                  </select>
                </div>
                <p className="mt-0.5 text-[11.5px] text-slate-500">
                  对比目标所属需求：{compareTarget.requirementCode} · {compareTarget.requirementTitle}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center rounded-lg bg-slate-100 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCompareMode('side-by-side')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                      compareMode === 'side-by-side'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    左右并排
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareMode('slider')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                      compareMode === 'slider'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    拉帘对比
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setCompareNode(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-[#f5f6f8] p-5">
              {compareMode === 'side-by-side' ? (
                <div className="flex flex-wrap items-start justify-center gap-6">
                  <div className="flex flex-col items-center">
                    <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-slate-700">
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px]">本需求版</span>
                      <span>
                        {compareNode.page.code} · {activeFlow.requirementCode}
                      </span>
                    </div>
                    <div className="overflow-hidden rounded-[24px] border-[4px] border-slate-300 bg-white shadow-md">
                      <div style={{ width: 292, height: 633 }} className="relative overflow-hidden">
                        <IsolatedPrototypeFrame
                          src={buildRenderUrl(compareNode.pageId, compareNode.page.entryFile)}
                          title="current-version"
                          className="border-0 bg-white"
                          style={{
                            width: NATIVE_W,
                            height: NATIVE_H,
                            transform: 'scale(0.75)',
                            transformOrigin: 'top left',
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col items-center">
                    <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-sky-700">
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px]">对比版本</span>
                      <span>
                        {compareTarget.code} · {compareTarget.requirementCode}
                      </span>
                    </div>
                    <div className="overflow-hidden rounded-[24px] border-[4px] border-sky-500 bg-white shadow-lg">
                      <div style={{ width: 292, height: 633 }} className="relative overflow-hidden">
                        <IsolatedPrototypeFrame
                          src={buildRenderUrl(compareTarget.pageId)}
                          title="target-version"
                          className="border-0 bg-white"
                          style={{
                            width: NATIVE_W,
                            height: NATIVE_H,
                            transform: 'scale(0.75)',
                            transformOrigin: 'top left',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <div className="mb-3 flex w-[312px] items-center gap-3 text-[11px] font-semibold">
                    <span className="text-slate-600">{compareNode.page.code}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={sliderPct}
                      onChange={e => setSliderPct(Number(e.target.value))}
                      className="flex-1 accent-sky-600"
                    />
                    <span className="text-sky-700">{compareTarget.code}</span>
                  </div>
                  <div className="relative overflow-hidden rounded-[26px] border-[4px] border-slate-700 bg-white shadow-xl">
                    <div style={{ width: 312, height: 675 }} className="relative overflow-hidden">
                      <IsolatedPrototypeFrame
                        src={buildRenderUrl(compareTarget.pageId)}
                        title="slider-target"
                        className="pointer-events-none absolute inset-0 border-0 bg-white"
                        style={{
                          width: NATIVE_W,
                          height: NATIVE_H,
                          transform: 'scale(0.8)',
                          transformOrigin: 'top left',
                        }}
                      />
                      <div
                        className="absolute inset-y-0 left-0 overflow-hidden"
                        style={{ width: `${sliderPct}%` }}
                      >
                        <IsolatedPrototypeFrame
                          src={buildRenderUrl(compareNode.pageId, compareNode.page.entryFile)}
                          title="slider-current"
                          className="pointer-events-none border-0 bg-white"
                          style={{
                            width: NATIVE_W,
                            height: NATIVE_H,
                            transform: 'scale(0.8)',
                            transformOrigin: 'top left',
                          }}
                        />
                      </div>
                      <div
                        className="pointer-events-none absolute inset-y-0 z-10 w-[2px] bg-sky-500 shadow-[0_0_8px_rgba(14,165,233,0.8)]"
                        style={{ left: `${sliderPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
