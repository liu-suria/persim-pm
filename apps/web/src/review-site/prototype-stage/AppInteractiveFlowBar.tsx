import { ArrowRight, CornerUpLeft, GitBranch, Layers, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';

export type PageChangeRole = 'new' | 'modified' | 'reused';

export interface FlowStateNode {
  id: string;
  label: string;
  lane: 'main' | 'branch';
  badge?: string;
  summary?: string;
  previewSrc?: string;
}

export interface FlowPageNode {
  id: string;
  code: string;
  title: string;
  menuPath: string;
  changeRole: PageChangeRole;
  changeNote?: string;
  legacyCodes?: string[];
  group: 'main' | 'sub' | 'shared';
  states: FlowStateNode[];
  outgoing: Array<{
    targetPageId: string;
    trigger: string;
    targetStateId?: string;
    uncertain?: boolean;
  }>;
}

export const CHANGE_ROLE_META: Record<
  PageChangeRole,
  {
    label: string;
    shortLabel: string;
    nodeBorder: string;
    nodeActiveRing: string;
    phoneFrameClass: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  new: {
    label: '本次新增',
    shortLabel: '新增',
    nodeBorder: 'border-2 border-emerald-500 bg-emerald-50/40 text-slate-800 hover:bg-emerald-50',
    nodeActiveRing: 'border-2 border-emerald-600 bg-emerald-600 text-white shadow-sm ring-4 ring-emerald-500/20',
    phoneFrameClass: 'ring-4 ring-emerald-500/80 border-emerald-600',
    badgeClass: 'border border-emerald-300 bg-emerald-50 text-emerald-700',
    dotClass: 'bg-emerald-500',
  },
  modified: {
    label: '部分改动',
    shortLabel: '改动',
    nodeBorder: 'border-2 border-dashed border-amber-500 bg-amber-50/40 text-slate-800 hover:bg-amber-50',
    nodeActiveRing: 'border-2 border-dashed border-amber-500 bg-amber-600 text-white shadow-sm ring-4 ring-amber-500/20',
    phoneFrameClass: 'ring-4 ring-amber-400/80 border-amber-500 border-dashed',
    badgeClass: 'border border-dashed border-amber-400 bg-amber-50 text-amber-800',
    dotClass: 'bg-amber-500',
  },
  reused: {
    label: '存量复用',
    shortLabel: '复用',
    nodeBorder: 'border border-slate-300 bg-slate-50/80 text-slate-600 hover:bg-slate-100',
    nodeActiveRing: 'border-2 border-slate-500 bg-slate-700 text-white shadow-sm ring-4 ring-slate-400/20',
    phoneFrameClass: 'ring-4 ring-slate-300/80 border-slate-400',
    badgeClass: 'border border-slate-300 bg-slate-100 text-slate-600',
    dotClass: 'bg-slate-400',
  },
};

export interface AppInteractiveFlowBarProps {
  pages: FlowPageNode[];
  activePageId: string;
  activeStateId: string;
  historyTrail: string[];
  onSelectPage: (pageId: string, stateId?: string) => void;
  onSelectState: (stateId: string) => void;
  onBack?: () => void;
  canGoBack?: boolean;
}

export function AppInteractiveFlowBar({
  pages,
  activePageId,
  activeStateId,
  historyTrail,
  onSelectPage,
  onSelectState,
  onBack,
  canGoBack,
}: AppInteractiveFlowBarProps) {
  const [roleFilter, setRoleFilter] = useState<PageChangeRole | 'all'>('all');

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) ?? pages[0],
    [pages, activePageId]
  );

  const counts = useMemo(() => {
    let n = 0;
    let m = 0;
    let r = 0;
    for (const p of pages) {
      if (p.changeRole === 'new') n++;
      else if (p.changeRole === 'modified') m++;
      else r++;
    }
    return { total: pages.length, new: n, modified: m, reused: r };
  }, [pages]);

  const directTargets = useMemo(() => {
    const map = new Map<string, string>();
    if (!activePage) return map;
    for (const o of activePage.outgoing) {
      if (!map.has(o.targetPageId)) map.set(o.targetPageId, o.trigger);
    }
    return map;
  }, [activePage]);

  const directSources = useMemo(() => {
    const set = new Set<string>();
    for (const p of pages) {
      if (p.outgoing.some((o) => o.targetPageId === activePageId)) {
        set.add(p.id);
      }
    }
    return set;
  }, [pages, activePageId]);

  const visitedSet = useMemo(() => new Set(historyTrail), [historyTrail]);

  const mainPages = useMemo(() => pages.filter((p) => p.group === 'main'), [pages]);
  const subPages = useMemo(() => pages.filter((p) => p.group === 'sub'), [pages]);
  const sharedPages = useMemo(() => pages.filter((p) => p.group === 'shared'), [pages]);

  const mainStates = useMemo(
    () => (activePage?.states ?? []).filter((s) => s.lane === 'main'),
    [activePage]
  );
  const branchStates = useMemo(
    () => (activePage?.states ?? []).filter((s) => s.lane === 'branch'),
    [activePage]
  );

  const renderPagePill = (p: FlowPageNode) => {
    const isActive = p.id === activePageId;
    const isTarget = directTargets.has(p.id);
    const isSource = directSources.has(p.id);
    const isVisited = visitedSet.has(p.id);
    const dimmed = roleFilter !== 'all' && p.changeRole !== roleFilter && !isActive;
    const meta = CHANGE_ROLE_META[p.changeRole];
    const triggerHint = directTargets.get(p.id);

    return (
      <button
        key={p.id}
        type="button"
        onClick={() => onSelectPage(p.id)}
        title={
          triggerHint
            ? `点击跳转 · 当前页触发：「${triggerHint}」(${meta.label})`
            : `${p.code} ${p.title}（${meta.label}${p.changeNote ? `：${p.changeNote}` : ''}）`
        }
        className={`group relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
          isActive ? meta.nodeActiveRing : meta.nodeBorder
        } ${dimmed ? 'opacity-30' : ''} ${
          !isActive && isTarget ? 'ring-2 ring-sky-400/70' : ''
        }`}
      >
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            isActive ? 'bg-white animate-pulse' : meta.dotClass
          }`}
        />
        <span className={`font-mono text-[10.5px] font-bold ${isActive ? 'text-white/90' : 'text-slate-500'}`}>
          {p.code}
        </span>
        <span className="max-w-[116px] truncate font-semibold">{p.title}</span>
        {p.states.length > 1 && (
          <span
            className={`rounded px-1 py-0.2 font-mono text-[9.5px] font-bold ${
              isActive ? 'bg-white/20 text-white' : 'bg-black/5 text-slate-500'
            }`}
          >
            {p.states.length}态
          </span>
        )}
        {!isActive && isTarget && (
          <span className="rounded bg-sky-500 px-1 py-0.2 text-[9.5px] font-bold text-white">
            可达↗
          </span>
        )}
        {!isActive && !isTarget && isSource && (
          <span className="rounded bg-slate-200/80 px-1 py-0.2 text-[9.5px] font-semibold text-slate-600">
            上游
          </span>
        )}
        {!isActive && isVisited && !isTarget && !isSource && (
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" title="本次演示已访问" />
        )}
      </button>
    );
  };

  return (
    <div className="mx-auto mb-4 w-full max-w-[1440px] overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-2xs">
      {/* Row 1: Legend + Scope Summary + Back Button */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-bold text-slate-700">
            <Layers className="h-3.5 w-3.5 text-[#cc1f1f]" />
            页面走向与开发范围
          </span>
          <span className="rounded-full bg-slate-200/70 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700">
            共 {counts.total} 页
          </span>
          <div className="h-3.5 w-px bg-slate-200" />
          {(['all', 'new', 'modified', 'reused'] as const).map((k) => {
            const active = roleFilter === k;
            if (k === 'all') {
              return (
                <button
                  key="all"
                  type="button"
                  onClick={() => setRoleFilter('all')}
                  className={`cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                    active ? 'bg-slate-800 text-white' : 'text-slate-500 hover:bg-slate-200/60'
                  }`}
                >
                  全部
                </button>
              );
            }
            const meta = CHANGE_ROLE_META[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => setRoleFilter(active ? 'all' : k)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                  meta.badgeClass
                } ${active ? 'ring-2 ring-slate-700/40' : 'opacity-85 hover:opacity-100'}`}
              >
                <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                <span>{meta.label}</span>
                <span className="font-mono font-bold">{counts[k]}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {canGoBack && onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              <CornerUpLeft className="h-3 w-3" />
              返回上一页
            </button>
          )}
          <span className="hidden text-[11px] text-slate-400 lg:inline">
            点击手机内按钮或顶部任意节点即可实时跳转联动
          </span>
        </div>
      </div>

      {/* Row 2: Page Journey Lanes (Main Flow + Sub/Branch Pages + Shared Reused Pages) */}
      <div className="flex flex-col gap-2 px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="w-[54px] shrink-0 text-[10.5px] font-bold text-slate-400">主流程</span>
          <div className="flex items-center gap-1.5">
            {mainPages.map((p, idx) => (
              <div key={p.id} className="flex items-center gap-1.5">
                {idx > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />}
                {renderPagePill(p)}
              </div>
            ))}
          </div>
        </div>

        {(subPages.length > 0 || sharedPages.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {subPages.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="w-[54px] shrink-0 text-[10.5px] font-bold text-slate-400">分支页</span>
                {subPages.map((p) => renderPagePill(p))}
              </div>
            )}
            {sharedPages.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="shrink-0 text-[10.5px] font-bold text-slate-400">公共复用</span>
                {sharedPages.map((p) => renderPagePill(p))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Row 3: State Flow Lines (把状态拆成线) */}
      {activePage && activePage.states.length > 1 && (
        <div className="border-t border-slate-100 bg-[#fafbfc] px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
              <GitBranch className="h-3.5 w-3.5 text-[#cc1f1f]" />
              <span>
                当前页状态线 · <span className="font-mono">{activePage.code}</span> {activePage.title}
              </span>
              <span className="rounded bg-slate-200/70 px-1.5 py-0.2 font-mono text-[10px] text-slate-600">
                共 {activePage.states.length} 态
              </span>
            </span>
            <span className="inline-flex items-center gap-1 text-[10.5px] text-slate-400">
              <Sparkles className="h-3 w-3 text-amber-500" />
              点击状态线任意节点，手机内画面实时切换
            </span>
          </div>

          {/* Main State Line */}
          {mainStates.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-1">
              <span className="w-[54px] shrink-0 text-[10.5px] font-bold text-emerald-700">主干线</span>
              <div className="flex items-center gap-1">
                {mainStates.map((st, idx) => {
                  const active = st.id === activeStateId;
                  return (
                    <div key={st.id} className="flex items-center gap-1">
                      {idx > 0 && <ArrowRight className="h-3 w-3 shrink-0 text-slate-300" />}
                      <button
                        type="button"
                        onClick={() => onSelectState(st.id)}
                        className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                          active
                            ? 'border-[#cc1f1f] bg-[#cc1f1f] text-white shadow-2xs'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900'
                        }`}
                      >
                        <span className={`font-mono text-[9.5px] ${active ? 'text-white/80' : 'text-slate-400'}`}>
                          {idx + 1}
                        </span>
                        <span>{st.label}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Branch / Exception State Line */}
          {branchStates.length > 0 && (
            <div className="mt-1 flex items-center gap-1 overflow-x-auto">
              <span className="w-[54px] shrink-0 text-[10.5px] font-bold text-amber-700">异常/分支</span>
              <div className="flex items-center gap-1.5">
                {branchStates.map((st) => {
                  const active = st.id === activeStateId;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => onSelectState(st.id)}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-[11px] font-semibold transition ${
                        active
                          ? 'border-amber-600 bg-amber-600 text-white shadow-2xs'
                          : 'border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      <span>{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
