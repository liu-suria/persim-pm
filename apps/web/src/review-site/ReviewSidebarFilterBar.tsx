import { Search, X } from 'lucide-react';
import type { SidebarFilters } from './page-directory';
import type { ReviewEndpoint, ReviewVersion, ViewMode } from './types';

/** The review sidebar's search box and filters (version, status, priority, endpoint) for the current view. */
export function ReviewSidebarFilterBar({
  viewMode, filters, onFiltersChange, versions, endpoints, filterStatuses, priorities, isGuest, hideStatus, canChangeStatus,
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
  canChangeStatus: boolean;
}) {
  const hasActiveFilter =
    filters.version !== 'all' ||
    filters.status !== 'all' ||
    filters.priority !== 'all' ||
    filters.endpointId !== 'all' ||
    filters.search.trim() !== '';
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
          <button aria-label="清空搜索" title="清空搜索"
            type="button"
            onClick={() => onFiltersChange({ search: '' })}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {(!isGuest || (viewMode === 'version' && versions.length > 1) || hasActiveFilter) && (
        <div className="flex flex-wrap gap-1.5">
          {viewMode === 'version' && (!isGuest || versions.length > 1) && (
            <select
              aria-label="按上线版本筛选"
              value={filters.version}
              onChange={e => onFiltersChange({ version: e.target.value })}
              className="flex-1 rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
            >
              <option value="all">全部上线版本 ({versions.length})</option>
              {versions.map(v => (
                <option key={v.id} value={v.id}>
                  {v.code} · {v.title}
                </option>
              ))}
            </select>
          )}

          {!hideStatus && viewMode === 'requirements' && (
            <select
              aria-label="按状态筛选"
              value={filters.status}
              onChange={e => onFiltersChange({ status: e.target.value })}
              className="flex-1 rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
            >
              <option value="all">全部状态</option>
              {filterStatuses.map(st => (
                <option key={st.key} value={st.key}>
                  {st.label}
                </option>
              ))}
            </select>
          )}

          {!isGuest && viewMode === 'requirements' && (
            <select
              aria-label="按优先级筛选"
              value={filters.priority}
              onChange={e => onFiltersChange({ priority: e.target.value })}
              className="w-[82px] rounded border border-[#657480] bg-[#34424e] px-1.5 py-1 text-[11px] text-[#e2e8ee] outline-none focus:border-[#f5aa5c]"
            >
              <option value="all">优先级</option>
              {(priorities?.filter(p => p.enabled !== false) ?? [
                { key: 'p0', label: 'P0' },
                { key: 'p1', label: 'P1' },
                { key: 'p2', label: 'P2' },
              ]).map(p => (
                <option key={p.key} value={p.key.toLowerCase()}>
                  {p.label}
                </option>
              ))}
            </select>
          )}

          {viewMode === 'pages' && (
            <div className="flex w-full flex-wrap gap-1" role="tablist" aria-label="按产品端筛选">
              <button
                type="button"
                role="tab"
                aria-selected={filters.endpointId === 'all'}
                onClick={() => onFiltersChange({ endpointId: 'all' })}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  filters.endpointId === 'all'
                    ? 'bg-[#f5aa5c] text-[#141b22] font-semibold'
                    : 'bg-[#24303d] text-[#cbd5e1] hover:bg-[#314050] hover:text-white'
                }`}
              >
                全部
              </button>
              {endpoints.map(ep => {
                const active = filters.endpointId === ep.id;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onFiltersChange({ endpointId: ep.id })}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'bg-[#f5aa5c] text-[#141b22] font-semibold'
                        : 'bg-[#24303d] text-[#cbd5e1] hover:bg-[#314050] hover:text-white'
                    }`}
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
              className="rounded border border-[#657480] bg-[#34424e] px-2 py-1 text-[11px] text-[#cbd5e1] hover:bg-[#475569]"
            >
              重置
            </button>
          )}
        </div>
      )}

      {canChangeStatus && (
        <div className="text-[10px] text-[#8fa3b4]"><span className="[@media(any-pointer:coarse)]:hidden">右键可修改版本、需求或页面状态</span><span className="hidden [@media(any-pointer:coarse)]:inline">点「改状态」选择新状态</span></div>
      )}
    </div>
  );
}
