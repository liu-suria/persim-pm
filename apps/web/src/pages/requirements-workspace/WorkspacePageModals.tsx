import { PROJECT_ROUTE_LABELS } from '../../types/nav';
import { Loader2, Rocket, X } from 'lucide-react';
import { useEffect } from 'react';
import { PageLineageModal } from './PageLineageModal';
import { CopyHumanizerModal } from '../../components/ai-governance/CopyHumanizerModal';
import { ConsistencyCheckModal, VersionDiffModal } from './WorkspaceModals';
import { CreatePageModal } from './CreatePageModal';
import { EditPageModal } from './EditPageModal';
import { RequirementFormModal } from './RequirementFormModal';
import { DEFAULT_PAGE_HTML } from './types';
import type { RequirementsWorkspace } from './useRequirementsWorkspace';
import { Button } from '../../components/ui/Button';

/** All dialogs of the requirements workspace (batch publish, governance, edit/create, diff, consistency). */
export function WorkspacePageModals({ ws }: { ws: RequirementsWorkspace }) {
  const {
    project, onNotify, onProjectStatsChanged, onCreateWorkOrderForRequirement, endpoints, endpointFilter,
    setRequirements, setSelectedReqId,
    setMobileDetailOpen, setActiveTab, prdDraft, prdContent, prdMilestones, pages, setPages,
    setSelectedPageId, createPageModalOpen, setCreatePageModalOpen, lineageModalOpen,
    setLineageModalOpen, menuPathsByEndpoint, pageDraft, pageHtml, pageMilestones,
    createReqModalOpen, setCreateReqModalOpen, editReqModalOpen, setEditReqModalOpen,
    editReqAutoAiMode, setEditReqAutoAiMode, editPageModalOpen, setEditPageModalOpen,
    diffModalKind, setDiffModalKind, consistencyModalOpen, setConsistencyModalOpen, consistencyLoading,
    consistencyResult, consistencyError, batchConfirmModalOpen, setBatchConfirmModalOpen,
    copyHumanizerOpen, setCopyHumanizerOpen, batchConfirmNote,
    setBatchConfirmNote, batchConfirming, localEdits, refreshMenuPaths, loadList, selectedReq,
    currentSelection, loadRequirementWorkspace, loadPageWorkspace, selectedPage,
    handleRunConsistencyCheck, handleBatchConfirmAll, loadBatchChecklist, batchChecklist, batchChecklistError,
    batchChangedIds, isPrdDirty, isPageDirty,
  } = ws;
  const batchReqId = batchConfirmModalOpen ? selectedReq?.id ?? null : null;
  useEffect(() => {
    if (batchReqId) void loadBatchChecklist(batchReqId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per opened requirement, not whenever the loader is recreated
  }, [batchReqId]);
  const counts = (batchChecklist ?? []).reduce(
    (acc, item) => ({ ...acc, [item.action]: (acc[item.action] ?? 0) + 1 }),
    {} as Record<string, number>
  );
  return (
    <>
      {selectedReq && batchConfirmModalOpen && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-stone-900/40"
            onClick={() => !batchConfirming && setBatchConfirmModalOpen(false)}
          />
          <div className="relative flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
                <Rocket className="w-4 h-4 text-emerald-600" />
                <span>定稿本需求全套（PRD + 原型页）</span>
              </h3>
              <Button
                variant="ghost"
                size="xs"
                icon={X}
                iconOnly
                aria-label="关闭"
                disabled={batchConfirming}
                onClick={() => setBatchConfirmModalOpen(false)}
              />
            </div>
            <form onSubmit={handleBatchConfirmAll} className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <p className="text-xs text-stone-600 leading-relaxed">
                将需求 <strong className="text-stone-900">{selectedReq.code} · {selectedReq.title}</strong> 的 PRD 与原型页按下面的清单定稿为不可变里程碑。客户看到的正式版，要在「{PROJECT_ROUTE_LABELS['delivery']}」发布新正式版后才会更新。
              </p>
              {(isPrdDirty || isPageDirty) && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  编辑器里还有未保存的修改：确认时会先保存，再按保存后的内容定稿。
                </p>
              )}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-stone-500">
                  <span className="font-semibold text-stone-700">定稿清单</span>
                  {batchChecklist && (
                    <span>
                      新建 {counts.new ?? 0} · 复用 {counts.reuse ?? 0} · 跳过 {counts.skip ?? 0}
                    </span>
                  )}
                </div>
                {batchChecklistError && (
                  <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                    {batchChecklistError} <button type="button" className="ml-2 underline" onClick={() => { if (batchReqId) void loadBatchChecklist(batchReqId); }}>重试</button>
                  </p>
                )}
                {!batchChecklist && !batchChecklistError ? (
                  <div className="flex items-center gap-2 rounded-lg border border-line px-3 py-3 text-[11px] text-stone-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />
                    正在核对每一项的当前版本…
                  </div>
                ) : batchChecklist ? (
                  <ul className="divide-y divide-line/70 rounded-lg border border-line">
                    {batchChecklist.map((item) => {
                      const changed = batchChangedIds.includes(item.entityId);
                      const badge =
                        item.action === 'new'
                          ? { text: `新建 v${item.version}`, cls: 'bg-emerald-50 text-emerald-700' }
                          : item.action === 'reuse'
                            ? { text: `复用 v${item.version}`, cls: 'bg-stone-100 text-stone-600' }
                            : { text: '跳过', cls: 'bg-amber-50 text-amber-700' };
                      return (
                        <li
                          key={item.entityType + item.entityId}
                          className={`flex items-center gap-2 px-3 py-2 text-[12px] ${changed ? 'bg-rose-50/70' : ''}`}
                        >
                          <span className="shrink-0 rounded bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-stone-500">
                            {item.entityType === 'requirement_prd' ? 'PRD' : item.code}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-stone-800">{item.title}</span>
                            {(item.action === 'skip' || changed) && (
                              <span className={`block truncate text-[10.5px] ${changed ? 'text-rose-600' : 'text-stone-400'}`}>
                                {changed ? '核对后有变动' : item.reason}
                              </span>
                            )}
                            {item.resourceWarning && (
                              <span className="block text-[10.5px] text-amber-700">{item.resourceWarning}</span>
                            )}
                          </span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${badge.cls}`}>{badge.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-stone-700">
                  本次发布说明（可选）
                </label>
                <input
                  type="text"
                  value={batchConfirmNote}
                  onChange={(e) => setBatchConfirmNote(e.target.value)}
                  placeholder="例如：首轮客户预览前全套定稿"
                  className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
                />
              </div>
              </div>
              <div className="flex shrink-0 justify-end gap-2 border-t border-line/80 bg-canvas/60 px-5 py-3">
                <Button disabled={batchConfirming} onClick={() => setBatchConfirmModalOpen(false)}>
                  取消
                </Button>
                <Button
                  variant="success"
                  icon={Rocket}
                  loading={batchConfirming}
                  type="submit"
                  disabled={batchConfirming || !batchChecklist || (counts.new ?? 0) + (counts.reuse ?? 0) === 0}
                >
                  <span>{batchConfirming ? '正在定稿…' : batchChangedIds.length > 0 ? '已核对变动，确认定稿' : '确认定稿全套'}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedPage && (
        <CopyHumanizerModal
          open={copyHumanizerOpen}
          pageId={selectedPage.id}
          onClose={() => setCopyHumanizerOpen(false)}
          onApplied={() => {
            localEdits.current.delete('page:' + selectedPage.id);
            if (selectedReq) void loadRequirementWorkspace(selectedReq.id);
            void loadPageWorkspace(selectedPage.id);
            void loadList();
          }}
          onNotify={onNotify}
        />
      )}

      <RequirementFormModal
        open={createReqModalOpen}
        mode="create"
        projectId={project.id}
        defaultEndpointId={endpointFilter !== 'all' && endpointFilter !== 'none' ? endpointFilter : null}
        endpoints={endpoints}
        onClose={() => setCreateReqModalOpen(false)}
        onSaved={(created, opts) => {
          setRequirements((prev) => [created, ...prev]);
          setSelectedReqId(created.id);
          setActiveTab('overview');
          setMobileDetailOpen(true);
          onProjectStatsChanged();
          onNotify(`已新建需求 ${created.code}「${created.title}」`, 'success');
          if (opts?.openWorkOrder && onCreateWorkOrderForRequirement) {
            onCreateWorkOrderForRequirement(created.id);
          }
        }}
      />

      {selectedReq && (
        <RequirementFormModal
          open={editReqModalOpen}
          mode="edit"
          projectId={project.id}
          requirement={selectedReq}
          endpoints={endpoints}
          // Only saved PRD text reaches the AI: the server reads the saved working draft first,
          // then the latest confirmed version. Unsaved editor text does not count.
          hasPrdContent={Boolean(selectedReq.hasCurrentDraft || prdMilestones.length > 0)}
          prdBadgeText={
            selectedReq.hasCurrentDraft
              ? '已保存的 PRD 草稿'
              : selectedReq.confirmedVersion > 0
                ? `PRD v${selectedReq.confirmedVersion}`
                : undefined
          }
          pageCount={pages.length}
          autoTriggerAiMode={editReqAutoAiMode}
          onAutoTriggerConsumed={() => setEditReqAutoAiMode(null)}
          onClose={() => {
            setEditReqAutoAiMode(null);
            setEditReqModalOpen(false);
          }}
          onSaved={(updated) => {
            setRequirements((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)));
            onProjectStatsChanged();
            onNotify(`已更新需求「${updated.title}」`, 'success');
          }}
        />
      )}

      {selectedReq && (
        <CreatePageModal
          open={createPageModalOpen}
          projectId={project.id}
          requirementId={selectedReq.id}
          defaultEndpointId={selectedReq.endpointId}
          endpoints={endpoints}
          menuPathsByEndpoint={menuPathsByEndpoint}
          defaultHtml={DEFAULT_PAGE_HTML}
          onClose={() => setCreatePageModalOpen(false)}
          onCreated={(created) => {
            if (currentSelection.current.req !== selectedReq.id) return;
            setPages((prev) => [...prev, created]);
            setSelectedPageId(created.id);
            void refreshMenuPaths();
            onProjectStatsChanged();
            onNotify(`已创建原型页「${created.title}」`, 'success');
          }}
        />
      )}

      {selectedPage && (
        <EditPageModal
          open={editPageModalOpen}
          page={selectedPage}
          endpoints={endpoints}
          menuPathsByEndpoint={menuPathsByEndpoint}
          onClose={() => setEditPageModalOpen(false)}
          onSaved={(updated) => {
            setPages((prev) =>
              prev
                .map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
                .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
            );
            void refreshMenuPaths();
            onNotify(`已更新原型页「${updated.title}」`, 'success');
          }}
        />
      )}

      {selectedPage && (
        <PageLineageModal
          open={lineageModalOpen}
          projectId={project.id}
          page={selectedPage}
          onClose={() => setLineageModalOpen(false)}
          onNotify={onNotify}
          onJumpToPage={(reqId, pgId) => {
            setSelectedReqId(reqId);
            setActiveTab('pages');
            setSelectedPageId(pgId, reqId);
            setMobileDetailOpen(true);
          }}
        />
      )}

      {diffModalKind === 'prd' && selectedReq && (
        <VersionDiffModal
          open
          kind="prd"
          title={`PRD 版本对比 · ${selectedReq.code} ${selectedReq.title}`}
          currentContent={prdContent}
          previousDraft={prdDraft?.previous ?? null}
          milestones={prdMilestones}
          onClose={() => setDiffModalKind(null)}
        />
      )}

      {diffModalKind === 'page' && selectedPage && (
        <VersionDiffModal
          open
          kind="page"
          title={`原型视觉对比 · ${selectedPage.code} ${selectedPage.title}`}
          currentContent={pageHtml}
          previousDraft={pageDraft?.previous ?? null}
          milestones={pageMilestones}
          onClose={() => setDiffModalKind(null)}
        />
      )}

      {selectedReq && (
        <ConsistencyCheckModal
          open={consistencyModalOpen}
          loading={consistencyLoading}
          result={consistencyResult}
          error={consistencyError}
          requirementCode={selectedReq.code}
          requirementTitle={selectedReq.title}
          onRefresh={() => void handleRunConsistencyCheck()}
          onClose={() => setConsistencyModalOpen(false)}
        />
      )}
    </>
  );
}
