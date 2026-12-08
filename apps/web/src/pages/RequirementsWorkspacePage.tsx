import { useState } from 'react';
import { useConfigAccess } from '../components/workbench-access';
import { RequirementDocumentImport } from './requirements-workspace/RequirementDocumentImport';
import { RequirementListPane } from './requirements-workspace/RequirementListPane';
import { ProjectTrashModal } from './requirements-workspace/ProjectTrashModal';
import { RequirementDetailPane } from './requirements-workspace/RequirementDetailPane';
import { WorkspacePageModals } from './requirements-workspace/WorkspacePageModals';
import { ReadFailure } from './requirements-workspace/WorkspaceAlerts';
import { STATUS_META } from './requirements-workspace/RequirementFormModal';
import type { RequirementsWorkspacePageProps } from './requirements-workspace/types';
import { useRequirementsWorkspace } from './requirements-workspace/useRequirementsWorkspace';

export { STATUS_META };

/**
 * Requirements workspace: requirement list on the left, PRD / prototype / milestone tabs on the
 * right (drill-down on mobile). State and actions live in `useRequirementsWorkspace`; each tab
 * and the dialogs are their own components under `./requirements-workspace/`.
 */
export function RequirementsWorkspacePage(props: RequirementsWorkspacePageProps) {
  const { config: canImport } = useConfigAccess();
  const [importProject, setImportProject] = useState<string | null>(null);
  const ws = useRequirementsWorkspace(props);
  const [trashOpen, setTrashOpen] = useState(false);
  const [listCollapsed, setListCollapsed] = useState(false);
  const {
    isMobile, endpoints, filteredRequirements, loadingList, loadError, loadList, selectedReqId,
    searchQuery, setSearchQuery, endpointFilter, setEndpointFilter, statusFilter, setStatusFilter,
    setCreateReqModalOpen,
    onOpenIdeaWizard, setSelectedReqId, setMobileDetailOpen, resolveReqStatus, mobileDetailOpen, selectedReq, customReqStatuses,
  } = ws;

  // Left List Pane (reused in Desktop Master & Mobile List)
  const listPane = (
    <RequirementListPane
      projectId={props.project.id}
      isMobile={isMobile}
      endpoints={endpoints}
      customReqStatuses={customReqStatuses}
      filteredRequirements={filteredRequirements}
      loadingList={loadingList}
      listError={loadError.list ? <ReadFailure message={loadError.list} retry={() => void loadList()} /> : null}
      selectedReqId={selectedReqId}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      endpointFilter={endpointFilter}
      setEndpointFilter={setEndpointFilter}
      statusFilter={statusFilter}
      setStatusFilter={setStatusFilter}
      onImport={canImport && props.project.status !== 'archived' ? () => setImportProject(props.project.id) : undefined}
      onOpenCreateReq={() => setCreateReqModalOpen(true)}
      onOpenIdeaWizard={onOpenIdeaWizard}
      onOpenTrash={() => setTrashOpen(true)}
      onSelectRequirement={reqId => {
        setSelectedReqId(reqId);
        if (isMobile) setMobileDetailOpen(true);
      }}
      resolveReqStatus={resolveReqStatus}
    />
  );

  // Right Detail Pane / Full-Screen Drill-Down (Mobile)
  const detailPane = (
    <RequirementDetailPane
      ws={ws}
      listCollapsed={listCollapsed}
      onToggleListCollapsed={() => setListCollapsed((v) => !v)}
    />
  );
  const modals = (
    <>
      <WorkspacePageModals ws={ws} />
      {importProject === props.project.id && <RequirementDocumentImport key={props.project.id} projectId={props.project.id}
        endpoints={endpoints} initialEndpoint={endpointFilter === 'all' ? undefined : endpointFilter} onClose={() => setImportProject(null)}
        onImported={(count, firstId) => {
          setImportProject(null);
          setSearchQuery('');
          setStatusFilter('all');
          setEndpointFilter('all');
          setSelectedReqId(firstId);
          if (isMobile) setMobileDetailOpen(true);
          void loadList();
          props.onProjectStatsChanged();
          props.onNotify(`已导入 ${count} 条需求`, 'success');
        }} />}
      {trashOpen && (
        <ProjectTrashModal
          projectId={props.project.id}
          onClose={() => setTrashOpen(false)}
          onRestored={() => {
            void loadList();
            props.onProjectStatsChanged();
          }}
          onNotify={props.onNotify}
        />
      )}
    </>
  );

  // Keep open dialogs in the same React subtree while the list switches to mobile drill-down.
  const showList = isMobile ? !mobileDetailOpen || !selectedReq : !listCollapsed || !selectedReq;
  return (
    <>
      <div className={isMobile ? 'contents' : 'flex min-h-[calc(100vh-52px)]'}>
        {showList && listPane}
        {(!isMobile || (mobileDetailOpen && selectedReq)) && detailPane}
      </div>
      {modals}
    </>
  );
}
