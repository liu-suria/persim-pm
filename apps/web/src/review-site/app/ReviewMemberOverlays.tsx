import { lazy, Suspense, useState } from 'react';
import type { ReviewSiteModel } from './useReviewSiteModel';

// Heavy dialogs & drawers load on first open instead of with the initial review site bundle.
const ReviewNotificationsDrawer = lazy(() => import('../ReviewNotificationsDrawer').then(m => ({ default: m.ReviewNotificationsDrawer })));
const ContractsModal = lazy(() => import('../ContractsModal').then(m => ({ default: m.ContractsModal })));
const ReviewLogsModal = lazy(() => import('../ReviewLogsModal').then(m => ({ default: m.ReviewLogsModal })));
const DevCollabDrawer = lazy(() => import('../DevCollabDrawer').then(m => ({ default: m.DevCollabDrawer })));
const AgentGuideModal = lazy(() => import('../AgentGuideModal').then(m => ({ default: m.AgentGuideModal })));
const AnnotationDrawer = lazy(() => import('../AnnotationDrawer').then(m => ({ default: m.AnnotationDrawer })));
const PersonalPushModal = lazy(() => import('../../components/PersonalPushModal').then(m => ({ default: m.PersonalPushModal })));
const QuickJumpPalette = lazy(() => import('../QuickJumpPalette').then(m => ({ default: m.QuickJumpPalette })));
const SpecialSpecsModal = lazy(() => import('../SpecialSpecsModal').then(m => ({ default: m.SpecialSpecsModal })));
const ReviewPasswordModal = lazy(() => import('../ReviewPasswordModal').then(m => ({ default: m.ReviewPasswordModal })));
const StatusMenu = lazy(() => import('../StatusMenu').then(m => ({ default: m.StatusMenu })));
const SyncPagesStatusModal = lazy(() => import('../SyncPagesStatusModal').then(m => ({ default: m.SyncPagesStatusModal })));

/**
 * Loads an overlay's code on first open, then keeps it mounted so a closed drawer or dialog
 * keeps unsent input and thread state, as it did before the overlays were split into chunks.
 */
function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}

export function ReviewMemberOverlays({ m }: { m: ReviewSiteModel }) {
  const {
    project,
    brandColor,
    reviewData,
    setReviewData,
    isGuest,
    annotationsOpen,
    setAnnotationsOpen,
    notificationsOpen,
    setNotificationsOpen,
    setUnreadNotificationsCount,
    agentGuideOpen,
    setAgentGuideOpen,
    pushModalOpen,
    setPushModalOpen,
    passwordModalOpen,
    setPasswordModalOpen,
    contractsOpen,
    setContractsOpen,
    devCollabOpen,
    setDevCollabOpen,
    quickJumpOpen,
    setQuickJumpOpen,
    specialSpecsOpen,
    setSpecialSpecsOpen,
    logsModalTab,
    setLogsModalTab,
    pendingPin,
    setPendingPin,
    setAnnotations,
    annotations, annotationsLoading, annotationsError, fetchAnnotations,
    statusMenu,
    setStatusMenu,
    pendingStatusSync,
    setPendingStatusSync,
    statusSyncSubmitting,
    setPageQueryParams,
    showToast,
    versions,
    scopedRequirements,
    scopedPages,
    endpoints,
    milestones,
    contracts,
    apiDocs,
    updateRecords,
    statusHistory,
    activeSnapshot,
    member,
    canViewStatusLogs,
    canChangeStatus,
    allowedReviewStatuses,
    allowedVersionStatuses,
    authorName,
    authorRole,
    activeRequirement,
    drawerSelection,
    drawerTargetTitle,
    drawerTargetCode,
    handleSelectTarget,
    triggerSidebarReveal,
    handleSelectStatus,
    handleConfirmStatusSync,
  } = m;
  const annotationsMounted = useOpenedOnce(annotationsOpen);
  const pushModalMounted = useOpenedOnce(pushModalOpen);
  const passwordModalMounted = useOpenedOnce(passwordModalOpen);
  const quickJumpMounted = useOpenedOnce(quickJumpOpen);
  const specialSpecsMounted = useOpenedOnce(specialSpecsOpen);
  return (
    <>
      {!isGuest && (
        <>
          {canChangeStatus && statusMenu && (
            <Suspense fallback={null}>
              <StatusMenu
                menu={statusMenu}
                allowedStatuses={statusMenu.kind === 'version' ? allowedVersionStatuses : allowedReviewStatuses}
                onClose={() => setStatusMenu(null)}
                onSelectStatus={(status) => void handleSelectStatus(status)}
              />
            </Suspense>
          )}

          {pendingStatusSync && (
            <Suspense fallback={null}>
              <SyncPagesStatusModal
                pending={pendingStatusSync}
                brandColor={brandColor}
                submitting={statusSyncSubmitting}
                onConfirm={(sync) => void handleConfirmStatusSync(sync)}
                onCancel={() => {
                  if (!statusSyncSubmitting) setPendingStatusSync(null);
                }}
              />
            </Suspense>
          )}

          {(contractsOpen) && (
            <Suspense fallback={null}>
          <ContractsModal
            open={contractsOpen}
            onClose={() => setContractsOpen(false)}
            projectId={project.id}
            contracts={contracts}
            apiDocs={apiDocs}
            requirements={scopedRequirements}
            onContractAcked={(contractId, acks) => {
              setReviewData((prev) =>
                prev
                  ? {
                      ...prev,
                      contracts: (prev.contracts ?? []).map((c) => (c.id === contractId ? { ...c, acks } : c))
                    }
                  : prev
              );
            }}
            onNotify={(msg) => showToast(msg)}
          />
            </Suspense>
          )}

          {(logsModalTab !== null) && (
            <Suspense fallback={null}>
          <ReviewLogsModal
            open={logsModalTab !== null}
            initialTab={canViewStatusLogs ? (logsModalTab ?? 'updates') : 'updates'}
            hideStatusTab={!canViewStatusLogs}
            isRestrictedScope={isGuest || Boolean(member?.scopeType && member.scopeType !== 'project')}
            onClose={() => setLogsModalTab(null)}
            updateRecords={updateRecords}
            statusHistory={statusHistory}
            milestones={milestones}
            requirements={scopedRequirements}
            pages={scopedPages}
            versions={versions}
            onSelect={handleSelectTarget}
          />
            </Suspense>
          )}

          {(devCollabOpen) && (
            <Suspense fallback={null}>
          <DevCollabDrawer
            open={devCollabOpen}
            onClose={() => setDevCollabOpen(false)}
            projectId={project.id}
            requirements={scopedRequirements}
            defaultRequirementId={activeRequirement?.id ?? null}
            defaultAuthorName={authorName}
            authorRole={authorRole}
            onNotify={(msg) => showToast(msg)}
          />
            </Suspense>
          )}

          {annotationsMounted && (
            <Suspense fallback={null}>
              <AnnotationDrawer
                linkedId={m.linkedAnnotation}
                canViewPrd={m.canViewPrd}
                targetUnavailable={m.commentTargetUnavailable}
                open={annotationsOpen}
                onClose={() => setAnnotationsOpen(false)}
                projectId={project.id}
                brandColor={brandColor}
                selection={drawerSelection}
                targetTitle={drawerTargetTitle}
                targetCode={drawerTargetCode}
                requirements={scopedRequirements}
                pages={scopedPages}
                isGuest={isGuest}
                defaultAuthorName={authorName}
                authorRole={authorRole}
                activeSnapshot={activeSnapshot}
                pendingPin={pendingPin}
                onClearPendingPin={() => setPendingPin(null)}
                annotations={annotations} setAnnotations={setAnnotations}
                loading={annotationsLoading} error={annotationsError} fetchAnnotations={fetchAnnotations}
                onSelectTarget={(target, entryScope) => {
                  if (target.type === 'page') {
                    const flow = entryScope && reviewData?.requirementFlows?.find(f =>
                      f.nodes.some(node => node.pageId === target.id) && (f.projectFlowCode || f.title) === entryScope);
                    setPageQueryParams(entryScope && !flow ? `?entry=${encodeURIComponent(entryScope)}` : '');
                    handleSelectTarget(flow ? { ...target, flowId: flow.id } : target);
                  } else {
                    handleSelectTarget(target);
                  }
                }}
                onNotify={showToast}
              />
            </Suspense>
          )}

          {((Boolean(member) && member?.id !== 'local') || notificationsOpen) && (
            <Suspense fallback={null}>
              <ReviewNotificationsDrawer
                open={notificationsOpen}
                onClose={() => setNotificationsOpen(false)}
                projectId={project.id}
                brandColor={brandColor}
                onUnreadCountChange={setUnreadNotificationsCount}
                onNavigate={handleSelectTarget}
                onOpenAnnotations={() => setAnnotationsOpen(true)}
                onNotify={showToast}
              />
            </Suspense>
          )}

          {(agentGuideOpen) && (
            <Suspense fallback={null}>
          <AgentGuideModal
            open={agentGuideOpen}
            onClose={() => setAgentGuideOpen(false)}
            projectId={project.id}
            brandColor={brandColor}
            onNotify={showToast}
          />
            </Suspense>
          )}

          {pushModalMounted && (
            <Suspense fallback={null}>
              <PersonalPushModal
                open={pushModalOpen}
                onClose={() => setPushModalOpen(false)}
                apiBase={`/api/projects/${encodeURIComponent(project.id)}/review-push-channel`}
                brandColor={brandColor}
                title="消息推送设置"
                onNotify={showToast}
              />
            </Suspense>
          )}

          {passwordModalMounted && (
            <Suspense fallback={null}>
              <ReviewPasswordModal
                open={passwordModalOpen}
                onClose={() => setPasswordModalOpen(false)}
                projectId={project.id}
                brandColor={brandColor}
                onSuccess={(msg) => showToast(msg)}
              />
            </Suspense>
          )}

          {quickJumpMounted && (
            <Suspense fallback={null}>
              <QuickJumpPalette
                open={quickJumpOpen}
                flows={reviewData?.requirementFlows ?? []}
                pages={scopedPages}
                requirements={scopedRequirements}
                versions={versions}
                endpoints={endpoints}
                onClose={() => setQuickJumpOpen(false)}
                onSelectFlow={(flowId, firstPageId) => {
                  setPageQueryParams('');
                  handleSelectTarget({ type: 'page', id: firstPageId, flowId });
                  triggerSidebarReveal();
                }}
                onSelectPage={(pageId, entryFile) => {
                  setPageQueryParams(entryFile ? `?entry=${encodeURIComponent(entryFile)}` : '');
                  handleSelectTarget({ type: 'page', id: pageId });
                  triggerSidebarReveal();
                }}
                onSelectRequirement={(reqId) => {
                  handleSelectTarget({ type: 'requirement', id: reqId, tab: 'overview' });
                  triggerSidebarReveal();
                }}
                onSelectVersion={(versionId) => {
                  setPageQueryParams('');
                  handleSelectTarget({ type: 'version', versionId });
                  triggerSidebarReveal();
                }}
              />
            </Suspense>
          )}

          {specialSpecsMounted && (
            <Suspense fallback={null}>
              <SpecialSpecsModal
                open={specialSpecsOpen}
                projectName={project.name}
                specs={reviewData?.specialSpecs ?? []}
                onClose={() => setSpecialSpecsOpen(false)}
              />
            </Suspense>
          )}
        </>
      )}
    </>
  );
}
