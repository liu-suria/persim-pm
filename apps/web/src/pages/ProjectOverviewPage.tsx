import { brandBadgeStyle } from '../lib/brand';

import { ProjectIntake } from '../components/ProjectIntake';

import { getPrdScoreMeta } from '../lib/prd-score';

import { plainTextPreview } from '@persim/shared';

import { useEffect, useMemo, useState } from 'react';

import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Code2,
  ExternalLink,
  FileText,
  GitFork,
  Globe,
  Layers,
  Monitor,
  Plus,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Tag,
} from 'lucide-react';

import type { EndpointItem, PageItem, ProjectCompleteness, ProjectSummary, RequirementItem } from '@persim/shared';
import {
  api,
  type EndpointKind,
  type ProjectVersionItem,
  type TodoInboxItem,
  type WorkOrderItem,
} from '../lib/api';

import { endpointKindLabel } from '../lib/labels';

import { requestSettingsSection } from './project-settings/section-hint';

import { PageContainer } from '../components/ui/PageLayout';

import { TodosInboxCard } from './TodosInboxCard';

import { ProjectCharterCard } from '../components/lifecycle/ProjectCharterCard';

import { Button } from '../components/ui/Button';
import { formatDate } from '../lib/format';


interface ProjectOverviewPageProps {
  project: ProjectSummary;
  onOpenRequirements: (requirementId?: string) => void;
  onOpenSettings: () => void;
  onOpenIdeaWizard: () => void;
  onOpenWorkOrders?: () => void;
  onOpenPageGraph?: () => void;
  onOpenVersions?: () => void;
  onOpenEndpoints?: (subTab?: string) => void;
  onOpenSnapshots?: () => void;
  onOpenEngineering?: () => void;
  onNavigateTodo?: (item: TodoInboxItem) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const ACTIVE_WORK_ORDER_STATUSES = new Set(['open', 'in_progress', 'rework']);
const PUBLISHED_VERSION_STATUSES = new Set(['launched', 'released', 'published', 'done']);

function formatReviewOrigin(domain: string): string {
  const trimmed = domain.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function pickLatestVersion(versions: ProjectVersionItem[]): ProjectVersionItem | null {
  if (versions.length === 0) return null;
  const sortByRecent = (a: ProjectVersionItem, b: ProjectVersionItem) => {
    const aTime = Date.parse(a.launchedDate || a.updatedAt || a.createdAt || '') || 0;
    const bTime = Date.parse(b.launchedDate || b.updatedAt || b.createdAt || '') || 0;
    if (bTime !== aTime) return bTime - aTime;
    return (b.sortOrder ?? 0) - (a.sortOrder ?? 0);
  };
  // Only delivered versions count; a planning or in-progress version is not "the latest delivery".
  const published = versions.filter((v) => PUBLISHED_VERSION_STATUSES.has(v.status.toLowerCase()));
  return [...published].sort(sortByRecent)[0] ?? null;
}

export function ProjectOverviewPage({
  project,
  onOpenRequirements,
  onOpenSettings,
  onOpenIdeaWizard,
  onOpenWorkOrders,
  onOpenPageGraph,
  onOpenVersions,
  onOpenEndpoints,
  onOpenSnapshots,
  onOpenEngineering,
  onNavigateTodo,
  onNotify,
}: ProjectOverviewPageProps) {
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrderItem[]>([]);
  const [versions, setVersions] = useState<ProjectVersionItem[]>([]);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [completeness, setCompleteness] = useState<ProjectCompleteness | null>(null);
  const [healthExpanded, setHealthExpanded] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  // A failed list must not read as "0 requirements / nothing published" (or trigger the new-project guide).
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [addingEndpoint, setAddingEndpoint] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [epName, setEpName] = useState('');
  const [epKind, setEpKind] = useState<EndpointKind>('mobile');
  const [endpointFilter, setEndpointFilter] = useState<string>('all');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setEndpointFilter('all');
    setHealthExpanded(null);
    let failed = false;
    const soft = <T,>(p: Promise<T[]>) => p.catch(() => { failed = true; return [] as T[]; });
    Promise.all([
      soft(api.listEndpoints(project.id)),
      soft(api.listRequirements(project.id)),
      soft(api.listWorkOrders(project.id)),
      soft(api.listProjectVersions(project.id)),
      soft(api.listProjectPages(project.id)),
      api.getProject(project.id).catch(() => null),
    ])
      .then(([eps, reqs, wos, vers, pgs, detail]) => {
        if (!cancelled) {
          setLoadFailed(failed);
          setEndpoints(eps);
          setRequirements(reqs);
          setWorkOrders(wos);
          setVersions(vers);
          setPages(pgs);
          setCompleteness(detail?.completeness ?? null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, reloadKey]);

  const endpointById = useMemo(() => {
    const map = new Map<string, EndpointItem>();
    for (const ep of endpoints) map.set(ep.id, ep);
    return map;
  }, [endpoints]);

  const pageCountByEndpoint = useMemo(() => {
    // Same rule as the project summary: one page per endpoint + normalised code, even when two
    // requirements each carry a copy of it.
    const seen = new Map<string, Set<string>>();
    for (const page of pages) {
      if (!page.endpointId) continue;
      const key = (page.code || page.title || page.id).trim().toLowerCase();
      if (!seen.has(page.endpointId)) seen.set(page.endpointId, new Set());
      seen.get(page.endpointId)!.add(key);
    }
    const counts = new Map<string, number>();
    for (const [ep, keys] of seen) counts.set(ep, keys.size);
    return counts;
  }, [pages]);

  const confirmedCount = useMemo(
    () => requirements.filter((r) => r.confirmedVersion > 0).length,
    [requirements]
  );

  const confirmedRate = useMemo(
    () => (requirements.length > 0 ? Math.round((confirmedCount / requirements.length) * 100) : 0),
    [confirmedCount, requirements.length]
  );

  // Same definition as the project summary (open / in progress / rework); awaiting-review orders
  // are counted under 待验收, not 进行中.
  const activeWorkOrdersCount = useMemo(
    () => workOrders.filter((w) => ACTIVE_WORK_ORDER_STATUSES.has(w.status)).length,
    [workOrders]
  );

  const latestVersion = useMemo(() => pickLatestVersion(versions), [versions]);

  const totalPageCount = project.pageCount;

  const filteredRequirements = useMemo(() => {
    const sorted = [...requirements].sort(
      (a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
    );
    if (endpointFilter === 'all') return sorted;
    return sorted.filter((r) => {
      if (r.endpointIds && r.endpointIds.length > 0) {
        return r.endpointIds.includes(endpointFilter);
      }
      return r.endpointId === endpointFilter;
    });
  }, [requirements, endpointFilter]);

  const handleAddEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!epName.trim() || submitting) return;
    setSubmitting(true);
    try {
      const created = await api.createEndpoint(project.id, {
        name: epName.trim(),
        kind: epKind,
        techStack: '',
        brandColor: project.brandColor,
      });
      setEndpoints((prev) => [...prev, created]);
      setEpName('');
      setAddingEndpoint(false);
      onNotify?.(`已添加产品端「${created.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '添加产品端失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEndpointsSettings = () => {
    if (onOpenEndpoints) {
      onOpenEndpoints('endpoints');
      return;
    }
    requestSettingsSection('endpoints');
    onOpenSettings();
  };

  const completenessChecks = useMemo(() => {
    if (!completeness) return [];
    const {
      endpointsConfigured,
      endpointsTotal,
      requirementsVersioned,
      requirementsTotal,
      projectRulesCount,
      goldenPagesCount,
      hasPublishedSnapshot,
      apiContractsCount,
    } = completeness;
    return [
      {
        key: 'endpoints',
        label: '产品端规格',
        done: endpointsTotal > 0 && endpointsConfigured === endpointsTotal,
        value: endpointsTotal > 0 ? `${endpointsConfigured}/${endpointsTotal} 已配置` : '尚未创建',
        actionLabel: '去配置',
        onClick: () => openEndpointsSettings(),
      },
      {
        key: 'versions',
        label: '需求版本归属',
        done: requirementsTotal > 0 && requirementsVersioned === requirementsTotal,
        value: requirementsTotal > 0 ? `${requirementsVersioned}/${requirementsTotal} 已关联` : '暂无需求',
        actionLabel: '去管理版本',
        onClick: () => (onOpenVersions ? onOpenVersions() : onOpenRequirements()),
      },
      {
        key: 'rules',
        label: '项目级 AI 规则',
        done: projectRulesCount > 0,
        value: projectRulesCount > 0 ? `${projectRulesCount} 条生效` : '未配置',
        actionLabel: '去配置',
        onClick: () => onOpenSettings(),
      },
      {
        key: 'golden',
        label: '标杆基准页面',
        done: goldenPagesCount > 0,
        value: goldenPagesCount > 0 ? `${goldenPagesCount} 页` : '未指定',
        actionLabel: '去设置',
        onClick: () =>
          onOpenEndpoints
            ? onOpenEndpoints('golden')
            : onOpenPageGraph
              ? onOpenPageGraph()
              : onOpenRequirements(),
      },
      {
        key: 'snapshot',
        label: '正式评审快照',
        done: hasPublishedSnapshot,
        value: hasPublishedSnapshot ? '已发布' : '尚未发布',
        actionLabel: '去发布',
        onClick: () => (onOpenSnapshots ? onOpenSnapshots() : onOpenVersions ? onOpenVersions() : onOpenSettings()),
      },
      {
        key: 'contracts',
        label: '接口契约文档',
        done: apiContractsCount > 0,
        value: apiContractsCount > 0 ? `${apiContractsCount} 份` : '未导入',
        actionLabel: '去维护',
        onClick: () => (onOpenEngineering ? onOpenEngineering() : onOpenSettings()),
      },
    ];
  }, [completeness, onOpenEndpoints, onOpenVersions, onOpenRequirements, onOpenSettings, onOpenPageGraph, onOpenSnapshots, onOpenEngineering]);

  const completedChecksCount = completenessChecks.filter((c) => c.done).length;
  const completenessPercent =
    completenessChecks.length > 0 ? Math.round((completedChecksCount / completenessChecks.length) * 100) : 0;
  const isHealthExpanded = healthExpanded ?? completenessPercent < 100;

  return (
    <PageContainer>
      {/* 1A Header Card: Slim Identity + Integrated Delivery Health Ribbon */}
      <section className="rounded-2xl border border-line bg-white overflow-hidden">
        <div className="p-5 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <span
              className="w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center text-base font-bold shadow-2xs"
              style={brandBadgeStyle(project.brandColor || '#D95D39')}
            >
              {[...project.name][0]?.toUpperCase() || '项'}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg font-bold text-stone-900">{project.name}</h1>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-subtle text-stone-600 font-medium">
                  {project.company || '独立项目'}
                </span>
                {project.publicDomain && (
                  <a
                    href={formatReviewOrigin(project.publicDomain)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100/80 px-2.5 py-0.5 rounded-full transition"
                    title="打开评审站"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span className="truncate max-w-[220px]">{project.publicDomain}</span>
                    <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
                  </a>
                )}
              </div>
              <p className="text-xs text-stone-600 mt-1 max-w-2xl leading-relaxed">
                {project.summary || '在需求与原型工作区管理本项目的所有 PRD、原型与已确认里程碑。'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button onClick={onOpenSettings}>项目配置</Button>
            <Button variant="primary" icon={Sparkles} onClick={onOpenIdeaWizard}>
              <span>新建协作工单</span>
            </Button>
          </div>
        </div>

        {/* Integrated Compact KPI & Delivery Health Ribbon */}
        <div className="px-5 py-3 border-t border-line bg-canvas/80 grid grid-cols-2 sm:grid-cols-5 gap-4 items-center">
          <button
            type="button"
            onClick={() => onOpenRequirements()}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">需求总数</div>
            <div className="text-base font-bold text-stone-900 group-hover:text-brand-ink transition mt-0.5 tabular-nums">
              {loading ? project.requirementCount : requirements.length}
              <span className="text-[11px] font-normal text-stone-400 ml-1">条</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onOpenRequirements()}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">定稿进度</div>
            <div className="flex items-center gap-2 mt-1.5">
              <div className="flex-1 h-1.5 rounded-full bg-line overflow-hidden max-w-[76px]">
                <div
                  className="ui-meter h-full rounded-full bg-emerald-600"
                  style={{ transform: `scaleX(${loading ? 0 : confirmedRate / 100})` }}
                />
              </div>
              <span className="text-xs font-bold text-emerald-700 tabular-nums">
                {loading ? '—' : `${confirmedCount}/${requirements.length}`}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => (onOpenPageGraph ? onOpenPageGraph() : onOpenRequirements())}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">原型页面</div>
            <div className="text-base font-bold text-stone-900 group-hover:text-brand-ink transition mt-0.5 tabular-nums">
              {totalPageCount}
              <span className="text-[11px] font-normal text-stone-400 ml-1">页</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => (onOpenWorkOrders ? onOpenWorkOrders() : onOpenIdeaWizard())}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">进行中工单</div>
            <div
              className={`text-base font-bold mt-0.5 tabular-nums transition ${
                activeWorkOrdersCount > 0
                  ? 'text-brand-ink group-hover:text-brand-deep'
                  : 'text-stone-900 group-hover:text-brand-ink'
              }`}
            >
              {loading ? '—' : activeWorkOrdersCount}
              <span className="text-[11px] font-normal text-stone-400 ml-1">单</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => (onOpenVersions ? onOpenVersions() : onOpenSettings())}
            className="text-left group cursor-pointer col-span-2 sm:col-span-1"
          >
            <div className="text-[11px] text-stone-500">最新版本</div>
            <div className="text-sm font-bold text-stone-900 group-hover:text-brand-ink transition mt-1 truncate tabular-nums">
              {loading ? '—' : latestVersion ? latestVersion.code : '尚未发布'}
            </div>
          </button>
        </div>
      </section>

      {/* Collapsible Project Configuration Health Card */}
      {!loading && completeness && completenessChecks.length > 0 && (
        <section className="rounded-2xl border border-line bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setHealthExpanded(!isHealthExpanded)}
            className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-canvas/60 transition cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  completenessPercent === 100 ? 'text-emerald-600' : 'text-brand'
                }`}
              />
              <span className="text-xs font-bold text-stone-900">项目配置健康度</span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                  completenessPercent === 100
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-brand-soft text-brand-ink'
                }`}
              >
                {completedChecksCount}/{completenessChecks.length} · {completenessPercent}%
              </span>
              {completenessPercent === 100 && !isHealthExpanded && (
                <span className="text-[11px] text-stone-400 hidden sm:inline">全部关键配置已就绪</span>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden sm:block w-24 h-1.5 rounded-full bg-line overflow-hidden">
                <div
                  className={`ui-meter h-full rounded-full ${
                    completenessPercent === 100 ? 'bg-emerald-600' : 'bg-brand'
                  }`}
                  style={{ transform: `scaleX(${completenessPercent / 100})` }}
                />
              </div>
              {isHealthExpanded ? (
                <ChevronDown className="w-4 h-4 text-stone-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-stone-400" />
              )}
            </div>
          </button>
          {isHealthExpanded && (
            <div className="px-5 py-3.5 border-t border-line bg-canvas/40 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {completenessChecks.map((item) => (
                <div
                  key={item.key}
                  className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs transition ${
                    item.done
                      ? 'border-stone-200/80 bg-white/80 text-stone-600'
                      : 'border-amber-200/80 bg-amber-50/40 text-stone-900'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {item.done ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Circle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium truncate">{item.label}</div>
                      <div className="text-[11px] text-stone-500 truncate">{item.value}</div>
                    </div>
                  </div>
                  {!item.done && (
                    <button
                      type="button"
                      onClick={item.onClick}
                      className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand-ink hover:text-brand-deep cursor-pointer"
                    >
                      <span>{item.actionLabel}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Empty Project 3-Step Onboarding Strip */}
      {loadFailed && !loading && (
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800">
          <span>部分项目数据没有加载成功，下面的数字可能不完整。</span>
          <button type="button" onClick={() => setReloadKey(k => k + 1)} className="font-semibold underline underline-offset-2 hover:text-amber-900">
            重新加载
          </button>
        </div>
      )}

      {!loading && !loadFailed && requirements.length === 0 && (
        <div className="rounded-2xl border border-brand-border bg-gradient-to-br from-brand-soft/75 to-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-brand-deep">新项目 3 步快速启动指南</div>
              <p className="text-[11px] text-stone-600 mt-0.5">
                按标准 SOP 配好端模板，再用一句话交给 Agent 精准追问，最快 10 分钟产出首个可评审原型。
              </p>
            </div>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-white border border-brand-border text-brand-ink tabular-nums">
              已配置 {endpoints.length} 端
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={openEndpointsSettings}
              className="text-left rounded-xl border border-line bg-white hover:border-brand p-3.5 transition space-y-1 cursor-pointer"
            >
              <div className="text-xs font-bold text-stone-900">① 配置多端与行业 SOP 模板</div>
              <div className="text-[11px] text-stone-500 leading-relaxed">
                为小程序/后台设置主题色、Logo 并绑定行业原型模板（已配置 {endpoints.length} 端）
              </div>
            </button>
            <button
              type="button"
              onClick={onOpenIdeaWizard}
              className="text-left rounded-xl border border-brand bg-white hover:bg-canvas p-3.5 transition space-y-1 shadow-2xs cursor-pointer"
            >
              <div className="text-xs font-bold text-brand-ink">② 一句话启动协作工单</div>
              <div className="text-[11px] text-stone-500 leading-relaxed">
                输入模糊想法 → 生成接力指令交给 Agent 精准追问并输出 PRD 与多屏原型
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                requestSettingsSection('members');
                onOpenSettings();
              }}
              className="text-left rounded-xl border border-line bg-white hover:border-brand p-3.5 transition space-y-1 cursor-pointer"
            >
              <div className="text-xs font-bold text-stone-900">③ 开通成员与评审站</div>
              <div className="text-[11px] text-stone-500 leading-relaxed">
                {project.publicDomain
                  ? `已绑定 ${project.publicDomain}，可为研发/测试/客户开通按需范围账号`
                  : '绑定独立评审站域名，按角色与需求/版本范围开通对外成员账号'}
              </div>
            </button>
          </div>
        </div>
      )}

      {/* 1A Main 8:4 Asymmetric Cockpit */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left 8 Cols: Decision Inbox + Recent Active Requirements */}
        <div className="xl:col-span-8 space-y-4 min-w-0">
          <ProjectIntake key={project.id} projectId={project.id}/>
          <ProjectCharterCard projectId={project.id} onNotify={onNotify} />
          <TodosInboxCard key={`todos-${project.id}`}
            projectId={project.id}
            compact
            collapseWhenEmpty
            onNavigateTodo={(item) => {
              if (onNavigateTodo) {
                onNavigateTodo(item);
              } else {
                onOpenRequirements(item.requirementId ?? undefined);
              }
            }}
          />

          <section className="rounded-2xl border border-line bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-stone-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-sm font-semibold text-stone-900">近期活跃需求</h2>
                {endpoints.length > 1 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setEndpointFilter('all')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                        endpointFilter === 'all'
                          ? 'bg-brand-soft text-brand-ink'
                          : 'text-stone-500 hover:bg-canvas hover:text-stone-800'
                      }`}
                    >
                      全部
                    </button>
                    {endpoints.map((ep) => (
                      <button
                        key={ep.id}
                        type="button"
                        onClick={() => setEndpointFilter(ep.id)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                          endpointFilter === ep.id
                            ? 'bg-brand-soft text-brand-ink'
                            : 'text-stone-500 hover:bg-canvas hover:text-stone-800'
                        }`}
                      >
                        {ep.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => onOpenRequirements()}
                className="text-xs font-medium text-brand-ink hover:text-brand-deep inline-flex items-center gap-1 cursor-pointer"
              >
                <span>进入需求与原型工作区</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="divide-y divide-stone-100">
              {loading ? (
                <div className="p-5 space-y-2.5">
                  <div className="h-12 rounded-xl bg-canvas animate-pulse" />
                  <div className="h-12 rounded-xl bg-canvas animate-pulse" />
                  <div className="h-12 rounded-xl bg-canvas animate-pulse" />
                </div>
              ) : filteredRequirements.length > 0 ? (
                filteredRequirements.slice(0, 8).map((req) => {
                  const primaryEndpointId =
                    req.endpointIds && req.endpointIds.length > 0
                      ? req.endpointIds[0]
                      : req.endpointId;
                  const epName = primaryEndpointId ? endpointById.get(primaryEndpointId)?.name : null;
                  const score = req.prdScore;
                  const scoreMeta = getPrdScoreMeta(score);

                  return (
                    <div
                      key={req.id}
                      onClick={() => onOpenRequirements(req.id)}
                      className="cursor-pointer px-5 py-3 hover:bg-canvas/80 transition flex items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <FileText className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <button type="button" onClick={e => { e.stopPropagation(); onOpenRequirements(req.id); }} className="block max-w-full text-left text-xs font-semibold text-stone-900 truncate">
                            <span className="font-mono text-brand-ink mr-1.5">{req.code}</span>
                            {req.title}
                          </button>
                          <div className="flex items-center gap-1.5 text-[11px] text-stone-500 mt-0.5 min-w-0">
                            {epName && (
                              <span className="shrink-0 px-1.5 py-0.2 rounded bg-subtle text-stone-600 font-medium">
                                {epName}
                              </span>
                            )}
                            {req.pageCount > 0 && (
                              <span className="shrink-0 tabular-nums">{req.pageCount} 页</span>
                            )}
                            {(epName || req.pageCount > 0) && (
                              <span className="text-stone-300 shrink-0">·</span>
                            )}
                            <span className="truncate">{plainTextPreview(req.summary) || '暂无摘要'}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        {score !== null && (
                          <div className="hidden sm:flex flex-col items-end w-20">
                            <div className="flex items-center justify-between w-full text-[10px]">
                              <span className="text-stone-400">PRD</span>
                              <span className={`font-semibold tabular-nums ${scoreMeta.text}`}>
                                {score} · {scoreMeta.label}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-subtle mt-1 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${scoreMeta.bar}`}
                                style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {req.confirmedVersion > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                            <CheckCircle2 className="w-3 h-3" />v{req.confirmedVersion}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
                            草稿
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-10 text-center text-xs text-stone-400">
                  {requirements.length === 0
                    ? <>本项目暂无需求。<Button onClick={onOpenIdeaWizard}>新建协作工单</Button></>
                    : <>当前产品端暂无需求。<Button onClick={() => setEndpointFilter('all')}>清空筛选</Button></>}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Right 4 Cols: Endpoints Architecture + Delivery & Quick Links */}
        <div className="xl:col-span-4 space-y-4 min-w-0">
          {/* Endpoints Card */}
          <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-stone-900">产品端架构</h2>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  共 {endpoints.length} 个产品端
                </p>
              </div>
              <Button icon={Plus} size="xs" onClick={() => setAddingEndpoint((v) => !v)}>
                <span>添加端</span>
              </Button>
            </div>

            {addingEndpoint && (
              <form
                onSubmit={handleAddEndpoint}
                className="rounded-xl bg-canvas border border-line p-3 space-y-2"
              >
                <input
                  type="text"
                  value={epName}
                  onChange={(e) => setEpName(e.target.value)}
                  placeholder="产品端名称（如：用户小程序、商家后台）"
                  className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={epKind}
                    onChange={(e) => setEpKind(e.target.value as EndpointKind)}
                    className="flex-1 rounded-lg border border-line bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="mobile">移动端 App</option>
                    <option value="miniprogram">小程序</option>
                    <option value="h5">H5 移动网页</option>
                    <option value="desktop">桌面 Web 后台</option>
                    <option value="tablet">平板/大屏</option>
                  </select>
                  <Button
                    variant="primary"
                    size="xs"
                    type="submit"
                    disabled={submitting || !epName.trim()}
                  >
                    {submitting ? '保存中...' : '保存'}
                  </Button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              {loading ? (
                <>
                  <div className="h-[58px] rounded-xl border border-line/70 bg-canvas/70 animate-pulse" />
                  <div className="h-[58px] rounded-xl border border-line/70 bg-canvas/70 animate-pulse" />
                </>
              ) : endpoints.length > 0 ? (
                endpoints.map((ep) => {
                  const epPages = pageCountByEndpoint.get(ep.id) ?? 0;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={openEndpointsSettings}
                      className="w-full text-left rounded-xl border border-line/80 bg-canvas/60 hover:border-brand/60 hover:bg-canvas px-3 py-2.5 transition flex items-center justify-between gap-2.5 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-white border border-line flex items-center justify-center text-stone-600 shrink-0">
                          {ep.kind === 'desktop' ? (
                            <Monitor className="w-4 h-4" />
                          ) : ep.kind === 'tablet' ? (
                            <Tablet className="w-4 h-4" />
                          ) : (
                            <Smartphone className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: ep.brandColor || project.brandColor || '#D95D39' }}
                            />
                            <span className="text-xs font-semibold text-stone-900 truncate">
                              {ep.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-stone-500 truncate mt-0.5">
                            {ep.code} · {endpointKindLabel(ep.kind)}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-stone-600 bg-white border border-line px-2 py-0.5 rounded-md tabular-nums shrink-0">
                        {epPages} 页
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="text-xs text-stone-400 py-3 text-center">
                  尚未配置端侧，所有需求默认归属项目主端。
                </div>
              )}
            </div>
          </section>

          {/* Delivery & Quick Links Card */}
          <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-stone-900">交付与快捷入口</h2>
              {onOpenVersions && (
                <button
                  type="button"
                  onClick={onOpenVersions}
                  className="text-[11px] font-medium text-brand-ink hover:text-brand-deep cursor-pointer"
                >
                  版本日志 →
                </button>
              )}
            </div>

            <div className="rounded-xl border border-line bg-canvas/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-stone-800">
                  <Tag className="w-3.5 h-3.5 text-brand" />
                  <span>{latestVersion ? '最新交付版本' : '尚未发布版本'}</span>
                </span>
                {latestVersion && (
                  <span className="font-mono font-bold text-emerald-700">{latestVersion.code}</span>
                )}
              </div>
              <div className="text-[11px] text-stone-500 leading-relaxed">
                {latestVersion
                  ? `${latestVersion.title || '正式版本'}${
                      formatDate(latestVersion.launchedDate || latestVersion.updatedAt)
                        ? ` · ${formatDate(latestVersion.launchedDate || latestVersion.updatedAt)}`
                        : ''
                    }`
                  : '定稿首个需求后，即可在「发布、分享与交付」中发布并生成对外评审快照。'}
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                {project.publicDomain ? (
                  <a
                    href={formatReviewOrigin(project.publicDomain)}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-white hover:bg-subtle px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 transition"
                  >
                    <Globe className="w-3 h-3 text-emerald-600" />
                    <span>打开评审站</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-white hover:bg-subtle px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 transition cursor-pointer"
                  >
                    <Globe className="w-3 h-3 text-stone-400" />
                    <span>绑定评审站域名</span>
                  </button>
                )}
                {onOpenSnapshots && (
                  <button
                    type="button"
                    onClick={onOpenSnapshots}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-white hover:bg-subtle px-2.5 py-1.5 text-[11px] font-semibold text-stone-700 transition cursor-pointer"
                  >
                    <Share2 className="w-3 h-3 text-brand" />
                    <span>快照分享</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {onOpenPageGraph && (
                <button
                  type="button"
                  onClick={onOpenPageGraph}
                  className="rounded-xl border border-line bg-white hover:bg-canvas hover:border-brand/50 p-2.5 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                    <GitFork className="w-3.5 h-3.5 text-brand" />
                    <span>页面关系网</span>
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">查看流转拓扑</div>
                </button>
              )}
              {onOpenEngineering && (
                <button
                  type="button"
                  onClick={onOpenEngineering}
                  className="rounded-xl border border-line bg-white hover:bg-canvas hover:border-brand/50 p-2.5 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                    <Code2 className="w-3.5 h-3.5 text-violet-600" />
                    <span>研发协同</span>
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">契约与问答</div>
                </button>
              )}
              {onOpenWorkOrders && (
                <button
                  type="button"
                  onClick={onOpenWorkOrders}
                  className="rounded-xl border border-line bg-white hover:bg-canvas hover:border-brand/50 p-2.5 text-left transition cursor-pointer col-span-2 flex items-center justify-between"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900">
                    <Layers className="w-3.5 h-3.5 text-brand" />
                    <span>协作工单</span>
                  </div>
                  <span className="text-[11px] text-stone-500 tabular-nums">
                    {loading ? '—' : `${activeWorkOrdersCount} 单进行中 →`}
                  </span>
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </PageContainer>
  );
}
