import { livePreviewHref, reviewSiteHref } from '../lib/review-links';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { APP_VERSION } from '../lib/app-version';
import { PersonalPushModal } from '../components/PersonalPushModal';
import {
  Bell,
  BookOpen,
  Bot,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  Command,
  ExternalLink,
  FileText,
  FolderKanban,
  GitBranch,
  Home,
  Layers,
  LayoutDashboard,
  LogOut,
  MessageSquareCode,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Tag,
} from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import type { AuthUser, NotificationItem } from '../lib/api';
import {
  CENTRAL_ROUTE_LABELS,
  PROJECT_ROUTE_LABELS,
  type AppLocation,
  type CentralRoute,
  type ProjectRoute, pageMotionKey } from '../types/nav';


interface DesktopShellProps {
  location: AppLocation;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  user: AuthUser | null;
  notifications?: NotificationItem[];
  unreadCount?: number;
  onRefreshNotifications?: () => void;
  onMarkAllNotificationsRead?: () => void;
  onSelectNotification?: (item: NotificationItem) => void;
  onLogout: () => Promise<void>;
  onNavigateCentral: (route: CentralRoute) => void;
  onNavigateProject: (projectId: string, route: ProjectRoute) => void;
  onOpenSearch: () => void;
  onOpenConnectAgent?: () => void;
  onOpenNewProject: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  children: ReactNode;
}

const SIDEBAR_STORAGE_KEY = 'suria_pm_v2_sidebar_collapsed';

export function DesktopShell({
  location,
  projects,
  activeProject,
  user,
  notifications = [],
  unreadCount = 0,
  onRefreshNotifications,
  onMarkAllNotificationsRead,
  onSelectNotification,
  onLogout,
  onNavigateCentral,
  onNavigateProject,
  onOpenSearch,
  onOpenConnectAgent,
  onOpenNewProject,
  onNotify,
  children,
}: DesktopShellProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      // ignore storage quota errors
    }
  }, [collapsed]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDocClick = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [switcherOpen]);

  useEffect(() => {
    if (!notifOpen) return;
    const onDocClick = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [notifOpen]);

  const filteredProjects = useMemo(() => {
    const q = switcherQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.company || '').toLowerCase().includes(q) ||
        (p.slug || '').toLowerCase().includes(q)
    );
  }, [projects, switcherQuery]);

  const handleLogoutClick = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const centralNavItems: { route: CentralRoute; label: string; group: string; icon: typeof Home }[] = [
    { route: 'home', label: '首页工作台', group: '工作台', icon: Home },
    { route: 'projects', label: '全部项目', group: '项目', icon: FolderKanban },
    { route: 'standards', label: '通用规范中心', group: '规范与方法', icon: Sparkles },
    { route: 'skills', label: '产品方法库', group: '规范与方法', icon: BookOpen },
    { route: 'system', label: '系统与站点设置', group: '系统', icon: SlidersHorizontal },
  ];

  // v1.0.1: 9-item lifecycle navigation grouped by stage (Overview / Plan & Author / Build & Deliver / Admin).
  const projectNavItems: {
    route: ProjectRoute;
    label: string;
    group: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    badgeTone?: 'brand' | 'amber';
  }[] = [
    { route:'materials',label:PROJECT_ROUTE_LABELS.materials,group:'概览',icon:FileText },
    { route: 'overview', label: PROJECT_ROUTE_LABELS.overview, group: '概览', icon: LayoutDashboard },
    { route: 'versions', label: PROJECT_ROUTE_LABELS.versions, group: '规划与创作', icon: Tag },
    { route: 'endpoints', label: PROJECT_ROUTE_LABELS.endpoints, group: '规划与创作', icon: Layers },
    { route: 'requirements', label: PROJECT_ROUTE_LABELS.requirements, group: '规划与创作', icon: FileText },
    { route: 'page-graph', label: PROJECT_ROUTE_LABELS['page-graph'], group: '规划与创作', icon: Network },
    {
      route: 'work-orders',
      label: PROJECT_ROUTE_LABELS['work-orders'],
      group: '规划与创作',
      icon: MessageSquareCode,
      badge: activeProject?.openWorkOrderCount,
      badgeTone: 'brand',
    },
    {
      route: 'engineering',
      label: PROJECT_ROUTE_LABELS.engineering,
      group: '研发与交付',
      icon: GitBranch,
      badge: activeProject?.openIssueCount,
      badgeTone: 'amber',
    },
    { route: 'delivery', label: PROJECT_ROUTE_LABELS.delivery, group: '研发与交付', icon: Camera },
    { route: 'settings', label: PROJECT_ROUTE_LABELS.settings, group: '管理', icon: Settings },
  ];

  const currentTitle =
    location.scope === 'central'
      ? CENTRAL_ROUTE_LABELS[location.route]
      : PROJECT_ROUTE_LABELS[location.route];

  return (
    <div className="min-h-screen flex bg-canvas text-stone-900">
      {/* Collapsible Left Sidebar */}
      <aside
        className={`shrink-0 sticky top-0 h-screen flex flex-col border-r border-line bg-white transition-[width] duration-[var(--dur-base)] ease-[var(--ease-standard)] z-30 ${
          collapsed ? 'w-[68px]' : 'w-[240px]'
        }`}
      >
        {/* Top WorkspaceSwitcher */}
        <div className="relative px-2.5 pt-2.5 pb-2 border-b border-line/70" ref={switcherRef}>
          <button
            type="button"
            onClick={() => {
              setSwitcherOpen((v) => !v);
              setSwitcherQuery('');
            }}
            className={`w-full flex items-center gap-2.5 rounded-lg px-2 py-2 text-left transition hover:bg-canvas ${
              switcherOpen ? 'bg-canvas' : ''
            }`}
            title={activeProject ? activeProject.name : '柿柿 AI · 产品工作台'}
          >
            <span
              className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-xs font-bold text-white shadow-xs"
              style={{
                backgroundColor:
                  location.scope === 'project' && activeProject ? activeProject.brandColor || '#D95D39' : '#D95D39',
              }}
            >
              {location.scope === 'project' && activeProject
                ? [...activeProject.name][0]?.toUpperCase() || '项'
                : '柿'}
            </span>
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-stone-900 truncate leading-tight">
                    {location.scope === 'project' && activeProject ? activeProject.name : '柿柿 AI'}
                  </div>
                  <div className="text-[11px] text-stone-500 truncate leading-tight mt-0.5">
                    {location.scope === 'project' && activeProject
                      ? activeProject.company || '项目空间'
                      : '产品工作台'}
                  </div>
                </div>
                <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
              </>
            )}
          </button>

          {/* Popover */}
          {switcherOpen && (
            <div className="ui-pop origin-top-left absolute left-2.5 top-[58px] w-[280px] rounded-xl border border-line bg-white shadow-xl shadow-stone-900/10 p-2 z-50">
              <div className="relative mb-2">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={switcherQuery}
                  onChange={(e) => setSwitcherQuery(e.target.value)}
                  placeholder="快速切换项目..."
                  className="w-full rounded-lg border border-line bg-canvas pl-8 pr-3 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 focus:border-brand focus:bg-white focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  onNavigateCentral('home');
                  setSwitcherOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  location.scope === 'central'
                    ? 'bg-brand-soft text-brand-ink font-semibold'
                    : 'text-stone-700 hover:bg-canvas'
                }`}
              >
                <span className="w-6 h-6 rounded-md bg-brand-ink text-white flex items-center justify-center text-[11px] font-bold">
                  柿
                </span>
                <span className="flex-1 truncate">柿柿 AI · 产品工作台</span>
                {location.scope === 'central' && <Check className="w-3.5 h-3.5 text-brand" />}
              </button>

              <div className="my-2 border-t border-line/70" />
              <div className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-stone-400">
                项目空间 ({filteredProjects.length})
              </div>

              <div className="max-h-60 overflow-y-auto space-y-0.5">
                {filteredProjects.length === 0 ? (
                  <div className="px-2.5 py-4 text-center text-xs text-stone-400">未找到匹配项目</div>
                ) : (
                  filteredProjects.map((project) => {
                    const isActive = location.scope === 'project' && location.projectId === project.id;
                    return (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => {
                          onNavigateProject(project.id, 'overview');
                          setSwitcherOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                          isActive ? 'bg-brand-soft text-stone-900 font-semibold' : 'text-stone-700 hover:bg-canvas'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: project.brandColor || '#D95D39' }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{project.name}</div>
                          <div className="text-[10px] text-stone-400 truncate">
                            {project.requirementCount} 需求 · {project.pageCount} 原型
                          </div>
                        </div>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                            project.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-stone-100 text-stone-500'
                          }`}
                        >
                          {project.status === 'active' ? '进行中' : '归档'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-2 pt-2 border-t border-line/70">
                <button
                  type="button"
                  onClick={() => {
                    setSwitcherOpen(false);
                    onOpenNewProject();
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-brand hover:bg-brand-soft transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>新建项目</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Navigation Menu */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {location.scope === 'central' ? (
            centralNavItems.map((item, idx) => {
              const Icon = item.icon;
              const active = location.route === item.route;
              // v2.13: one heading per group, not one per item.
              const firstInGroup = idx === 0 || centralNavItems[idx - 1].group !== item.group;
              return (
                <div key={item.route} className={`space-y-1 ${firstInGroup ? '' : '-mt-3'}`}>
                  {!collapsed && firstInGroup && (
                    <div className="px-2.5 text-[11px] font-medium text-stone-400">{item.group}</div>
                  )}
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onNavigateCentral(item.route)}
                    title={collapsed ? item.label : undefined}
                    className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition ${
                      active
                        ? 'bg-brand-soft text-brand-ink font-semibold'
                        : 'text-stone-600 hover:bg-canvas hover:text-stone-900'
                    } ${collapsed ? 'justify-center' : ''}`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand' : 'text-stone-400'}`} />
                    {!collapsed && <span className="ui-fade ui-fade-late truncate whitespace-nowrap">{item.label}</span>}
                  </button>
                </div>
              );
            })
          ) : (
            <div className="space-y-1">
              {projectNavItems.map((item, idx) => {
                const Icon = item.icon;
                const active = location.route === item.route;
                const firstInGroup = idx === 0 || projectNavItems[idx - 1].group !== item.group;
                const badgeCount = item.badge && item.badge > 0 ? item.badge : 0;
                return (
                  <div key={item.route} className={firstInGroup && idx > 0 ? 'pt-3' : ''}>
                  {!collapsed && firstInGroup && (
                    <div className="px-2.5 pb-1 text-[11px] font-medium text-stone-400">{item.group}</div>
                  )}
                  {collapsed && firstInGroup && idx > 0 && <div className="mx-2.5 mb-2 border-t border-line/70" aria-hidden />}
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onNavigateProject(location.projectId, item.route)}
                    title={collapsed ? `${item.label}${badgeCount > 0 ? ` (${badgeCount})` : ''}` : undefined}
                    className={`relative w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition ${
                      active
                        ? 'bg-brand-soft text-brand-ink font-semibold'
                        : 'text-stone-600 hover:bg-canvas hover:text-stone-900'
                    } ${collapsed ? 'justify-center' : ''}`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-brand' : 'text-stone-400'}`} />
                    {!collapsed && (
                      <span className="ui-fade ui-fade-late flex-1 text-left truncate whitespace-nowrap">
                        {item.label}
                      </span>
                    )}
                    {!collapsed && badgeCount > 0 && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums ${
                          item.badgeTone === 'amber'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-brand-soft text-brand-ink border border-brand-border'
                        }`}
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                    {collapsed && badgeCount > 0 && (
                      <span className="absolute top-0 right-0 rounded-full bg-brand-soft px-1 text-[9px] font-bold text-brand-ink">{badgeCount > 99 ? '99+' : badgeCount}</span>
                    )}
                  </button>
                  </div>
                );
              })}
            </div>
          )}
        </nav>

        {/* Bottom Sidebar Footer */}
        <div className="p-2.5 border-t border-line/70 space-y-2">
          {user && !collapsed && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-canvas border border-line/80 px-2.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-full bg-brand-soft border border-brand-border text-brand-ink flex items-center justify-center text-[11px] font-bold shrink-0">
                  {[...(user.displayName || user.username || 'U')][0]?.toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-stone-800 truncate">
                    {user.displayName || user.username}
                  </div>
                  <div className="text-[10px] text-stone-400 truncate">@{user.username}</div>
                </div>
              </div>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogoutClick}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-stone-500 hover:text-brand-ink hover:bg-brand-soft disabled:opacity-50 transition shrink-0"
                title="退出登录"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>退出</span>
              </button>
            </div>
          )}

          {user && collapsed && (
            <button aria-label={`退出登录 (${user.displayName || user.username})`}
              type="button"
              disabled={loggingOut}
              onClick={handleLogoutClick}
              className="w-full p-1.5 rounded-lg text-stone-400 hover:text-brand-ink hover:bg-brand-soft transition flex items-center justify-center"
              title={`退出登录 (${user.displayName || user.username})`}
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}

          <div className="flex items-center justify-between gap-2">
            {!collapsed && (
              <button
                type="button"
                onClick={() => onNavigateCentral('home')}
                className="text-[11px] text-stone-400 hover:text-stone-700 px-2 py-1 rounded transition truncate"
              >
                {location.scope === 'project' ? '← 返回工作台首页' : `柿柿 AI · v${APP_VERSION}`}
              </button>
            )}
            <button aria-label={collapsed ? '展开侧边栏' : '收起侧边栏'}
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-canvas transition mx-auto"
              title={collapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Crisp 52px Sticky Topbar */}
        <header className="sticky top-0 z-20 h-[52px] shrink-0 border-b border-line bg-white/90 backdrop-blur-md px-5 flex items-center justify-between gap-4">
          {/* Left Breadcrumb */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => onNavigateCentral('home')}
              className="text-xs text-stone-500 hover:text-stone-900 transition shrink-0"
            >
              柿柿 AI
            </button>
            {location.scope === 'project' && activeProject && (
              <>
                <span className="text-stone-300">/</span>
                <button
                  type="button"
                  onClick={() => onNavigateProject(activeProject.id, 'overview')}
                  className="text-xs font-medium text-stone-700 hover:text-stone-900 truncate max-w-[160px]"
                >
                  {activeProject.name}
                </button>
              </>
            )}
            <span className="text-stone-300">/</span>
            <span className="text-xs font-semibold text-stone-900 truncate">{currentTitle}</span>
          </div>

          {/* Right Controls: Cmd+K + Project Preview Link + Connect Agent + Notifications */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenSearch}
              className="flex items-center gap-2 rounded-lg border border-line bg-canvas/80 hover:bg-canvas px-3 py-1.5 text-xs text-stone-500 transition"
            >
              <Search className="w-3.5 h-3.5 text-stone-400" />
              <span className="hidden lg:inline">全局搜索项目或需求...</span>
              <kbd className="inline-flex items-center gap-0.5 rounded bg-white border border-line px-1.5 py-0.5 text-[10px] font-medium text-stone-500">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            {location.scope === 'project' && activeProject && (
              <a
                href={
                  activeProject.publicDomain ? reviewSiteHref(activeProject.publicDomain) : livePreviewHref(activeProject.slug)
                }
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 hover:bg-emerald-100/80 text-emerald-700 px-2.5 py-1.5 text-xs font-semibold transition"
                title={
                  activeProject.publicDomain
                    ? `打开评审站（${activeProject.publicDomain}）`
                    : '打开实时预览'
                }
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span className="hidden md:inline">
                  {activeProject.publicDomain ? '评审站' : '实时预览'}
                </span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            )}

            {onOpenConnectAgent && (
              <button
                type="button"
                onClick={onOpenConnectAgent}
                className="inline-flex items-center gap-1.5 rounded-lg border border-brand-border bg-brand-soft/70 hover:bg-brand-soft text-brand-ink px-2.5 py-1.5 text-xs font-semibold transition"
                title="连接 Agent（工作台 MCP 设备短码配对）"
              >
                <Bot className="w-3.5 h-3.5" />
                <span className="hidden md:inline">连接 Agent</span>
              </button>
            )}

            {/* Notification Bell + Dropdown */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next) onRefreshNotifications?.();
                }}
                className={`relative w-8 h-8 rounded-lg border flex items-center justify-center transition ${
                  notifOpen
                    ? 'border-brand-border bg-brand-soft text-brand-ink'
                    : 'border-line bg-white hover:bg-canvas text-stone-600'
                }`}
                title="站内通知"
                aria-label="站内通知"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="ui-check ui-num absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-brand-ink text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-xs">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="ui-pop origin-top-right absolute right-0 top-10 w-[340px] rounded-2xl border border-line bg-white shadow-2xl shadow-stone-900/10 overflow-hidden z-50">
                  <div className="px-3.5 py-2.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-brand" />
                      <span className="text-xs font-bold text-stone-900">站内通知</span>
                      {unreadCount > 0 && (
                        <span className="rounded-full bg-brand-soft text-brand-ink border border-brand-border px-1.5 py-0.5 text-[10px] font-bold">
                          {unreadCount} 未读
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          setPushModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-stone-600 hover:border-brand hover:text-brand transition"
                      >
                        <span>消息推送设置</span>
                      </button>
                      {unreadCount > 0 && onMarkAllNotificationsRead && (
                        <button
                          type="button"
                          onClick={() => onMarkAllNotificationsRead()}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-brand hover:text-brand-ink transition"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span>全部已读</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[360px] overflow-y-auto divide-y divide-line/60">
                    {notifications.length === 0 ? (
                      <div className="py-10 text-center text-xs text-stone-400">
                        暂无通知记录。项目动态会显示在这里。
                      <button type="button" className="ml-2 text-brand-ink underline" onClick={() => { setNotifOpen(false); setPushModalOpen(true); }}>消息推送设置</button>
                      </div>
                    ) : (
                      notifications.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onSelectNotification?.(item);
                          }}
                          className={`w-full text-left px-3.5 py-2.5 hover:bg-canvas transition flex items-start gap-2.5 ${
                            item.isRead ? 'opacity-70' : 'bg-brand-soft/30'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                              item.isRead ? 'bg-stone-300' : 'bg-brand'
                            }`}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-xs font-semibold text-stone-900 line-clamp-1">
                              {item.isRead ? '已读' : '未读'} · {item.title}
                            </div>
                            {item.body && (
                              <div className="text-[11px] text-stone-500 line-clamp-2 leading-relaxed">
                                {item.body}
                              </div>
                            )}
                            <div className="text-[10px] text-stone-400">
                              {new Date(item.createdAt).toLocaleString('zh-CN', {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 min-w-0">
          {/* v2.13: a soft fade tells the eye the page changed; keyed per page component (pageMotionKey),
              so in-page selection and sub-tabs never re-mount the page. */}
          <div key={pageMotionKey(location)} className="ui-fade">
            {children}
          </div>
        </main>
      </div>
      <PersonalPushModal
        open={pushModalOpen}
        onClose={() => setPushModalOpen(false)}
        apiBase="/api/notifications/push-channel"
        brandColor="#D95D39"
        title="消息推送设置"
        onNotify={onNotify}
      />
    </div>
  );
}
