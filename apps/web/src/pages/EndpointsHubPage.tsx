import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileCode2,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Monitor,
  Palette,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import type { EndpointItem, PageItem, ProjectSummary, RequirementItem } from '@persim/shared';
import { api } from '../lib/api';
import { endpointKindLabel } from '../lib/labels';
import { PageContainer, PageHeader, PageTabs } from '../components/ui/PageLayout';
import { ReadError } from '../components/ui/ReadError';
import { useUnsavedChanges } from '../components/UnsavedChangesProvider';

const EndpointsTab = lazy(() =>
  import('./project-settings/EndpointsTab').then((m) => ({ default: m.EndpointsTab }))
);
const StyleKitTab = lazy(() =>
  import('./project-settings/StyleKitTab').then((m) => ({ default: m.StyleKitTab }))
);
const UiLibraryTab = lazy(() =>
  import('./project-settings/UiLibraryTab').then((m) => ({ default: m.UiLibraryTab }))
);
const EndpointConsistencyPanel = lazy(() =>
  import('./endpoints/EndpointConsistencyPanel').then((m) => ({ default: m.EndpointConsistencyPanel }))
);

export type EndpointsHubTab = 'overview' | 'endpoints' | 'consistency' | 'style-kit' | 'ui-library';

const VALID_TABS: EndpointsHubTab[] = ['overview', 'endpoints', 'consistency', 'style-kit', 'ui-library'];

interface EndpointsHubPageProps {
  project: ProjectSummary;
  initialSubTab?: string;
  initialEndpointId?: string;
  onSubTabChange?: (tab: EndpointsHubTab, endpointId?: string) => void;
  onEndpointChange?: (endpointId?: string) => void;
  onNavigateRequirement: (requirementId: string, pageId?: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

function EndpointKindIcon({ kind }: { kind: string }) {
  if (kind === 'mobile' || kind === 'miniprogram' || kind === 'h5') {
    return <Smartphone className="w-4 h-4 text-brand" />;
  }
  if (kind === 'tablet' || kind === 'pad') {
    return <Tablet className="w-4 h-4 text-brand" />;
  }
  return <Monitor className="w-4 h-4 text-brand" />;
}

export function EndpointsHubPage({
  project,
  initialSubTab,
  initialEndpointId,
  onSubTabChange,
  onEndpointChange,
  onNavigateRequirement,
  onNotify,
}: EndpointsHubPageProps) {
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [activeTab, setActiveTabState] = useState<EndpointsHubTab>(() =>
    initialSubTab && VALID_TABS.includes(initialSubTab as EndpointsHubTab)
      ? (initialSubTab as EndpointsHubTab)
      : 'overview'
  );
  const [focusedEndpointId, setFocusedEndpointId] = useState<string | undefined>(initialEndpointId);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [selectedEndpointFilter, setSelectedEndpointFilter] = useState<string>('all');

  const [endpointsLoaded, setEndpointsLoaded] = useState(false);
  const [pagesLoaded, setPagesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [endpointsError, setEndpointsError] = useState('');
  const [pagesError, setPagesError] = useState('');

  const loadSeqRef = useRef(0);
  const lastKnownEndpointCountRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialSubTab && VALID_TABS.includes(initialSubTab as EndpointsHubTab)) {
      setActiveTabState(initialSubTab as EndpointsHubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    setFocusedEndpointId(initialEndpointId);
  }, [initialEndpointId]);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setEndpointsError('');
    setPagesError('');

    const [epsRes, pgsRes, reqsRes] = await Promise.allSettled([
      api.listEndpoints(project.id),
      api.listProjectPages(project.id),
      api.listRequirements(project.id),
    ]);
    if (seq !== loadSeqRef.current) return;

    if (epsRes.status === 'fulfilled') {
      setEndpoints(epsRes.value);
      setEndpointsLoaded(true);
      lastKnownEndpointCountRef.current = epsRes.value.length;
      setSelectedEndpointFilter((prev) =>
        prev !== 'all' && prev !== 'unassigned' && !epsRes.value.some((e) => e.id === prev) ? 'all' : prev
      );
      setFocusedEndpointId((prev) => (prev && !epsRes.value.some((e) => e.id === prev) ? undefined : prev));
    } else {
      setEndpointsError(epsRes.reason instanceof Error ? epsRes.reason.message : '加载产品端列表失败');
    }

    if (pgsRes.status === 'fulfilled') {
      setPages(pgsRes.value);
      setPagesLoaded(true);
    } else {
      setPagesError(pgsRes.reason instanceof Error ? pgsRes.reason.message : '加载原型页面列表失败');
    }

    if (reqsRes.status === 'fulfilled') {
      setRequirements(reqsRes.value);
    }

    setLoading(false);
  }, [project.id]);

  useEffect(() => {
    setEndpointsLoaded(false);
    setPagesLoaded(false);
    lastKnownEndpointCountRef.current = null;
    void loadData();
  }, [loadData]);

  // Stable callback for EndpointsTab: only triggers reload when the count actually changed,
  // avoiding any feedback loop when EndpointsTab mounts or re-renders.
  const handleEndpointsCountChange = useCallback(
    (nextCount: number) => {
      if (lastKnownEndpointCountRef.current === nextCount) return;
      lastKnownEndpointCountRef.current = nextCount;
      void loadData();
    },
    [loadData]
  );

  const handleTabChange = async (next: EndpointsHubTab, targetEndpointId?: string) => {
    const nextEpId = targetEndpointId ?? focusedEndpointId;
    if (next === activeTab && nextEpId === focusedEndpointId) return;
    if (next !== activeTab && !(await confirmLeaveIfDirty('切换产品端标签页'))) return;
    if (targetEndpointId !== undefined) setFocusedEndpointId(targetEndpointId);
    setActiveTabState(next);
    onSubTabChange?.(next, nextEpId);
  };

  const handleEditorEndpointChange = useCallback(
    (epId: string) => {
      setFocusedEndpointId(epId);
      onEndpointChange?.(epId);
    },
    [onEndpointChange]
  );

  const reqById = useMemo(() => {
    const map = new Map<string, RequirementItem>();
    for (const r of requirements) map.set(r.id, r);
    return map;
  }, [requirements]);

  const endpointStats = useMemo(() => {
    return endpoints.map((ep) => {
      const epPages = pages.filter((p) => p.endpointId === ep.id);
      const confirmedPages = epPages.filter((p) => (p.confirmedVersion ?? 0) > 0);
      const reqIds = new Set(epPages.map((p) => p.requirementId).filter(Boolean));
      return {
        endpoint: ep,
        totalPages: epPages.length,
        confirmedPages: confirmedPages.length,
        draftPages: epPages.length - confirmedPages.length,
        requirementCount: reqIds.size,
      };
    });
  }, [endpoints, pages]);

  const visiblePages = useMemo(() => {
    if (selectedEndpointFilter === 'all') return pages;
    if (selectedEndpointFilter === 'unassigned') return pages.filter((p) => !p.endpointId);
    return pages.filter((p) => p.endpointId === selectedEndpointFilter);
  }, [pages, selectedEndpointFilter]);

  const unassignedCount = useMemo(() => pages.filter((p) => !p.endpointId).length, [pages]);

  const tabs: Array<{ id: EndpointsHubTab; label: string; icon: typeof LayoutGrid }> = [
    { id: 'overview', label: '多端总览与目录', icon: LayoutGrid },
    { id: 'endpoints', label: '产品端配置', icon: Layers },
    { id: 'consistency', label: '端壳契约与基准页', icon: ShieldCheck },
    { id: 'style-kit', label: '视觉风格套件', icon: Palette },
    { id: 'ui-library', label: '界面模板库', icon: LayoutTemplate },
  ];

  return (
    <PageContainer>
      <PageHeader
        icon={Layers}
        title="产品端与视觉"
        description={`${project.name} · 统一管理各产品端形态、视觉 Design Tokens、界面模板库与原型页面资产。`}
      >
        <PageTabs tabs={tabs} active={activeTab} onChange={(t) => void handleTabChange(t)} />
      </PageHeader>

      {endpointsError && <ReadError message={endpointsError} retry={loadData} />}
      {pagesError && <ReadError message={pagesError} retry={loadData} />}

      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Endpoint Cards Grid */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-stone-600">
                已配置产品端（{endpointsLoaded ? `${endpoints.length} 个产品端` : '—'} ·{' '}
                {pagesLoaded ? `共 ${pages.length} 个原型页` : '—'}）
              </div>
              <button
                type="button"
                onClick={() => void handleTabChange('endpoints')}
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink hover:underline"
              >
                <span>管理产品端</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {loading && !endpointsLoaded ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-32 rounded-2xl border border-line bg-white animate-pulse" />
                ))}
              </div>
            ) : endpointsError && !endpointsLoaded ? null : endpointStats.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-white p-8 text-center space-y-2">
                <div className="text-sm font-semibold text-stone-800">尚未配置产品端</div>
                <div className="text-xs text-stone-500">
                  先定义管理后台、小程序或 App 等产品端，再统一配置视觉风格与界面模板库。
                </div>
                <button
                  type="button"
                  onClick={() => void handleTabChange('endpoints')}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-brand-ink hover:bg-brand-deep text-white px-4 py-2 text-xs font-semibold transition"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>前往配置产品端</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {endpointStats.map(({ endpoint, totalPages, confirmedPages, draftPages, requirementCount }) => {
                  const isSelected = selectedEndpointFilter === endpoint.id;
                  return (
                    <div
                      key={endpoint.id}
                      className={`rounded-2xl border p-4 bg-white transition space-y-3 ${
                        isSelected
                          ? 'border-brand ring-2 ring-brand/15'
                          : 'border-line hover:border-brand-border hover:shadow-xs'
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedEndpointFilter(isSelected ? 'all' : endpoint.id)}
                        className="w-full text-left space-y-3 focus:outline-none"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border border-line"
                              style={{ backgroundColor: `${endpoint.brandColor || project.brandColor || '#D95D39'}14` }}
                            >
                              <EndpointKindIcon kind={endpoint.kind} />
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-stone-900 truncate">{endpoint.name}</div>
                              <div className="text-[11px] text-stone-500 truncate">
                                {endpointKindLabel(endpoint.kind)}
                                {endpoint.viewportWidth && endpoint.viewportHeight
                                  ? ` · ${endpoint.viewportWidth}×${endpoint.viewportHeight}`
                                  : ''}
                              </div>
                            </div>
                          </div>
                          <span
                            className="w-3 h-3 rounded-full shrink-0 border border-black/10 mt-1"
                            style={{ backgroundColor: endpoint.brandColor || project.brandColor || '#D95D39' }}
                            title={`品牌色 ${endpoint.brandColor || project.brandColor || '#D95D39'}`}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-600 tabular-nums">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 font-medium">
                            <CheckCircle2 className="w-3 h-3" />
                            已定稿 {pagesLoaded ? `${confirmedPages}/${totalPages}` : '—'} 页
                          </span>
                          {pagesLoaded && draftPages > 0 && (
                            <span className="rounded-full bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 font-medium">
                              待定稿 {draftPages} 页
                            </span>
                          )}
                          {pagesLoaded && <span className="text-stone-400">{requirementCount} 条需求</span>}
                        </div>
                      </button>

                      <div className="pt-2 border-t border-line/70 flex items-center gap-3 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => void handleTabChange('style-kit', endpoint.id)}
                          className="text-stone-600 hover:text-brand-ink transition"
                        >
                          视觉风格 →
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTabChange('ui-library', endpoint.id)}
                          className="text-stone-600 hover:text-brand-ink transition"
                        >
                          界面模板库 →
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Endpoint Page Directory */}
          <section className="rounded-2xl border border-line bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-line/80 bg-canvas/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-brand" />
                <span className="text-xs font-semibold text-stone-900">
                  端内原型页面目录（{pagesLoaded ? `${visiblePages.length} 页` : '加载中…'}）
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedEndpointFilter('all')}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    selectedEndpointFilter === 'all'
                      ? 'bg-brand-soft text-brand-ink border border-brand-border'
                      : 'bg-white text-stone-600 border border-line hover:bg-canvas'
                  }`}
                >
                  全部 {pagesLoaded ? `(${pages.length})` : ''}
                </button>
                {endpoints.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => setSelectedEndpointFilter(ep.id)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      selectedEndpointFilter === ep.id
                        ? 'bg-brand-soft text-brand-ink border border-brand-border'
                        : 'bg-white text-stone-600 border border-line hover:bg-canvas'
                    }`}
                  >
                    {ep.name}
                  </button>
                ))}
                {pagesLoaded && unassignedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedEndpointFilter('unassigned')}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      selectedEndpointFilter === 'unassigned'
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-white text-stone-500 border border-line hover:bg-canvas'
                    }`}
                  >
                    未归属端 ({unassignedCount})
                  </button>
                )}
              </div>
            </div>

            {loading && !pagesLoaded ? (
              <div className="py-12 text-center text-xs text-stone-400">正在加载原型页面目录…</div>
            ) : pagesError && !pagesLoaded ? (
              <div className="py-10 text-center text-xs text-stone-500">原型页面列表加载失败，请点击上方重试</div>
            ) : visiblePages.length === 0 ? (
              <div className="py-12 text-center text-xs text-stone-400">当前筛选条件下暂无原型页面</div>
            ) : (
              <div className="divide-y divide-line/60 max-h-[420px] overflow-y-auto">
                {visiblePages.map((pg) => {
                  const req = pg.requirementId ? reqById.get(pg.requirementId) : undefined;
                  const ep = endpoints.find((e) => e.id === pg.endpointId);
                  return (
                    <button
                      key={pg.id}
                      type="button"
                      onClick={() => {
                        if (pg.requirementId) onNavigateRequirement(pg.requirementId, pg.id);
                      }}
                      disabled={!pg.requirementId}
                      className="w-full text-left px-4 py-2.5 hover:bg-canvas/80 transition flex items-center justify-between gap-3 disabled:opacity-60"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span className="text-[11px] font-mono text-stone-500 shrink-0">{pg.code}</span>
                        <span className="text-xs font-medium text-stone-900 truncate">{pg.title}</span>
                        {ep && (
                          <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] text-stone-600 shrink-0">
                            {ep.name}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[11px]">
                        {req && (
                          <span className="hidden sm:inline text-stone-400 truncate max-w-[180px]">
                            {req.code} · {req.title}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            (pg.confirmedVersion ?? 0) > 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-stone-100 text-stone-500'
                          }`}
                        >
                          {(pg.confirmedVersion ?? 0) > 0 ? `已定稿 v${pg.confirmedVersion}` : '草稿'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab !== 'overview' && (
        <Suspense fallback={<div className="py-16 text-center text-xs text-stone-400">正在加载模块…</div>}>
          {activeTab === 'endpoints' && (
            <EndpointsTab
              project={project}
              onCountChange={handleEndpointsCountChange}
              onNotify={onNotify}
            />
          )}
          {activeTab === 'consistency' && (
            <EndpointConsistencyPanel
              projectId={project.id}
              endpoints={endpoints}
              pages={pages}
              initialEndpointId={focusedEndpointId}
              onEndpointChange={handleEditorEndpointChange}
              onNotify={onNotify}
            />
          )}
          {activeTab === 'style-kit' && (
            <StyleKitTab
              project={project}
              initialEndpointId={focusedEndpointId}
              onEndpointChange={handleEditorEndpointChange}
              onNotify={onNotify}
            />
          )}
          {activeTab === 'ui-library' && (
            <UiLibraryTab
              project={project}
              initialEndpointId={focusedEndpointId}
              onEndpointChange={handleEditorEndpointChange}
              onNotify={onNotify}
            />
          )}
        </Suspense>
      )}
    </PageContainer>
  );
}
