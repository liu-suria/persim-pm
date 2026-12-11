import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  ExternalLink,
  Eye,
  FolderGit2,
  ImageOff,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { errorText, type ProjectSummary } from '@persim/shared';
import {
  api,
  type CuratedDesignSkill,
  type DesignReferenceCategory,
  type DesignReferenceItem,
  type DesignReferenceSource,
} from '../../lib/api';
import { formatTimestamp } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { confirmMessage } from '../../components/ui/feedback';
import {
  AddReferenceSourceModal,
  CreateCustomReferenceModal,
  DesignReferenceDetailModal,
  ScanImportSkillModal,
} from './DesignReferenceModals';

const PAGE_LIMIT = 24;

interface DesignReferencesTabProps {
  projects?: ProjectSummary[];
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onSkillImported?: () => void;
}

function ReferencePoster({ posterUrl, title }: { posterUrl: string; title: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [posterUrl]);

  if (!posterUrl || failed) {
    return (
      <div className="aspect-video w-full bg-wash border-b border-line-soft flex flex-col items-center justify-center gap-1.5 text-ink-muted">
        <ImageOff className="w-5 h-5 opacity-60" />
        <span className="text-[11px]">暂无预览图</span>
      </div>
    );
  }

  return (
    <div className="aspect-video w-full bg-wash border-b border-line-soft overflow-hidden">
      <img
        src={posterUrl}
        alt={title}
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover transition duration-300 group-hover:scale-[1.02]"
      />
    </div>
  );
}

export function DesignReferencesTab({
  projects = [],
  onNotify,
  onSkillImported,
}: DesignReferencesTabProps) {
  const [subView, setSubView] = useState<'cases' | 'skills'>('cases');

  // Sources
  const [sources, setSources] = useState<DesignReferenceSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(true);
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [syncingSourceId, setSyncingSourceId] = useState<string | null>(null);

  // Cases state
  const [items, setItems] = useState<DesignReferenceItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [categories, setCategories] = useState<DesignReferenceCategory[]>([]);
  const [loadingItems, setLoadingItems] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [pinningId, setPinningId] = useState<string | null>(null);

  // Curated skills state
  const [skills, setSkills] = useState<CuratedDesignSkill[]>([]);
  const [skillCategories, setSkillCategories] = useState<DesignReferenceCategory[]>([]);
  const [totalSkills, setTotalSkills] = useState(0);
  const [loadingSkills, setLoadingSkills] = useState(false);
  const [skillSearchInput, setSkillSearchInput] = useState('');
  const [debouncedSkillQuery, setDebouncedSkillQuery] = useState('');
  const [selectedSkillCategory, setSelectedSkillCategory] = useState('');

  // Modals
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [createRefOpen, setCreateRefOpen] = useState(false);
  const [importSkill, setImportSkill] = useState<CuratedDesignSkill | null>(null);

  const itemsSeqRef = useRef(0);
  const skillsSeqRef = useRef(0);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status !== 'archived'),
    [projects]
  );

  const selectedProjectName = useMemo(
    () => projects.find((p) => p.id === selectedProjectId)?.name,
    [projects, selectedProjectId]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setOffset(0);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSkillQuery(skillSearchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [skillSearchInput]);

  const loadSources = useCallback(async () => {
    setLoadingSources(true);
    try {
      const list = await api.listDesignReferenceSources();
      setSources(list);
    } catch (err) {
      onNotify?.(errorText(err, '加载设计参考源失败'), 'error');
    } finally {
      setLoadingSources(false);
    }
  }, [onNotify]);

  const loadItems = useCallback(async () => {
    const seq = ++itemsSeqRef.current;
    setLoadingItems(true);
    try {
      const res = await api.listDesignReferences({
        q: debouncedQuery || undefined,
        category: selectedCategory || undefined,
        sourceId: selectedSourceId || undefined,
        projectId: selectedProjectId || undefined,
        pinnedOnly: Boolean(selectedProjectId && pinnedOnly),
        limit: PAGE_LIMIT,
        offset,
      });
      if (seq !== itemsSeqRef.current) return;
      setItems(res.items);
      setTotalItems(res.total);
      setCategories(res.categories);
    } catch (err) {
      if (seq !== itemsSeqRef.current) return;
      onNotify?.(errorText(err, '加载设计案例库失败'), 'error');
    } finally {
      if (seq === itemsSeqRef.current) setLoadingItems(false);
    }
  }, [debouncedQuery, selectedCategory, selectedSourceId, selectedProjectId, pinnedOnly, offset, onNotify]);

  const loadSkills = useCallback(async () => {
    const seq = ++skillsSeqRef.current;
    setLoadingSkills(true);
    try {
      const res = await api.listCuratedDesignSkills({
        q: debouncedSkillQuery || undefined,
        category: selectedSkillCategory || undefined,
        sourceId: selectedSourceId || undefined,
      });
      if (seq !== skillsSeqRef.current) return;
      setSkills(res.items);
      setTotalSkills(res.total);
      setSkillCategories(res.categories);
    } catch (err) {
      if (seq !== skillsSeqRef.current) return;
      onNotify?.(errorText(err, '加载精选外部 Skill 失败'), 'error');
    } finally {
      if (seq === skillsSeqRef.current) setLoadingSkills(false);
    }
  }, [debouncedSkillQuery, selectedSkillCategory, selectedSourceId, onNotify]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  useEffect(() => {
    if (subView === 'cases') void loadItems();
  }, [subView, loadItems]);

  useEffect(() => {
    if (subView === 'skills') void loadSkills();
  }, [subView, loadSkills]);

  const handleSyncSource = async (source: DesignReferenceSource) => {
    if (syncingSourceId) return;
    setSyncingSourceId(source.id);
    try {
      const res = await api.syncDesignReferenceSource(source.id);
      setSources((prev) => prev.map((s) => (s.id === source.id ? res.source : s)));
      onNotify?.(
        `参考源「${source.name}」同步完成：${res.syncedItems} 条案例、${res.syncedSkills} 个 Skill`,
        'success'
      );
      if (subView === 'cases') void loadItems();
      else void loadSkills();
    } catch (err) {
      onNotify?.(errorText(err, `同步参考源「${source.name}」失败`), 'error');
      void loadSources();
    } finally {
      setSyncingSourceId(null);
    }
  };

  const handleDeleteSource = async (source: DesignReferenceSource) => {
    if (!(await confirmMessage(`确定移除参考源「${source.name}」及其索引数据吗？`))) return;
    try {
      await api.deleteDesignReferenceSource(source.id);
      setSources((prev) => prev.filter((s) => s.id !== source.id));
      if (selectedSourceId === source.id) setSelectedSourceId('');
      onNotify?.(`已移除参考源「${source.name}」`, 'success');
      if (subView === 'cases') void loadItems();
      else void loadSkills();
    } catch (err) {
      onNotify?.(errorText(err, '移除参考源失败'), 'error');
    }
  };

  const handleTogglePin = async (item: DesignReferenceItem) => {
    if (!selectedProjectId || pinningId) return;
    const nextPinned = !item.pinned;
    setPinningId(item.id);
    try {
      const res = await api.pinProjectDesignReference(selectedProjectId, item.id, { pinned: nextPinned });
      setItems((prev) => {
        if (pinnedOnly && !res.pinned) return prev.filter((it) => it.id !== item.id);
        return prev.map((it) => (it.id === item.id ? { ...it, pinned: res.pinned } : it));
      });
      if (pinnedOnly && !res.pinned) {
        setTotalItems((prev) => Math.max(0, prev - 1));
      }
      onNotify?.(
        res.pinned
          ? `已将「${item.title}」推荐给项目「${selectedProjectName || selectedProjectId}」`
          : `已取消「${item.title}」的项目推荐`,
        'success'
      );
    } catch (err) {
      onNotify?.(errorText(err, '更新推荐状态失败'), 'error');
    } finally {
      setPinningId(null);
    }
  };

  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_LIMIT));

  return (
    <div className="space-y-4">
      {/* Source Toolbar */}
      <div className="rounded-2xl border border-line bg-white p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-brand shrink-0" />
            <div>
              <div className="text-xs font-bold text-ink">设计参考源与索引</div>
              <p className="text-[11px] text-ink-muted">
                聚合外部开源设计案例与精选 Agent Skill，供团队查阅与项目级推荐。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" icon={Plus} onClick={() => setAddSourceOpen(true)}>
              接入新参考源
            </Button>
            <Button size="xs" variant="soft" icon={BookmarkPlus} onClick={() => setCreateRefOpen(true)}>
              手动收藏
            </Button>
          </div>
        </div>

        {loadingSources ? (
          <div className="flex items-center gap-2 text-xs text-ink-muted py-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
            正在加载已接入参考源...
          </div>
        ) : sources.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-wash px-3.5 py-2.5 text-xs text-ink-muted">
            尚未配置外部参考源，点击上方「接入新参考源」或直接「手动收藏」设计笔记。
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {sources.map((src) => {
              const isSelected = selectedSourceId === src.id;
              const isSyncing = syncingSourceId === src.id;
              return (
                <div
                  key={src.id}
                  className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                    isSelected
                      ? 'border-brand-border bg-brand-soft'
                      : 'border-line-soft bg-wash'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSourceId((prev) => (prev === src.id ? '' : src.id));
                      setOffset(0);
                    }}
                    className="flex items-center gap-1.5 text-left cursor-pointer"
                    title="点击按此参考源筛选"
                  >
                    <FolderGit2 className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span className="font-semibold text-ink">{src.name}</span>
                  </button>
                  <span className="text-[11px] text-ink-secondary tabular-nums">
                    {src.itemCount} 案例 · {src.skillCount} Skill
                  </span>
                  <span className="text-[11px] text-ink-muted">
                    {src.lastSyncedAt ? `同步于 ${formatTimestamp(src.lastSyncedAt)}` : '尚未同步'}
                  </span>
                  {src.lastError && (
                    <span
                      title={src.lastError}
                      className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-medium text-rose-700"
                    >
                      <AlertCircle className="w-3 h-3" />
                      上次同步异常
                    </span>
                  )}
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={RefreshCw}
                    loading={isSyncing}
                    disabled={Boolean(syncingSourceId)}
                    onClick={() => void handleSyncSource(src)}
                  >
                    同步索引
                  </Button>
                  <Button
                    size="xs"
                    variant="danger"
                    icon={Trash2}
                    iconOnly
                    title={`移除参考源 ${src.name}`}
                    onClick={() => void handleDeleteSource(src)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sub-view Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="设计参考库子视图"
          className="inline-flex items-center rounded-xl border border-line bg-canvas p-1 text-xs self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'cases'}
            onClick={() => setSubView('cases')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
              subView === 'cases'
                ? 'bg-white text-ink shadow-2xs border border-line-soft'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-brand" />
            <span>设计案例库</span>
            <span className="rounded-full bg-subtle px-1.5 py-px text-[10.5px] text-ink-secondary tabular-nums">
              {totalItems}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'skills'}
            onClick={() => setSubView('skills')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
              subView === 'skills'
                ? 'bg-white text-ink shadow-2xs border border-line-soft'
                : 'text-ink-secondary hover:text-ink border border-transparent'
            }`}
          >
            <Download className="w-3.5 h-3.5 text-brand" />
            <span>精选外部 Skill</span>
            {totalSkills > 0 && (
              <span className="rounded-full bg-subtle px-1.5 py-px text-[10.5px] text-ink-secondary tabular-nums">
                {totalSkills}
              </span>
            )}
          </button>
        </div>

        {selectedSourceId && (
          <button
            type="button"
            onClick={() => {
              setSelectedSourceId('');
              setOffset(0);
            }}
            className="text-[11px] font-medium text-brand hover:underline self-start sm:self-center cursor-pointer"
          >
            清除参考源筛选
          </button>
        )}
      </div>

      {/* View A: Design Cases Library */}
      {subView === 'cases' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="搜索设计案例标题、摘要、标签或作者..."
                className="w-full rounded-xl border border-line-control bg-white pl-9 pr-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </div>

            {activeProjects.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 text-ink-secondary whitespace-nowrap">
                  <span>关联项目</span>
                  <select
                    value={selectedProjectId}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSelectedProjectId(next);
                      if (!next) setPinnedOnly(false);
                      setOffset(0);
                    }}
                    className="rounded-lg border border-line-control bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="">不限项目</option>
                    {activeProjects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                </label>

                {selectedProjectId && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedOnly((prev) => !prev);
                      setOffset(0);
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      pinnedOnly
                        ? 'border-brand-border bg-brand-soft text-brand-ink'
                        : 'border-line-control bg-white text-ink-secondary hover:bg-canvas'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                    仅看该项目推荐
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('');
                setOffset(0);
              }}
              className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                selectedCategory === ''
                  ? 'border-ink bg-ink text-white'
                  : 'border-line-control bg-white text-ink-secondary hover:bg-canvas'
              }`}
            >
              全部
            </button>
            {categories.map((cat) => {
              const active = selectedCategory === cat.slug;
              return (
                <button
                  key={cat.slug}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(active ? '' : cat.slug);
                    setOffset(0);
                  }}
                  className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? 'border-ink bg-ink text-white'
                      : 'border-line-control bg-white text-ink-secondary hover:bg-canvas'
                  }`}
                >
                  {cat.label} ({cat.count})
                </button>
              );
            })}
          </div>

          {/* Grid */}
          {loadingItems ? (
            <div className="rounded-2xl border border-line bg-white p-12 text-center text-xs text-ink-muted">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在加载设计案例库...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center space-y-2">
              <Compass className="w-8 h-8 text-ink-muted opacity-50 mx-auto" />
              <div className="text-xs font-semibold text-ink">未找到匹配的设计案例</div>
              <p className="text-[11px] text-ink-muted">
                尝试切换搜索词或分类，或点击上方「同步索引」拉取最新参考案例。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {items.map((item) => {
                const tags = (item.tagsZh.length > 0 ? item.tagsZh : item.tags).slice(0, 4);
                return (
                  <article
                    key={item.id}
                    className="group rounded-2xl border border-line bg-white overflow-hidden flex flex-col transition hover:border-line-strong hover:shadow-sm"
                  >
                    <div
                      className="cursor-pointer"
                      onClick={() => setDetailItemId(item.id)}
                    >
                      <ReferencePoster posterUrl={item.posterUrl} title={item.title} />
                    </div>

                    <div className="p-4 flex-1 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="rounded-full bg-subtle px-2 py-0.5 text-[10.5px] font-semibold text-ink-secondary truncate">
                            {item.categoryZh || item.category || '未分类'}
                          </span>
                          {item.isCustom && (
                            <span className="rounded-full bg-brand-soft border border-brand-border px-2 py-0.5 text-[10px] font-semibold text-brand-ink shrink-0">
                              收藏
                            </span>
                          )}
                        </div>
                        {item.creator && (
                          <span className="text-[11px] text-ink-muted truncate max-w-[45%]">
                            {item.creator}
                          </span>
                        )}
                      </div>

                      <h4
                        onClick={() => setDetailItemId(item.id)}
                        className="text-xs font-bold text-ink leading-snug line-clamp-1 cursor-pointer hover:text-brand-ink transition"
                      >
                        {item.title}
                      </h4>

                      <p className="text-[11.5px] text-ink-secondary leading-relaxed line-clamp-2 flex-1">
                        {item.summary || '点击「查看拆解」阅读完整版式与交互分析。'}
                      </p>

                      {tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md bg-wash border border-line-soft px-1.5 py-0.5 text-[10px] text-ink-muted"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="pt-2 border-t border-line-soft flex items-center justify-between gap-2">
                        <Button
                          size="xs"
                          variant="secondary"
                          icon={Eye}
                          onClick={() => setDetailItemId(item.id)}
                        >
                          查看拆解
                        </Button>

                        {selectedProjectId && (
                          <Button
                            size="xs"
                            variant={item.pinned ? 'soft' : 'ghost'}
                            icon={Pin}
                            loading={pinningId === item.id}
                            disabled={Boolean(pinningId)}
                            onClick={() => void handleTogglePin(item)}
                          >
                            {item.pinned ? '已推荐' : '推荐给项目'}
                          </Button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalItems > PAGE_LIMIT && (
            <div className="flex items-center justify-between rounded-xl border border-line bg-white px-4 py-2.5 text-xs">
              <span className="text-ink-muted tabular-nums">
                共 {totalItems} 条案例 · 第 {currentPage} / {totalPages} 页
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="secondary"
                  icon={ChevronLeft}
                  disabled={offset <= 0 || loadingItems}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                >
                  上一页
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={offset + PAGE_LIMIT >= totalItems || loadingItems}
                  onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                >
                  <span>下一页</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* View B: Curated External Skills */}
      {subView === 'skills' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={skillSearchInput}
                onChange={(e) => setSkillSearchInput(e.target.value)}
                placeholder="搜索外部 Skill 名称、作者、仓库或简介..."
                className="w-full rounded-xl border border-line-control bg-white pl-9 pr-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </div>
            <span className="text-[11px] text-ink-muted tabular-nums">
              共 {totalSkills} 个精选外部 Skill
            </span>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedSkillCategory('')}
              className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                selectedSkillCategory === ''
                  ? 'border-ink bg-ink text-white'
                  : 'border-line-control bg-white text-ink-secondary hover:bg-canvas'
              }`}
            >
              全部
            </button>
            {skillCategories.map((cat) => {
              const active = selectedSkillCategory === cat.slug;
              return (
                <button
                  key={cat.slug}
                  type="button"
                  onClick={() => setSelectedSkillCategory(active ? '' : cat.slug)}
                  className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? 'border-ink bg-ink text-white'
                      : 'border-line-control bg-white text-ink-secondary hover:bg-canvas'
                  }`}
                >
                  {cat.label} ({cat.count})
                </button>
              );
            })}
          </div>

          {loadingSkills ? (
            <div className="rounded-2xl border border-line bg-white p-12 text-center text-xs text-ink-muted">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在加载精选外部 Skill...
            </div>
          ) : skills.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center space-y-2">
              <Download className="w-8 h-8 text-ink-muted opacity-50 mx-auto" />
              <div className="text-xs font-semibold text-ink">未找到匹配的外部 Skill</div>
              <p className="text-[11px] text-ink-muted">
                尝试调整搜索词或分类，或同步参考源索引以拉取外部 Skill 清单。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {skills.map((skill) => (
                <article
                  key={skill.id}
                  className="rounded-2xl border border-line bg-white p-4 flex flex-col gap-2.5 transition hover:border-line-strong hover:shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-xs font-bold text-ink leading-snug">{skill.name}</h4>
                    <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-[10.5px] font-semibold text-ink-secondary">
                      {skill.categoryZh || skill.category || '外部 Skill'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                    {skill.author && <span>作者：{skill.author}</span>}
                    {skill.repo && <span className="font-mono text-[10.5px] text-ink-secondary">{skill.repo}</span>}
                  </div>

                  <p className="text-[11.5px] text-ink-secondary leading-relaxed line-clamp-3 flex-1">
                    {skill.summary || '开源 Agent 设计与工程实践 Skill。'}
                  </p>

                  <div className="pt-2 border-t border-line-soft flex items-center justify-between gap-2">
                    <a
                      href={skill.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary hover:text-ink transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      GitHub
                    </a>
                    <Button
                      size="xs"
                      variant="soft"
                      icon={Download}
                      onClick={() => setImportSkill(skill)}
                    >
                      扫描导入到工作台
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <DesignReferenceDetailModal
        itemId={detailItemId}
        projectId={selectedProjectId || undefined}
        projectName={selectedProjectName}
        onClose={() => setDetailItemId(null)}
        onPinToggled={(refId, pinned) => {
          setItems((prev) => {
            if (pinnedOnly && !pinned) return prev.filter((it) => it.id !== refId);
            return prev.map((it) => (it.id === refId ? { ...it, pinned } : it));
          });
        }}
        onDeleted={(refId) => {
          setItems((prev) => prev.filter((it) => it.id !== refId));
          setTotalItems((prev) => Math.max(0, prev - 1));
        }}
        onNotify={onNotify}
      />

      <AddReferenceSourceModal
        open={addSourceOpen}
        onClose={() => setAddSourceOpen(false)}
        onCreated={(source) => setSources((prev) => [...prev, source])}
        onNotify={onNotify}
      />

      <CreateCustomReferenceModal
        open={createRefOpen}
        onClose={() => setCreateRefOpen(false)}
        onCreated={() => {
          setOffset(0);
          void loadItems();
        }}
        onNotify={onNotify}
      />

      <ScanImportSkillModal
        skill={importSkill}
        onClose={() => setImportSkill(null)}
        onImported={onSkillImported}
        onNotify={onNotify}
      />
    </div>
  );
}
