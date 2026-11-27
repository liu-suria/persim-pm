import { markInboxRead, type Inbox } from './lib/inbox';
import { WorkbenchAccess } from './components/workbench-access';
import { toast } from './components/ui/feedback';
import { PrototypePrincipal } from './components/prototype-principal';
import { createPortal } from 'react-dom';
import { PageErrorBoundary, ReadError } from './components/ui/ReadError';
import { pageMotionKey } from './types/nav';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSummary, SiteMode } from '@persim/shared';
import { ProjectPickerDialog } from './components/ProjectPickerDialog';
import {
  api,
  type AuthUser,
  type NotificationItem,
  type SearchMilestoneHit,
  type SiteContext,
  type SystemSettings,
  type TodoInboxItem,
} from './lib/api';
import { applySiteBrowserChrome } from './lib/favicon';
import { isInternalPreviewPath, parseSiteContextParams } from './lib/router';
import { useViewport } from './hooks/useViewport';
import { DesktopShell } from './layouts/DesktopShell';
import { MobileShell } from './layouts/MobileShell';
import { AuthGate } from './components/AuthGate';
import { CentralHomePage } from './pages/CentralHomePage';
import { ProjectsListPage } from './pages/ProjectsListPage';
import { ProjectOverviewPage } from './pages/ProjectOverviewPage';
import type { AppLocation, CentralRoute, ProjectRoute } from './types/nav';

// v2.7.6: on-demand dialogs are split out of the main bundle.
const CommandPalette = lazy(() => import('./components/CommandPalette').then(m => ({ default: m.CommandPalette })));
const ConnectAgentModal = lazy(() => import('./components/ConnectAgentModal').then(m => ({ default: m.ConnectAgentModal })));
const NewProjectModal = lazy(() => import('./components/NewProjectModal').then(m => ({ default: m.NewProjectModal })));
const ReviewSiteApp = lazy(() =>
  import('./review-site/ReviewSiteApp').then((m) => ({ default: m.ReviewSiteApp }))
);
const ProjectSettingsPage = lazy(() =>
  import('./pages/ProjectSettingsPage').then((m) => ({ default: m.ProjectSettingsPage }))
);
const RequirementsWorkspacePage = lazy(() =>
  import('./pages/RequirementsWorkspacePage').then((m) => ({ default: m.RequirementsWorkspacePage }))
);
const PageGraphPage = lazy(() =>
  import('./pages/PageGraphPage').then((m) => ({ default: m.PageGraphPage }))
);
const SkillsLibraryPage = lazy(() =>
  import('./pages/SkillsLibraryPage').then((m) => ({ default: m.SkillsLibraryPage }))
);
const WorkbenchStandardsPage = lazy(() =>
  import('./pages/WorkbenchStandardsPage').then((m) => ({ default: m.WorkbenchStandardsPage }))
);
const TriSiteBrandPage = lazy(() =>
  import('./pages/TriSiteBrandPage').then((m) => ({ default: m.TriSiteBrandPage }))
);
const WorkOrdersPage = lazy(() =>
  import('./pages/WorkOrdersPage').then((m) => ({ default: m.WorkOrdersPage }))
);
const ReviewDeliveryPage = lazy(() =>
  import('./pages/ReviewDeliveryPage').then((m) => ({ default: m.ReviewDeliveryPage }))
);
const DevCollabPage = lazy(() =>
  import('./pages/DevCollabPage').then((m) => ({ default: m.DevCollabPage }))
);

const VALID_CENTRAL_ROUTES: CentralRoute[] = ['home', 'projects', 'standards', 'skills', 'system'];
const VALID_PROJECT_ROUTES: ProjectRoute[] = [
  'overview',
  'requirements',
  'page-graph',
  'work-orders',
  'versions-logs',
  'snapshots-share',
  'delivery-audit',
  'engineering',
  'settings',
];

function parseWorkbenchLocationFromUrl(projects: ProjectSummary[]): AppLocation {
  if (typeof window === 'undefined') {
    return { scope: 'central', route: 'home' };
  }
  const params = new URLSearchParams(window.location.search);
  const kind = params.get('kind');
  const id = params.get('target');
  const target = id && (kind === 'field' || kind === 'contract' || kind === 'prompt') ? { kind, id } as const : undefined;
  const projectParam = (params.get('project') ?? '').trim();
  const tabParam = (params.get('tab') ?? '').trim();
  const reqParam = (params.get('req') ?? '').trim() || undefined;
  const pageParam = (params.get('page') ?? '').trim() || undefined;
  const woParam = (params.get('wo') ?? '').trim() || undefined;
  const issueParam = (params.get('issue') ?? '').trim() || undefined;

  if (projectParam) {
    const matched = projects.find(
      (p) => p.id === projectParam || p.slug.toLowerCase() === projectParam.toLowerCase()
    );
    const resolvedProjectId = matched?.id ?? projectParam;
    const normalizedTab = tabParam === 'review-delivery' ? 'versions-logs' : tabParam;
    const route: ProjectRoute = VALID_PROJECT_ROUTES.includes(normalizedTab as ProjectRoute)
      ? (normalizedTab as ProjectRoute)
      : reqParam || pageParam
        ? 'requirements'
        : woParam
          ? 'work-orders'
          : issueParam
            ? 'engineering'
            : 'overview';
    return {
      scope: 'project',
      projectId: resolvedProjectId,
      route,
      requirementId: reqParam,
      pageId: pageParam,
      workOrderId: woParam,
      devIssueId: issueParam, target,
    };
  }

  const centralRoute: CentralRoute = VALID_CENTRAL_ROUTES.includes(tabParam as CentralRoute)
    ? (tabParam as CentralRoute)
    : 'home';
  return { scope: 'central', route: centralRoute, target };
}

function buildWorkbenchUrl(loc: AppLocation, projects: ProjectSummary[]): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('project');
  url.searchParams.delete('tab');
  url.searchParams.delete('req');
  url.searchParams.delete('page');
  url.searchParams.delete('wo');
  url.searchParams.delete('issue');
  url.searchParams.delete('kind');
  url.searchParams.delete('target');
  if (loc.target) {
    url.searchParams.set('kind', loc.target.kind);
    url.searchParams.set('target', loc.target.id);
  }
  // `section` belongs to the project settings page only; drop it everywhere else.
  if (!(loc.scope === 'project' && loc.route === 'settings')) {
    url.searchParams.delete('section');
  }

  if (loc.scope === 'central') {
    if (loc.route !== 'home') {
      url.searchParams.set('tab', loc.route);
    }
  } else {
    const proj = projects.find((p) => p.id === loc.projectId);
    url.searchParams.set('project', proj?.slug || loc.projectId);
    url.searchParams.set('tab', loc.route);
    if (loc.requirementId) url.searchParams.set('req', loc.requirementId);
    if (loc.pageId) url.searchParams.set('page', loc.pageId);
    if (loc.workOrderId) url.searchParams.set('wo', loc.workOrderId);
    if (loc.devIssueId) url.searchParams.set('issue', loc.devIssueId);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

function InternalPreviewAuthBridge({ onAuthenticated }: { onAuthenticated: () => Promise<void> }) {
  useEffect(() => {
    void onAuthenticated();
  }, [onAuthenticated]);
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center">
      <div className="text-xs text-stone-500">正在进入工作台实时预览...</div>
    </div>
  );
}

function PageLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-20 text-xs text-stone-500">
      正在加载页面模块...
    </div>
  );
}

const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  workbenchUrl: typeof window !== 'undefined' ? window.location.origin : 'https://pm.example.com',
  previewUrlTemplate: '{workbenchUrl}/preview/{slug}',
  siteName: '柿柿 AI · 产品工作台',
};

function mapNotificationTabToRoute(tab?: string): ProjectRoute {
  switch ((tab || '').toLowerCase()) {
    case 'work-orders':
      return 'work-orders';
    case 'dev-collab':
    case 'engineering':
      return 'engineering';
    case 'review-delivery':
    case 'review':
    case 'versions-logs':
      return 'versions-logs';
    case 'snapshots-share':
      return 'snapshots-share';
    case 'delivery-audit':
      return 'delivery-audit';
    case 'requirements':
      return 'requirements';
    case 'page-graph':
      return 'page-graph';
    case 'settings':
      return 'settings';
    default:
      return 'overview';
  }
}

export function App() {
  const [siteContext, setSiteContext] = useState<SiteContext | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [systemSettings, setSystemSettings] = useState<SystemSettings>(DEFAULT_SYSTEM_SETTINGS);

  const [contextError, setContextError] = useState('');
  const contextGeneration = useRef(0);
  const refreshSiteContext = useCallback(async () => {
    const request = ++contextGeneration.current;
    try {
      const { mode, projectId, guest } = parseSiteContextParams(window.location);
      const ctx = await api.getSiteContext({ mode, projectId, guest });
      if (request !== contextGeneration.current) return;
      if (ctx.mode !== 'workbench' && ctx.mode !== 'formal-review') throw new Error('无法确认站点类型');
      setContextError('');
      setSiteContext(ctx);
      if (ctx.mode === 'workbench') {
        setSystemSettings({
          workbenchUrl: ctx.workbenchUrl || DEFAULT_SYSTEM_SETTINGS.workbenchUrl,
          previewUrlTemplate: ctx.previewUrlTemplate || DEFAULT_SYSTEM_SETTINGS.previewUrlTemplate,
          siteName: ctx.siteName || DEFAULT_SYSTEM_SETTINGS.siteName,
        });
      }
    } catch (err) {
      if (request !== contextGeneration.current) return;
      setContextError(err instanceof Error ? err.message : '无法读取站点信息');
      setSiteContext(null);
    } finally {
      if (request === contextGeneration.current) setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    void refreshSiteContext();
  }, [refreshSiteContext]);

  if (loadingContext) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-brand-ink text-white flex items-center justify-center font-bold text-base shadow-sm animate-pulse">
            柿
          </div>
          <div className="text-xs text-stone-500">正在加载站点上下文...</div>
        </div>
      </div>
    );
  }

  if (!siteContext) return <ReadError message={contextError} retry={refreshSiteContext} />;

  // Host-pinned or ?mode=formal-review Formal Review Site:
  // On workbench internal preview (/preview/:slug), require workbench AuthGate when unauthenticated
  // (never show project-member login on pm.example.com/preview/:slug).
  if (siteContext?.mode === 'formal-review') {
    if (isInternalPreviewPath() && !siteContext.authenticated) {
      return (
        <AuthGate>
          {() => <InternalPreviewAuthBridge onAuthenticated={refreshSiteContext} />}
        </AuthGate>
      );
    }
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-canvas flex items-center justify-center">
            <div className="text-xs text-stone-500">正在加载评审站...</div>
          </div>
        }
      >
        <PrototypePrincipal.Provider
          value={
            siteContext.authType === 'workbench'
              ? 'workbench:' + (siteContext.member?.id ?? 'local')
              : siteContext.authType === 'member'
                ? 'member:' + siteContext.member?.id
                : 'guest:' + siteContext.guest?.linkId
          }
        >
        <ReviewSiteApp
          key={JSON.stringify([siteContext.project.id, siteContext.authenticated, siteContext.authType, siteContext.member, siteContext.guest])}
          initialContext={siteContext}
          onRefreshContext={refreshSiteContext}
        />
        </PrototypePrincipal.Provider>
      </Suspense>
    );
  }

  return (
    <AuthGate>
      {({ user, onLogout }) => (
        <PrototypePrincipal.Provider value={'workbench:' + (user?.id ?? 'local')}>
        <WorkbenchApp
          user={user}
          onLogout={onLogout}
          systemSettings={systemSettings}
          onSystemSettingsUpdated={setSystemSettings}
        />
        </PrototypePrincipal.Provider>
      )}
    </AuthGate>
  );
}

interface WorkbenchAppProps {
  user: AuthUser | null;
  onLogout: () => Promise<void>;
  systemSettings: SystemSettings;
  onSystemSettingsUpdated: (settings: SystemSettings) => void;
}

function WorkbenchApp({
  user,
  onLogout,
  systemSettings,
  onSystemSettingsUpdated,
}: WorkbenchAppProps) {
  const { isMobile } = useViewport();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [location, setLocation] = useState<AppLocation>(() => parseWorkbenchLocationFromUrl([]));
  const [siteMode] = useState<SiteMode>('workbench');
  const skipNextHistoryPushRef = useRef(true);

  const [inbox, setInbox] = useState<Inbox<NotificationItem>>({ items: [], unreadCount: 0 });
  const { items: notifications, unreadCount } = inbox;

  const [searchOpen, setSearchOpen] = useState(false);
  const [connectAgentOpen, setConnectAgentOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('connect') === 'device';
  });
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [pickProjectForWorkOrder, setPickProjectForWorkOrder] = useState(false);

  const closeConnectAgent = useCallback(() => {
    setConnectAgentOpen(false);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('connect')) {
        url.searchParams.delete('connect');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
    }
  }, []);

  useEffect(() => {
    const onOpenConnect = () => setConnectAgentOpen(true);
    window.addEventListener('suria:open-connect-agent', onOpenConnect);
    return () => window.removeEventListener('suria:open-connect-agent', onOpenConnect);
  }, []);
  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    toast(message, { tone });
  }, []);

  const [projectsError, setProjectsError] = useState('');
  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const list = await api.listProjects();
      setProjects(list);
      setProjectsError('');
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : '项目读取失败');
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const notificationGeneration = useRef(0);
  const refreshNotifications = useCallback(async () => {
    try {
      const request = ++notificationGeneration.current;
      const res = await api.listNotifications({ limit: 30 });
      if (request !== notificationGeneration.current) return;
      setInbox(res);
    } catch {
      // ignore if offline
    }
  }, []);

  // Mounted ONLY after AuthGate confirms authentication (or authRequired === false)
  useEffect(() => {
    void refreshProjects();
    void refreshNotifications();
  }, [refreshProjects, refreshNotifications]);

  // Periodic light refresh of unread notifications
  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshNotifications();
    }, 45000);
    return () => window.clearInterval(timer);
  }, [refreshNotifications]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeProject = useMemo(() => {
    if (location.scope !== 'project') return null;
    return (
      projects.find(
        (p) =>
          p.id === location.projectId ||
          p.slug.toLowerCase() === location.projectId.toLowerCase()
      ) ?? null
    );
  }, [location, projects]);

  // Resolve ?project=<slug> to project.id once projects list loads
  useEffect(() => {
    if (location.scope === 'project' && activeProject && location.projectId !== activeProject.id) {
      skipNextHistoryPushRef.current = true;
      setLocation((prev) =>
        prev.scope === 'project' ? { ...prev, projectId: activeProject.id } : prev
      );
    }
  }, [activeProject, location]);

  // Sync location state -> browser URL (F5 refresh & shareable deep links)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (loadingProjects && location.scope === 'project' && !activeProject) return;
    const nextUrl = buildWorkbenchUrl(location, projects);
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      if (skipNextHistoryPushRef.current) {
        window.history.replaceState(null, '', nextUrl);
      } else {
        window.history.pushState(null, '', nextUrl);
      }
    }
    skipNextHistoryPushRef.current = false;
  }, [location, projects, loadingProjects, activeProject]);

  // Support browser Back / Forward buttons
  useEffect(() => {
    const onPopState = () => {
      skipNextHistoryPushRef.current = true;
      setLocation(parseWorkbenchLocationFromUrl(projects));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [projects]);

  // Sync browser tab favicon & title with tri-site mode
  useEffect(() => {
    const targetProject = activeProject ?? projects[0] ?? null;
    const baseSiteName = systemSettings.siteName || '柿柿 AI · 产品工作台';
    applySiteBrowserChrome(siteMode, {
      brandColor: targetProject?.brandColor,
      monogram: targetProject ? [...targetProject.name][0] : '柿',
      logoUrl: targetProject?.logoUrl,
      pageTitle: activeProject ? `${activeProject.name} · 柿柿 AI` : baseSiteName,
    });
  }, [siteMode, activeProject, projects, systemSettings.siteName]);

  const [pendingShareDraft, setPendingShareDraft] = useState<{
    versionId: string;
    label: string;
  } | null>(null);

  const navigateCentral = useCallback((route: CentralRoute) => {
    setLocation({ scope: 'central', route });
  }, []);

  const navigateProject = useCallback(
    (projectId: string, route: ProjectRoute, requirementId?: string, pageId?: string) => {
      setLocation({ scope: 'project', projectId, route, requirementId, pageId });
    },
    []
  );

  const handleMarkAllNotificationsRead = useCallback(async () => {
    try {
      await api.markAllNotificationsRead();
      notificationGeneration.current++;
      setInbox(prev => ({ items: prev.items.map(n => ({ ...n, isRead: true })), unreadCount: 0 }));
    } catch (err) {
      notify(err instanceof Error ? err.message : '标记已读失败', 'error');
    }
  }, [notify]);

  const handleSelectNotification = useCallback(
    async (item: NotificationItem) => {
      if (!item.isRead) {
        try {
          await api.markNotificationRead(item.id);
          notificationGeneration.current++;
          setInbox(prev => markInboxRead(prev, item.id));
        } catch (err) {
          notify(err instanceof Error ? err.message : '标记已读失败，请重试', 'error');
        }
      }
      if (item.projectId) {
        const route = mapNotificationTabToRoute(item.targetTab);
        setLocation({
          scope: 'project',
          projectId: item.projectId,
          route,
          requirementId: route === 'requirements' ? (item.targetId ?? undefined) : undefined,
          workOrderId: route === 'work-orders' ? (item.targetId ?? undefined) : undefined,
          devIssueId: route === 'engineering' ? (item.targetId ?? undefined) : undefined,
        });
      }
    },
    [notify]
  );

  const handleProjectCreated = useCallback(
    (project: ProjectSummary) => {
      setProjects((prev) => [project, ...prev]);
      navigateProject(project.id, 'overview');
      notify(`已创建项目「${project.name}」`, 'success');
    },
    [navigateProject, notify]
  );

  const handleProjectUpdated = useCallback((updated: ProjectSummary) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }, []);

  const handleProjectRestored = useCallback(
    (restored: ProjectSummary) => {
      setProjects((prev) => {
        const exists = prev.some((p) => p.id === restored.id);
        return exists ? prev.map((p) => (p.id === restored.id ? restored : p)) : [restored, ...prev];
      });
      void refreshProjects();
    },
    [refreshProjects]
  );

  const handleNavigateTodo = useCallback((item: TodoInboxItem) => {
    if (!item.projectId) return;
    let route = mapNotificationTabToRoute(item.targetTab);
    const isAnnotation = item.kind === 'annotation' || item.type === 'open_annotation';
    if (isAnnotation) {
      // v2.14.1: a review comment is handled where it can be answered — its work order if it has one,
      // otherwise the live preview on that page with the comments drawer open.
      if (item.workOrderId) {
        route = 'work-orders';
      } else {
        const slug = projects.find((p) => p.id === item.projectId)?.slug;
        if (slug) {
          const params = new URLSearchParams();
          if (item.pageId) params.set('page', item.pageId);
          else if (item.requirementId) params.set('req', item.requirementId);
          params.set('comments', '1');
          window.open(`/preview/${encodeURIComponent(slug)}?${params.toString()}`, '_blank', 'noopener');
          return;
        }
      }
    }
    setLocation({
      scope: 'project',
      projectId: item.projectId,
      route,
      requirementId:
        route === 'requirements'
          ? (item.requirementId ?? item.targetId ?? undefined)
          : (item.requirementId ?? undefined),
      pageId: item.pageId ?? undefined,
      workOrderId:
        route === 'work-orders'
          ? (item.workOrderId ?? item.targetId ?? undefined)
          : (item.workOrderId ?? undefined),
      devIssueId:
        route === 'engineering'
          ? (item.targetId ?? item.id ?? undefined)
          : undefined,
    });
  }, [projects]);

  const handleProjectDeleted = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      navigateCentral('projects');
      notify('项目已移入回收站，可在「全部项目 → 回收站」恢复', 'info');
    },
    [navigateCentral, notify]
  );

  const openCreateWorkOrder = useCallback(
    (projectId: string, reqId?: string, pageId?: string) => {
      setLocation({
        scope: 'project',
        projectId,
        route: 'work-orders',
        openCreateWorkOrder: true,
        createWorkOrderReqId: reqId,
        createWorkOrderPageId: pageId,
      });
    },
    []
  );

  // A09: outside a project, ask which project the new work order belongs to (only when there's a real choice).
  const startCreateWorkOrder = useCallback(() => {
    if (activeProject) return openCreateWorkOrder(activeProject.id);
    const live = projects.filter((p) => p.status !== 'archived');
    if (live.length === 0) return setNewProjectOpen(true);
    if (live.length === 1) return openCreateWorkOrder(live[0].id);
    setPickProjectForWorkOrder(true);
  }, [activeProject, projects, openCreateWorkOrder]);

  const handleSelectMilestone = useCallback(
    (projectId: string, milestone: SearchMilestoneHit) => {
      if (milestone.entityType === 'requirement_prd') {
        navigateProject(projectId, 'requirements', milestone.entityId);
      } else if (milestone.entityType === 'page_html' && milestone.requirementId) {
        // v2.14.1: a page milestone opens that page, not the release list.
        navigateProject(projectId, 'requirements', milestone.requirementId, milestone.entityId);
      } else {
        navigateProject(projectId, 'snapshots-share');
      }
    },
    [navigateProject]
  );

  const renderPage = () => {
    if (location.scope === 'central') {
      switch (location.route) {
        case 'home':
          return (
            <CentralHomePage
              projects={projects}
              loading={loadingProjects}
              user={user}
              onOpenProject={(projectId) => navigateProject(projectId, 'overview')}
              onOpenProjectRequirements={(projectId) => navigateProject(projectId, 'requirements')}
              onOpenProjectRoute={(projectId, route) => navigateProject(projectId, route)}
              onNavigateTodo={handleNavigateTodo}
              onOpenNewProject={() => setNewProjectOpen(true)}
              onViewAllProjects={() => navigateCentral('projects')}
            />
          );
        case 'projects':
          return (
            <ProjectsListPage
              projects={projects}
              onOpenProject={(projectId) => navigateProject(projectId, 'overview')}
              onOpenNewProject={() => setNewProjectOpen(true)}
              onProjectUpdated={handleProjectUpdated}
              onProjectRestored={handleProjectRestored}
              onNotify={notify}
            />
          );
        case 'standards':
          return <WorkbenchStandardsPage onNotify={notify} />;
        case 'skills':
          return (
            <SkillsLibraryPage
              target={location.target}
              onOpenIdeaWizard={startCreateWorkOrder}
              onNotify={notify}
            />
          );
        case 'system':
          return (
            <TriSiteBrandPage
              projects={projects}
              activeProject={null}
              systemSettings={systemSettings}
              onSystemSettingsUpdated={onSystemSettingsUpdated}
              onNotify={notify}
            />
          );
      }
    }

    if (!activeProject) {
      if (loadingProjects) {
        return <PageLoadingFallback />;
      }
      return (
        <div className="max-w-xl mx-auto px-6 py-16 text-center space-y-3">
          <div className="text-sm font-semibold text-stone-800">未找到该项目空间</div>
          <button
            type="button"
            onClick={() => navigateCentral('home')}
            className="rounded-xl bg-brand-ink hover:bg-brand-deep text-white px-4 py-2 text-xs font-semibold transition"
          >
            返回工作台首页
          </button>
        </div>
      );
    }

    switch (location.route) {
      case 'overview':
        return (
          <ProjectOverviewPage
            project={activeProject}
            onOpenRequirements={(reqId) => navigateProject(activeProject.id, 'requirements', reqId)}
            onOpenSettings={() => navigateProject(activeProject.id, 'settings')}
            onOpenIdeaWizard={() => openCreateWorkOrder(activeProject.id)}
            onOpenWorkOrders={() => navigateProject(activeProject.id, 'work-orders')}
            onOpenPageGraph={() => navigateProject(activeProject.id, 'page-graph')}
            onOpenVersions={() => navigateProject(activeProject.id, 'versions-logs')}
            onOpenSnapshots={() => navigateProject(activeProject.id, 'snapshots-share')}
            onOpenEngineering={() => navigateProject(activeProject.id, 'engineering')}
            onNavigateTodo={handleNavigateTodo}
            onNotify={notify}
          />
        );
      case 'requirements':
        return (
          <RequirementsWorkspacePage
            project={activeProject}
            onSelect={(reqId, pageId) => navigateProject(activeProject.id, 'requirements', reqId, pageId)}
            initialRequirementId={location.requirementId}
            initialPageId={location.pageId}
            onOpenIdeaWizard={() => openCreateWorkOrder(activeProject.id)}
            onCreateWorkOrderForRequirement={(reqId, pageId) =>
              openCreateWorkOrder(activeProject.id, reqId, pageId)
            }
            onOpenPublish={() => navigateProject(activeProject.id, 'snapshots-share')}
            onNotify={notify}
            onProjectStatsChanged={() => void refreshProjects()}
          />
        );
      case 'page-graph':
        return (
          <PageGraphPage
            project={activeProject}
            onNotify={notify}
            onNavigateRequirement={(reqId, pageId) =>
              navigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
          />
        );
      case 'work-orders':
        return (
          <WorkOrdersPage
            project={activeProject}
            initialWorkOrderId={location.workOrderId}
            openCreateOnMount={location.openCreateWorkOrder}
            createForRequirementId={location.createWorkOrderReqId}
            createForPageId={location.createWorkOrderPageId}
            onOpenRequirementWorkspace={(reqId, pageId) =>
              navigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
            onNotify={notify}
            onProjectStatsChanged={() => void refreshProjects()}
            currentUserName={user ? user.displayName || user.username : null}
          />
        );
      case 'versions-logs':
      case 'snapshots-share':
      case 'delivery-audit':
        return (
          <ReviewDeliveryPage
            project={activeProject}
            section={location.route}
            onGoToBrandSettings={() => navigateProject(activeProject.id, 'settings')}
            onGoToPageGraph={() => navigateProject(activeProject.id, 'page-graph')}
            onNavigateRequirement={(reqId, pageId) =>
              navigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
            initialShareDraft={location.route === 'snapshots-share' ? pendingShareDraft : null}
            onConsumeInitialShareDraft={() => setPendingShareDraft(null)}
            onShareVersionToGuestLinks={(draft) => {
              setPendingShareDraft(draft);
              navigateProject(activeProject.id, 'snapshots-share');
            }}
            onNotify={notify}
          />
        );
      case 'engineering':
        return (
          <DevCollabPage
            navigation={location}
            project={activeProject}
            onGoToWorkOrders={(workOrderId) =>
              setLocation({ scope: 'project', projectId: activeProject.id, route: 'work-orders', workOrderId })
            }
            onNotify={notify}
            onProjectStatsChanged={() => void refreshProjects()}
          />
        );
      case 'settings':
        return (
          <ProjectSettingsPage
            target={location.target}
            project={activeProject}
            systemSettings={systemSettings}
            onProjectUpdated={handleProjectUpdated}
            onProjectDeleted={handleProjectDeleted}
            onNotify={notify}
          />
        );
    }
  };

  // Both shells provide a slot for the same portal host. Moving it keeps editors mounted.
  const [pageHost] = useState(() => {
    const host = document.createElement('div');
    host.className = 'contents';
    return host;
  });
  const attachPage = useCallback((slot: HTMLDivElement | null) => {
    if (slot) slot.appendChild(pageHost);
  }, [pageHost]);
  const requiresProjectList = location.scope === 'project' || location.route === 'home' || location.route === 'projects';
  const Shell = isMobile ? MobileShell : DesktopShell;

  return (
    <>
      <Shell
        location={location}
        projects={projects}
        activeProject={activeProject}
        user={user}
        notifications={notifications}
        unreadCount={unreadCount}
        onRefreshNotifications={() => void refreshNotifications()}
        onMarkAllNotificationsRead={() => void handleMarkAllNotificationsRead()}
        onSelectNotification={(item) => void handleSelectNotification(item)}
        onLogout={onLogout}
        onNavigateCentral={navigateCentral}
        onNavigateProject={(pid, route) => navigateProject(pid, route)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenConnectAgent={() => setConnectAgentOpen(true)}
        onOpenNewProject={() => setNewProjectOpen(true)}
        onNotify={(text, tone) => notify(text, tone === 'err' ? 'error' : 'success')}
      >
        <div className="contents" ref={attachPage} />
      </Shell>
      {createPortal(
        <WorkbenchAccess.Provider value={user?.role ?? 'local'}>
        <PageErrorBoundary key={pageMotionKey(location)}>
          {projectsError && <ReadError message={projectsError} retry={refreshProjects} />}
          {(!requiresProjectList || !projectsError || projects.length > 0) && <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>}
        </PageErrorBoundary>
        </WorkbenchAccess.Provider>, pageHost
      )}

      {searchOpen && (
        <Suspense fallback={null}>
      <CommandPalette
        open={searchOpen}
        projects={projects}
        onClose={() => setSearchOpen(false)}
        onSelectProject={(projectId) => navigateProject(projectId, 'overview')}
        onSelectRequirement={(projectId, requirementId) =>
          navigateProject(projectId, 'requirements', requirementId)
        }
        onSelectPage={(projectId, requirementId, pageId) =>
          navigateProject(projectId, 'requirements', requirementId, pageId)
        }
        onSelectMilestone={handleSelectMilestone}
        onSelectWorkOrder={(projectId, workOrderId) =>
          setLocation({ scope: 'project', projectId, route: 'work-orders', workOrderId })
        }
        onSelectDevIssue={(projectId, devIssueId) =>
          setLocation({ scope: 'project', projectId, route: 'engineering', devIssueId })
        }
        onSelectField={(projectId, field) => setLocation({ scope: 'project', projectId, route: 'settings', target: { kind: 'field', id: field.id } })}
        onSelectContract={(projectId, contract) => setLocation({ scope: 'project', projectId, route: 'engineering', target: { kind: 'contract', id: contract.id } })}
        onSelectPrompt={id => setLocation({ scope: 'central', route: 'skills', target: { kind: 'prompt', id } })}
      />
        </Suspense>
      )}

      {pickProjectForWorkOrder && (
        <ProjectPickerDialog
          projects={projects}
          onClose={() => setPickProjectForWorkOrder(false)}
          onPick={(pid) => {
            setPickProjectForWorkOrder(false);
            openCreateWorkOrder(pid);
          }}
        />
      )}

      {newProjectOpen && (
        <Suspense fallback={null}>
      <NewProjectModal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onCreated={handleProjectCreated}
      />
        </Suspense>
      )}

      {connectAgentOpen && (
        <Suspense fallback={null}>
          <ConnectAgentModal
            open={connectAgentOpen}
            workbenchOrigin={systemSettings.workbenchUrl}
            currentUserId={user?.id ?? null}
            onClose={closeConnectAgent}
            onNotify={notify}
          />
        </Suspense>
      )}

    </>
  );
}
