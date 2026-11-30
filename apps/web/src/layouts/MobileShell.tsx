import { brandBadgeStyle } from '../lib/brand';
import { livePreviewHref, reviewSiteHref } from '../lib/review-links';
import { useMemo, useState, type ReactNode } from 'react';
import {
  BellRing,
  Bell,
  BookOpen,
  Bot,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  FileText,
  FolderKanban,
  GitBranch,
  Home,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareCode,
  Network,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { PersonalPushModal } from '../components/PersonalPushModal';
import type { AuthUser, NotificationItem } from '../lib/api';
import {
  CENTRAL_ROUTE_LABELS,
  PROJECT_ROUTE_LABELS,
  type AppLocation,
  type CentralRoute,
  type ProjectRoute, pageMotionKey } from '../types/nav';

interface MobileShellProps {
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

export function MobileShell({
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
  children,
  onNotify,
}: MobileShellProps) {
  const [sheetMode, setSheetMode] = useState<'none' | 'switcher' | 'menu' | 'notifications'>('none');
  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);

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

  const centerTitle =
    location.scope === 'central'
      ? CENTRAL_ROUTE_LABELS[location.route]
      : PROJECT_ROUTE_LABELS[location.route];

  const isMenuActive =
    sheetMode === 'menu' ||
    (location.scope === 'central' && (location.route === 'system' || location.route === 'standards')) ||
    (location.scope === 'project' &&
      (location.route === 'versions' ||
        location.route === 'endpoints' ||
        location.route === 'flows' ||
        location.route === 'page-graph' ||
        location.route === 'delivery' ||
        location.route === 'engineering' ||
        location.route === 'settings'));

  const handleLogoutClick = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      setSheetMode('none');
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-stone-900">
      {/* Compact 52px Sticky Top App Bar */}
      <header className="sticky top-0 z-30 h-[52px] shrink-0 border-b border-line bg-white/90 backdrop-blur-md px-3 flex items-center justify-between gap-2">
        {/* Left Workspace/Project Switcher Pill */}
        <button
          type="button"
          onClick={() => {
            setSwitcherQuery('');
            setSheetMode('switcher');
          }}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas active:bg-subtle pl-1.5 pr-2.5 py-1 max-w-[144px]"
        >
          <span
            className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[10px] font-bold"
            style={brandBadgeStyle(location.scope === 'project' && activeProject ? activeProject.brandColor || '#D95D39' : '#D95D39')}
          >
            {location.scope === 'project' && activeProject
              ? [...activeProject.name][0]?.toUpperCase() || '项'
              : '柿'}
          </span>
          <span className="text-xs font-semibold text-stone-800 truncate">
            {location.scope === 'project' && activeProject ? activeProject.name : '柿柿 AI'}
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
        </button>

        {/* Center Concise Title */}
        <div className="text-sm font-semibold text-stone-900 truncate text-center flex-1">
          {centerTitle}
        </div>

        {/* Right Controls: Connect Agent + Notification Bell + Search Icon */}
        <div className="flex items-center gap-0.5 shrink-0">
          {onOpenConnectAgent && (
            <button
              type="button"
              onClick={onOpenConnectAgent}
              className="w-9 h-9 rounded-full flex items-center justify-center text-brand-ink active:bg-brand-soft"
              aria-label="连接 Agent"
              title="连接 Agent"
            >
              <Bot className="w-[18px] h-[18px]" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSheetMode('notifications');
              onRefreshNotifications?.();
            }}
            className="relative w-9 h-9 rounded-full flex items-center justify-center text-stone-600 active:bg-canvas"
            aria-label="站内通知"
          >
            <Bell className="w-[18px] h-[18px]" />
            {unreadCount > 0 && (
              <span className="ui-check ui-num absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-brand-ink text-white text-[9px] font-bold flex items-center justify-center leading-none">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onOpenSearch}
            className="w-9 h-9 rounded-full flex items-center justify-center text-stone-600 active:bg-canvas"
            aria-label="全局搜索"
          >
            <Search className="w-[18px] h-[18px]" />
          </button>
        </div>
      </header>

      {/* Scrollable Main Content (with space for bottom tab bar) */}
      <main className="flex-1 pb-[76px]">
          {/* v2.13: a soft fade tells the eye the page changed; keyed per page component (pageMotionKey),
              so in-page selection and sub-tabs never re-mount the page. */}
          <div key={pageMotionKey(location)} className="ui-fade">
            {children}
          </div>
        </main>

      {/* Fixed Frosted 4-Tab Bottom Navigation Bar */}
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-line bg-white/90 backdrop-blur-lg safe-pb">
        <div className="grid grid-cols-4 pt-1.5 px-1">
          {location.scope === 'central' ? (
            <>
              <TabButton
                active={location.route === 'home' && sheetMode === 'none'}
                icon={<Home className="w-5 h-5" />}
                label="工作"
                onClick={() => {
                  setSheetMode('none');
                  onNavigateCentral('home');
                }}
              />
              <TabButton
                active={location.route === 'projects' && sheetMode === 'none'}
                icon={<FolderKanban className="w-5 h-5" />}
                label="项目"
                onClick={() => {
                  setSheetMode('none');
                  onNavigateCentral('projects');
                }}
              />
              <TabButton
                active={location.route === 'skills' && sheetMode === 'none'}
                icon={<BookOpen className="w-5 h-5" />}
                label="方法库"
                onClick={() => {
                  setSheetMode('none');
                  onNavigateCentral('skills');
                }}
              />
              <TabButton
                active={isMenuActive}
                icon={<Menu className="w-5 h-5" />}
                label="菜单"
                onClick={() => setSheetMode(sheetMode === 'menu' ? 'none' : 'menu')}
              />
            </>
          ) : (
            <>
              <TabButton
                active={location.route === 'overview' && sheetMode === 'none'}
                icon={<LayoutDashboard className="w-5 h-5" />}
                label="概览"
                onClick={() => {
                  setSheetMode('none');
                  onNavigateProject(location.projectId, 'overview');
                }}
              />
              <TabButton
                active={location.route === 'requirements' && sheetMode === 'none'}
                icon={<FileText className="w-5 h-5" />}
                label="需求"
                onClick={() => {
                  setSheetMode('none');
                  onNavigateProject(location.projectId, 'requirements');
                }}
              />
              <TabButton
                active={location.route === 'work-orders' && sheetMode === 'none'}
                icon={<MessageSquareCode className="w-5 h-5" />}
                label="工单"
                pending={activeProject?.openWorkOrderCount}
                onClick={() => {
                  setSheetMode('none');
                  onNavigateProject(location.projectId, 'work-orders');
                }}
              />
              <TabButton
                active={isMenuActive}
                icon={<Menu className="w-5 h-5" />}
                label="菜单"
                onClick={() => setSheetMode(sheetMode === 'menu' ? 'none' : 'menu')}
              />
            </>
          )}
        </div>
      </nav>

      {/* Native Bottom Sheet Backdrop & Panel */}
      {sheetMode !== 'none' && (
        <div className="ui-overlay ui-overlay-bottom fixed inset-0 z-50 flex flex-col justify-end">
          <div
            className="absolute inset-0 bg-stone-900/40"
            onClick={() => setSheetMode('none')}
          />
          <div className="relative rounded-t-2xl bg-white shadow-2xl max-h-[82vh] flex flex-col overflow-hidden safe-pb-sheet">
            {/* Drag Handle */}
            <div data-sheet-handle className="flex touch-none justify-center pt-3 pb-2">
              <div className="w-10 h-1 rounded-full bg-stone-200" />
            </div>

            <div className="flex items-center justify-between px-4 py-2 border-b border-line/70">
              <div className="text-sm font-semibold text-stone-900">
                {sheetMode === 'switcher'
                  ? '切换工作区与项目'
                  : sheetMode === 'notifications'
                    ? '站内通知'
                    : '更多功能与导航'}
              </div>
              <div className="flex items-center gap-2">
                {sheetMode === 'notifications' && unreadCount > 0 && onMarkAllNotificationsRead && (
                  <button
                    type="button"
                    onClick={() => onMarkAllNotificationsRead()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>全部已读</span>
                  </button>
                )}
                <button aria-label="关闭" title="关闭"
                  type="button"
                  onClick={() => setSheetMode('none')}
                  className="p-1.5 rounded-full text-stone-400 active:bg-stone-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto px-4 py-3 space-y-4">
              {sheetMode === 'notifications' && (
                <div className="space-y-2">
                  {notifications.length === 0 ? (
                    <div className="py-10 text-center text-xs text-stone-400">
                      暂无站内通知。项目动态会显示在这里。
                      <button type="button" className="ml-2 text-brand-ink underline" onClick={() => { setSheetMode('none'); setPushModalOpen(true); }}>消息推送设置</button>
                    </div>
                  ) : (
                    notifications.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSheetMode('none');
                          onSelectNotification?.(item);
                        }}
                        className={`w-full text-left rounded-xl border p-3 transition flex items-start gap-2.5 ${
                          item.isRead
                            ? 'border-line/70 bg-white opacity-75'
                            : 'border-brand-border bg-brand-soft/50'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                            item.isRead ? 'bg-stone-300' : 'bg-brand'
                          }`}
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="text-xs font-semibold text-stone-900">{item.isRead ? '已读' : '未读'} · {item.title}</div>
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
              )}

              {sheetMode === 'menu' && (
                <>
                  {/* Quick Primary Actions (creating a project is a central action, not a project one) */}
                  {location.scope === 'central' && (
                  <div className="grid grid-cols-1 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSheetMode('none');
                        onOpenNewProject();
                      }}
                      className="flex items-center justify-center gap-2 rounded-xl bg-brand-ink active:bg-brand-deep text-white py-3 text-xs font-semibold shadow-xs"
                    >
                      <Plus className="w-4 h-4" />
                      <span>新建项目</span>
                    </button>
                  </div>
                  )}

                  {location.scope === 'project' && activeProject && (
                    <div className="flex flex-wrap gap-3 text-sm font-semibold text-brand-ink">
                      <a href={livePreviewHref(activeProject.slug)} target="_blank" rel="noopener noreferrer">实时预览</a>
                      {activeProject.publicDomain && (
                        <a href={reviewSiteHref(activeProject.publicDomain)} target="_blank" rel="noopener noreferrer">打开评审站</a>
                      )}
                    </div>
                  )}

                  {/* Secondary Routes */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-stone-400 px-1 pb-1">
                      {location.scope === 'project' ? '项目二级页面' : '系统与配置'}
                    </div>
                    {location.scope === 'project' ? (
                      <>
                        <SheetRow icon={<Layers className="w-4 h-4"/>} label={PROJECT_ROUTE_LABELS.materials} active={location.route==='materials'}
                          onClick={()=>{setSheetMode('none');onNavigateProject(location.projectId,'materials');}}/>
                        <SheetRow
                          icon={<Tag className="w-4 h-4 text-emerald-600" />}
                          label={PROJECT_ROUTE_LABELS.versions}
                          active={location.route === 'versions'}
                          onClick={() => {
                            setSheetMode('none');
                            onNavigateProject(location.projectId, 'versions');
                          }}
                        />
                        <SheetRow
                          icon={<Layers className="w-4 h-4 text-brand" />}
                          label={PROJECT_ROUTE_LABELS.endpoints}
                          active={location.route === 'endpoints'}
                          onClick={() => {
                            setSheetMode('none');
                            onNavigateProject(location.projectId, 'endpoints');
                          }}
                        />
                        <SheetRow icon={<GitBranch className="w-4 h-4 text-brand"/>} label={PROJECT_ROUTE_LABELS.flows}
                          active={location.route==='flows'} onClick={()=>{setSheetMode('none');onNavigateProject(location.projectId,'flows')}}/>
                        <SheetRow
                          icon={<Network className="w-4 h-4 text-brand" />}
                          label={PROJECT_ROUTE_LABELS['page-graph']}
                          active={location.route === 'page-graph'}
                          onClick={() => {
                            setSheetMode('none');
                            onNavigateProject(location.projectId, 'page-graph');
                          }}
                        />
                        <SheetRow
                          icon={<GitBranch className="w-4 h-4 text-brand" />}
                          label={PROJECT_ROUTE_LABELS.engineering}
                          pending={activeProject?.openIssueCount}
                          active={location.route === 'engineering'}
                          onClick={() => {
                            setSheetMode('none');
                            onNavigateProject(location.projectId, 'engineering');
                          }}
                        />
                        <SheetRow
                          icon={<Camera className="w-4 h-4 text-indigo-600" />}
                          label={PROJECT_ROUTE_LABELS.delivery}
                          active={location.route === 'delivery'}
                          onClick={() => {
                            setSheetMode('none');
                            onNavigateProject(location.projectId, 'delivery');
                          }}
                        />
                        <SheetRow
                          icon={<Settings className="w-4 h-4 text-stone-600" />}
                          label={PROJECT_ROUTE_LABELS.settings}
                          active={location.route === 'settings'}
                          onClick={() => {
                            setSheetMode('none');
                            onNavigateProject(location.projectId, 'settings');
                          }}
                        />
                      </>
                    ) : (
                      <>
                      {/* v2.13: same global entries as the desktop sidebar. */}
                      <SheetRow
                        icon={<Sparkles className="w-4 h-4 text-brand" />}
                        label="通用规范中心"
                        active={location.route === 'standards'}
                        onClick={() => {
                          setSheetMode('none');
                          onNavigateCentral('standards');
                        }}
                      />
                      <SheetRow
                        icon={<SlidersHorizontal className="w-4 h-4 text-brand" />}
                        label="系统与站点设置"
                        active={location.route === 'system'}
                        onClick={() => {
                          setSheetMode('none');
                          onNavigateCentral('system');
                        }}
                      />
                      </>
                    )}
                  </div>

                  {/* Same as the desktop bell menu: where my notifications get pushed. */}
                  <SheetRow
                    icon={<BellRing className="w-4 h-4 text-stone-600" />}
                    label="消息推送设置"
                    active={false}
                    onClick={() => {
                      setSheetMode('none');
                      setPushModalOpen(true);
                    }}
                  />

                  {/* Account + Logout */}
                  {user && (
                    <div className="rounded-xl border border-line bg-canvas p-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-full bg-brand-soft border border-brand-border text-brand-ink flex items-center justify-center text-xs font-bold shrink-0">
                          {[...(user.displayName || user.username || 'U')][0]?.toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-stone-900 truncate">
                            {user.displayName || user.username}
                          </div>
                          <div className="text-[11px] text-stone-500 truncate">@{user.username}</div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={loggingOut}
                        onClick={handleLogoutClick}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 active:bg-brand-soft shrink-0"
                      >
                        <LogOut className="w-3.5 h-3.5 text-brand" />
                        <span>退出登录</span>
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* Workspace switcher: only in the switcher sheet (the menu no longer repeats it). */}
              {sheetMode === 'switcher' && (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-stone-400 px-1">切换工作区</div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={switcherQuery}
                      onChange={(e) => setSwitcherQuery(e.target.value)}
                      placeholder="搜索项目名称、公司或标识..."
                      className="w-full rounded-xl border border-line bg-canvas pl-8 pr-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-brand focus:bg-white focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSheetMode('none');
                      onNavigateCentral('home');
                    }}
                    className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                      location.scope === 'central'
                        ? 'bg-brand-soft text-brand-ink font-semibold'
                        : 'bg-canvas text-stone-700'
                    }`}
                  >
                    <span className="w-7 h-7 rounded-lg bg-brand-ink text-white flex items-center justify-center text-xs font-bold">
                      柿
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold">柿柿 AI · 产品工作台</div>
                      <div className="text-[11px] text-stone-500">管理所有项目与产品方法库</div>
                    </div>
                    {location.scope === 'central' && <Check className="w-4 h-4 text-brand" />}
                  </button>

                  <SheetRow icon={<Plus className="w-4 h-4" />} label="新建项目" active={false}
                    onClick={() => { setSheetMode('none'); onOpenNewProject(); }} />
                  <div className="space-y-1.5 pt-1">
                    {filteredProjects.length === 0 ? (
                      <div className="py-4 text-center text-xs text-stone-400">未找到匹配项目</div>
                    ) : (
                      filteredProjects.map((project) => {
                        const isActive = location.scope === 'project' && location.projectId === project.id;
                        return (
                          <button
                            key={project.id}
                            type="button"
                            onClick={() => {
                              setSheetMode('none');
                              onNavigateProject(project.id, 'overview');
                            }}
                            className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                              isActive
                                ? 'bg-brand-soft text-stone-900 font-semibold border border-brand-border'
                                : 'bg-white border border-line/80 text-stone-700'
                            }`}
                          >
                            <span
                              className="w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-xs font-bold"
                              style={brandBadgeStyle(project.brandColor || '#D95D39')}
                            >
                              {[...project.name][0]?.toUpperCase() || '项'}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="text-xs font-semibold truncate">{project.name}</div>
                              <div className="text-[11px] text-stone-400 truncate">
                                {project.requirementCount} 需求 · {project.pageCount} 原型
                              </div>
                            </div>
                            {isActive && <Check className="w-4 h-4 text-brand" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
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

function PendingBadge({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span aria-label={`${count} 项待处理`} className="ml-1 rounded-full bg-brand-soft px-1.5 text-[10px] font-semibold text-brand-ink">
      {count > 99 ? '99+' : count}
    </span>
  );
}

function TabButton({
  active,
  icon,
  label,
  pending,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  pending?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`ui-press flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl ${
        active ? 'text-brand' : 'text-stone-500'
      }`}
    >
      {icon}
      <span className={`text-[10px] leading-tight ${active ? 'font-semibold' : 'font-medium'}`}>
        {label}<PendingBadge count={pending} />
      </span>
    </button>
  );
}

function SheetRow({
  icon,
  label,
  pending,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  pending?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`ui-press ui-press-soft w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium ${
        active ? 'bg-brand-soft text-brand-ink' : 'text-stone-700 active:bg-canvas'
      }`}
    >
      {icon}
      <span className="flex-1">{label}</span>
      <PendingBadge count={pending} />
      {active && <Check className="ui-check w-4 h-4 text-brand" />}
    </button>
  );
}
