import { CreateWorkOrderModal } from './work-orders/CreateWorkOrderModal';
import { WorkOrderBriefModal } from './work-orders/WorkOrderBriefModal';
import { WorkOrderListView } from './work-orders/WorkOrderListView';
import {
  CaptureLessonModal,
  RescopeWorkOrderModal,
  ReworkWorkOrderModal,
} from './work-orders/WorkOrderModals';
import { WorkOrderDetailView } from './work-orders/WorkOrderDetailView';
import type { WorkOrdersPageProps } from './work-orders/types';
import { useWorkOrders } from './work-orders/useWorkOrders';

/**
 * AI work-order (协作工单) page: list view, or the detail workspace of one order. State and actions
 * live in `useWorkOrders`; the detail view and dialogs are under `./work-orders/`.
 */
export function WorkOrdersPage(props: WorkOrdersPageProps) {
  const ws = useWorkOrders(props);
  const {
    project, createForRequirementId, createForPageId, onNotify, onProjectStatsChanged, workOrders,
    requirements, endpoints, allPages, loading, searchQuery, setSearchQuery, statusFilter, setStatusFilter,
    activeDetailId, setActiveDetailId, createModalOpen,
    setCreateModalOpen, autoConfirmOnAccept, setAutoConfirmOnAccept, reworkModalOpen,
    setReworkModalOpen, reworkNote, setReworkNote, reworkBusy, briefBusy, briefCopied, briefPreviewOpen,
    closeBrief, briefPreviewMode, setBriefPreviewMode, briefData, selectedBatchIds,
    setSelectedBatchIds, batchAccepting, rescopeModalOpen, setRescopeModalOpen, rescopeTitle,
    setRescopeTitle, rescopeGoal, setRescopeGoal, rescopeKeepPageIds, setRescopeKeepPageIds, rescopeReason,
    setRescopeReason, rescopeBusy, lessonModalOpen, setLessonModalOpen, lessonTitle, setLessonTitle,
    lessonCategory, setLessonCategory, lessonSummary, setLessonSummary, lessonBusy, loadData,
    selectedOrder, filteredOrders, openAnnotations,
    awaitingReviewOrders, selectedOrderReqPages, rescopePages, toggleBatchSelect, handleBatchAccept, handleSubmitRescope,
    handleSubmitLesson, handleSubmitRework, fetchWorkOrderBrief, markBriefCopied,
  } = ws;

  return (
    <div className="h-full flex flex-col min-h-0">
      {!activeDetailId ? (
        <WorkOrderListView
          workOrders={workOrders}
          filteredOrders={filteredOrders}
          awaitingReviewOrders={awaitingReviewOrders}
          requirements={requirements}
          allPages={allPages}
          loading={loading}
          searchQuery={searchQuery}
          statusFilter={statusFilter}
          selectedBatchIds={selectedBatchIds}
          batchAccepting={batchAccepting}
          autoConfirmOnAccept={autoConfirmOnAccept}
          onSearchChange={setSearchQuery}
          onStatusFilterChange={setStatusFilter}
          onToggleBatchSelect={toggleBatchSelect}
          onSelectAllBatch={setSelectedBatchIds}
          onToggleAutoConfirm={setAutoConfirmOnAccept}
          onBatchAccept={() => void handleBatchAccept()}
          onOpenCreate={() => setCreateModalOpen(true)}
          onSelectOrder={(id) => setActiveDetailId(id)}
        />
      ) : (
        <WorkOrderDetailView ws={ws} annotationId={activeDetailId === props.initialWorkOrderId ? props.annotationId : undefined} />
      )}

      <CreateWorkOrderModal
        open={createModalOpen}
        projectId={project.id}
        requirements={requirements}
        endpoints={endpoints}
        pages={allPages}
        defaultRequirementId={createForRequirementId}
        defaultPageId={createForPageId}
        onClose={() => setCreateModalOpen(false)}
        onCreated={(created) => {
          void loadData();
          setActiveDetailId(created.id);
          onProjectStatsChanged();
          onNotify(
            `已创建工单「${created.title}」`,
            'success'
          );
        }}
      />

      {selectedOrder && briefPreviewOpen && (
        <WorkOrderBriefModal key={selectedOrder.id}
          open={briefPreviewOpen}
          workOrderId={selectedOrder.id}
          orderTitle={selectedOrder.title}
          briefData={briefData}
          briefBusy={briefBusy}
          briefCopied={briefCopied}
          briefPreviewMode={briefPreviewMode}
          onChangeMode={setBriefPreviewMode}
          onRefresh={versionId => fetchWorkOrderBrief(selectedOrder.id, versionId)}
          onCopied={markBriefCopied}
          onNotify={onNotify}
          onClose={closeBrief}
        />
      )}

      {selectedOrder && (
        <ReworkWorkOrderModal
          open={reworkModalOpen}
          orderTitle={selectedOrder.title}
          openAnnotationCount={openAnnotations.length}
          reworkNote={reworkNote}
          busy={reworkBusy}
          onChangeNote={setReworkNote}
          onSubmit={handleSubmitRework}
          onClose={() => setReworkModalOpen(false)}
        />
      )}

      {selectedOrder && (
        <RescopeWorkOrderModal
          open={rescopeModalOpen}
          title={rescopeTitle}
          goal={rescopeGoal}
          reason={rescopeReason}
          reqPages={rescopePages}
          keepPageIds={rescopeKeepPageIds}
          busy={rescopeBusy}
          onChangeTitle={setRescopeTitle}
          onChangeGoal={setRescopeGoal}
          onChangeReason={setRescopeReason}
          onChangeKeepPageIds={setRescopeKeepPageIds}
          onSubmit={handleSubmitRescope}
          onClose={() => setRescopeModalOpen(false)}
        />
      )}

      {selectedOrder && (
        <CaptureLessonModal
          open={lessonModalOpen}
          title={lessonTitle}
          category={lessonCategory}
          summary={lessonSummary}
          busy={lessonBusy}
          onChangeTitle={setLessonTitle}
          onChangeCategory={setLessonCategory}
          onChangeSummary={setLessonSummary}
          onSubmit={handleSubmitLesson}
          onClose={() => setLessonModalOpen(false)}
        />
      )}
    </div>
  );
}
