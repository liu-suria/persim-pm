import type { FlowNodeView, FlowVersionRef } from '@persim/shared';
import { ArrowRight, Columns2, SlidersHorizontal, X } from 'lucide-react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { Overlay } from '../../components/ui/Overlay';

const DEFAULT_NATIVE_W = 390;
const DEFAULT_NATIVE_H = 844;

interface CompareSide {
  pageId: string;
  code: string;
  versionNum: number;
  requirementCode: string;
  requirementTitle: string;
  entryFile?: string;
  isCurrent: boolean;
}

export function FlowVersionCompareModal({
  compareNode,
  compareTarget,
  activeRequirementCode,
  activeRequirementTitle,
  compareMode,
  sliderPct,
  onChangeTargetPageId,
  onChangeMode,
  onChangeSliderPct,
  onClose,
  buildRenderUrl,
  nativeWidth = DEFAULT_NATIVE_W,
  nativeHeight = DEFAULT_NATIVE_H,
}: {
  compareNode: FlowNodeView;
  compareTarget: FlowVersionRef;
  activeRequirementCode: string;
  activeRequirementTitle: string;
  compareMode: 'side-by-side' | 'slider';
  sliderPct: number;
  onChangeTargetPageId: (pageId: string) => void;
  onChangeMode: (mode: 'side-by-side' | 'slider') => void;
  onChangeSliderPct: (pct: number) => void;
  onClose: () => void;
  buildRenderUrl: (pageId: string, entryFile?: string) => string;
  nativeWidth?: number;
  nativeHeight?: number;
}) {
  if (!compareNode.page || !compareNode.pageId) return null;
  const sideScale = nativeWidth > 500 ? Math.min(0.75, 380 / nativeWidth) : 0.75;
  const sideW = Math.floor(nativeWidth * sideScale);
  const sideH = Math.round(nativeHeight * sideScale);
  const sliderScale = nativeWidth > 500 ? Math.min(0.8, 680 / nativeWidth) : 0.8;
  const sliderW = Math.round(nativeWidth * sliderScale);
  const sliderH = Math.round(nativeHeight * sliderScale);
  const currentSide: CompareSide = {
    pageId: compareNode.pageId,
    code: compareNode.page.code,
    versionNum: compareNode.page.versionNum,
    // A reused page belongs to its own requirement, not necessarily the flow's.
    requirementCode: compareNode.page.requirementCode || activeRequirementCode,
    requirementTitle: compareNode.page.requirementTitle || activeRequirementTitle,
    entryFile: compareNode.page.entryFile,
    isCurrent: true,
  };
  const targetSide: CompareSide = {
    pageId: compareTarget.pageId,
    code: compareTarget.code,
    versionNum: compareTarget.versionNum,
    requirementCode: compareTarget.requirementCode,
    requirementTitle: compareTarget.requirementTitle,
    isCurrent: false,
  };

  // Strictly chronological: Left = older (Before), Right = newer (After). The version chain is
  // ordered oldest first, so its positions decide even when two pages carry the same number.
  const chainPosition = (pageId: string) => compareNode.versionChain.findIndex(v => v.pageId === pageId);
  const currentPos = chainPosition(currentSide.pageId);
  const targetPos = chainPosition(targetSide.pageId);
  const targetIsOlder = currentPos >= 0 && targetPos >= 0
    ? targetPos < currentPos
    : targetSide.versionNum < currentSide.versionNum;
  const before = targetIsOlder ? targetSide : currentSide;
  const after = targetIsOlder ? currentSide : targetSide;

  const otherVersions = compareNode.versionChain.filter(v => v.pageId !== compareNode.pageId);

  const renderSelect = (side: CompareSide) =>
    !side.isCurrent && otherVersions.length > 1 ? (
      <select
        value={compareTarget.pageId}
        onChange={e => onChangeTargetPageId(e.target.value)}
        className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 outline-none transition hover:border-slate-300 focus:border-slate-500"
      >
        {otherVersions.map(v => (
          <option key={v.pageId} value={v.pageId}>
            {v.code} · {v.requirementCode}
          </option>
        ))}
      </select>
    ) : (
      <span
        className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
          side === after
            ? 'bg-slate-900 text-white'
            : 'bg-slate-100 text-slate-600'
        }`}
      >
        {side.code} · {side.requirementCode}
      </span>
    );

  return (
    <Overlay onDismiss={onClose} tone="review">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="页面版本对比"
        className="relative flex max-h-[92vh] w-full max-w-[940px] flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_24px_64px_rgba(15,23,42,0.22)]"
        onClick={e => e.stopPropagation()}
      >
        {/* Clean Header: Chronological Before -> After */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-bold tracking-tight text-slate-900">
                {compareNode.page.title}
              </span>
              <span className="text-slate-300">/</span>
              <div className="inline-flex items-center gap-1.5">
                {renderSelect(before)}
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                {renderSelect(after)}
              </div>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-400">
              旧版 {before.requirementCode} {before.requirementTitle} → 新版 {after.requirementCode} {after.requirementTitle}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onChangeMode('side-by-side')}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                  compareMode === 'side-by-side'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                左右并排
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('slider')}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition ${
                  compareMode === 'slider'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                拉帘对比
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭对比"
              className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Refined Neutral Stage */}
        <div className="flex-1 overflow-auto bg-[#f3f4f6] px-6 py-6">
          {compareMode === 'side-by-side' ? (
            <div className="flex flex-wrap items-center justify-center gap-5">
              {/* Left: Older Version (Before) */}
              <div className="flex flex-col items-center">
                <div className="mb-2.5 flex items-center gap-2 text-[12px]">
                  <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
                    旧版
                  </span>
                  <span className="font-mono font-semibold text-slate-600">{before.code}</span>
                  <span className="text-[11px] text-slate-400">{before.requirementCode}</span>
                </div>
                <div className="rounded-[30px] border border-slate-200/90 bg-white p-[6px] shadow-[0_10px_28px_rgba(15,23,42,0.06)]">
                  <div
                    style={{ width: sideW, height: sideH }}
                    className="relative overflow-hidden rounded-[24px] ring-1 ring-slate-900/[0.06]"
                  >
                    <IsolatedPrototypeFrame
                      src={buildRenderUrl(before.pageId, before.entryFile)}
                      title="before-version"
                      className="border-0 bg-white"
                      style={{
                        width: nativeWidth,
                        height: nativeHeight,
                        transform: `scale(${sideScale})`,
                        transformOrigin: 'top left',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Subtle Before -> After Transition Indicator */}
              <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-2xs md:flex">
                <ArrowRight className="h-4 w-4" />
              </div>

              {/* Right: Newer Version (After) */}
              <div className="flex flex-col items-center">
                <div className="mb-2.5 flex items-center gap-2 text-[12px]">
                  <span className="rounded-full bg-slate-900 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                    新版
                  </span>
                  <span className="font-mono font-bold text-slate-900">{after.code}</span>
                  <span className="text-[11px] text-slate-500">{after.requirementCode}</span>
                </div>
                <div className="rounded-[30px] border border-slate-900/15 bg-white p-[6px] shadow-[0_16px_40px_rgba(15,23,42,0.12)] ring-1 ring-slate-900/[0.04]">
                  <div
                    style={{ width: sideW, height: sideH }}
                    className="relative overflow-hidden rounded-[24px] ring-1 ring-slate-900/[0.06]"
                  >
                    <IsolatedPrototypeFrame
                      src={buildRenderUrl(after.pageId, after.entryFile)}
                      title="after-version"
                      className="border-0 bg-white"
                      style={{
                        width: nativeWidth,
                        height: nativeHeight,
                        transform: `scale(${sideScale})`,
                        transformOrigin: 'top left',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <div className="mb-3.5 flex items-center gap-3 text-[11px]" style={{ width: Math.max(324, sliderW) }}>
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-500">
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 font-sans text-[10px] text-slate-600">旧版</span>
                  {before.code}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPct}
                  onChange={e => onChangeSliderPct(Number(e.target.value))}
                  className="flex-1 accent-slate-800"
                />
                <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-900">
                  {after.code}
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 font-sans text-[10px] text-white">新版</span>
                </span>
              </div>
              <div className="rounded-[32px] border border-slate-900/15 bg-white p-[6px] shadow-[0_18px_44px_rgba(15,23,42,0.14)]">
                <div
                  style={{ width: sliderW, height: sliderH }}
                  className="relative overflow-hidden rounded-[26px] ring-1 ring-slate-900/[0.06]"
                >
                  {/* Right (underlying): Newer version */}
                  <IsolatedPrototypeFrame
                    src={buildRenderUrl(after.pageId, after.entryFile)}
                    title="slider-after"
                    className="pointer-events-none absolute inset-0 border-0 bg-white"
                    style={{
                      width: nativeWidth,
                      height: nativeHeight,
                      transform: `scale(${sliderScale})`,
                      transformOrigin: 'top left',
                    }}
                  />
                  {/* Left (clipped): Older version */}
                  <div
                    className="absolute inset-y-0 left-0 overflow-hidden"
                    style={{ width: `${sliderPct}%` }}
                  >
                    <IsolatedPrototypeFrame
                      src={buildRenderUrl(before.pageId, before.entryFile)}
                      title="slider-before"
                      className="pointer-events-none border-0 bg-white"
                      style={{
                        width: nativeWidth,
                        height: nativeHeight,
                        transform: `scale(${sliderScale})`,
                        transformOrigin: 'top left',
                      }}
                    />
                  </div>
                  <div
                    className="pointer-events-none absolute inset-y-0 z-10 w-[2px] bg-slate-900/80 shadow-[0_0_10px_rgba(15,23,42,0.35)]"
                    style={{ left: `${sliderPct}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </Overlay>
  );
}
