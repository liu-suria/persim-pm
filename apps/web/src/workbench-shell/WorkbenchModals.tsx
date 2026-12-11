import { lazy, Suspense } from 'react';
import type { ProjectSummary, SearchMilestoneRow, WorkbenchSessionUser } from '@persim/shared';
import type { SystemSettings } from '../lib/api';
import type { AppLocation, CentralRoute, ProjectRoute } from '../types/nav';

const ProjectPickerDialog = lazy(() =>
  import('../components/ProjectPickerDialog').then((m) => ({ default: m.ProjectPickerDialog }))
);
const CommandPalette = lazy(() =>
  import('../components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const ConnectAgentModal = lazy(() =>
  import('../components/ConnectAgentModal').then((m) => ({ default: m.ConnectAgentModal }))
);
const NewProjectModal = lazy(() =>
  import('../components/NewProjectModal').then((m) => ({ default: m.NewProjectModal }))
);

interface WorkbenchModalsProps {
  projects: ProjectSummary[];
  user: WorkbenchSessionUser | null;
  systemSettings: SystemSettings;
  searchOpen: boolean;
  pickProjectForWorkOrder: boolean;
  newProjectOpen: boolean;
  connectAgentOpen: boolean;
  openNewProject?: () => void;
  onCloseSearch: () => void;
  onClosePickProject: () => void;
  onCloseNewProject: () => void;
  onOpenConnectAgent: () => void;
  onCloseConnectAgent: () => void;
  onNavigateCentral: (route: CentralRoute) => void;
  onNavigateProject: (
    projectId: string,
    route: ProjectRoute,
    requirementId?: string,
    pageId?: string,
    subTab?: string,
    flowId?: string
  ) => void;
  onSafeSetLocation: (next: AppLocation) => Promise<boolean>;
  onSelectMilestone: (projectId: string, milestone: SearchMilestoneRow) => void;
  onPickProjectForWorkOrder: (projectId: string) => void;
  onProjectCreated: (project: ProjectSummary) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function WorkbenchModals({
  projects,
  user,
  systemSettings,
  searchOpen,
  pickProjectForWorkOrder,
  newProjectOpen,
  connectAgentOpen,
  openNewProject,
  onCloseSearch,
  onClosePickProject,
  onCloseNewProject,
  onOpenConnectAgent,
  onCloseConnectAgent,
  onNavigateCentral,
  onNavigateProject,
  onSafeSetLocation,
  onSelectMilestone,
  onPickProjectForWorkOrder,
  onProjectCreated,
  onNotify,
}: WorkbenchModalsProps) {
  return (
    <>
      {searchOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={searchOpen}
            actions={[
              ...(openNewProject ? [{ title: '新建项目', run: openNewProject }] : []),
              { title: '打开产品方法库', run: () => onNavigateCentral('skills') },
              { title: '打开系统与站点设置', run: () => onNavigateCentral('system') },
              { title: '连接 Agent（MCP）', run: onOpenConnectAgent },
            ]}
            onSelectRule={id => void onSafeSetLocation({ scope: 'central', route: 'skills', target: { kind: 'rule', id } })}
            onClose={onCloseSearch}
            onSelectProject={(projectId) => onNavigateProject(projectId, 'overview')}
            onSelectRequirement={(projectId, requirementId) =>
              onNavigateProject(projectId, 'requirements', requirementId)
            }
            onSelectPage={(projectId, requirementId, pageId) =>
              onNavigateProject(projectId, 'requirements', requirementId, pageId)
            }
            onSelectMilestone={onSelectMilestone}
            onSelectWorkOrder={(projectId, workOrderId) =>
              void onSafeSetLocation({ scope: 'project', projectId, route: 'work-orders', workOrderId })
            }
            onSelectDevIssue={(projectId, devIssueId) =>
              void onSafeSetLocation({ scope: 'project', projectId, route: 'engineering', devIssueId })
            }
            onSelectField={(projectId, field) =>
              void onSafeSetLocation({ scope: 'project', projectId, route: 'settings', target: { kind: 'field', id: field.id } })
            }
            onSelectContract={(projectId, contract) =>
              void onSafeSetLocation({ scope: 'project', projectId, route: 'engineering', target: { kind: 'contract', id: contract.id } })
            }
            onSelectKnowledge={hit =>
              void onSafeSetLocation({
                scope: 'project',
                projectId: hit.projectId,
                route: 'materials',
                materialId: hit.sourceId,
                materialVersion: hit.versionId,
                findingId: hit.id,
              })
            }
            onSelectPrompt={id => void onSafeSetLocation({ scope: 'central', route: 'skills', target: { kind: 'prompt', id } })}
          />
        </Suspense>
      )}

      {pickProjectForWorkOrder && (
        <Suspense fallback={null}>
          <ProjectPickerDialog
            projects={projects}
            onClose={onClosePickProject}
            onPick={(pid) => {
              onClosePickProject();
              onPickProjectForWorkOrder(pid);
            }}
          />
        </Suspense>
      )}

      {newProjectOpen && (
        <Suspense fallback={null}>
          <NewProjectModal
            open={newProjectOpen}
            onClose={onCloseNewProject}
            onCreated={onProjectCreated}
          />
        </Suspense>
      )}

      {connectAgentOpen && (
        <Suspense fallback={null}>
          <ConnectAgentModal
            open={connectAgentOpen}
            workbenchOrigin={systemSettings.workbenchUrl}
            currentUserId={user?.id ?? null}
            onClose={onCloseConnectAgent}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </>
  );
}
