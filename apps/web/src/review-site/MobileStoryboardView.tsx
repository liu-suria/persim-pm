import React, { useEffect, useMemo, useState } from 'react';
import { getExternalEntryLabel, getPrimaryPageEntry, type PageFlowRule } from '@persim/shared';
import {
  ArrowRight,
  CornerUpLeft,
  Eye,
  EyeOff,
  Layers,
  Link2,
  Maximize2,
  Rocket,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { LazyStoryboardFrame } from './prototype-stage/LazyStoryboardFrame';
import { normalizePageEntries } from './page-entry-alignment';
import { useReviewStatusConfig } from './statusConfig';
import type { ReviewPage, ReviewPageLink } from './types';

export interface StoryboardItem {
  page: ReviewPage;
  effectiveRole: 'new' | 'modified' | 'context' | (string & {});
  note?: string;
  isContextRef?: boolean;
}

interface MobileStoryboardViewProps {
  title: string;
  subtitle?: string;
  items: StoryboardItem[];
  pageLinks: ReviewPageLink[];
  flowRules?: PageFlowRule[];
  activePageId?: string;
  buildPreviewUrl: (page: ReviewPage, entryFile?: string) => string;
  onFocusPage: (pageId: string, entryFile?: string) => void;
  viewportWidth?: number;
  viewportHeight?: number;
  isTablet?: boolean;
}

interface SwimlaneRow {
  name: string;
  externalEntry?: { label: string; params?: string };
  items: StoryboardItem[];
}

function StoryboardPhoneFrame({
  src,
  widthPx,
  nativeWidth = 390,
  nativeHeight = 844,
  dimmed,
  eager,
  canLoad,
  onReady,
}: {
  src: string;
  widthPx: number;
  nativeWidth?: number;
  nativeHeight?: number;
  dimmed?: boolean;
  eager?: boolean;
  canLoad?: boolean;
  onReady?: () => void;
}) {
  const scale = widthPx / nativeWidth;
  const heightPx = Math.round(nativeHeight * scale);

  return (
    <div
      className={`relative overflow-hidden rounded-[22px] border-[5px] bg-white shadow-sm transition-opacity ${
        dimmed
          ? 'border-dashed border-slate-300 opacity-75 hover:opacity-100'
          : 'border-[#242832]'
      }`}
      style={{ width: widthPx + 10, height: heightPx + 10 }}
    >
      <div className="relative overflow-hidden" style={{ width: widthPx, height: heightPx }}>
        <LazyStoryboardFrame
          src={src}
          title="Storyboard Preview"
          scale={scale}
          nativeWidth={nativeWidth}
          nativeHeight={nativeHeight}
          eager={eager}
          canLoad={canLoad}
          onReady={onReady}
        />
      </div>
    </div>
  );
}

export const MobileStoryboardView: React.FC<MobileStoryboardViewProps> = ({
  title,
  subtitle,
  items,
  pageLinks,
  flowRules = [],
  activePageId,
  buildPreviewUrl,
  onFocusPage,
  viewportWidth,
  viewportHeight,
  isTablet = false,
}) => {
  const { dictionaries } = useReviewStatusConfig();
  const [devOnly, setDevOnly] = useState(false);
  const [cardWidth, setCardWidth] = useState<210 | 248 | 300>(248);
  const [loadedSeqCount, setLoadedSeqCount] = useState(1);

  useEffect(() => {
    setLoadedSeqCount(1);
  }, [title, items.length]);

  const roleMap = useMemo(() => {
    const map = new Map<
      string,
      {
        label: string;
        bgColor?: string;
        textColor?: string;
        borderColor?: string;
        isDashed?: boolean;
        includeInCurrentDev: boolean;
      }
    >();
    for (const r of dictionaries?.pageChangeRoles ?? []) {
      if (r.enabled === false) continue;
      map.set(r.key, {
        label: r.label,
        bgColor: r.bgColor,
        textColor: r.textColor,
        borderColor: r.borderColor,
        isDashed: r.isDashed,
        includeInCurrentDev: r.includeInCurrentDev,
      });
    }
    return map;
  }, [dictionaries?.pageChangeRoles]);

  const isIncludedInDev = (roleKey: string): boolean => {
    const cfg = roleMap.get(roleKey);
    if (cfg) return cfg.includeInCurrentDev;
    return roleKey !== 'context';
  };

  const stats = useMemo(() => {
    let nNew = 0;
    let nMod = 0;
    let nCtx = 0;
    for (const it of items) {
      if (!isIncludedInDev(it.effectiveRole)) nCtx++;
      else if (it.effectiveRole === 'new') nNew++;
      else nMod++;
    }
    return { nNew, nMod, nCtx };
  }, [items, roleMap]);

  const visibleItems = useMemo(
    () => (devOnly ? items.filter(it => isIncludedInDev(it.effectiveRole)) : items),
    [items, devOnly, roleMap]
  );

  const visibleIdSet = useMemo(() => new Set(visibleItems.map(i => i.page.id)), [visibleItems]);

  const relevantFlowRules = useMemo(
    () =>
      flowRules.filter(
        r =>
          visibleIdSet.has(r.pageId) ||
          (r.sourcePageId && visibleIdSet.has(r.sourcePageId)) ||
          (r.targetPageId && visibleIdSet.has(r.targetPageId))
      ),
    [flowRules, visibleIdSet]
  );

  // Organize visible items into scenario swimlanes
  const swimlanes = useMemo<SwimlaneRow[]>(() => {
    if (visibleItems.length === 0) return [];
    const itemById = new Map(visibleItems.map(it => [it.page.id, it]));

    if (relevantFlowRules.length === 0) {
      return [{ name: '主流程', items: visibleItems }];
    }

    const lanePageIds = new Map<string, string[]>();
    const laneExternal = new Map<string, { label: string; params?: string }>();
    const assigned = new Set<string>();

    const pushToLane = (lane: string, pid: string) => {
      if (!itemById.has(pid)) return;
      const arr = lanePageIds.get(lane) ?? [];
      if (!arr.includes(pid)) arr.push(pid);
      lanePageIds.set(lane, arr);
      assigned.add(pid);
    };

    for (const r of relevantFlowRules) {
      const lane = (r.scenarioName || '主流程').trim() || '主流程';
      if (r.sourceType === 'external' && visibleIdSet.has(r.pageId) && !laneExternal.has(lane)) {
        laneExternal.set(lane, {
          label: getExternalEntryLabel(r.externalEntryType, r.externalEntryLabel),
          params: r.paramsNote || undefined,
        });
      }
      if (r.sourceType === 'page' && r.sourcePageId && visibleIdSet.has(r.sourcePageId)) {
        pushToLane(lane, r.sourcePageId);
      }
      if (visibleIdSet.has(r.pageId)) {
        pushToLane(lane, r.pageId);
      }
      if (r.actionType === 'forward' && r.targetPageId && visibleIdSet.has(r.targetPageId)) {
        pushToLane(lane, r.targetPageId);
      }
    }

    // Any remaining visible pages go into 主流程
    for (const it of visibleItems) {
      if (!assigned.has(it.page.id)) {
        pushToLane('主流程', it.page.id);
      }
    }

    const laneNames = [...lanePageIds.keys()].sort((a, b) => {
      if (a === '主流程') return -1;
      if (b === '主流程') return 1;
      return a.localeCompare(b, 'zh-Hans-CN');
    });

    return laneNames
      .map(name => ({
        name,
        externalEntry: laneExternal.get(name),
        items: (lanePageIds.get(name) ?? [])
          .map(id => itemById.get(id))
          .filter((x): x is StoryboardItem => Boolean(x)),
      }))
      .filter(lane => lane.items.length > 0);
  }, [visibleItems, visibleIdSet, relevantFlowRules]);

  const findEdgeMeta = (
    laneName: string,
    from: ReviewPage,
    to: ReviewPage
  ): { label: string; condition?: string } | undefined => {
    const rule = relevantFlowRules.find(
      r =>
        r.pageId === from.id &&
        r.actionType === 'forward' &&
        r.targetPageId === to.id &&
        ((r.scenarioName || '主流程') === laneName || !laneName)
    ) ?? relevantFlowRules.find(
      r => r.pageId === from.id && r.actionType === 'forward' && r.targetPageId === to.id
    );
    if (rule) {
      return {
        label: rule.triggerLabel || '跳转',
        condition: rule.conditionExpr || undefined,
      };
    }
    const legacy = pageLinks.find(
      l =>
        l.sourcePageId === from.id &&
        (l.targetPageId === to.id ||
          (to.canonicalKey && l.targetCanonicalKey && l.targetCanonicalKey === to.canonicalKey))
    );
    if (legacy) {
      return { label: legacy.triggerLabel || '跳转' };
    }
    return undefined;
  };

  const findReturnRule = (laneName: string, pageId: string): PageFlowRule | undefined =>
    relevantFlowRules.find(
      r =>
        r.pageId === pageId &&
        r.actionType === 'return_to_source' &&
        (r.scenarioName || '主流程') === laneName
    ) ??
    relevantFlowRules.find(r => r.pageId === pageId && r.actionType === 'return_to_source');

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50/70">
      {/* Top Storyboard Control Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-1.5 truncate text-sm font-semibold text-slate-800">
            <Layers className="h-4 w-4 shrink-0 text-review-600" />
            <span className="truncate">{title}</span>
          </div>
          {subtitle && (
            <span className="hidden max-w-[240px] truncate text-xs text-slate-400 sm:inline">
              {subtitle}
            </span>
          )}
          <div className="flex items-center gap-1.5 text-[11px] font-medium">
            {stats.nNew > 0 && (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700">
                新增 {stats.nNew}
              </span>
            )}
            {stats.nMod > 0 && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-700">
                本次改动 {stats.nMod}
              </span>
            )}
            {stats.nCtx > 0 && (
              <span className="rounded-full border border-dashed border-slate-300 bg-slate-100 px-2 py-0.5 text-slate-500">
                纯复用 {stats.nCtx}
              </span>
            )}
            {swimlanes.length > 1 && (
              <span className="rounded-full border border-review-200 bg-review-50 px-2 py-0.5 text-review-700">
                {swimlanes.length} 条泳道
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {stats.nCtx > 0 && (
            <button
              type="button"
              onClick={() => setDevOnly(v => !v)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                devOnly
                  ? 'border-review-600 bg-review-600 text-white shadow-xs'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              title="一键隐藏无需开发的纯复用串联页，只看本期新增与改动"
            >
              {devOnly ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              {devOnly ? '只看本期开发（已开启）' : '完整链路（含纯复用）'}
            </button>
          )}

          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {([
              [210, '紧凑'],
              [248, '标准'],
              [300, '大屏'],
            ] as const).map(([w, label]) => (
              <button
                key={w}
                type="button"
                onClick={() => setCardWidth(w)}
                className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                  cardWidth === w
                    ? 'bg-white font-semibold text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Scenario Swimlanes */}
      <div className="min-h-0 flex-1 space-y-5 overflow-auto px-6 py-5">
        {swimlanes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-slate-400">
            <span>当前筛选条件下暂无移动端页面</span>
            {devOnly && (
              <button
                type="button"
                onClick={() => setDevOnly(false)}
                className="cursor-pointer text-xs text-review-600 hover:underline"
              >
                显示全部（含纯复用串联页）
              </button>
            )}
          </div>
        ) : (
          swimlanes.map((lane, laneIdx) => (
            <section
              key={`${lane.name}-${laneIdx}`}
              className="rounded-2xl border border-slate-200/90 bg-white/80 p-4 shadow-2xs"
            >
              {/* Swimlane Header */}
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 items-center rounded-md bg-review-600 px-2 text-[11px] font-bold text-white">
                    泳道 {laneIdx + 1}
                  </span>
                  <h3 className="text-xs font-bold text-slate-800">{lane.name}</h3>
                  <span className="text-[11px] text-slate-400">共 {lane.items.length} 页</span>
                </div>
              </div>

              {/* Horizontal Flow Strip inside Swimlane */}
              <div className="overflow-x-auto pb-2">
                <div className="inline-flex min-w-full items-start gap-2">
                  {/* Optional External Entry Start Node */}
                  {lane.externalEntry && (
                    <>
                      <div className="flex shrink-0 self-center flex-col items-center gap-1.5 rounded-2xl border-2 border-emerald-200 bg-emerald-50/80 px-3.5 py-3 text-center shadow-2xs max-w-[150px]">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white">
                          <Rocket className="h-4 w-4" />
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                          外部入口
                        </span>
                        <span className="text-xs font-semibold text-emerald-950 leading-snug">
                          {lane.externalEntry.label}
                        </span>
                        {lane.externalEntry.params && (
                          <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700">
                            {lane.externalEntry.params}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 self-center items-center px-1">
                        <div className="flex h-7 w-7 items-center justify-center rounded-full border border-emerald-500 bg-emerald-600 text-white shadow-xs">
                          <ArrowRight className="h-3.5 w-3.5" />
                        </div>
                      </div>
                    </>
                  )}

                  {lane.items.map((item, idx) => {
                    const { page, effectiveRole, note } = item;
                    const isActive = activePageId === page.id;
                    const roleMeta = roleMap.get(effectiveRole);
                    const isCtx = !isIncludedInDev(effectiveRole);
                    const isMod = !isCtx && effectiveRole !== 'new';
                    const entries = normalizePageEntries(page.entries, page.title);
                    const primaryEntry = getPrimaryPageEntry(entries, page.entryFile);
                    const currentEntry = primaryEntry?.file || page.entryFile;
                    const previewUrl = buildPreviewUrl(page, currentEntry);
                    const nextItem = lane.items[idx + 1];
                    const edgeMeta = nextItem ? findEdgeMeta(lane.name, page, nextItem.page) : undefined;
                    const returnRule = !nextItem ? findReturnRule(lane.name, page.id) : undefined;

                    const frameWidthPx =
                      isTablet || (viewportWidth ?? 0) > 500 ? Math.round(cardWidth * 1.5) : cardWidth;

                    return (
                      <React.Fragment key={`${lane.name}-${page.id}-${idx}`}>
                        <div
                          className={`flex shrink-0 flex-col rounded-2xl p-2.5 transition-[background-color,box-shadow,border-color] ${
                            isCtx
                              ? 'border border-dashed border-slate-300 bg-slate-100/80'
                              : isActive
                                ? 'border-2 border-review-500 bg-white shadow-md ring-2 ring-review-500/10'
                                : isMod
                                  ? 'border border-amber-300/90 bg-white shadow-xs hover:shadow-sm'
                                  : 'border border-emerald-300/80 bg-white shadow-xs hover:shadow-sm'
                          }`}
                          style={{ width: frameWidthPx + 32 }}
                        >
                          {/* Role Header */}
                          <div className="mb-1.5 flex items-center justify-between gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                roleMeta?.isDashed ? 'border-dashed ' : ''
                              }${
                                roleMeta?.bgColor
                                  ? ''
                                  : isCtx
                                    ? 'border-slate-300 bg-slate-200/70 text-slate-600'
                                    : isMod
                                      ? 'border-amber-200 bg-amber-50 text-amber-700'
                                      : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              }`}
                              style={
                                roleMeta?.bgColor
                                  ? {
                                      backgroundColor: roleMeta.bgColor,
                                      color: roleMeta.textColor || '#334155',
                                      borderColor: roleMeta.borderColor || roleMeta.bgColor,
                                    }
                                  : undefined
                              }
                            >
                              {isCtx ? (
                                <>
                                  <Link2 className="h-3 w-3" />
                                  {roleMeta?.label || '纯复用 · 不开发'}
                                </>
                              ) : isMod ? (
                                <>
                                  <Wrench className="h-3 w-3" />
                                  {roleMeta?.label || '本次改动'}
                                </>
                              ) : (
                                <>
                                  <Sparkles className="h-3 w-3" />
                                  {roleMeta?.label || '新增页面'}
                                </>
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() => onFocusPage(page.id, currentEntry)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-review-600 transition-colors hover:bg-review-50"
                              title="进入单页精审并查看完整条件分支与子状态"
                            >
                              <Maximize2 className="h-3 w-3" />
                              精审
                            </button>
                          </div>

                          {/* Code + Title + Multi-State Count */}
                          <div className="mb-2 px-0.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700"
                                title={page.code}
                              >
                                {page.code}
                              </span>
                              <span
                                className={`truncate text-xs font-semibold ${
                                  isCtx ? 'text-slate-500' : 'text-slate-900'
                                }`}
                                title={page.title}
                              >
                                {page.title}
                              </span>
                              {entries.length > 1 && (
                                <span
                                  className="ml-auto shrink-0 rounded-full border border-review-200 bg-review-50 px-1.5 py-0.5 text-[10px] font-semibold text-review-700"
                                  title={`该页面共 ${entries.length} 个状态子视图，泳道图展示主视图；点击「精审」切换全部状态`}
                                >
                                  共 {entries.length} 态
                                </span>
                              )}
                            </div>
                            {(note || page.changeNote) && (
                              <div
                                className="mt-1 truncate text-[11px] text-slate-500"
                                title={note || page.changeNote}
                              >
                                {isCtx ? '复用说明：' : '改动点：'}
                                {note || page.changeNote}
                              </div>
                            )}
                          </div>

                          {/* Scaled Live Phone (Primary View Only) */}
                          <StoryboardPhoneFrame
                            src={previewUrl}
                            widthPx={frameWidthPx}
                            nativeWidth={viewportWidth && viewportWidth > 0 ? viewportWidth : isTablet ? 1024 : 390}
                            nativeHeight={viewportHeight && viewportHeight > 0 ? viewportHeight : isTablet ? 768 : 844}
                            dimmed={isCtx}
                            eager={laneIdx === 0 && idx === 0}
                            canLoad={laneIdx === 0 ? idx < loadedSeqCount : loadedSeqCount >= 2}
                            onReady={() => setLoadedSeqCount(prev => Math.max(prev, idx === 0 ? 4 : idx + 2))}
                          />
                        </div>

                        {/* Connector Arrow with Trigger & Condition */}
                        {nextItem && (
                          <div className="flex min-w-[68px] max-w-[140px] shrink-0 self-center flex-col items-center justify-center px-1">
                            {edgeMeta?.condition && (
                              <span
                                className="mb-1 line-clamp-2 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-center text-[10px] font-semibold leading-tight text-amber-800"
                                title={`约束条件：${edgeMeta.condition}`}
                              >
                                {edgeMeta.condition}
                              </span>
                            )}
                            {edgeMeta?.label && (
                              <span
                                className="mb-1 line-clamp-2 rounded-full border border-review-200 bg-review-50 px-2 py-0.5 text-center text-[10px] font-medium leading-tight text-review-700"
                                title={edgeMeta.label}
                              >
                                {edgeMeta.label}
                              </span>
                            )}
                            <div
                              className={`flex h-7 w-7 items-center justify-center rounded-full border ${
                                edgeMeta
                                  ? 'border-review-600 bg-review-600 text-white shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-400'
                              }`}
                            >
                              <ArrowRight className="h-3.5 w-3.5" />
                            </div>
                          </div>
                        )}

                        {/* Return-to-Source Tail Indicator */}
                        {!nextItem && returnRule && (
                          <div className="flex shrink-0 self-center flex-col items-center gap-1 rounded-xl border border-violet-200 bg-violet-50/90 px-3 py-2 text-center max-w-[140px]">
                            <CornerUpLeft className="h-4 w-4 text-violet-600" />
                            <span className="text-[10.5px] font-bold text-violet-800">
                              选完返回来源页
                            </span>
                            {returnRule.feedbackText && (
                              <span className="text-[10px] text-violet-700 leading-snug">
                                {returnRule.feedbackText}
                              </span>
                            )}
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
};
