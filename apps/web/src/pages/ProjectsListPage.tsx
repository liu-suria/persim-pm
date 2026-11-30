import { brandBadgeStyle } from '../lib/brand';
import { confirmMessage } from '../components/ui/feedback';
import { usePagedList } from '../components/ui/usePagedList';
import { ReadError } from '../components/ui/ReadError';
import { CountBadge, PageContainer, PageHeader } from '../components/ui/PageLayout';
import { FolderOpen, LayoutGrid, List } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  Clock,
  ExternalLink,
  FolderPlus,
  Globe,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { api, type TrashedProjectSummary } from '../lib/api';
import { useConfigAccess } from '../components/workbench-access';
import { Button } from '../components/ui/Button';
import { SegmentedToggle } from '../components/ui/SegmentedToggle';

type ProjectsViewMode = 'table' | 'cards';
type ProjectsSortBy = 'recent' | 'requirements' | 'workOrders' | 'name';

const VIEW_STORAGE_KEY = 'suria.projectsList.view';

function readStoredViewMode(): ProjectsViewMode {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'cards' ? 'cards' : 'table';
  } catch {
    return 'table';
  }
}

interface ProjectsListPageProps {
  loading: boolean;
  projects: ProjectSummary[];
  onOpenProject: (projectId: string) => void;
  onOpenNewProject?: () => void;
  onProjectUpdated?: (project: ProjectSummary) => void;
  onProjectRestored?: (project: ProjectSummary) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

function formatDeletedTime(iso?: string | null): string {
  if (!iso) return '刚刚移入回收站';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ProjectsListPage({
  loading,
  projects,
  onOpenProject,
  onOpenNewProject,
  onProjectUpdated,
  onProjectRestored,
  onNotify,
}: ProjectsListPageProps) {
  const { config: mayManage } = useConfigAccess();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived' | 'trash'>('all');
  const [viewMode, setViewMode] = useState<ProjectsViewMode>(readStoredViewMode);
  const [sortBy, setSortBy] = useState<ProjectsSortBy>('recent');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [trashedProjects, setTrashedProjects] = useState<TrashedProjectSummary[]>([]);
  const [trashError, setTrashError] = useState('');
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [confirmPurgeProject, setConfirmPurgeProject] = useState<TrashedProjectSummary | null>(null);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');

  const changeViewMode = (next: ProjectsViewMode) => {
    setViewMode(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const loadTrash = useCallback(async () => {
    setLoadingTrash(true);
    try {
      const list = await api.listTrashedProjects();
      setTrashError('');
      setTrashedProjects(list);
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : '回收站读取失败');
    } finally {
      setLoadingTrash(false);
    }
  }, []);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  const handleSelectFilter = (next: 'all' | 'active' | 'archived' | 'trash') => {
    setStatusFilter(next);
    if (next === 'trash') {
      void loadTrash();
    }
  };

  const handleToggleArchive = async (p: ProjectSummary) => {
    const nextStatus = p.status === 'archived' ? 'active' : 'archived';
    if (nextStatus === 'archived' && !(await confirmMessage(`归档项目「${p.name}」？项目将移出进行中列表，可在已归档项目中恢复。`, { confirmLabel: '归档项目', danger: true }))) return;
    setTogglingId(p.id);
    try {
      await api.setProjectArchived(p.id, nextStatus === 'archived');
      const updated = {...p,status:nextStatus} as typeof p;
      onProjectUpdated?.(updated);
      onNotify?.(
        nextStatus === 'archived' ? `已归档项目「${p.name}」` : `已恢复项目「${p.name}」`,
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '更新项目状态失败', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleRestoreProject = async (p: TrashedProjectSummary) => {
    setRestoringId(p.id);
    try {
      const restored = await api.restoreProject(p.id);
      setTrashedProjects((prev) => prev.filter((item) => item.id !== p.id));
      onProjectRestored?.(restored);
      onNotify?.(`已从回收站恢复项目「${p.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '恢复项目失败', 'error');
    } finally {
      setRestoringId(null);
    }
  };

  const handleConfirmPurge = async () => {
    if (!confirmPurgeProject) return;
    const target = confirmPurgeProject;
    setPurgingId(target.id);
    try {
      await api.purgeProject(target.id);
      setTrashedProjects((prev) => prev.filter((item) => item.id !== target.id));
      setConfirmPurgeProject(null);
      onNotify?.(`已彻底删除项目「${target.name}」`, 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '彻底删除失败', 'error');
    } finally {
      setPurgingId(null);
    }
  };

  const filtered = useMemo(() => {
    if (statusFilter === 'trash') return [];
    const q = query.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.company.toLowerCase().includes(q) ||
        p.summary.toLowerCase().includes(q) ||
        (p.publicDomain || '').toLowerCase().includes(q)
      );
    });
    return list.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN');
      if (sortBy === 'requirements') return (b.requirementCount ?? 0) - (a.requirementCount ?? 0);
      if (sortBy === 'workOrders') {
        return (b.openWorkOrderCount ?? 0) + (b.openIssueCount ?? 0) - ((a.openWorkOrderCount ?? 0) + (a.openIssueCount ?? 0));
      }
      return (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0);
    });
  }, [projects, query, statusFilter, sortBy]);

  const filteredTrash = useMemo(() => {
    if (statusFilter !== 'trash') return [];
    const q = query.trim().toLowerCase();
    return trashedProjects.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.company || '').toLowerCase().includes(q) ||
        (p.summary || '').toLowerCase().includes(q)
      );
    });
  }, [trashedProjects, query, statusFilter]);

  const emptyProjects = loading && projects.length === 0 ? (
    <span role="status">正在加载项目…</span>
  ) : query.trim() || statusFilter !== 'all' ? (
    <>没有符合条件的项目。<Button onClick={() => { setQuery(''); setStatusFilter('all'); }}>清空筛选</Button></>
  ) : (
    '暂无项目。'
  );
  const filterKey = JSON.stringify([query, statusFilter, sortBy]);
  const page = usePagedList(filtered, filterKey);
  const trashPage = usePagedList(filteredTrash, filterKey);
  return (
    <PageContainer>
      <PageHeader
        icon={FolderOpen}
        title="全部项目"
        badge={<CountBadge>{projects.length}</CountBadge>}
        description={`每个项目都是独立的产品工作区${trashedProjects.length > 0 ? ` · 回收站 ${trashedProjects.length} 个` : ''}`}
        actions={onOpenNewProject &&
          <Button variant="primary" icon={FolderPlus} onClick={onOpenNewProject}>
            <span>新建项目</span>
          </Button>
        }
      />

      {/* Filter Bar + Sort + Table/Card Toggle */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={statusFilter === 'trash' ? '搜索回收站中的项目...' : '搜索项目名称、公司、简介或域名...'}
            className="w-full rounded-xl border border-line bg-white pl-9 pr-3 py-2 text-xs focus:border-brand focus:outline-none"
          />
        </div>
        <div className="flex items-center rounded-xl border border-line bg-white p-0.5">
          {(
            [
              { value: 'all', label: '全部' },
              { value: 'active', label: '进行中' },
              { value: 'archived', label: '已归档' },
              { value: 'trash', label: `回收站 (${trashedProjects.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => handleSelectFilter(tab.value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition inline-flex items-center gap-1 ${
                statusFilter === tab.value
                  ? tab.value === 'trash'
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-brand-soft text-brand-ink'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              {tab.value === 'trash' && <Trash2 className="w-3 h-3" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {statusFilter !== 'trash' && (
          <>
            <select
              aria-label="项目排序"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ProjectsSortBy)}
              className="rounded-xl border border-line bg-white px-2.5 py-2 text-xs text-stone-700 focus:border-brand focus:outline-none"
            >
              <option value="recent">排序：最近活跃</option>
              <option value="workOrders">排序：待处理最多</option>
              <option value="requirements">排序：需求数最多</option>
              <option value="name">排序：按名称</option>
            </select>
            <SegmentedToggle<ProjectsViewMode>
              ariaLabel="切换表格或卡片视图"
              value={viewMode}
              onChange={changeViewMode}
              options={[
                { id: 'table', label: '表格', icon: List },
                { id: 'cards', label: '卡片', icon: LayoutGrid },
              ]}
            />
          </>
        )}
      </div>

      {/* Recycle Bin View */}
      {statusFilter === 'trash' ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-800">
            <Trash2 className="w-3.5 h-3.5 shrink-0 text-amber-600" />
            <span>回收站中的项目已停止对外评审访问。{mayManage && '可以恢复项目，或彻底删除以释放数据。'}</span>
          </div>

          {trashError && <ReadError message={trashError} retry={loadTrash} />}
          {loadingTrash ? (
            <div className="rounded-2xl border border-stone-200 bg-white py-12 flex items-center justify-center gap-2 text-xs text-stone-400">
              <Loader2 className="w-4 h-4 animate-spin text-brand" />
              <span>正在加载回收站...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {trashPage.items.map((p) => {
                const isRestoring = restoringId === p.id;
                const isPurging = purgingId === p.id;
                const busy = isRestoring || isPurging;
                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border border-stone-200 bg-white p-5 space-y-3.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center text-sm font-bold opacity-75"
                          style={brandBadgeStyle(p.brandColor || '#78716C')}
                        >
                          {[...p.name][0]?.toUpperCase() || '项'}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <div className="text-sm font-semibold text-stone-800 truncate">{p.name}</div>
                            <span className="shrink-0 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                              已删除
                            </span>
                          </div>
                          <div className="text-xs text-stone-500 truncate">{p.company || '独立项目'}</div>
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-stone-500 line-clamp-2 min-h-[32px]">
                      {p.summary || '暂无简介'}
                    </p>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 pt-2 border-t border-slate-100">
                      <span className="inline-flex items-center gap-1 text-stone-400">
                        <Clock className="w-3 h-3" />
                        删除于 {formatDeletedTime(p.deletedAt ?? p.updatedAt)}
                      </span>
                      <span>
                        {p.requirementCount ?? 0} 需求 · {p.pageCount ?? 0} 原型
                      </span>
                    </div>

                    {mayManage && <div className="flex items-center justify-end gap-2 pt-1">
                      <Button
                        variant="success"
                        icon={RotateCcw}
                        loading={isRestoring}
                        disabled={busy}
                        onClick={() => void handleRestoreProject(p)}
                      >
                        <span>恢复项目</span>
                      </Button>
                      <Button
                        variant="dangerSolid"
                        icon={Trash2}
                        loading={isPurging}
                        disabled={busy}
                        onClick={() => {
                          setPurgeConfirmText('');
                          setConfirmPurgeProject(p);
                        }}
                      >
                        <span>彻底删除</span>
                      </Button>
                    </div>}
                  </div>
                );
              })}

              {!trashError && filteredTrash.length === 0 && (
                <div className="col-span-full rounded-2xl border border-dashed border-stone-200 bg-white py-12 text-center text-xs text-stone-400">
                  {trashedProjects.length === 0 ? '回收站空空如也' : '没有匹配的已删除项目'}
                </div>
              )}
            </div>
          )}
        </div>
      ) : viewMode === 'table' ? (
        /* Plan A: High-Density Table View */
        <div className="rounded-2xl border border-line bg-white overflow-hidden">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-stone-500">{emptyProjects}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line bg-canvas/80 text-[11px] font-semibold text-stone-500">
                    <th className="py-2.5 px-4">项目空间</th>
                    <th className="py-2.5 px-3">评审站域名</th>
                    <th className="py-2.5 px-3">需求 / 原型</th>
                    <th className="py-2.5 px-3">工单 / 联调</th>
                    <th className="py-2.5 px-3">状态</th>
                    <th className="py-2.5 px-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60 text-xs">
                  {page.items.map((p) => {
                    const domainHref = p.publicDomain
                      ? /^https?:\/\//i.test(p.publicDomain.trim())
                        ? p.publicDomain.trim()
                        : `https://${p.publicDomain.trim()}`
                      : null;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => onOpenProject(p.id)}
                        className="group cursor-pointer hover:bg-canvas/60 transition"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 min-w-[200px]">
                            <span
                              className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center text-xs font-bold shadow-2xs"
                              style={brandBadgeStyle(p.brandColor || '#D95D39')}
                            >
                              {[...p.name][0]?.toUpperCase() || '项'}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-stone-900 group-hover:text-brand-ink transition truncate">
                                {p.name}
                              </div>
                              <div className="text-[11px] text-stone-500 truncate max-w-[260px]">
                                {p.company || '独立项目'}
                                {p.summary ? ` · ${p.summary}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {domainHref && p.publicDomain ? (
                            <a
                              href={domainHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 transition"
                            >
                              <Globe className="w-3 h-3" />
                              <span className="truncate max-w-[160px]">{p.publicDomain}</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ) : (
                            <span className="text-[11px] text-stone-400">未绑定</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap tabular-nums text-stone-600">
                          <strong className="text-stone-900">{p.requirementCount}</strong> 需求 ·{' '}
                          <strong className="text-stone-900">{p.pageCount}</strong> 页
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {p.openWorkOrderCount > 0 && (
                              <span className="rounded-full bg-brand-soft border border-brand-border px-2 py-0.5 text-[10.5px] font-semibold text-brand-ink tabular-nums">
                                {p.openWorkOrderCount} 工单
                              </span>
                            )}
                            {p.openIssueCount > 0 && (
                              <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 tabular-nums">
                                {p.openIssueCount} 联调
                              </span>
                            )}
                            {p.openWorkOrderCount === 0 && p.openIssueCount === 0 && (
                              <span className="text-[11px] text-stone-400">—</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                              p.status === 'archived'
                                ? 'bg-stone-100 text-stone-500'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {p.status === 'archived' ? '已归档' : '进行中'}
                          </span>
                        </td>
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5 relative">
                            <Button size="xs" onClick={() => onOpenProject(p.id)}>
                              <span>打开项目</span>
                              <ArrowRight className="w-3 h-3" />
                            </Button>
                            {mayManage && <div className="relative">
                              <Button
                                size="xs"
                                icon={p.status === 'archived' ? ArchiveRestore : Archive}
                                iconOnly
                                title={p.status === 'archived' ? '恢复为进行中' : '归档项目'}
                                disabled={togglingId === p.id}
                                onClick={() => void handleToggleArchive(p)}
                              />
                            </div>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Plan A: Unified 3-Column Card View */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {page.items.map((p) => (
            <div
              key={p.id}
              onClick={() => onOpenProject(p.id)}
              className="group cursor-pointer rounded-2xl border border-line bg-white hover:border-brand-border hover:shadow-md hover:shadow-brand/5 transition p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center text-sm font-bold shadow-2xs"
                      style={brandBadgeStyle(p.brandColor || '#D95D39')}
                    >
                      {[...p.name][0]?.toUpperCase() || '项'}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button type="button" className="text-left text-sm font-semibold text-stone-900 group-hover:text-brand-ink transition truncate"
                          onClick={e => { e.stopPropagation(); onOpenProject(p.id); }}>{p.name}</button>
                        {p.status === 'archived' && (
                          <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500">
                            已归档
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-stone-500 truncate">{p.company || '独立项目'}</div>
                    </div>
                  </div>
                  {mayManage && <div
                    className="relative shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Button
                      size="xs"
                      icon={p.status === 'archived' ? ArchiveRestore : Archive}
                      iconOnly
                      title={p.status === 'archived' ? '恢复为进行中' : '归档项目'}
                      disabled={togglingId === p.id}
                      onClick={() => void handleToggleArchive(p)}
                    />
                  </div>}
                </div>

                <p className="text-xs text-stone-600 line-clamp-2 min-h-[32px] leading-relaxed">
                  {p.summary || '暂无简介'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-line/70 text-[11px] text-stone-500 tabular-nums">
                <span>
                  <strong className="text-stone-800">{p.requirementCount}</strong> 需求 ·{' '}
                  <strong className="text-stone-800">{p.pageCount}</strong> 原型
                  {p.openIssueCount > 0 ? ` · ${p.openIssueCount} 联调` : ''}
                </span>
                {p.publicDomain ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 truncate max-w-[140px]">
                    <Globe className="w-3 h-3 shrink-0" />
                    <span className="truncate">{p.publicDomain}</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-0.5 text-brand font-medium">
                    打开项目
                    <ArrowRight className="w-3 h-3" />
                  </span>
                )}
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-line bg-white py-12 text-center text-xs text-stone-400">
              {emptyProjects}
            </div>
          )}
        </div>
      )}

      {statusFilter === 'trash' ? trashPage.controls : page.controls}
      {/* Permanent Purge Confirmation Modal */}
      {confirmPurgeProject && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center px-4">
          <div
            className="absolute inset-0 bg-stone-900/45"
            onClick={() => !purgingId && setConfirmPurgeProject(null)}
          />
          <div className="relative w-full max-w-md rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </span>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-stone-900">确认彻底删除项目？</h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  即将永久销毁项目 <strong className="text-stone-900">「{confirmPurgeProject.name}」</strong>{' '}
                  及其关联的所有需求 PRD、原型页面、里程碑、协作工单与评审记录。此操作不可撤销。
                </p>
              </div>
            </div>
            {/* v2.14.1: the irreversible step asks for the name (moving to the trash no longer does). */}
            <input
              type="text"
              value={purgeConfirmText}
              onChange={(e) => setPurgeConfirmText(e.target.value)}
              placeholder={`输入「${confirmPurgeProject.name}」确认彻底删除`}
              className="w-full rounded-xl border border-rose-200 bg-rose-50/30 px-3 py-2 text-xs text-stone-900 focus:border-rose-500 focus:bg-white focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button disabled={Boolean(purgingId)} onClick={() => setConfirmPurgeProject(null)}>
                取消
              </Button>
              <Button
                variant="dangerSolid"
                loading={Boolean(purgingId)}
                disabled={Boolean(purgingId) || purgeConfirmText.trim() !== confirmPurgeProject.name}
                onClick={() => void handleConfirmPurge()}
              >
                <span>确认彻底删除</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
