import { useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { SidebarFilters } from './page-directory';
import type { ReviewEndpoint, ReviewVersion, ViewMode } from './types';

/** The review sidebar's search box and filters (version, status pills + more, priority, endpoint) for the current view. */
export function ReviewSidebarFilterBar({
  viewMode, filters, onFiltersChange, versions, endpoints, filterStatuses, priorities, isGuest, hideStatus, isInternalPreview = false,
}: {
  viewMode: ViewMode;
  filters: SidebarFilters;
  onFiltersChange: (patch: Partial<SidebarFilters>) => void;
  versions: ReviewVersion[];
  endpoints: ReviewEndpoint[];
  filterStatuses: Array<{ key: string; label: string }>;
  priorities?: Array<{ key: string; label: string; enabled?: boolean }>;
  isGuest: boolean;
  hideStatus: boolean;
  canChangeStatus?: boolean;
  isInternalPreview?: boolean;
}) {
  const [moreOpen, setMoreOpen] = useState(false);

  const activeEndpointId =
    viewMode === 'pages' && (filters.endpointId === 'all' || !endpoints.some(ep => ep.id === filters.endpointId))
      ? (endpoints[0]?.id ?? 'all')
      : filters.endpointId;
  const hasActiveFilter =
    filters.version !== 'all' ||
    filters.status !== 'all' ||
    filters.priority !== 'all' ||
    (viewMode !== 'pages' && filters.endpointId !== 'all') ||
    filters.search.trim() !== '';

  // Primary quick-access status pills for requirements mode: active delivery statuses (+ organizing in internal preview)
  const primaryStatusKeys = isInternalPreview
    ? ['in_progress', 'ready', 'organizing']
    : ['in_progress', 'ready'];
  const statusByKey = new Map(filterStatuses.map(s => [s.key, s]));
  const primaryStatuses = primaryStatusKeys
    .map(k => statusByKey.get(k))
    .filter((s): s is { key: string; label: string } => Boolean(s));
  const primarySet = new Set(primaryStatuses.map(s => s.key));
  const extraStatuses = filterStatuses.filter(s => !primarySet.has(s.key));
  const priorityOptions = (
    priorities?.filter(p => p.enabled !== false) ?? [
      { key: 'p0', label: 'P0' },
      { key: 'p1', label: 'P1' },
      { key: 'p2', label: 'P2' },
    ]
  );
  const hasHiddenActiveFilter =
    (filters.status !== 'all' && !primarySet.has(filters.status)) ||
    filters.priority !== 'all';
  const showMoreToggle =
    viewMode === 'requirements' && ((!hideStatus && extraStatuses.length > 0) || !isGuest);

  const pillCls = (active: boolean) =>
    `rounded-md px-2 py-1 text-[11px] font-medium transition ${
      active
        ? 'bg-[#f5aa5c] text-[#141b22] font-semibold'
        : 'bg-[#24303d] text-[#cbd5e1] hover:bg-[#314050] hover:text-white'
    }`;

  return (
    <div className="shrink-0 space-y-2 border-b border-white/[0.08] bg-[#161e27] p-2.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8fa3b4]" />
        <input
          type="text"
          value={filters.search}
          onChange={e => onFiltersChange({ search: e.target.value })}
          placeholder={viewMode === 'pages' ? '搜索流程、页面编号或名称' : '搜索版本、需求、流程或页面'}
          className="w-full rounded-lg border border-white/[0.12] bg-[#1e2834] py-1.5 pl-8 pr-7 text-[12px] text-white outline-none placeholder:text-[#7f95a8] focus:border-[#f5aa5c]"
        />
        {filters.search && (
          <button
            aria-label="清空搜索"
            title="清空搜索"
            type="button"
            onClick={() => onFiltersChange({ search: '' })}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Requirements Mode: Active-tier quick pills + expandable "More" drawer */}
      {viewMode === 'requirements' && (!hideStatus || !isGuest || hasActiveFilter) && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="按需求状态筛选">
            {!hideStatus && (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filters.status === 'all'}
                  onClick={() => onFiltersChange({ status: 'all' })}
                  className={pillCls(filters.status === 'all')}
                >
                  全部
                </button>
                {primaryStatuses.map(st => (
                  <button
                    key={st.key}
                    type="button"
                    role="tab"
                    aria-selected={filters.status === st.key}
                    onClick={() => onFiltersChange({ status: filters.status === st.key ? 'all' : st.key })}
                    className={pillCls(filters.status === st.key)}
                  >
                    {st.label}
                  </button>
                ))}
              </>
            )}
            {showMoreToggle && (
              <button
                type="button"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen(v => !v)}
                className={`inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  moreOpen || hasHiddenActiveFilter
                    ? 'bg-[#314050] text-[#f5aa5c] ring-1 ring-inset ring-[#f5aa5c]/40'
                    : 'bg-[#1e2834] text-[#94a3b8] hover:bg-[#2a3746] hover:text-white'
                }`}
              >
                <span>更多</span>
                {hasHiddenActiveFilter && !moreOpen && (
                  <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-[#f5aa5c]" />
                )}
                {moreOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            )}
            {hasActiveFilter && !moreOpen && (
              <button
                type="button"
                onClick={() =>
                  onFiltersChange({
                    version: 'all',
                    status: 'all',
                    priority: 'all',
                    endpointId: 'all',
                    search: '',
                  })
                }
                title="重置筛选"
                className="rounded-md bg-[#1e2834] px-1.5 py-1 text-[11px] text-[#94a3b8] transition hover:bg-[#314050] hover:text-white"
              >
                重置
              </button>
            )}
          </div>

          {moreOpen && (
            <div className="space-y-2 rounded-lg border border-white/[0.08] bg-[#1b242f] p-2">
              {!hideStatus && extraStatuses.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {extraStatuses.map(st => (
                    <button
                      key={st.key}
                      type="button"
                      onClick={() => onFiltersChange({ status: filters.status === st.key ? 'all' : st.key })}
                      className={pillCls(filters.status === st.key)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}

              {!isGuest && (
                <div className="flex flex-wrap items-center gap-1 border-t border-white/[0.06] pt-1.5">
                  <button
                    type="button"
                    onClick={() => onFiltersChange({ priority: 'all' })}
                    className={pillCls(filters.priority === 'all')}
                  >
                    全部优先级
                  </button>
                  {priorityOptions.map(p => {
                    const key = p.key.toLowerCase();
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => onFiltersChange({ priority: filters.priority === key ? 'all' : key })}
                        className={pillCls(filters.priority === key)}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() =>
                        onFiltersChange({
                          version: 'all',
                          status: 'all',
                          priority: 'all',
                          endpointId: 'all',
                          search: '',
                        })
                      }
                      className="ml-auto rounded-md bg-[#24303d] px-2 py-1 text-[11px] text-[#cbd5e1] transition hover:bg-[#364758] hover:text-white"
                    >
                      重置
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Version mode: Active version quick pills + expandable "More" drawer */}
      {viewMode === 'version' && (!isGuest || versions.length > 1 || hasActiveFilter) && (() => {
        const activeVersions = versions.filter(v => {
          const st = String(v.status ?? '').toLowerCase();
          return st === 'in_progress' || st === 'dev_ready' || st === 'ready' || (isInternalPreview && st === 'planning');
        });
        const primaryVersions = (activeVersions.length > 0 ? activeVersions : versions).slice(0, 3);
        const primaryIdSet = new Set(primaryVersions.map(v => v.id));
        const extraVersions = versions.filter(v => !primaryIdSet.has(v.id));
        const hasHiddenVersionFilter = filters.version !== 'all' && !primaryIdSet.has(filters.version);
        return (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="按上线版本筛选">
              <button
                type="button"
                role="tab"
                aria-selected={filters.version === 'all'}
                onClick={() => onFiltersChange({ version: 'all' })}
                className={pillCls(filters.version === 'all')}
              >
                全部
              </button>
              {primaryVersions.map(v => (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  aria-selected={filters.version === v.id}
                  title={`${v.code} · ${v.title}`}
                  onClick={() => onFiltersChange({ version: filters.version === v.id ? 'all' : v.id })}
                  className={pillCls(filters.version === v.id)}
                >
                  {v.code}
                </button>
              ))}
              {extraVersions.length > 0 && (
                <button
                  type="button"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen(v => !v)}
                  className={`inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    moreOpen || hasHiddenVersionFilter
                      ? 'bg-[#314050] text-[#f5aa5c] ring-1 ring-inset ring-[#f5aa5c]/40'
                      : 'bg-[#1e2834] text-[#94a3b8] hover:bg-[#2a3746] hover:text-white'
                  }`}
                >
                  <span>更多</span>
                  {hasHiddenVersionFilter && !moreOpen && (
                    <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-[#f5aa5c]" />
                  )}
                  {moreOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              )}
              {hasActiveFilter && !moreOpen && (
                <button
                  type="button"
                  onClick={() =>
                    onFiltersChange({
                      version: 'all',
                      status: 'all',
                      priority: 'all',
                      endpointId: 'all',
                      search: '',
                    })
                  }
                  title="重置筛选"
                  className="rounded-md bg-[#1e2834] px-1.5 py-1 text-[11px] text-[#94a3b8] transition hover:bg-[#314050] hover:text-white"
                >
                  重置
                </button>
              )}
            </div>

            {moreOpen && extraVersions.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-[#1b242f] p-2">
                <div className="flex flex-wrap gap-1">
                  {extraVersions.map(v => (
                    <button
                      key={v.id}
                      type="button"
                      title={`${v.code} · ${v.title}`}
                      onClick={() => onFiltersChange({ version: filters.version === v.id ? 'all' : v.id })}
                      className={pillCls(filters.version === v.id)}
                    >
                      {v.code}
                    </button>
                  ))}
                </div>
                {hasActiveFilter && (
                  <div className="flex justify-end border-t border-white/[0.06] pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onFiltersChange({
                          version: 'all',
                          status: 'all',
                          priority: 'all',
                          endpointId: 'all',
                          search: '',
                        })
                      }
                      className="rounded-md bg-[#24303d] px-2 py-1 text-[11px] text-[#cbd5e1] transition hover:bg-[#364758] hover:text-white"
                    >
                      重置
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Pages mode */}
      {viewMode === 'pages' && (endpoints.length > 1 || hasActiveFilter) && (
        <div className="flex flex-wrap gap-1.5">
          {endpoints.length > 1 && (
            <div className="flex w-full flex-wrap gap-1" role="tablist" aria-label="按产品端筛选">
              {endpoints.map(ep => {
                const active = activeEndpointId === ep.id;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onFiltersChange({ endpointId: ep.id })}
                    className={pillCls(active)}
                  >
                    {ep.name}
                  </button>
                );
              })}
            </div>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() =>
                onFiltersChange({
                  version: 'all',
                  status: 'all',
                  priority: 'all',
                  endpointId: 'all',
                  search: '',
                })
              }
              title="重置筛选"
              className="rounded-md bg-[#1e2834] px-2 py-1 text-[11px] text-[#94a3b8] hover:bg-[#314050] hover:text-white"
            >
              重置
            </button>
          )}
        </div>
      )}
    </div>
  );
}
