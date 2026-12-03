import { brandBadgeStyle } from '../lib/brand';
import { CollaborationActivityCard } from '../components/CollaborationActivityCard';
import { livePreviewHref, reviewSiteOrigin } from '../lib/review-links';
import { PageContainer } from '../components/ui/PageLayout';
import {
  ArrowRight,
  ExternalLink,
  FileText,
  FolderPlus,
  MessageSquareCode,
} from 'lucide-react';
import type { ProjectSummary, WorkbenchSessionUser } from '@persim/shared';
import type { TodoInboxItem } from '../lib/api';
import type { ProjectRoute } from '../types/nav';
import { mapNotificationTabToRoute } from '../lib/workbench-router';
import { useViewport } from '../hooks/useViewport';
import { TodosInboxCard } from './TodosInboxCard';
import { Button } from '../components/ui/Button';

interface CentralHomePageProps {
  projects: ProjectSummary[];
  loading: boolean;
  user?: WorkbenchSessionUser | null;
  onOpenProject: (projectId: string) => void;
  onOpenProjectRequirements: (projectId: string) => void;
  onOpenProjectRoute?: (projectId: string, route: ProjectRoute) => void;
  onNavigateTodo?: (item: TodoInboxItem) => void;
  onOpenNewProject?: () => void;
  onViewAllProjects: () => void;
}

export function CentralHomePage({
  projects: allProjects,
  loading,
  user,
  onOpenProject,
  onOpenProjectRequirements,
  onOpenProjectRoute,
  onNavigateTodo,
  onOpenNewProject,
  onViewAllProjects,
}: CentralHomePageProps) {
  const { isMobile } = useViewport();
  const projects = allProjects.filter((p) => p.status !== 'archived');

  const totalRequirements = projects.reduce((acc, p) => acc + (p.requirementCount ?? 0), 0);
  const totalPages = projects.reduce((acc, p) => acc + (p.pageCount ?? 0), 0);
  const totalOpenWorkOrders = projects.reduce((acc, p) => acc + (p.openWorkOrderCount ?? 0), 0);
  const totalOpenIssues = projects.reduce((acc, p) => acc + (p.openIssueCount ?? 0), 0);

  const greetingName = user?.displayName || user?.username || '产品负责人';

  const handleTodoNavigate = (item: TodoInboxItem) => {
    if (onNavigateTodo) {
      onNavigateTodo(item);
      return;
    }
    if (!item.projectId) return;
    if (onOpenProjectRoute) {
      onOpenProjectRoute(item.projectId, mapNotificationTabToRoute(item.targetTab));
    } else {
      onOpenProjectRequirements(item.projectId);
    }
  };

  if (isMobile) {
    return (
      <div className="px-4 py-4 space-y-5">
        {/* Compact Mobile Header */}
        <section className="space-y-3">
          <div>
            <div className="inline-flex items-center gap-1 text-[11px] font-medium text-brand mb-0.5">
              <span>让想法，长成好产品</span>
            </div>
            <h1 className="text-lg font-bold text-stone-900 tracking-tight">你好，{greetingName}</h1>
            <p className="text-xs text-stone-500 mt-0.5">
              {projects.length} 个项目 · {totalRequirements} 条需求 · {totalPages} 个原型页
            </p>
          </div>
          {onOpenNewProject && <div className="grid grid-cols-1 gap-2.5">
            <Button variant="primary" size="md" onClick={onOpenNewProject}>
              <FolderPlus className="w-4 h-4" />
              <span>新建项目</span>
            </Button>
          </div>}
        </section>

        {/* Horizontal Snap-Scroll Project Card Rail */}
        {/* What needs me comes before browsing projects. */}
        <TodosInboxCard onNavigateTodo={handleTodoNavigate} compact />
          <CollaborationActivityCard />

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-stone-700 uppercase tracking-wider">活跃项目</h2>
            <button
              type="button"
              onClick={onViewAllProjects}
              className="text-xs font-medium text-brand"
            >
              全部 ({projects.length})
            </button>
          </div>

          {loading ? (
            <div className="h-32 rounded-2xl bg-white border border-line animate-pulse" />
          ) : projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-6 text-center space-y-2">
              <div className="text-xs font-medium text-stone-600">{onOpenNewProject ? '还没有创建任何产品项目' : '暂无可访问的项目，请联系工作台管理员分配项目。'}</div>
              {onOpenNewProject && <button
                type="button"
                onClick={onOpenNewProject}
                className="inline-flex items-center gap-1 text-xs font-semibold text-brand"
              >
                <FolderPlus className="w-3.5 h-3.5" /> 立即新建第一个项目
              </button>}
            </div>
          ) : (
            <div className="ui-fade flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar -mx-4 px-4 pb-1">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onOpenProject(p.id)}
                  className="snap-start shrink-0 w-[264px] text-left rounded-2xl border border-line bg-white p-4 shadow-xs active:scale-[0.99] transition space-y-3"
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-sm font-bold"
                      style={brandBadgeStyle(p.brandColor || '#D95D39')}
                    >
                      {[...p.name][0]?.toUpperCase() || '项'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-stone-900 truncate">{p.name}</div>
                      <div className="text-[11px] text-stone-500 truncate">{p.company || '独立项目'}</div>
                    </div>
                  </div>
                  <p className="text-xs text-stone-500 line-clamp-2 min-h-[32px]">
                    {p.summary || '点击进入项目空间管理需求、原型与评审站发布。'}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-stone-500 pt-2 border-t border-stone-100">
                    <span>{p.requirementCount} 需求 · {p.pageCount} 原型</span>
                    <ArrowRight className="w-3.5 h-3.5 text-stone-400" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

      </div>
    );
  }


  // Desktop Plan A: 8:4 Personal Cockpit (mirrors ProjectOverview 1A rhythm)
  return (
    <PageContainer width="wide">
      {/* Top Identity Card + 4-Column KPI Ribbon */}
      <section className="rounded-2xl border border-line bg-white overflow-hidden">
        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-stone-900 tracking-tight">你好，{greetingName}</h1>
            <p className="text-xs text-stone-500 mt-1">
              跨项目工作驾驶舱 · 集中查看活跃项目进度、待决策事项与快捷直达入口
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button onClick={onViewAllProjects}>查看全部项目</Button>
            {onOpenNewProject && <Button variant="primary" icon={FolderPlus} onClick={onOpenNewProject}>
              <span>新建项目</span>
            </Button>}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-line bg-canvas/80 grid grid-cols-2 sm:grid-cols-4 gap-4 items-center">
          <button
            type="button"
            onClick={onViewAllProjects}
            className="text-left group cursor-pointer"
          >
            <div className="text-[11px] text-stone-500">活跃项目</div>
            <div className="text-base font-bold text-stone-900 group-hover:text-brand-ink transition mt-0.5 tabular-nums">
              {projects.length}
              <span className="text-[11px] font-normal text-stone-400 ml-1">个</span>
            </div>
          </button>

          <div>
            <div className="text-[11px] text-stone-500">进行中工单</div>
            <div
              className={`text-base font-bold mt-0.5 tabular-nums ${
                totalOpenWorkOrders > 0 ? 'text-brand-ink' : 'text-stone-900'
              }`}
            >
              {totalOpenWorkOrders}
              <span className="text-[11px] font-normal text-stone-400 ml-1">单</span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-stone-500">需求与原型</div>
            <div className="text-base font-bold text-stone-900 mt-0.5 tabular-nums">
              {totalRequirements}
              <span className="text-[11px] font-normal text-stone-400 mx-1">需求 ·</span>
              {totalPages}
              <span className="text-[11px] font-normal text-stone-400 ml-1">页</span>
            </div>
          </div>

          <div>
            <div className="text-[11px] text-stone-500">待解联调问题</div>
            <div
              className={`text-base font-bold mt-0.5 tabular-nums ${
                totalOpenIssues > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {totalOpenIssues}
              <span className="text-[11px] font-normal text-stone-400 ml-1">
                {totalOpenIssues > 0 ? '项待处理' : '无阻塞'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Main 8:4 Cockpit Grid: Projects (Left 8) + Pending Inbox (Right 4) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-8 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-900">我的项目空间</h2>
            <button
              type="button"
              onClick={onViewAllProjects}
              className="text-xs font-medium text-brand hover:text-brand-ink inline-flex items-center gap-1"
            >
              <span>全部项目 ({allProjects.length})</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((k) => (
                <div key={k} className="h-44 rounded-2xl border border-line bg-white animate-pulse" />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-stone-700">暂无项目空间</div>
              <p className="text-xs text-stone-500">{onOpenNewProject ? '创建一个项目，开始用需求完整度体检和草稿自动留档' : '请联系工作台管理员分配项目。'}</p>
              {onOpenNewProject && <Button icon={FolderPlus} onClick={onOpenNewProject}>
                <span>新建第一个项目</span>
              </Button>}
            </div>
          ) : (
            <div className="ui-fade grid grid-cols-1 md:grid-cols-2 gap-4">
              {projects.map((p) => (
                <div
                  key={p.id}
                  onClick={() => onOpenProject(p.id)}
                  className="group cursor-pointer rounded-2xl border border-line bg-white hover:border-brand-border hover:shadow-md hover:shadow-brand/5 transition p-5 flex flex-col justify-between gap-3.5"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center text-sm font-bold shadow-xs"
                          style={brandBadgeStyle(p.brandColor || '#D95D39')}
                        >
                          {[...p.name][0]?.toUpperCase() || '项'}
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-stone-900 truncate group-hover:text-brand-ink transition">
                            {p.name}
                          </h3>
                          <p className="text-xs text-stone-500 truncate">{p.company || '独立项目'}</p>
                        </div>
                      </div>
                      {p.openWorkOrderCount > 0 && (
                        <span className="shrink-0 rounded-full bg-brand-soft border border-brand-border px-2 py-0.5 text-[10.5px] font-semibold text-brand-ink tabular-nums">
                          {p.openWorkOrderCount} 工单
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-600 line-clamp-2 leading-relaxed min-h-[34px]">
                      {p.summary || '点击进入项目工作区，管理需求 PRD、交互原型与评审站发布配置。'}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500 tabular-nums">
                      <span>
                        <strong className="text-stone-800">{p.requirementCount}</strong> 需求
                      </span>
                      <span>
                        <strong className="text-stone-800">{p.pageCount}</strong> 原型
                      </span>
                      {p.openIssueCount > 0 && (
                        <span className="text-amber-700 font-medium">
                          <strong>{p.openIssueCount}</strong> 待解联调
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Quick-Action Footer */}
                  <div className="pt-3 border-t border-line/70 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProjectRequirements(p.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas hover:border-brand-border hover:bg-brand-soft hover:text-brand-ink px-2 py-1 text-[11px] font-medium text-stone-600 transition"
                      >
                        <FileText className="w-3 h-3" />
                        <span>需求</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onOpenProjectRoute) onOpenProjectRoute(p.id, 'work-orders');
                          else onOpenProject(p.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas hover:border-brand-border hover:bg-brand-soft hover:text-brand-ink px-2 py-1 text-[11px] font-medium text-stone-600 transition"
                      >
                        <MessageSquareCode className="w-3 h-3" />
                        <span>工单</span>
                      </button>
                      {onOpenProjectRoute && <button className="rounded-lg border border-line px-2 py-1 text-xs" onClick={e=>{e.stopPropagation();onOpenProjectRoute(p.id,'materials');}}>项目资料</button>}
                      <a
                        href={p.publicDomain ? (reviewSiteOrigin(p.publicDomain) ?? undefined) : livePreviewHref(p.slug)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 px-2 py-1 text-[11px] font-medium text-stone-600 transition"
                        title={p.publicDomain ? `打开评审站 ${p.publicDomain}` : '打开实时预览'}
                      >
                        <span>{p.publicDomain ? '评审站' : '实时预览'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <button type="button" onClick={e => { e.stopPropagation(); onOpenProject(p.id); }} className="inline-flex items-center gap-1 text-xs text-brand font-medium opacity-80 group-hover:opacity-100 shrink-0">
                      打开项目
                      <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right 4 Columns: Sticky Actionable Inbox */}
        <aside className="space-y-4 xl:col-span-4">
          <TodosInboxCard onNavigateTodo={handleTodoNavigate} compact />
          <CollaborationActivityCard />
        </aside>
      </div>
    </PageContainer>
  );
}
