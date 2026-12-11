import { lazy, Suspense, type Dispatch, type SetStateAction } from 'react';
import type { ProjectSummary, WorkbenchSessionUser } from '@persim/shared';
import type { SystemSettings, TodoInboxItem } from '../lib/api';
import type { AppLocation, CentralRoute, ProjectRoute } from '../types/nav';

function PageLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-20 text-xs text-stone-400">
      正在加载页面模块…
    </div>
  );
}

const CentralHomePage = lazy(() => import('../pages/CentralHomePage').then((m) => ({ default: m.CentralHomePage })));
const ProjectsListPage = lazy(() => import('../pages/ProjectsListPage').then((m) => ({ default: m.ProjectsListPage })));
const ProjectOverviewPage = lazy(() => import('../pages/ProjectOverviewPage').then((m) => ({ default: m.ProjectOverviewPage })));
const MaterialsPage = lazy(() => import('../pages/materials/MaterialsPage').then((m) => ({ default: m.MaterialsPage })));
const ProjectSettingsPage = lazy(() =>
  import('../pages/ProjectSettingsPage').then((m) => ({ default: m.ProjectSettingsPage }))
);
const EndpointsHubPage = lazy(() =>
  import('../pages/EndpointsHubPage').then((m) => ({ default: m.EndpointsHubPage }))
);
const RequirementsWorkspacePage = lazy(() =>
  import('../pages/RequirementsWorkspacePage').then((m) => ({ default: m.RequirementsWorkspacePage }))
);
const PageGraphPage = lazy(() =>
  import('../pages/PageGraphPage').then((m) => ({ default: m.PageGraphPage }))
);
const ProjectFlowsPage = lazy(() =>
  import('../pages/ProjectFlowsPage').then((m) => ({ default: m.ProjectFlowsPage }))
);
const SkillsLibraryPage = lazy(() =>
  import('../pages/SkillsLibraryPage').then((m) => ({ default: m.SkillsLibraryPage }))
);
const WorkbenchStandardsPage = lazy(() =>
  import('../pages/WorkbenchStandardsPage').then((m) => ({ default: m.WorkbenchStandardsPage }))
);
const TriSiteBrandPage = lazy(() =>
  import('../pages/TriSiteBrandPage').then((m) => ({ default: m.TriSiteBrandPage }))
);
const WorkOrdersPage = lazy(() =>
  import('../pages/WorkOrdersPage').then((m) => ({ default: m.WorkOrdersPage }))
);
const ReviewDeliveryPage = lazy(() =>
  import('../pages/ReviewDeliveryPage').then((m) => ({ default: m.ReviewDeliveryPage }))
);
const DevCollabPage = lazy(() =>
  import('../pages/DevCollabPage').then((m) => ({ default: m.DevCollabPage }))
);

interface WorkbenchRouteContentProps {
  location: AppLocation;
  setLocation: Dispatch<SetStateAction<AppLocation>>;
  projects: ProjectSummary[];
  loadingProjects: boolean;
  activeProject: ProjectSummary | null;
  user: WorkbenchSessionUser | null;
  systemSettings: SystemSettings;
  pendingShareDraft: { projectId: string; versionId: string; label: string } | null;
  onSetPendingShareDraft: (draft: { projectId: string; versionId: string; label: string } | null) => void;
  onSystemSettingsUpdated: (settings: SystemSettings) => void;
  onSafeSetLocation: (next: AppLocation) => Promise<boolean>;
  onNavigateCentral: (route: CentralRoute) => void;
  onNavigateProject: (
    projectId: string,
    route: ProjectRoute,
    requirementId?: string,
    pageId?: string,
    subTab?: string,
    flowId?: string
  ) => void;
  onNavigateTodo: (item: TodoInboxItem) => void;
  onOpenNewProject?: () => void;
  onOpenCreateWorkOrder: (projectId: string, reqId?: string, pageId?: string) => void;
  onStartCreateWorkOrder: () => void;
  onProjectUpdated: (updated: ProjectSummary) => void;
  onProjectRestored: (restored: ProjectSummary) => void;
  onProjectDeleted: (projectId: string) => void;
  onRefreshProjects: () => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function WorkbenchRouteContent({
  location,
  setLocation,
  projects,
  loadingProjects,
  activeProject,
  user,
  systemSettings,
  pendingShareDraft,
  onSetPendingShareDraft,
  onSystemSettingsUpdated,
  onSafeSetLocation,
  onNavigateCentral,
  onNavigateProject,
  onNavigateTodo,
  onOpenNewProject,
  onOpenCreateWorkOrder,
  onStartCreateWorkOrder,
  onProjectUpdated,
  onProjectRestored,
  onProjectDeleted,
  onRefreshProjects,
  onNotify,
}: WorkbenchRouteContentProps) {
  const renderPage = () => {
    if (location.scope === 'central') {
      switch (location.route) {
        case 'home':
          return (
            <CentralHomePage
              projects={projects}
              loading={loadingProjects}
              user={user}
              onOpenProject={(projectId) => onNavigateProject(projectId, 'overview')}
              onOpenProjectRequirements={(projectId) => onNavigateProject(projectId, 'requirements')}
              onOpenProjectRoute={(projectId, route) => onNavigateProject(projectId, route)}
              onNavigateTodo={onNavigateTodo}
              onOpenNewProject={onOpenNewProject}
              onViewAllProjects={() => onNavigateCentral('projects')}
            />
          );
        case 'projects':
          return (
            <ProjectsListPage
              loading={loadingProjects}
              projects={projects}
              onOpenProject={(projectId) => onNavigateProject(projectId, 'overview')}
              onOpenNewProject={onOpenNewProject}
              onProjectUpdated={onProjectUpdated}
              onProjectRestored={onProjectRestored}
              onNotify={onNotify}
            />
          );
        case 'standards':
          return <WorkbenchStandardsPage onNotify={onNotify} />;
        case 'skills':
          return (
            <SkillsLibraryPage
              key={JSON.stringify([user?.id, user?.role, user?.projectScopeMode])}
              projectOnly={Boolean(user && user.role !== 'admin' && user.projectScopeMode !== 'all')}
              projects={projects}
              target={location.target}
              onOpenIdeaWizard={onStartCreateWorkOrder}
              onNotify={onNotify}
            />
          );
        case 'system':
          return (
            <TriSiteBrandPage
              projects={projects}
              activeProject={null}
              systemSettings={systemSettings}
              onSystemSettingsUpdated={onSystemSettingsUpdated}
              onNotify={onNotify}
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
            onClick={() => onNavigateCentral('home')}
            className="rounded-xl bg-brand-ink hover:bg-brand-deep text-white px-4 py-2 text-xs font-semibold transition"
          >
            返回工作台首页
          </button>
        </div>
      );
    }

    switch (location.route) {
      case 'materials':
        return (
          <MaterialsPage
            key={[activeProject.id, location.materialId, location.materialVersion, location.findingId].join('/')}
            projectId={activeProject.id}
            initialId={location.materialId}
            initialVersion={location.materialVersion}
            findingId={location.findingId}
            onOpenFinding={(source, version, finding) =>
              void onSafeSetLocation({ ...location, materialId: source, materialVersion: version, findingId: finding })
            }
          />
        );
      case 'overview':
        return (
          <ProjectOverviewPage
            project={activeProject}
            onOpenRequirements={(reqId) => onNavigateProject(activeProject.id, 'requirements', reqId)}
            onOpenSettings={() => onNavigateProject(activeProject.id, 'settings')}
            onOpenIdeaWizard={() => onOpenCreateWorkOrder(activeProject.id)}
            onOpenWorkOrders={() => onNavigateProject(activeProject.id, 'work-orders')}
            onOpenPageGraph={() => onNavigateProject(activeProject.id, 'page-graph')}
            onOpenVersions={() => onNavigateProject(activeProject.id, 'versions')}
            onOpenEndpoints={(subTab) => onNavigateProject(activeProject.id, 'endpoints', undefined, undefined, subTab)}
            onOpenSnapshots={() => onNavigateProject(activeProject.id, 'delivery', undefined, undefined, 'snapshots')}
            onOpenEngineering={() => onNavigateProject(activeProject.id, 'engineering')}
            onNavigateTodo={onNavigateTodo}
            onNotify={onNotify}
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
              onNavigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
            onNotify={onNotify}
          />
        );
      case 'requirements':
        return (
          <RequirementsWorkspacePage
            project={activeProject}
            onSelect={(reqId, pageId, section, flowId) =>
              onNavigateProject(activeProject.id, 'requirements', reqId, pageId, section, flowId)
            }
            initialFlowId={location.flowId}
            initialFlowsTab={location.subTab === 'flows' || Boolean(location.flowId)}
            initialRequirementId={location.requirementId}
            initialPageId={location.pageId}
            onOpenIdeaWizard={() => onOpenCreateWorkOrder(activeProject.id)}
            onCreateWorkOrderForRequirement={(reqId, pageId) =>
              onOpenCreateWorkOrder(activeProject.id, reqId, pageId)
            }
            onOpenPublish={() => onNavigateProject(activeProject.id, 'delivery', undefined, undefined, 'snapshots')}
            onNotify={onNotify}
            onProjectStatsChanged={() => void onRefreshProjects()}
          />
        );
      case 'flows':
        return (
          <ProjectFlowsPage
            key={activeProject.id}
            project={activeProject}
            onNotify={onNotify}
            onOpenRequirement={(reqId, flowId) =>
              onNavigateProject(activeProject.id, 'requirements', reqId, undefined, 'flows', flowId)
            }
          />
        );
      case 'page-graph':
        return (
          <PageGraphPage
            key={activeProject.id}
            project={activeProject}
            onNotify={onNotify}
            onNavigateRequirement={(reqId, pageId) =>
              onNavigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
          />
        );
      case 'work-orders':
        return (
          <WorkOrdersPage
            project={activeProject}
            initialWorkOrderId={location.workOrderId}
            onSelectWorkOrder={selection => setLocation(prev => {
              if (prev.scope !== 'project' || prev.route !== 'work-orders' || prev.projectId !== activeProject.id) return prev;
              const id = typeof selection === 'function' ? selection(prev.workOrderId ?? null) : selection;
              if (id === (prev.workOrderId ?? null)) return prev;
              return { ...prev, workOrderId: id ?? undefined, annotationId: undefined };
            })}
            onCloseCreate={() => setLocation(prev => {
              if (prev.scope !== 'project' || prev.route !== 'work-orders' || prev.projectId !== activeProject.id) return prev;
              if (!prev.openCreateWorkOrder && !prev.createWorkOrderReqId && !prev.createWorkOrderPageId) return prev;
              return { ...prev, openCreateWorkOrder: undefined, createWorkOrderReqId: undefined, createWorkOrderPageId: undefined };
            })}
            annotationId={location.annotationId}
            openCreateOnMount={location.openCreateWorkOrder}
            createForRequirementId={location.createWorkOrderReqId}
            createForPageId={location.createWorkOrderPageId}
            onOpenRequirementWorkspace={(reqId, pageId, flowId) =>
              onNavigateProject(activeProject.id, 'requirements', reqId, pageId, flowId ? 'flows' : undefined, flowId)
            }
            onNotify={onNotify}
            onProjectStatsChanged={() => void onRefreshProjects()}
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
            onGoToBrandSettings={() => onNavigateProject(activeProject.id, 'settings')}
            onGoToPageGraph={() => onNavigateProject(activeProject.id, 'page-graph')}
            onNavigateRequirement={(reqId, pageId) =>
              onNavigateProject(activeProject.id, 'requirements', reqId, pageId)
            }
            initialShareDraft={
              location.route === 'delivery' && pendingShareDraft?.projectId === activeProject.id
                ? { versionId: pendingShareDraft.versionId, label: pendingShareDraft.label }
                : null
            }
            onConsumeInitialShareDraft={() => onSetPendingShareDraft(null)}
            onShareVersionToGuestLinks={(draft) => {
              onSetPendingShareDraft({ projectId: activeProject.id, ...draft });
              onNavigateProject(activeProject.id, 'delivery', undefined, undefined, 'guest-links');
            }}
            onNotify={onNotify}
          />
        );
      case 'engineering':
        return (
          <DevCollabPage
            navigation={location}
            project={activeProject}
            onGoToWorkOrders={(workOrderId) =>
              void onSafeSetLocation({ scope: 'project', projectId: activeProject.id, route: 'work-orders', workOrderId })
            }
            onNotify={onNotify}
            onProjectStatsChanged={() => void onRefreshProjects()}
          />
        );
      case 'settings':
        return (
          <ProjectSettingsPage
            target={location.target}
            project={activeProject}
            systemSettings={systemSettings}
            onOpenEndpointsHub={(subTab) =>
              onNavigateProject(activeProject.id, 'endpoints', undefined, undefined, subTab)
            }
            onProjectUpdated={onProjectUpdated}
            onProjectDeleted={onProjectDeleted}
            onNotify={onNotify}
          />
        );
    }
  };

  return <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>;
}
