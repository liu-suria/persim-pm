import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { builtinReviewStatusLabel } from '@persim/shared';
import { getPrdScoreMeta } from '../../lib/prd-score';
import { groupRequirementsByStatus, useStatusGroupExpansion } from '../../lib/requirementStatusGroups';

import { useProjectReadonly } from '../../components/workbench-access';

import type { EndpointItem, RequirementItem, RequirementStatus, StatusItemConfig } from '@persim/shared';
import { ChevronDown, ChevronRight, ChevronUp, FileInput, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';

import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';


const ALL_STATUS_FILTERS: Array<{ value: 'all' | RequirementStatus; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'draft', label: builtinReviewStatusLabel('draft') },
  { value: 'organizing', label: builtinReviewStatusLabel('organizing') },
  { value: 'designing', label: builtinReviewStatusLabel('designing') },
  { value: 'ready', label: '可开发' },
  { value: 'in_progress', label: builtinReviewStatusLabel('in_progress') },
  { value: 'done', label: builtinReviewStatusLabel('done') },
];

interface RequirementListPaneProps {
  projectId: string;
  isMobile: boolean;
  endpoints: EndpointItem[];
  customReqStatuses?: StatusItemConfig[];
  filteredRequirements: RequirementItem[];
  loadingList: boolean;
  /** Rendered instead of the list when loading failed (with retry). */
  listError?: ReactNode;
  selectedReqId: string | null;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  endpointFilter: string;
  setEndpointFilter: (value: string) => void;
  statusFilter: 'all' | RequirementStatus;
  setStatusFilter: (value: 'all' | RequirementStatus) => void;
  onImport?: () => void;
  onOpenCreateReq: () => void;
  onOpenIdeaWizard: () => void;
  /** v2.7.14: opens the project's requirement / page trash. */
  onOpenTrash: () => void;
  onSelectRequirement: (reqId: string) => void;
  resolveReqStatus: (status: string) => { label: string; cls: string; colors?: { bgColor: string; textColor: string; borderColor: string } };
}

/** Left pane of the requirements workspace: create, search, filters and the requirement list. */
export function RequirementListPane({
  projectId,
  isMobile,
  endpoints,
  customReqStatuses,
  filteredRequirements,
  loadingList,
  listError,
  selectedReqId,
  searchQuery,
  setSearchQuery,
  endpointFilter,
  setEndpointFilter,
  statusFilter,
  setStatusFilter,
  onImport,
  onOpenCreateReq,
  onOpenIdeaWizard,
  onOpenTrash,
  onSelectRequirement,
}: RequirementListPaneProps) {
  const readonly = useProjectReadonly();
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const enabledStatusOptions = useMemo(() => {
    if (customReqStatuses && customReqStatuses.filter((s) => s.enabled !== false).length > 0) {
      return customReqStatuses
        .filter((s) => s.enabled !== false)
        .map((s) => ({ value: s.key as RequirementStatus, label: s.shortLabel || s.label }));
    }
    return ALL_STATUS_FILTERS.filter((s): s is { value: RequirementStatus; label: string } => s.value !== 'all');
  }, [customReqStatuses]);
  const primaryStatusValues = ['in_progress', 'ready', 'organizing'] as const;
  const primaryStatusOptions = useMemo(
    () =>
      primaryStatusValues
        .map((k) => enabledStatusOptions.find((s) => s.value === k))
        .filter((s): s is { value: RequirementStatus; label: string } => Boolean(s)),
    [enabledStatusOptions]
  );
  const extraStatusOptions = useMemo(() => {
    const primarySet = new Set<string>(primaryStatusOptions.map((s) => s.value));
    return enabledStatusOptions.filter((s) => !primarySet.has(s.value));
  }, [enabledStatusOptions, primaryStatusOptions]);
  const hasHiddenStatusFilter =
    statusFilter !== 'all' && !primaryStatusOptions.some((s) => s.value === statusFilter);
  const hasHiddenEndpointFilter = endpointFilter !== 'all';
  const hasAnyExtraFilter = hasHiddenStatusFilter || hasHiddenEndpointFilter;
  const statusGroups = useMemo(
    () =>
      groupRequirementsByStatus(filteredRequirements, {
        customStatuses: customReqStatuses,
        // Workbench is the PM workspace: keep "organizing" expanded alongside active delivery, fold archived/done.
        expandPrepByDefault: true,
      }),
    [filteredRequirements, customReqStatuses]
  );
  const activeGroupKey = useMemo(() => {
    if (!selectedReqId) return null;
    return statusGroups.find((g) => g.items.some((r) => r.id === selectedReqId))?.key ?? null;
  }, [selectedReqId, statusGroups]);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const groupExp = useStatusGroupExpansion(`workbench:${projectId}`, statusGroups, {
    forceExpandAll: searchQuery.trim() !== '' || statusFilter !== 'all',
    activeGroupKey,
  });

  const orderedRequirements = useMemo(
    () => statusGroups.flatMap((group) => group.items),
    [statusGroups]
  );

  useEffect(() => {
    if (isMobile || loadingList || orderedRequirements.length === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;

      const target = (e.target instanceof HTMLElement ? e.target : document.activeElement) as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')))
      ) {
        return;
      }

      if (document.querySelector('[role="dialog"], dialog[open]')) return;

      const currentIndex = selectedReqId
        ? orderedRequirements.findIndex((r) => r.id === selectedReqId)
        : -1;
      const nextIndex =
        key === 'j'
          ? currentIndex < 0
            ? 0
            : Math.min(orderedRequirements.length - 1, currentIndex + 1)
          : currentIndex < 0
            ? orderedRequirements.length - 1
            : Math.max(0, currentIndex - 1);

      const nextReq = orderedRequirements[nextIndex];
      if (!nextReq || nextReq.id === selectedReqId) return;

      e.preventDefault();
      onSelectRequirement(nextReq.id);
      window.requestAnimationFrame(() => {
        const safeId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(nextReq.id)
          : nextReq.id.replace(/["\\]/g, '\\$&');
        listContainerRef.current
          ?.querySelector<HTMLElement>(`[data-req-id="${safeId}"]`)
          ?.scrollIntoView({ block: 'nearest' });
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobile, loadingList, orderedRequirements, selectedReqId, onSelectRequirement]);
  return (
  <div
    className={
      isMobile
        ? 'px-4 py-4 space-y-3'
        : 'w-[268px] shrink-0 border-r border-stone-200/80 bg-white flex flex-col h-[calc(100vh-52px)] sticky top-[52px]'
    }
  >
    <div className={isMobile ? 'space-y-2.5' : 'p-3 border-b border-stone-100 space-y-2'}>
      {/* Primary CTA */}
      <div className="flex items-center gap-1.5">
        <Button
          variant="primary"
          icon={Sparkles}
          className="flex-1"
          disabled={readonly}
          title={readonly ? '项目已只读归档，请解除归档后再新建工单' : undefined}
          onClick={onOpenIdeaWizard}
        >
          <span>新建协作工单</span>
        </Button>
        <Button
          icon={Plus}
          iconOnly
          aria-label="新建需求"
          disabled={readonly}
          onClick={onOpenCreateReq}
          title={readonly ? '项目已只读归档，请解除归档后再新建需求' : '新建需求（支持内置 AI 完善需求定义）'}
        />
        {onImport && <Button icon={FileInput} iconOnly aria-label="从文档导入需求" title="从文档导入需求" onClick={onImport} />}
        <Button icon={Trash2} iconOnly aria-label="回收站" title="回收站：已删除的需求与原型页" onClick={onOpenTrash} />
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="筛选编号或标题..."
          className="w-full rounded-lg border border-stone-200 bg-canvas/70 pl-8 pr-7 py-1.5 text-xs focus:border-brand focus:bg-white focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="清空搜索"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Compact Quick Status Pills + Expandable More Filters */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="按需求状态筛选">
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
              statusFilter === 'all'
                ? 'bg-stone-900 text-white font-semibold'
                : 'bg-stone-100 text-stone-600 hover:bg-stone-200/80 hover:text-stone-900'
            }`}
          >
            全部
          </button>
          {primaryStatusOptions.map((st) => (
            <button
              key={st.value}
              type="button"
              role="tab"
              aria-selected={statusFilter === st.value}
              onClick={() => setStatusFilter(statusFilter === st.value ? 'all' : st.value)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                statusFilter === st.value
                  ? 'bg-brand text-white font-semibold'
                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200/80 hover:text-stone-900'
              }`}
            >
              {st.label}
            </button>
          ))}
          {(extraStatusOptions.length > 0 || endpoints.length > 0) && (
            <button
              type="button"
              aria-expanded={moreFiltersOpen}
              onClick={() => setMoreFiltersOpen((v) => !v)}
              className={`inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                moreFiltersOpen || hasAnyExtraFilter
                  ? 'bg-brand-soft text-brand-ink ring-1 ring-inset ring-brand/30'
                  : 'bg-stone-100/80 text-stone-500 hover:bg-stone-200/70 hover:text-stone-800'
              }`}
            >
              <span>更多</span>
              {hasAnyExtraFilter && !moreFiltersOpen && (
                <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-brand" />
              )}
              {moreFiltersOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          )}
        </div>

        {moreFiltersOpen && (
          <div className="space-y-2 rounded-lg border border-stone-200/80 bg-stone-50/80 p-2">
            {extraStatusOptions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {extraStatusOptions.map((st) => (
                  <button
                    key={st.value}
                    type="button"
                    onClick={() => setStatusFilter(statusFilter === st.value ? 'all' : st.value)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      statusFilter === st.value
                        ? 'bg-brand text-white font-semibold'
                        : 'bg-white text-stone-600 border border-stone-200/80 hover:border-stone-300 hover:text-stone-900'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            )}
            {endpoints.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 border-t border-stone-200/70 pt-1.5">
                <button
                  type="button"
                  onClick={() => setEndpointFilter('all')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    endpointFilter === 'all'
                      ? 'bg-stone-900 text-white font-semibold'
                      : 'bg-white text-stone-600 border border-stone-200/80 hover:border-stone-300'
                  }`}
                >
                  全部端
                </button>
                {endpoints.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => setEndpointFilter(endpointFilter === ep.id ? 'all' : ep.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      endpointFilter === ep.id
                        ? 'bg-brand text-white font-semibold'
                        : 'bg-white text-stone-600 border border-stone-200/80 hover:border-stone-300'
                    }`}
                  >
                    {ep.name}
                  </button>
                ))}
              </div>
            )}
            {(statusFilter !== 'all' || endpointFilter !== 'all' || searchQuery.trim() !== '') && (
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setEndpointFilter('all');
                    setStatusFilter('all');
                  }}
                  className="text-[11px] font-medium text-stone-500 hover:text-stone-900 underline underline-offset-2"
                >
                  重置筛选
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>

    {/* Requirement List (Grouped by Status) */}
    <div ref={listContainerRef} className={isMobile ? 'space-y-2' : 'flex-1 overflow-y-auto'}>
      {loadingList ? (
        <div className="py-10 text-center text-xs text-stone-400">加载需求列表...</div>
      ) : listError ? listError : filteredRequirements.length === 0 ? (
        <div className="mx-2.5 my-2 rounded-xl border border-dashed border-stone-200 py-10 px-4 text-center space-y-2">
          <div className="text-xs font-medium text-stone-500">暂无匹配需求</div>
          <div className="flex items-center justify-center gap-3">
            {(searchQuery.trim() !== '' || endpointFilter !== 'all' || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setEndpointFilter('all');
                  setStatusFilter('all');
                }}
                className="text-xs font-medium text-stone-600 hover:text-stone-900 underline underline-offset-2"
              >
                重置筛选
              </button>
            )}
            <button
              type="button"
              onClick={onOpenIdeaWizard}
              className="text-xs font-semibold text-brand"
            >
              新建第一条协作工单 →
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-3 py-1.5 text-[11px] text-stone-500">
            <span className="font-mono text-[10.5px]">
              共 {filteredRequirements.length} 项 · 活跃 {groupExp.activeCount}
            </span>
            {searchQuery.trim() === '' && statusFilter === 'all' && groupExp.hasCollapsedDefault && (
              <button
                type="button"
                onClick={() =>
                  groupExp.allExpanded ? groupExp.resetToActiveOnly() : groupExp.expandAll()
                }
                className="font-medium text-stone-600 hover:text-stone-900 transition"
              >
                {groupExp.allExpanded ? '折叠已完成' : '全部展开'}
              </button>
            )}
          </div>
          {statusGroups.map((group) => {
            const expanded = groupExp.isExpanded(group);
            return (
              <section key={group.key} className="border-b border-stone-100 last:border-b-0">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => groupExp.toggleGroup(group)}
                  className={`sticky top-0 z-10 flex w-full items-center justify-between gap-2 border-b border-stone-100 px-3 py-1.5 text-left backdrop-blur-xs transition ${
                    expanded
                      ? 'bg-stone-50/95 text-stone-800 hover:bg-stone-100/80'
                      : 'bg-white/95 text-stone-500 hover:bg-stone-50 hover:text-stone-800'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                    )}
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: group.dotColor }}
                    />
                    <span className={`truncate text-[11.5px] ${expanded ? 'font-semibold' : 'font-medium'}`}>
                      {group.label}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-stone-200/70 px-1.5 py-[1px] font-mono text-[10px] font-medium text-stone-600 tabular-nums">
                    {group.items.length}
                  </span>
                </button>
                {expanded && (
                  <div className="py-0.5">
                    {group.items.map((req) => {
                      const active = !isMobile && req.id === selectedReqId;
                      const p = String(req.priority ?? '').trim().toLowerCase();
                      const pTextCls =
                        p === 'p0' ? 'text-rose-600' : p === 'p1' ? 'text-amber-700' : 'text-stone-400';
                      return (
                        <button
                          key={req.id}
                          data-req-id={req.id}
                          type="button"
                          aria-current={active ? 'true' : undefined}
                          onClick={() => onSelectRequirement(req.id)}
                          title={
                            req.confirmedAt
                              ? `最后定稿：${formatTimestamp(req.confirmedAt)}`
                              : req.updatedAt
                                ? `最近更新：${formatTimestamp(req.updatedAt)}`
                                : req.title
                          }
                          className={`block text-left transition ${
                            active
                              ? 'mx-1.5 my-1 w-[calc(100%-12px)] rounded-xl border border-brand/70 bg-brand-soft/55 px-2.5 py-2.5 shadow-2xs'
                              : 'w-full border-b border-stone-100/80 last:border-b-0 px-3 py-2.5 hover:bg-stone-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 leading-none">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {req.pinned && (
                                <span className="rounded bg-amber-100 px-1 py-[1px] text-[9.5px] font-bold text-amber-800 shrink-0">
                                  顶
                                </span>
                              )}
                              <span
                                className={`font-mono text-[10.5px] font-semibold px-1.5 py-[1px] rounded shrink-0 ${
                                  active
                                    ? 'bg-brand/15 text-brand-ink'
                                    : 'bg-stone-100 text-stone-700'
                                }`}
                              >
                                {req.code || 'REQ'}
                              </span>
                              {p && (
                                <span className={`font-mono text-[10px] font-semibold uppercase shrink-0 ${pTextCls}`}>
                                  {p}
                                </span>
                              )}
                              {(req.confirmedVersion ?? 0) > 0 && (
                                <span className="font-mono text-[10px] text-stone-400 shrink-0">
                                  v{req.confirmedVersion}
                                </span>
                              )}
                            </div>
                            <span className="text-[10.5px] text-stone-400 shrink-0 tabular-nums">
                              {req.pageCount ?? 0} 页
                            </span>
                          </div>

                          <div
                            className={`mt-1.5 text-[12.5px] leading-snug whitespace-normal break-words ${
                              active ? 'font-bold text-stone-900' : 'font-medium text-stone-800'
                            }`}
                          >
                            {req.title}
                          </div>

                          {req.prdScore != null && (
                            <div className="mt-1 flex items-center justify-end text-[10.5px]">
                              <span
                                className={`font-mono font-medium tabular-nums ${
                                  getPrdScoreMeta(req.prdScore).text
                                }`}
                              >
                                {req.prdScore}分 · {getPrdScoreMeta(req.prdScore).label}
                              </span>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  </div>
  );
}
