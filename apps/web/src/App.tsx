import { browserSiteSettings } from './lib/review-links';
import { markInboxRead, type Inbox } from './lib/inbox';
import { ProjectReadonly, WorkbenchAccess } from './components/workbench-access';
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
import {
  buildWorkbenchUrl,
  normalizeProjectRoute,
  parseWorkbenchLocationFromUrl,
} from './lib/workbench-router';
import { UnsavedChangesProvider, useUnsavedChanges } from './components/UnsavedChangesProvider';
import { useViewport } from './hooks/useViewport';
import { DesktopShell } from './layouts/DesktopShell';
import { MobileShell } from './layouts/MobileShell';
import { AuthGate } from './components/AuthGate';
import { CentralHomePage } from './pages/CentralHomePage';
import { ProjectsListPage } from './pages/ProjectsListPage';
import { ProjectOverviewPage } from './pages/ProjectOverviewPage';
import type { AppLocation, CentralRoute, ProjectRoute } from './types/nav';

// v2.7.6: on-demand dialogs are split out of the main bundle.
const MaterialsPage=lazy(()=>import('./pages/materials/MaterialsPage').then(m=>({default:m.MaterialsPage})));
const CommandPalette = lazy(() => import('./components/CommandPalette').then(m => ({ default: m.CommandPalette })));
const ConnectAgentModal = lazy(() => import('./components/ConnectAgentModal').then(m => ({ default: m.ConnectAgentModal })));
const NewProjectModal = lazy(() => import('./components/NewProjectModal').then(m => ({ default: m.NewProjectModal })));
const ReviewSiteApp = lazy(() =>
  import('./review-site/ReviewSiteApp').then((m) => ({ default: m.ReviewSiteApp }))
);
const ProjectSettingsPage = lazy(() =>
  import('./pages/ProjectSettingsPage').then((m) => ({ default: m.ProjectSettingsPage }))
);
const EndpointsHubPage = lazy(() =>
  import('./pages/EndpointsHubPage').then((m) => ({ default: m.EndpointsHubPage }))
);
const RequirementsWorkspacePage = lazy(() =>
  import('./pages/RequirementsWorkspacePage').then((m) => ({ default: m.RequirementsWorkspacePage }))
);
const PageGraphPage = lazy(() =>
  import('./pages/PageGraphPage').then((m) => ({ default: m.PageGraphPage }))
);
const ProjectFlowsPage = lazy(() =>
  import('./pages/ProjectFlowsPage').then((m) => ({ default: m.ProjectFlowsPage }))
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

const DEFAULT_SYSTEM_SETTINGS: SystemSettings = browserSiteSettings();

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
          <UnsavedChangesProvider>
            <WorkbenchApp
              user={user}
              onLogout={onLogout}
              systemSettings={systemSettings}
              onSystemSettingsUpdated={setSystemSettings}
            />
          </UnsavedChangesProvider>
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

function editorIdentityKey(loc: AppLocation): string {
  if (loc.scope === 'central') return `central:${loc.route}`;
  return JSON.stringify([loc.projectId, loc.route, loc.subTab, loc.flowId, loc.requirementId, loc.pageId, loc.devIssueId,
    loc.materialId, loc.materialVersion, loc.findingId, loc.workOrderId, loc.annotationId]);
}

function WorkbenchApp({
  user,
  onLogout,
  systemSettings,
  onSystemSettingsUpdated,
}: WorkbenchAppProps) {
  const { isMobile } = useViewport();
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [location, setLocation] = useState<AppLocation>(() => parseWorkbenchLocationFromUrl([]));
  const locationRef = useRef(location);
  locationRef.current = location;
  const [siteMode] = useState<SiteMode>('workbench');
  const skipNextHistoryPushRef = useRef(true);
  const historyIdxRef = useRef<number>(
    typeof window !== 'undefined' && typeof window.history.state?.persimIdx === 'number'
      ? window.history.state.persimIdx
      : 0
  );
  const suppressNextPopStateRef = useRef(false);
  const navSeqRef = useRef(0);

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
        window.history.replaceState({ persimIdx: historyIdxRef.current }, '', nextUrl);
      } else {
        historyIdxRef.current += 1;
        window.history.pushState({ persimIdx: historyIdxRef.current }, '', nextUrl);
      }
    } else if (typeof window.history.state?.persimIdx !== 'number') {
      window.history.replaceState({ persimIdx: historyIdxRef.current }, '', nextUrl);
    }
    skipNextHistoryPushRef.current = false;
  }, [location, projects, loadingProjects, activeProject]);

  // Support browser Back / Forward buttons (preserving forward history on cancel via history.go)
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      if (suppressNextPopStateRef.current) {
        suppressNextPopStateRef.current = false;
        return;
      }
      const poppedIdx =
        typeof event.state?.persimIdx === 'number' ? event.state.persimIdx : historyIdxRef.current - 1;
      const next = parseWorkbenchLocationFromUrl(projects);
      const current = locationRef.current;
      if (editorIdentityKey(next) === editorIdentityKey(current)) {
        historyIdxRef.current = poppedIdx;
        skipNextHistoryPushRef.current = true;
        setLocation(next);
        return;
      }
      const seq = ++navSeqRef.current;
      void confirmLeaveIfDirty('切换页面').then((ok) => {
        if (seq !== navSeqRef.current) return;
        if (ok) {
          historyIdxRef.current = poppedIdx;
          skipNextHistoryPushRef.current = true;
          setLocation(next);
        } else {
          const delta = historyIdxRef.current - poppedIdx;
          if (delta !== 0) {
            suppressNextPopStateRef.current = true;
            window.history.go(delta);
          }
        }
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [projects, confirmLeaveIfDirty]);

  // Sync browser tab favicon & title with tri-site mode
  useEffect(() => {
    const targetProject = activeProject ?? projects[0] ?? null;
    const baseSiteName = systemSettings.siteName || DEFAULT_SYSTEM_SETTINGS.siteName;
    applySiteBrowserChrome(siteMode, {
      brandColor: targetProject?.brandColor,
      monogram: targetProject ? [...targetProject.name][0] : '柿',
      logoUrl: targetProject?.logoUrl,
      pageTitle: activeProject ? `${activeProject.name} · 柿柿 AI` : baseSiteName,
    });
  }, [siteMode, activeProject, projects, systemSettings.siteName]);

  const [pendingShareDraft, setPendingShareDraft] = useState<{
    projectId: string;
    versionId: string;
    label: string;
  } | null>(null);

  const readOnArrival = useRef<{ location: AppLocation; id: string } | null>(null);
  const reading = useRef(new Set<string>());
  const markRead = useCallback(async (id: string) => {
    if (reading.current.has(id)) return;
    reading.current.add(id);
    try {
      await api.markNotificationRead(id);
      notificationGeneration.current++;
      setInbox(prev => markInboxRead(prev, id));
    } catch (err) {
      notify(err instanceof Error ? err.message : '标记已读失败，请重试', 'error');
    } finally {
      reading.current.delete(id);
    }
  }, [notify]);
  useEffect(() => {
    const pending = readOnArrival.current;
    if (!pending) return;
    readOnArrival.current = null;
    if (pending.location === location) void markRead(pending.id);
  }, [location, markRead]);

  const safeSetLocation = useCallback(
    async (next: AppLocation, unreadId?: string) => {
      const seq = ++navSeqRef.current;
      if (editorIdentityKey(next) !== editorIdentityKey(locationRef.current)) {
        const ok = await confirmLeaveIfDirty('离开当前页面');
        if (!ok || seq !== navSeqRef.current) return false;
      }
      if (next.scope !== 'project' || (pendingShareDraft && pendingShareDraft.projectId !== next.projectId)) {
        setPendingShareDraft(null);
      }
      readOnArrival.current = unreadId ? { location: next, id: unreadId } : null;
      setLocation(next);
      return true;
    },
    [confirmLeaveIfDirty, pendingShareDraft]
  );

  const safeLogout = useCallback(async () => {
    const ok = await confirmLeaveIfDirty('退出登录');
    if (!ok) return;
    await onLogout();
  }, [confirmLeaveIfDirty, onLogout]);

  const navigateCentral = useCallback(
    (route: CentralRoute) => {
      void safeSetLocation({ scope: 'central', route });
    },
    [safeSetLocation]
  );

  const navigateProject = useCallback(
    (projectId: string, route: ProjectRoute, requirementId?: string, pageId?: string, subTab?: string, flowId?:string) => {
      void safeSetLocation({ scope: 'project', projectId, route, requirementId, pageId, subTab, flowId });
    },
    [safeSetLocation]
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
      if (item.projectId) {
        const normalized = normalizeProjectRoute(item.targetTab);
        const route =
          item.type === 'release_published' && (!normalized.route || normalized.route === 'versions')
            ? 'delivery'
            : (normalized.route ?? 'overview');
        const subTab =
          item.type === 'release_published' && route === 'delivery'
            ? 'release-logs'
            : normalized.subTab;
        if (!projects.some(p => p.id === item.projectId || p.slug === item.projectId)) {
          notify('目标项目不可用，通知仍可在列表中查看', 'info');
          return;
        }
        await safeSetLocation({
          scope: 'project',
          projectId: item.projectId,
          route,
          subTab,
          requirementId: route === 'requirements' ? (item.targetId ?? undefined) : undefined,
          workOrderId: route === 'work-orders' ? (item.targetId ?? undefined) : undefined,
          devIssueId: route === 'engineering' ? (item.targetId ?? undefined) : undefined,
        }, item.isRead ? undefined : item.id);
        return;
      }
      if (!item.isRead) await markRead(item.id);
    },
    [markRead, notify, projects, safeSetLocation]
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
    const normalized = normalizeProjectRoute(item.targetTab);
    let route: ProjectRoute = normalized.route ?? 'overview';
    let subTab = normalized.subTab;
    const isAnnotation = item.kind === 'annotation' || item.type === 'open_annotation';
    if (isAnnotation) {
      // v2.14.1: a review comment is handled where it can be answered — its work order if it has one,
      // otherwise the live preview on that page with the comments drawer open.
      if (item.workOrderId) {
        route = 'work-orders';
        subTab = undefined;
      } else {
        const slug = projects.find((p) => p.id === item.projectId)?.slug;
        if (slug) {
          const params = new URLSearchParams();
          if (item.pageId) params.set('page', item.pageId);
          else if (item.requirementId) params.set('req', item.requirementId);
          params.set('comments', '1');
          params.set('annotation', item.targetId || item.id);
          window.open(`/preview/${encodeURIComponent(slug)}?${params.toString()}`, '_blank', 'noopener');
          return;
        }
        notify('批注所属项目已失效或不在当前可见范围', 'info');
        return;
      }
    }
    void safeSetLocation({
      scope: 'project',
      projectId: item.projectId,
      route,
      subTab,
      requirementId:
        route === 'requirements'
          ? (item.requirementId ?? item.targetId ?? undefined)
          : (item.requirementId ?? undefined),
      annotationId: isAnnotation ? item.targetId || item.id : undefined,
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
  }, [notify, projects, safeSetLocation]);

  const handleProjectDeleted = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      navigateCentral('projects');
      const name = projects.find(project => project.id === projectId)?.name;
      toast(name ? `「${name}」已移入回收站` : '项目已移入回收站', {
        action: { label: '撤销', onClick: async () => {
          const restored = await api.restoreProject(projectId);
          handleProjectRestored(restored);
          notify(`已恢复项目「${restored.name}」`, 'success');
        } },
      });
    },
    [projects, navigateCentral, notify, handleProjectRestored]
  );

  const openCreateWorkOrder = useCallback(
    (projectId: string, reqId?: string, pageId?: string) => {
      void safeSetLocation({
        scope: 'project',
        projectId,
        route: 'work-orders',
        openCreateWorkOrder: true,
        createWorkOrderReqId: reqId,
        createWorkOrderPageId: pageId,
      });
    },
    [safeSetLocation]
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
        navigateProject(projectId, 'delivery', undefined, undefined, 'snapshots');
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
              loading={loadingProjects}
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
              projects={projects}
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
      case 'materials': return <MaterialsPage key={[activeProject.id,location.materialId,location.materialVersion,location.findingId].join('/')} projectId={activeProject.id} initialId={location.materialId} initialVersion={location.materialVersion} findingId={location.findingId} onOpenFinding={(source,version,finding)=>void safeSetLocation({...location,materialId:source,materialVersion:version,findingId:finding})}/>;
      case 'overview':
        return (
          <ProjectOverviewPage
            project={activeProject}
            onOpenRequirements={(reqId) => navigateProject(activeProject.id, 'requirements', reqId)}
            onOpenSettings={() => navigateProject(activeProject.id, 'settings')}
            onOpenIdeaWizard={() => openCreateWorkOrder(activeProject.id)}
            onOpenWorkOrders={() => navigateProject(activeProject.id, 'work-orders')}
            onOpenPageGraph={() => navigateProject(activeProject.id, 'page-graph')}
            onOpenVersions={() => navigateProject(activeProject.id, 'versions')}
            onOpenEndpoints={(subTab) => navigateProject(activeProject.id, 'endpoints', undefined, undefined, subTab)}
            onOpenSnapshots={() => navigateProject(activeProject.id, 'delivery', undefined, undefined, 'snapshots')}
            onOpenEngineering={() => navigateProject(activeProject.id, 'engineering')}
            onNavigateTodo={handleNavigateTodo}
            onNotify={notify}
          />
        );
      case 'endpoints':
        return (
          <EndpointsHubPage
            project={activeProject}
            initialSubTab={location.subTab}
            initialEndpointId={location.endpointId}
            onSubTabChange={(subTab, endpointId) =>
              setLocation((prev) =>
                prev.scope === 'project' ? { ...prev, subTab, endpointId } : prev
              )
            }
            onEndpointChange={(endpointId) =>
              setLocation((prev) => (prev.scope === 'project' ? { ...prev, endpointId } : prev))
            }
            onNavigateRequirement={(reqId, pageId) =>
              navigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
            onNotify={notify}
          />
        );
      case 'requirements':
        return (
          <RequirementsWorkspacePage
            project={activeProject}
            onSelect={(reqId, pageId, section, flowId) => navigateProject(activeProject.id, 'requirements', reqId, pageId, section,flowId)}
            initialFlowId={location.flowId}
            initialFlowsTab={location.subTab==='flows' || Boolean(location.flowId)}
            initialRequirementId={location.requirementId}
            initialPageId={location.pageId}
            onOpenIdeaWizard={() => openCreateWorkOrder(activeProject.id)}
            onCreateWorkOrderForRequirement={(reqId, pageId) =>
              openCreateWorkOrder(activeProject.id, reqId, pageId)
            }
            onOpenPublish={() => navigateProject(activeProject.id, 'delivery', undefined, undefined, 'snapshots')}
            onNotify={notify}
            onProjectStatsChanged={() => void refreshProjects()}
          />
        );
      case 'flows':
        return (
          <ProjectFlowsPage key={activeProject.id}
            project={activeProject}
            onNotify={notify}
            onOpenRequirement={(reqId, flowId) => navigateProject(activeProject.id, 'requirements', reqId, undefined, 'flows',flowId)}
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
            annotationId={location.annotationId}
            openCreateOnMount={location.openCreateWorkOrder}
            createForRequirementId={location.createWorkOrderReqId}
            createForPageId={location.createWorkOrderPageId}
            onOpenRequirementWorkspace={(reqId, pageId, flowId) =>
              navigateProject(activeProject.id, 'requirements', reqId, pageId, flowId ? 'flows' : undefined, flowId)
            }
            onNotify={notify}
            onProjectStatsChanged={() => void refreshProjects()}
            currentUserName={user ? user.displayName || user.username : null}
          />
        );
      case 'versions':
      case 'delivery':
        return (
          <ReviewDeliveryPage
            currentUserId={user?.id ?? 'local'}
            project={activeProject}
            section={location.route}
            initialSubTab={location.subTab}
            onSubTabChange={(subTab) =>
              setLocation((prev) => (prev.scope === 'project' ? { ...prev, subTab } : prev))
            }
            onGoToBrandSettings={() => navigateProject(activeProject.id, 'settings')}
            onGoToPageGraph={() => navigateProject(activeProject.id, 'page-graph')}
            onNavigateRequirement={(reqId, pageId) =>
              navigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
            initialShareDraft={
              location.route === 'delivery' && pendingShareDraft?.projectId === activeProject.id
                ? { versionId: pendingShareDraft.versionId, label: pendingShareDraft.label }
                : null
            }
            onConsumeInitialShareDraft={() => setPendingShareDraft(null)}
            onShareVersionToGuestLinks={(draft) => {
              setPendingShareDraft({ projectId: activeProject.id, ...draft });
              navigateProject(activeProject.id, 'delivery', undefined, undefined, 'guest-links');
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
              void safeSetLocation({ scope: 'project', projectId: activeProject.id, route: 'work-orders', workOrderId })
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
            onOpenEndpointsHub={(subTab) =>
              navigateProject(activeProject.id, 'endpoints', undefined, undefined, subTab)
            }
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
        onLogout={safeLogout}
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
        <ProjectReadonly.Provider value={location.scope === 'project' && activeProject?.status === 'archived'}>
        <PageErrorBoundary key={pageMotionKey(location)}>
          {location.scope === 'project' && activeProject?.status === 'archived' && <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">此项目已只读归档。需要编辑时，请负责人到项目设置解除归档。</div>}
          {projectsError && <ReadError message={projectsError} retry={refreshProjects} />}
          {(!requiresProjectList || !projectsError || projects.length > 0) && <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>}
        </PageErrorBoundary>
        </ProjectReadonly.Provider>
        </WorkbenchAccess.Provider>, pageHost
      )}

      {searchOpen && (
        <Suspense fallback={null}>
      <CommandPalette
        open={searchOpen}
        actions={[
          ...(!user || user.role === 'admin' || (user.role === 'pm' && user.projectScopeMode === 'all')
            ? [{title:'新建项目',run:() => setNewProjectOpen(true)}] : []),
          {title:'打开产品方法库',run:() => navigateCentral('skills')},
          {title:'打开系统与站点设置',run:() => navigateCentral('system')},
          {title:'连接 Agent（MCP）',run:() => setConnectAgentOpen(true)}
        ]}
        onSelectRule={id => void safeSetLocation({scope:'central',route:'skills',target:{kind:'rule',id}})}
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
          void safeSetLocation({ scope: 'project', projectId, route: 'work-orders', workOrderId })
        }
        onSelectDevIssue={(projectId, devIssueId) =>
          void safeSetLocation({ scope: 'project', projectId, route: 'engineering', devIssueId })
        }
        onSelectField={(projectId, field) => void safeSetLocation({ scope: 'project', projectId, route: 'settings', target: { kind: 'field', id: field.id } })}
        onSelectContract={(projectId, contract) => void safeSetLocation({ scope: 'project', projectId, route: 'engineering', target: { kind: 'contract', id: contract.id } })}
        onSelectKnowledge={hit=>void safeSetLocation({scope:'project',projectId:hit.projectId,route:'materials',materialId:hit.sourceId,materialVersion:hit.versionId,findingId:hit.id})}
        onSelectPrompt={id => void safeSetLocation({ scope: 'central', route: 'skills', target: { kind: 'prompt', id } })}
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
