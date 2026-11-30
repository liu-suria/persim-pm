import { lazy, Suspense } from 'react';
import { AnnotationDrawer } from '../AnnotationDrawer';
import { PersonalPushModal } from '../../components/PersonalPushModal';
import { QuickJumpPalette } from '../QuickJumpPalette';
import { SpecialSpecsModal } from '../SpecialSpecsModal';
import { ReviewNotificationsDrawer } from '../ReviewNotificationsDrawer';
import { ReviewPasswordModal } from '../ReviewPasswordModal';
import { StatusMenu } from '../StatusMenu';
import { SyncPagesStatusModal } from '../SyncPagesStatusModal';
import type { ReviewSiteModel } from './useReviewSiteModel';

// v2.7.6: heavy dialogs load on first open instead of with the review site bundle.
const ContractsModal = lazy(() => import('../ContractsModal').then(m => ({ default: m.ContractsModal })));
const ReviewLogsModal = lazy(() => import('../ReviewLogsModal').then(m => ({ default: m.ReviewLogsModal })));
const DevCollabDrawer = lazy(() => import('../DevCollabDrawer').then(m => ({ default: m.DevCollabDrawer })));
const AgentGuideModal = lazy(() => import('../AgentGuideModal').then(m => ({ default: m.AgentGuideModal })));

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
  return (
    <>
      {!isGuest && (
        <>
          <StatusMenu
            menu={canChangeStatus ? statusMenu : null}
            allowedStatuses={statusMenu?.kind === 'version' ? allowedVersionStatuses : allowedReviewStatuses}
            onClose={() => setStatusMenu(null)}
            onSelectStatus={(status) => void handleSelectStatus(status)}
          />

          <SyncPagesStatusModal
            pending={pendingStatusSync}
            brandColor={brandColor}
            submitting={statusSyncSubmitting}
            onConfirm={(sync) => void handleConfirmStatusSync(sync)}
            onCancel={() => {
              if (!statusSyncSubmitting) setPendingStatusSync(null);
            }}
          />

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

          <PersonalPushModal
            open={pushModalOpen}
            onClose={() => setPushModalOpen(false)}
            apiBase={`/api/projects/${encodeURIComponent(project.id)}/review-push-channel`}
            brandColor={brandColor}
            title="消息推送设置"
            onNotify={showToast}
          />

          <ReviewPasswordModal
            open={passwordModalOpen}
            onClose={() => setPasswordModalOpen(false)}
            projectId={project.id}
            brandColor={brandColor}
            onSuccess={(msg) => showToast(msg)}
          />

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

          <SpecialSpecsModal
            open={specialSpecsOpen}
            projectName={project.name}
            specs={reviewData?.specialSpecs ?? []}
            onClose={() => setSpecialSpecsOpen(false)}
          />
        </>
      )}
    </>
  );
}
