import { getPrdScoreMeta } from '../../lib/prd-score';
import { usePagedList } from '../../components/ui/usePagedList';
import { useProjectReadonly } from '../../components/workbench-access';
import type { CSSProperties, ReactNode } from 'react';
import type { EndpointItem, RequirementItem, RequirementStatus, StatusItemConfig } from '@persim/shared';
import { FileInput, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}-${md}`;
}

export const ALL_STATUS_FILTERS: Array<{ value: 'all' | RequirementStatus; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'draft', label: '待梳理' },
  { value: 'organizing', label: '梳理中' },
  { value: 'designing', label: '设计中' },
  { value: 'ready', label: '可开发' },
  { value: 'in_progress', label: '开发中' },
  { value: 'done', label: '已完成' },
];

export interface RequirementListPaneProps {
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
  resolveReqStatus: (status: string) => { label: string; cls: string; style?: CSSProperties };
}

/** Left pane of the requirements workspace: create, search, filters and the requirement list. */
export function RequirementListPane({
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
  resolveReqStatus,
}: RequirementListPaneProps) {
  const readonly = useProjectReadonly();
  const page = usePagedList(filteredRequirements, JSON.stringify([searchQuery, statusFilter, endpointFilter]));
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

      {/* Compact 2-Col Filter Dropdowns (zero horizontal clipping) */}
      <div className={`grid gap-1.5 text-[11px] ${endpoints.length > 0 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {endpoints.length > 0 && (
          <select
            aria-label="按产品端筛选"
            value={endpointFilter}
            onChange={(e) => setEndpointFilter(e.target.value)}
            className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 text-stone-700 focus:border-brand focus:outline-none"
          >
            <option value="all">全部产品端</option>
            {endpoints.map((ep) => (
              <option key={ep.id} value={ep.id}>
                {ep.name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="按状态筛选"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | RequirementStatus)}
          className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 text-stone-700 focus:border-brand focus:outline-none"
        >
          {(customReqStatuses && customReqStatuses.filter((s) => s.enabled !== false).length > 0
            ? [
                { value: 'all' as const, label: '全部状态' },
                ...customReqStatuses
                  .filter((s) => s.enabled !== false)
                  .map((s) => ({ value: s.key as RequirementStatus, label: s.shortLabel || s.label })),
              ]
            : ALL_STATUS_FILTERS
          ).map((st) => (
            <option key={st.value} value={st.value}>
              {st.label}
            </option>
          ))}
        </select>
      </div>
    </div>

    {/* Requirement List */}
    <div className={isMobile ? 'space-y-2' : 'flex-1 overflow-y-auto py-1'}>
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
        page.items.map((req) => {
          const active = !isMobile && req.id === selectedReqId;
          const statusInfo = resolveReqStatus(req.reviewStatus || req.status);
          const p = String(req.priority ?? '').trim().toLowerCase();
          const pTextCls =
            p === 'p0' ? 'text-rose-600' : p === 'p1' ? 'text-amber-700' : 'text-stone-400';
          return (
            <button
              key={req.id}
              type="button"
              aria-current={active ? 'true' : undefined}
              onClick={() => onSelectRequirement(req.id)}
              title={
                req.confirmedAt
                  ? `最后定稿：${formatShortTime(req.confirmedAt)}`
                  : req.updatedAt
                    ? `最近更新：${formatShortTime(req.updatedAt)}`
                    : req.title
              }
              className={`block text-left transition ${
                active
                  ? 'mx-1.5 my-1 w-[calc(100%-12px)] rounded-xl border border-brand/70 bg-brand-soft/55 px-2.5 py-2.5 shadow-2xs'
                  : 'w-full border-b border-stone-100 px-3 py-2.5 hover:bg-stone-50'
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
                <span
                  style={statusInfo.style}
                  className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full shrink-0 ${statusInfo.cls}`}
                >
                  {statusInfo.label}
                </span>
              </div>

              <div
                className={`mt-1.5 text-[12.5px] leading-snug whitespace-normal break-words ${
                  active ? 'font-bold text-stone-900' : 'font-medium text-stone-800'
                }`}
              >
                {req.title}
              </div>

              <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-stone-400">
                <span>{req.pageCount ?? 0} 个原型页</span>
                {req.prdScore != null ? (
                  <span
                    className={`font-mono font-medium ${
                      getPrdScoreMeta(req.prdScore).text
                    }`}
                  >
                    {req.prdScore}分 · {getPrdScoreMeta(req.prdScore).label}
                  </span>
                ) : (
                  <span>待质检</span>
                )}
              </div>
            </button>
          );
        })
      )}
      {!loadingList && !listError && page.controls}
    </div>
  </div>
  );
}
