import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  ExternalLink,
  Eye,
  History,
  X,
} from 'lucide-react';
import { IsolatedPrototypeFrame } from '../components/IsolatedPrototypeFrame';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { formatReviewDate } from './statusConfig';
import type { RelatedPageVersion, ReviewPage, ReviewPageEntry } from './types';

import {
  alignVersionEntries,
  normalizePageEntries,
  type AlignedScreenRow,
  type AlignedScreenStatus,
  type AlignedVersionResult,
} from './page-entry-alignment';
export {
  alignVersionEntries,
  extractEntryLastSegment,
  normalizePageEntries,
  type AlignedScreenRow,
  type AlignedScreenStatus,
  type AlignedVersionResult,
} from './page-entry-alignment';


const COMPARE_PHONE_WIDTH = 407;
const COMPARE_PHONE_HEIGHT = 866;

function CompareMobileFramePreview({ src, title }: { src: string; title: string }) {
  const [ready, setReady] = useState(false);

  // Never trap the user behind a permanent loading overlay if a sub-resource stalls
  useEffect(() => {
    setReady(false);
    const timer = window.setTimeout(() => setReady(true), 900);
    return () => window.clearTimeout(timer);
  }, [src]);

  return (
    <div className="relative h-full w-full bg-white" aria-busy={!ready}>
      {!ready && (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-white/80 text-xs font-medium text-slate-500 backdrop-blur-[1px]"
        >
          正在加载分屏…
        </div>
      )}
      <IsolatedPrototypeFrame
        src={src}
        title={title}
        className="block h-full w-full border-0 bg-white"
        onLoad={() => setReady(true)}
      />
    </div>
  );
}

function ScaledMobileCompareFrame({ src, title }: { src: string; title: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.72);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateScale = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(180, rect.width - 24);
      const availH = Math.max(260, rect.height - 24);
      const next = Math.min(
        1,
        Math.max(0.35, Math.min(availW / COMPARE_PHONE_WIDTH, availH / COMPARE_PHONE_HEIGHT))
      );
      setScale(prev => (Math.abs(prev - next) < 0.005 ? prev : next));
    };
    updateScale();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden p-3"
    >
      <div
        style={{
          width: Math.round(COMPARE_PHONE_WIDTH * scale),
          height: Math.round(COMPARE_PHONE_HEIGHT * scale),
        }}
        className="relative shrink-0"
      >
        <div
          style={{
            width: COMPARE_PHONE_WIDTH,
            height: COMPARE_PHONE_HEIGHT,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          className="box-border overflow-hidden rounded-[40px] border-[8px] border-[#242832] bg-white shadow-[0_12px_28px_rgba(32,36,44,0.12)]"
        >
          <CompareMobileFramePreview key={src} src={src} title={title} />
        </div>
      </div>
    </div>
  );
}

interface HistoryVersionCompareModalProps {
  open: boolean;
  projectId: string;
  page: ReviewPage;
  pageEntries: ReviewPageEntry[];
  activeEntryFile: string;
  queryParams: string;
  isMobile: boolean;
  relatedPageVersions?: RelatedPageVersion[];
  onSelectPageVersion?: (pageId: string) => void;
  onClose: () => void;
}

export function HistoryVersionCompareModal({
  open,
  projectId,
  page,
  pageEntries,
  activeEntryFile,
  queryParams,
  isMobile,
  relatedPageVersions,
  onSelectPageVersion,
  onClose,
}: HistoryVersionCompareModalProps) {
  const [compareTargetPageId, setCompareTargetPageId] = useState<string | null>(null);
  const [compareFilter, setCompareFilter] = useState<'all' | AlignedScreenStatus>('all');
  const [compareSelectedRowKey, setCompareSelectedRowKey] = useState<string>('');

  const currentVersion = useMemo<RelatedPageVersion | null>(() => {
    if (!relatedPageVersions || relatedPageVersions.length <= 1) return null;
    return (
      relatedPageVersions.find(v => v.pageId === page.id) ??
      relatedPageVersions.find(v => v.isCurrent) ??
      relatedPageVersions[0] ??
      null
    );
  }, [page.id, relatedPageVersions]);

  // Default to the immediately previous version when opening the modal
  const defaultCompareTargetId = useMemo<string | null>(() => {
    if (!relatedPageVersions || relatedPageVersions.length <= 1 || !currentVersion) return null;
    const curIdx = relatedPageVersions.findIndex(v => v.pageId === currentVersion.pageId);
    // relatedPageVersions is sorted newest -> oldest, so curIdx + 1 is the immediate previous version
    const prev =
      curIdx >= 0 && curIdx + 1 < relatedPageVersions.length
        ? relatedPageVersions[curIdx + 1]
        : relatedPageVersions.find(v => v.pageId !== currentVersion.pageId);
    return prev?.pageId ?? null;
  }, [relatedPageVersions, currentVersion]);

  // v2.17: reset the compare state only when the modal opens/closes. It used to also depend on
  // `onClose` (an inline arrow in PrototypeStage), so every parent re-render while the modal was
  // open wiped the filter and the selected row.
  useEffect(() => {
    setCompareTargetPageId(null);
    setCompareFilter('all');
    setCompareSelectedRowKey('');
  }, [open]);
  // Pick the default compare target once it is known (versions may load after the modal opens);
  // never override a target the user already chose.
  useEffect(() => {
    if (open && defaultCompareTargetId) {
      setCompareTargetPageId(prev => prev ?? defaultCompareTargetId);
    }
  }, [open, defaultCompareTargetId]);
  useEscapeKey(onClose, open);

  const compareVersion = useMemo<RelatedPageVersion | null>(() => {
    if (!relatedPageVersions || !currentVersion || !compareTargetPageId) return null;
    if (compareTargetPageId === currentVersion.pageId) return null;
    return relatedPageVersions.find(v => v.pageId === compareTargetPageId) ?? null;
  }, [compareTargetPageId, currentVersion, relatedPageVersions]);

  const compareLeftEntries = useMemo<ReviewPageEntry[]>(() => {
    if (!currentVersion) return [];
    const normalized =
      currentVersion.pageId === page.id
        ? pageEntries
        : normalizePageEntries(currentVersion.entries, currentVersion.title);
    if (normalized.length > 0) return normalized;
    const fallbackFile =
      currentVersion.entryFile || (currentVersion.pageId === page.id ? page.entryFile : '');
    if (!fallbackFile) return [];
    return [{ code: currentVersion.code || '', title: currentVersion.title, file: fallbackFile }];
  }, [currentVersion, page.entryFile, page.id, pageEntries]);

  const compareRightEntries = useMemo<ReviewPageEntry[]>(() => {
    if (!compareVersion) return [];
    const normalized = normalizePageEntries(compareVersion.entries, compareVersion.title);
    if (normalized.length > 0) return normalized;
    const fallbackFile = compareVersion.entryFile || '';
    if (!fallbackFile) return [];
    return [{ code: compareVersion.code || '', title: compareVersion.title, file: fallbackFile }];
  }, [compareVersion]);

  const alignedComparison = useMemo<AlignedVersionResult>(() => {
    if (!compareVersion) {
      return { rows: [], counts: { total: 0, shared: 0, added: 0, removed: 0 } };
    }
    return alignVersionEntries(compareLeftEntries, compareRightEntries);
  }, [compareLeftEntries, compareRightEntries, compareVersion]);

  const filteredAlignedRows = useMemo<AlignedScreenRow[]>(() => {
    if (compareFilter === 'all') return alignedComparison.rows;
    return alignedComparison.rows.filter(r => r.status === compareFilter);
  }, [alignedComparison.rows, compareFilter]);

  const activeAlignedRow = useMemo<AlignedScreenRow | null>(() => {
    if (filteredAlignedRows.length === 0) return null;
    const exact = filteredAlignedRows.find(r => r.key === compareSelectedRowKey);
    if (exact) return exact;
    if (!compareSelectedRowKey && activeEntryFile) {
      const byActive = filteredAlignedRows.find(r => r.leftEntry?.file === activeEntryFile);
      if (byActive) return byActive;
    }
    return filteredAlignedRows[0] ?? null;
  }, [activeEntryFile, compareSelectedRowKey, filteredAlignedRows]);

  const activeAlignedIdx = useMemo(() => {
    if (!activeAlignedRow) return -1;
    return filteredAlignedRows.findIndex(r => r.key === activeAlignedRow.key);
  }, [activeAlignedRow, filteredAlignedRows]);

  if (!open || !relatedPageVersions || relatedPageVersions.length <= 1 || !currentVersion) {
    return null;
  }

  const showSyncedDiffBar =
    Boolean(compareVersion) &&
    (compareLeftEntries.length > 1 ||
      compareRightEntries.length > 1 ||
      alignedComparison.rows.length > 1);

  const buildVersionFrameUrl = (targetPageId: string, entryFile?: string) => {
    const base = `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(targetPageId)}/render`;
    const params = new URLSearchParams(queryParams.replace(/^\?/, ''));
    params.delete('entry');
    if (entryFile) params.set('entry', entryFile);
    if (isMobile) params.set('viewport', 'mobile');
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/')) {
      params.set('source', 'draft');
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };

  const hasLeftScreen = activeAlignedRow ? activeAlignedRow.leftEntry !== null : true;
  const hasRightScreen = activeAlignedRow
    ? activeAlignedRow.rightEntry !== null
    : Boolean(compareVersion);

  const leftEntryFile = activeAlignedRow
    ? activeAlignedRow.leftEntry?.file
    : currentVersion.entryFile ||
      (currentVersion.pageId === page.id ? page.entryFile : undefined);
  const rightEntryFile = activeAlignedRow
    ? activeAlignedRow.rightEntry?.file
    : compareVersion?.entryFile || undefined;

  const leftFrameUrl = hasLeftScreen
    ? buildVersionFrameUrl(currentVersion.pageId, leftEntryFile)
    : '';
  const rightFrameUrl =
    compareVersion && hasRightScreen
      ? buildVersionFrameUrl(compareVersion.pageId, rightEntryFile)
      : '';

  const currentCodeLabel = currentVersion.requirementCode || currentVersion.code;
  const compareCodeLabel = compareVersion
    ? compareVersion.requirementCode || compareVersion.code
    : '';

  const statusPrefix = (status: AlignedScreenStatus) => {
    if (status === 'added') return '[+ 新增]';
    if (status === 'removed') return '[- 已移除]';
    return '[共有]';
  };

  const { counts } = alignedComparison;

  const hasDiffStatus = counts.added > 0 || counts.removed > 0;
  const otherVersions = relatedPageVersions.filter(v => v.pageId !== currentVersion.pageId);

  return (
    <div
      className="ui-overlay ui-overlay-solo fixed inset-0 z-[1500] flex items-center justify-center bg-slate-900/55 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`flex flex-col overflow-hidden rounded-xl border border-[#dfe5e9] bg-white shadow-2xl ${
          compareVersion
            ? 'h-[92vh] w-[96vw] max-w-[1440px]'
            : 'max-h-[86vh] w-full max-w-[660px]'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Row 1: Unified Compact Header (Title + Inline ChangeNote + Version Switcher + Actions) */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#e5eaef] bg-white px-4 py-2.5">
          {/* Left: Title + Change Note Pill */}
          <div className="flex min-w-0 items-center gap-2">
            <History className="h-4 w-4 shrink-0 text-amber-600" />
            <h3 className="truncate text-sm font-bold text-[#1e293b]">
              {compareVersion ? `版本对比 · ${page.title}` : `历史版本 · ${page.title}`}
            </h3>
            {compareVersion && page.changeNote && page.changeNote.trim() && (
              <span
                title={page.changeNote.trim()}
                className="hidden max-w-[260px] truncate rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 xl:inline-block"
              >
                改动：{page.changeNote.trim()}
              </span>
            )}
          </div>

          {/* Center: Integrated "Old vs Current" Version Control */}
          {compareVersion && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200/90 bg-slate-50/80 px-2 py-1 text-xs">
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                旧版
              </span>
              {otherVersions.length > 1 ? (
                <select
                  aria-label="选择对比的历史版本"
                  value={compareVersion.pageId}
                  onChange={e => {
                    setCompareTargetPageId(e.target.value);
                    setCompareFilter('all');
                    setCompareSelectedRowKey('');
                  }}
                  className="max-w-[200px] truncate rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
                >
                  {otherVersions.map(v => (
                    <option key={v.pageId} value={v.pageId}>
                      {v.requirementCode || v.code} · {v.requirementTitle || v.title}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="max-w-[180px] truncate font-semibold text-slate-700" title={`${compareCodeLabel} · ${compareVersion.requirementTitle || compareVersion.title}`}>
                  {compareCodeLabel} · {compareVersion.requirementTitle || compareVersion.title}
                </span>
              )}

              <span className="px-1 font-mono text-[11px] font-bold text-slate-400">vs</span>

              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                当前版
              </span>
              <span className="max-w-[180px] truncate font-semibold text-slate-900" title={`${currentCodeLabel} · ${currentVersion.requirementTitle || currentVersion.title}`}>
                {currentCodeLabel} · {currentVersion.requirementTitle || currentVersion.title}
              </span>
            </div>
          )}

          {/* Right: View All Versions + Close */}
          <div className="flex shrink-0 items-center gap-2">
            {compareVersion && (
              <button
                type="button"
                onClick={() => {
                  setCompareTargetPageId(null);
                  setCompareFilter('all');
                  setCompareSelectedRowKey('');
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 cursor-pointer"
              >
                全部版本 ({relatedPageVersions.length})
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748b] transition hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Row 2 (Only when multi-screen): Clean Sub-Screen Pills + On-Demand Diff Filter */}
        {compareVersion && showSyncedDiffBar && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#e5eaef] bg-[#f8fafc] px-4 py-1.5 text-xs">
            {/* Flat Screen Pills when <= 6 screens, compact dropdown when > 6 */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span className="shrink-0 text-[11px] font-semibold text-slate-400">同步子屏</span>
              {filteredAlignedRows.length <= 6 ? (
                filteredAlignedRows.map(row => {
                  const active = activeAlignedRow?.key === row.key;
                  return (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() => setCompareSelectedRowKey(row.key)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold transition cursor-pointer ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white shadow-2xs'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                      }`}
                    >
                      {row.status === 'added' && (
                        <span className={active ? 'text-emerald-300' : 'text-emerald-600'}>+</span>
                      )}
                      {row.status === 'removed' && (
                        <span className={active ? 'text-rose-300' : 'text-rose-600'}>-</span>
                      )}
                      <span className="max-w-[140px] truncate">{row.title}</span>
                    </button>
                  );
                })
              ) : (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="上一对比分屏"
                    disabled={activeAlignedIdx <= 0}
                    onClick={() => {
                      const prev = filteredAlignedRows[activeAlignedIdx - 1];
                      if (prev) setCompareSelectedRowKey(prev.key);
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <select
                    aria-label="同步切换对比分屏"
                    value={activeAlignedRow?.key ?? ''}
                    onChange={e => setCompareSelectedRowKey(e.target.value)}
                    className="h-6 max-w-[280px] truncate rounded border border-slate-200 bg-white px-2 text-xs font-medium text-slate-800 outline-none"
                  >
                    {filteredAlignedRows.map((row, idx) => (
                      <option key={row.key} value={row.key}>
                        {idx + 1}/{filteredAlignedRows.length} {statusPrefix(row.status)} {row.title}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    aria-label="下一对比分屏"
                    disabled={activeAlignedIdx < 0 || activeAlignedIdx >= filteredAlignedRows.length - 1}
                    onClick={() => {
                      const next = filteredAlignedRows[activeAlignedIdx + 1];
                      if (next) setCompareSelectedRowKey(next.key);
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-35"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Only show diff filter pills when there actually are added/removed screens */}
            {hasDiffStatus && (
              <div className="flex shrink-0 items-center gap-1" role="group" aria-label="子屏差异筛选">
                <button
                  type="button"
                  onClick={() => setCompareFilter('all')}
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition cursor-pointer ${
                    compareFilter === 'all' ? 'bg-slate-800 text-white' : 'bg-white text-slate-500 border border-slate-200'
                  }`}
                >
                  全部 {counts.total}
                </button>
                {counts.added > 0 && (
                  <button
                    type="button"
                    onClick={() => setCompareFilter('added')}
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition cursor-pointer ${
                      compareFilter === 'added' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    +新增 {counts.added}
                  </button>
                )}
                {counts.removed > 0 && (
                  <button
                    type="button"
                    onClick={() => setCompareFilter('removed')}
                    className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition cursor-pointer ${
                      compareFilter === 'removed' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    -移除 {counts.removed}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Modal Body: Left = Previous/Historical Version (Before), Right = Current Version (After) */}
        {compareVersion ? (
          <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[#e2e8f0] overflow-hidden md:grid-cols-2 md:divide-x md:divide-y-0">
            {/* Left: Selected Historical Comparison Version (Before) */}
            <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-[#f5f6f8]">
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-2 pb-0.5 text-[11px] text-slate-500">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                  <span className="truncate font-semibold text-slate-700">
                    旧版 · {compareCodeLabel}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onSelectPageVersion && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPageVersion(compareVersion.pageId);
                        onClose();
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900 cursor-pointer"
                    >
                      切换到此版
                    </button>
                  )}
                  {hasRightScreen && rightFrameUrl && (
                    <button aria-label="在新窗口打开此历史版本"
                      type="button"
                      onClick={() => window.open(rightFrameUrl, '_blank', 'noopener,noreferrer')}
                      title="在新窗口打开此历史版本"
                      className="flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {!hasRightScreen ? (
                  <div className="flex h-full w-full items-center justify-center p-6">
                    <div className="flex max-w-[360px] flex-col items-center rounded-xl border border-amber-200/80 bg-[#fdfaf5] px-6 py-7 text-center shadow-xs">
                      <span className="mb-3 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                        当前版新增
                      </span>
                      <p className="text-sm font-semibold text-[#1e293b]">
                        历史版本（{compareCodeLabel}）中无此子屏
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#64748b]">
                        另一栏展示当前版本（{currentCodeLabel}）新增的页面
                      </p>
                    </div>
                  </div>
                ) : isMobile ? (
                  <ScaledMobileCompareFrame
                    src={rightFrameUrl}
                    title={`历史版本 · ${activeAlignedRow?.rightEntry?.title || compareVersion.title}`}
                  />
                ) : (
                  <div className="h-full w-full p-3">
                    <IsolatedPrototypeFrame
                      key={`cmp-right-${compareVersion.pageId}-${rightEntryFile ?? ''}`}
                      src={rightFrameUrl}
                      title={`历史版本 · ${activeAlignedRow?.rightEntry?.title || compareVersion.title}`}
                      className="block h-full w-full rounded-lg border border-[#dfe5e9] bg-white"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Right: Current Viewing Version (After) */}
            <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-[#f5f6f8]">
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-2 pb-0.5 text-[11px] text-slate-500">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  <span className="truncate font-semibold text-slate-900">
                    当前版 · {currentCodeLabel}
                  </span>
                  {activeAlignedRow?.status === 'added' && (
                    <span className="rounded-full bg-emerald-100 px-1.5 py-0.2 text-[10px] font-bold text-emerald-800">
                      新增
                    </span>
                  )}
                  {activeAlignedRow?.status === 'removed' && (
                    <span className="rounded-full bg-rose-100 px-1.5 py-0.2 text-[10px] font-bold text-rose-800">
                      已移除
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {currentVersion.updatedAt && (
                    <span className="hidden text-[10.5px] text-slate-400 xl:inline">
                      {formatReviewDate(currentVersion.updatedAt)}
                    </span>
                  )}
                  {hasLeftScreen && leftFrameUrl && (
                    <button aria-label="在新窗口打开当前版本"
                      type="button"
                      onClick={() => window.open(leftFrameUrl, '_blank', 'noopener,noreferrer')}
                      title="在新窗口打开当前版本"
                      className="flex h-5 w-5 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden">
                {!hasLeftScreen ? (
                  <div className="flex h-full w-full items-center justify-center p-6">
                    <div className="flex max-w-[360px] flex-col items-center rounded-xl border border-amber-200/80 bg-[#fdfaf5] px-6 py-7 text-center shadow-xs">
                      <span className="mb-3 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                        当前版已移除
                      </span>
                      <p className="text-sm font-semibold text-[#1e293b]">
                        当前版本（{currentCodeLabel}）已移除此子屏
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#64748b]">
                        另一栏展示历史版本（{compareCodeLabel}）中的原页面
                      </p>
                    </div>
                  </div>
                ) : isMobile ? (
                  <ScaledMobileCompareFrame
                    src={leftFrameUrl}
                    title={`当前版本 · ${activeAlignedRow?.leftEntry?.title || currentVersion.title}`}
                  />
                ) : (
                  <div className="h-full w-full p-3">
                    <IsolatedPrototypeFrame
                      key={`cmp-left-${currentVersion.pageId}-${leftEntryFile ?? ''}`}
                      src={leftFrameUrl}
                      title={`当前版本 · ${activeAlignedRow?.leftEntry?.title || currentVersion.title}`}
                      className="block h-full w-full rounded-lg border border-[#dfe5e9] bg-white"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <p className="mb-3 text-xs text-[#64748b]">
              以下为该页面在不同需求迭代中的演进记录（按时间倒序排列），可点击直接查看或与当前页面并排对比预览。
            </p>
            <div className="space-y-2.5">
              {relatedPageVersions.map((ver, idx) => {
                const isLatest = idx === 0;
                const isCurrent = ver.isCurrent || ver.pageId === page.id;
                return (
                  <div
                    key={ver.pageId}
                    className={`flex flex-col justify-between gap-3 rounded-lg border p-3.5 transition sm:flex-row sm:items-center ${
                      isCurrent
                        ? 'border-[var(--review-brand)]/60 bg-amber-50/40'
                        : 'border-[#e2e8f0] bg-white hover:border-[#cbd5e1]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-[#f1f5f9] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#334155]">
                          {ver.requirementCode || ver.code}
                        </span>
                        <span className="truncate text-[13px] font-semibold text-[#0f172a]">
                          {ver.requirementTitle || ver.title}
                        </span>
                        {isLatest && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            最新版
                          </span>
                        )}
                        {isCurrent && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            当前查看
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748b]">
                        <span className="font-mono">页面编号：{ver.code}</span>
                        <span>页面标题：{ver.title}</span>
                        {ver.updatedAt && (
                          <span>更新时间：{formatReviewDate(ver.updatedAt)}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {!isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            setCompareFilter('all');
                            setCompareSelectedRowKey('');
                            setCompareTargetPageId(ver.pageId);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#cbd5e1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-800"
                        >
                          <Columns2 className="h-3.5 w-3.5" />
                          <span>对比预览</span>
                        </button>
                      )}
                      {onSelectPageVersion && !isCurrent && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectPageVersion(ver.pageId);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-[#1e293b] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0f172a]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>查看该版本</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
