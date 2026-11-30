import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Columns2,
  GitBranch,
  History,
  Layers,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ReviewFlowNode, ReviewFlowVersionRef, ReviewRequirementFlow } from '../types';
import { CHANGE_ROLE_META, type PageChangeRole } from './AppInteractiveFlowBar';

export interface FlowStoryboardCanvasProps {
  flows: ReviewRequirementFlow[];
  activePageId?: string;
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
  buildRenderUrl,
  onOpenSingle,
}: FlowStoryboardCanvasProps) {
  const defaultFlowId = useMemo(() => {
    const matched = flows.find(f => flowContainsPage(f, activePageId));
    return matched?.id ?? flows[0]?.id ?? '';
  }, [flows, activePageId]);

  const [selectedFlowId, setSelectedFlowId] = useState<string>(defaultFlowId);
  const [roleFilter, setRoleFilter] = useState<PageChangeRole | 'all'>('all');
  const [showBranches, setShowBranches] = useState<boolean>(true);
  const [viewLatestPreview, setViewLatestPreview] = useState<boolean>(false);
  const [activeBranchIdx, setActiveBranchIdx] = useState<Record<string, number>>({});
  const [compareNode, setCompareNode] = useState<ReviewFlowNode | null>(null);
  const [compareTargetPageId, setCompareTargetPageId] = useState<string>('');
  const [compareMode, setCompareMode] = useState<'side-by-side' | 'slider'>('side-by-side');
  const [sliderPct, setSliderPct] = useState<number>(50);

  useEffect(() => {
    if (!flows.some(f => f.id === selectedFlowId)) {
      setSelectedFlowId(defaultFlowId);
    }
  }, [flows, selectedFlowId, defaultFlowId]);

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

    const bezelClass = isPreviewingNewer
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
              <span className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-bold ${meta.badgeClass}`}>
                {meta.shortLabel}
              </span>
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

          <button
            type="button"
            onClick={() => onOpenSingle(node.pageId)}
            className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700 hover:bg-amber-50"
          >
            单屏
          </button>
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
            className="relative overflow-hidden bg-white"
            style={{ width: frameW, height: frameH }}
          >
            <iframe
              key={displaySrc}
              src={displaySrc}
              title={`${node.page.code} ${node.page.title}`}
              sandbox="allow-same-origin allow-scripts"
              className="pointer-events-auto border-0 bg-white"
              style={{
                width: NATIVE_W,
                height: NATIVE_H,
                transform: `scale(${frameScale})`,
                transformOrigin: 'top left',
              }}
            />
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
      {/* Flow Selector Strip (when multiple flows exist) */}
      {flows.length > 1 && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50/90 px-4 py-1.5">
          {flows.map((f, i) => {
            const active = f.id === activeFlow.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setSelectedFlowId(f.id);
                  setActiveBranchIdx({});
                }}
                className={`shrink-0 rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
                }`}
              >
                {f.projectFlowCode ? `${f.projectFlowCode} · ` : `流程 ${i + 1} · `}
                {f.title}
                <span className={`ml-1 text-[10px] ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                  ({f.nodes.length})
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Compact Flow Header Bar (no zoom controls per finalized v1.2.2 spec) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Layers className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {activeFlow.projectFlowCode && (
                <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  {activeFlow.projectFlowCode}
                </span>
              )}
              <h2 className="truncate text-[13.5px] font-bold text-slate-900">{activeFlow.title}</h2>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                {activeFlow.nodes.length} 主步骤 · {counts.total} 屏
              </span>
            </div>
            {activeFlow.description && (
              <p className="truncate text-[11px] text-slate-500">{activeFlow.description}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Version Perspective Switch */}
          {counts.updatable > 0 && (
            <div className="flex items-center rounded-lg bg-sky-50 p-0.5 ring-1 ring-sky-200">
              <button
                type="button"
                onClick={() => setViewLatestPreview(false)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-all ${
                  !viewLatestPreview ? 'bg-white text-slate-900 shadow-xs' : 'text-sky-700 hover:text-sky-900'
                }`}
              >
                本需求版 ({activeFlow.requirementCode})
              </button>
              <button
                type="button"
                onClick={() => setViewLatestPreview(true)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-all ${
                  viewLatestPreview ? 'bg-sky-600 text-white shadow-xs' : 'text-sky-700 hover:text-sky-900'
                }`}
              >
                <ArrowUpRight className="h-3 w-3" />
                <span>预览最新演进 ({counts.updatable})</span>
              </button>
            </div>
          )}

          {/* Role Filter Pills */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setRoleFilter('all')}
              className={`rounded-md px-2 py-1 font-semibold ${
                roleFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              全部 {counts.total}
            </button>
            <button
              type="button"
              onClick={() => setRoleFilter('new')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                roleFilter === 'new' ? 'bg-white text-emerald-700 shadow-xs' : 'text-emerald-700/80 hover:text-emerald-800'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              新增 {counts.new}
            </button>
            <button
              type="button"
              onClick={() => setRoleFilter('modified')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                roleFilter === 'modified' ? 'bg-white text-amber-700 shadow-xs' : 'text-amber-700/80 hover:text-amber-800'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              改版 {counts.modified}
            </button>
            <button
              type="button"
              onClick={() => setRoleFilter('reused')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${
                roleFilter === 'reused' ? 'bg-white text-slate-700 shadow-xs' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-slate-400" />
              复用 {counts.reused}
            </button>
          </div>

          {/* Toggle Branches */}
          {activeFlow.nodes.some(n => n.branches.length > 0) && (
            <button
              type="button"
              onClick={() => setShowBranches(v => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                showBranches
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <GitBranch className="h-3 w-3" />
              <span>{showBranches ? '隐藏分支' : '展开分支'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Horizontal Column-Anchored Storyboard */}
      <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
        <div className="inline-flex items-start gap-0 pb-8">
          {activeFlow.nodes.map((node, idx) => {
            const branches = node.branches;
            const hasBranches = showBranches && branches.length > 0;
            const currentBranchIdx = Math.min(
              activeBranchIdx[node.id] ?? 0,
              Math.max(0, branches.length - 1)
            );
            const activeBranch = hasBranches ? branches[currentBranchIdx] : null;

            return (
              <div key={node.id} className="flex shrink-0 items-start">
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
                        <iframe
                          src={buildRenderUrl(compareNode.pageId, compareNode.page.entryFile)}
                          title="current-version"
                          sandbox="allow-same-origin allow-scripts"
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
                        <iframe
                          src={buildRenderUrl(compareTarget.pageId)}
                          title="target-version"
                          sandbox="allow-same-origin allow-scripts"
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
                      <iframe
                        src={buildRenderUrl(compareTarget.pageId)}
                        title="slider-target"
                        sandbox="allow-same-origin allow-scripts"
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
                        <iframe
                          src={buildRenderUrl(compareNode.pageId, compareNode.page.entryFile)}
                          title="slider-current"
                          sandbox="allow-same-origin allow-scripts"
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
