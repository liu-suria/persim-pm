import { useWorkbenchInbox } from './hooks/useWorkbenchInbox';
import { ProjectReadonly, WorkbenchAccess } from './components/workbench-access';
import { toast } from './components/ui/feedback';
import { createPortal } from 'react-dom';
import { PageErrorBoundary, ReadError } from './components/ui/ReadError';
import { pageMotionKey } from './types/nav';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  errorText,
  type NotificationRecord,
  type ProjectSummary,
  type SearchMilestoneRow,
  type SiteMode,
  type WorkbenchSessionUser,
} from '@persim/shared';
import { api, ApiError, type SystemSettings, type TodoInboxItem } from './lib/api';
import { parseWorkbenchLocationFromUrl } from './lib/workbench-router';
import { useUnsavedChanges } from './components/UnsavedChangesProvider';
import { useViewport } from './hooks/useViewport';
import { DesktopShell } from './layouts/DesktopShell';
import { MobileShell } from './layouts/MobileShell';
import type { AppLocation, CentralRoute, ProjectRoute } from './types/nav';
import { editorIdentityKey, useWorkbenchHistorySync } from './workbench-shell/useWorkbenchHistorySync';
import { WorkbenchRouteContent } from './workbench-shell/WorkbenchRouteContent';
import { WorkbenchModals } from './workbench-shell/WorkbenchModals';
import {
  resolveMilestoneRoute,
  resolveNotificationLocation,
  resolveTodoNavigation,
} from './workbench-shell/navigation-helpers';

interface WorkbenchAppProps {
  user: WorkbenchSessionUser | null;
  onLogout: () => Promise<void>;
  systemSettings: SystemSettings;
  onSystemSettingsUpdated: (settings: SystemSettings) => void;
}

export function WorkbenchApp({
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
  const navSeqRef = useRef(0);

  const [searchOpen, setSearchOpen] = useState(false);
  const [connectAgentOpen, setConnectAgentOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('connect') === 'device';
  });
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const mayCreateProject = !user || user.role === 'admin' || (user.role === 'pm' && user.projectScopeMode === 'all');
  const openNewProject = mayCreateProject ? () => setNewProjectOpen(true) : undefined;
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
  const projectGeneration = useRef(0);
  const refreshProjects = useCallback(async () => {
    const generation = ++projectGeneration.current;
    setLoadingProjects(true);
    try {
      const list = await api.listProjects();
      if (generation !== projectGeneration.current) return;
      setProjects(list);
      setProjectsError('');
    } catch (err) {
      if (generation !== projectGeneration.current) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) setProjects([]);
      setProjectsError(errorText(err, '项目读取失败'));
    } finally {
      if (generation === projectGeneration.current) setLoadingProjects(false);
    }
  }, []);

  const { items: notifications, unreadCount, notificationStatus, markingAllRead,
    refreshNotifications, markRead, markAllRead } = useWorkbenchInbox(notify);
  useEffect(() => { void refreshProjects(); }, [refreshProjects]);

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

  useWorkbenchHistorySync({
    location,
    setLocation,
    locationRef,
    navSeqRef,
    projects,
    loadingProjects,
    activeProject,
    siteMode,
    systemSettings,
    confirmLeaveIfDirty,
  });

  const [pendingShareDraft, setPendingShareDraft] = useState<{
    projectId: string;
    versionId: string;
    label: string;
  } | null>(null);

  const readOnArrival = useRef<{ location: AppLocation; id: string } | null>(null);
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
    (projectId: string, route: ProjectRoute, requirementId?: string, pageId?: string, subTab?: string, flowId?: string) => {
      void safeSetLocation({ scope: 'project', projectId, route, requirementId, pageId, subTab, flowId });
    },
    [safeSetLocation]
  );

  const handleSelectNotification = useCallback(
    async (item: NotificationRecord) => {
      const resolved = resolveNotificationLocation(item, projects);
      if (resolved.kind === 'unavailable') {
        notify('目标项目不可用，通知仍可在列表中查看', 'info');
        return;
      }
      if (resolved.kind === 'navigate') {
        await safeSetLocation(resolved.location, item.isRead ? undefined : item.id);
        return;
      }
      if (!item.isRead) await markRead(item.id);
    },
    [markRead, notify, projects, safeSetLocation]
  );

  const handleProjectCreated = useCallback(
    (project: ProjectSummary) => {
      setProjects(prev => [project, ...prev.filter(p => p.id !== project.id)]);
      void refreshProjects();
      navigateProject(project.id, 'overview');
      notify(`已创建项目「${project.name}」`, 'success');
    },
    [navigateProject, notify, refreshProjects]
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
    const resolved = resolveTodoNavigation(item, projects);
    if (resolved.kind === 'preview') {
      window.open(resolved.url, '_blank', 'noopener');
    } else if (resolved.kind === 'unavailable') {
      notify('批注所属项目已失效或不在当前可见范围', 'info');
    } else if (resolved.kind === 'navigate') {
      void safeSetLocation(resolved.location);
    }
  }, [notify, projects, safeSetLocation]);

  const handleProjectDeleted = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      navigateCentral('projects');
      const name = projects.find(project => project.id === projectId)?.name;
      toast(name ? `「${name}」已移入回收站` : '项目已移入回收站', {
        action: {
          label: '撤销',
          onClick: async () => {
            const restored = await api.restoreProject(projectId);
            handleProjectRestored(restored);
            notify(`已恢复项目「${restored.name}」`, 'success');
          },
        },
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
    (projectId: string, milestone: SearchMilestoneRow) => {
      const target = resolveMilestoneRoute(milestone);
      navigateProject(projectId, target.route, target.requirementId, target.pageId, target.subTab);
    },
    [navigateProject]
  );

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
        notificationStatus={notificationStatus}
        markingAllRead={markingAllRead}
        unreadCount={unreadCount}
        onRefreshNotifications={refreshNotifications}
        onMarkAllNotificationsRead={markAllRead}
        onSelectNotification={(item) => void handleSelectNotification(item)}
        onLogout={safeLogout}
        onNavigateCentral={navigateCentral}
        onNavigateProject={(pid, route) => navigateProject(pid, route)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenConnectAgent={() => setConnectAgentOpen(true)}
        onOpenNewProject={openNewProject}
        onNotify={(text, tone) => notify(text, tone === 'err' ? 'error' : 'success')}
      >
        <div className="contents" ref={attachPage} />
      </Shell>
      {createPortal(
        <WorkbenchAccess.Provider value={user?.role ?? 'local'}>
          <ProjectReadonly.Provider value={location.scope === 'project' && activeProject?.status === 'archived'}>
            <PageErrorBoundary key={pageMotionKey(location)}>
              {location.scope === 'project' && activeProject?.status === 'archived' && (
                <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                  此项目已只读归档。需要编辑时，请负责人到项目设置解除归档。
                </div>
              )}
              {projectsError && <ReadError message={projectsError} retry={refreshProjects} />}
              {(!requiresProjectList || !projectsError || projects.length > 0) && (
                <WorkbenchRouteContent
                  location={location}
                  setLocation={setLocation}
                  projects={projects}
                  loadingProjects={loadingProjects}
                  activeProject={activeProject}
                  user={user}
                  systemSettings={systemSettings}
                  pendingShareDraft={pendingShareDraft}
                  onSetPendingShareDraft={setPendingShareDraft}
                  onSystemSettingsUpdated={onSystemSettingsUpdated}
                  onSafeSetLocation={safeSetLocation}
                  onNavigateCentral={navigateCentral}
                  onNavigateProject={navigateProject}
                  onNavigateTodo={handleNavigateTodo}
                  onOpenNewProject={openNewProject}
                  onOpenCreateWorkOrder={openCreateWorkOrder}
                  onStartCreateWorkOrder={startCreateWorkOrder}
                  onProjectUpdated={handleProjectUpdated}
                  onProjectRestored={handleProjectRestored}
                  onProjectDeleted={handleProjectDeleted}
                  onRefreshProjects={refreshProjects}
                  onNotify={notify}
                />
              )}
            </PageErrorBoundary>
          </ProjectReadonly.Provider>
        </WorkbenchAccess.Provider>,
        pageHost
      )}

      <WorkbenchModals
        projects={projects}
        user={user}
        systemSettings={systemSettings}
        searchOpen={searchOpen}
        pickProjectForWorkOrder={pickProjectForWorkOrder}
        newProjectOpen={newProjectOpen}
        connectAgentOpen={connectAgentOpen}
        openNewProject={openNewProject}
        onCloseSearch={() => setSearchOpen(false)}
        onClosePickProject={() => setPickProjectForWorkOrder(false)}
        onCloseNewProject={() => setNewProjectOpen(false)}
        onOpenConnectAgent={() => setConnectAgentOpen(true)}
        onCloseConnectAgent={closeConnectAgent}
        onNavigateCentral={navigateCentral}
        onNavigateProject={navigateProject}
        onSafeSetLocation={safeSetLocation}
        onSelectMilestone={handleSelectMilestone}
        onPickProjectForWorkOrder={openCreateWorkOrder}
        onProjectCreated={handleProjectCreated}
        onNotify={notify}
      />
    </>
  );
}
