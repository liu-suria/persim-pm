import { useUnsavedChanges } from '../../components/UnsavedChangesProvider';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileText,
  GitCompare,
  Layers,
  LayoutDashboard,
  Loader2,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  PenLine,
} from 'lucide-react';
import { WorkspaceTabButton } from './WorkspaceModals';
import { RequirementOverviewTab } from './RequirementOverviewTab';
import { PrdTab } from './PrdTab';
import { PrototypeTab } from './PrototypeTab';
import { RequirementFlowsTab } from './RequirementFlowsTab';
import { ConflictPanel, ReadFailure } from './WorkspaceAlerts';
import type { RequirementsWorkspace } from './useRequirementsWorkspace';
import { Button } from '../../components/ui/Button';

/** Right-hand detail pane (desktop) / full-screen drill-down (mobile) of the requirements workspace. */
export function RequirementDetailPane({
  ws,
  listCollapsed = false,
  onToggleListCollapsed,
}: {
  ws: RequirementsWorkspace;
  listCollapsed?: boolean;
  onToggleListCollapsed?: () => void;
}) {
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const {
    project, endpoints, filteredRequirements, setSelectedReqId, onCreateWorkOrderForRequirement, onOpenPublish, selectedReqId,
    setMobileDetailOpen, activeTab, selectTab, loadingWorkspace, prdContent, prdMilestones,
    confirmingPrd, pages, pageDraft, savingPage, confirmingPage,
    setEditReqModalOpen, deletingReq, setDiffModalKind, setBatchConfirmModalOpen,
    setCopyHumanizerOpen, setBatchConfirmNote, batchPublishBanner, setBatchPublishBanner, loadError,
    isMobile, resolveReqStatus, selectedReq, loadRequirementWorkspace, selectedPage,
    handleConfirmPrdMilestone,
    handleRestorePagePrevious, handleConfirmPageMilestone, handleRunConsistencyCheck,
    handleDeleteRequirement, canComparePrd, canComparePage, reqReady, pageReady, prdGrade,
  } = ws;
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [confirmMenuOpen, setConfirmMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);
  const confirmMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!toolsMenuOpen && !confirmMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (toolsMenuOpen && toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
      if (confirmMenuOpen && confirmMenuRef.current && !confirmMenuRef.current.contains(e.target as Node)) {
        setConfirmMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setToolsMenuOpen(false);
      setConfirmMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [toolsMenuOpen, confirmMenuOpen]);

  return !selectedReq ? (
    <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
      <FileText className="w-10 h-10 text-stone-300" />
      <div className="text-sm font-semibold text-stone-700">选择一条需求开始协作</div>
      <p className="text-xs text-stone-500 max-w-sm">
        或者点击左侧「新建协作工单」，通过 Agent 追问梳理定义并生成原型与 PRD。
      </p>
    </div>
  ) : (
    <div className="flex-1 min-w-0 flex flex-col">
      {/* Detail Header + 3 Clean Tabs (Plan 1A) */}
      <div className="border-b border-stone-200/80 bg-white px-4 sm:px-6 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-start gap-2 min-w-[min(100%,240px)] flex-1">
            {isMobile ? (
              <Button
                variant="ghost"
                size="xs"
                icon={ArrowLeft}
                iconOnly
                className="mt-0.5 -ml-1.5"
                onClick={async () => {
                  if (activeTab !== 'overview' || await confirmLeaveIfDirty('返回需求列表')) setMobileDetailOpen(false);
                }}
                aria-label="返回列表"
              />
            ) : onToggleListCollapsed ? (
              <div className="mt-0.5 flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onToggleListCollapsed}
                  title={listCollapsed ? '展开左侧需求列表' : '收起左侧需求列表以专注阅读'}
                  aria-label={listCollapsed ? '展开左侧需求列表' : '收起左侧需求列表'}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-white hover:bg-canvas px-2 py-1 text-xs text-stone-500 hover:text-stone-800 transition shrink-0"
                >
                  {listCollapsed ? (
                    <>
                      <PanelLeftOpen className="w-3.5 h-3.5" />
                      <span>列表</span>
                    </>
                  ) : (
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  )}
                </button>
                {listCollapsed && (filteredRequirements.length > 1 || !filteredRequirements.some(r => r.id === selectedReq.id)) && (
                  <select
                    aria-label="快捷切换需求"
                    value={selectedReqId ?? ''}
                    onChange={(e) => {
                      if (e.target.value) setSelectedReqId(e.target.value);
                    }}
                    className="max-w-[180px] rounded-lg border border-line bg-canvas/70 px-2 py-1 text-xs font-medium text-stone-700 focus:border-brand focus:bg-white focus:outline-none"
                  >
                    {!filteredRequirements.some(r => r.id === selectedReq.id) && <option value={selectedReq.id}>{selectedReq.code} · {selectedReq.title}</option>}
                    {filteredRequirements.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} · {r.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : null}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-brand-soft text-brand-ink border border-brand-border shrink-0">
                  {selectedReq.code}
                </span>
                <h2 className="text-[15px] font-bold text-stone-900 break-words leading-snug">
                  {selectedReq.title}
                </h2>
                {(() => {
                  const statusMeta = resolveReqStatus(selectedReq.reviewStatus || selectedReq.status);
                  return (
                    <span
                      style={statusMeta.style}
                      className={`text-[10.5px] font-medium px-2 py-0.5 rounded-full shrink-0 ${statusMeta.cls}`}
                    >
                      {statusMeta.label}
                    </span>
                  );
                })()}
                {(() => {
                  const epNames = (
                    selectedReq.endpointIds && selectedReq.endpointIds.length > 0
                      ? selectedReq.endpointIds
                      : selectedReq.endpointId
                        ? [selectedReq.endpointId]
                        : []
                  )
                    .map((id) => endpoints.find((e) => e.id === id)?.name)
                    .filter((n): n is string => Boolean(n));
                  const metaParts = [
                    epNames.join(' / '),
                    selectedReq.confirmedVersion > 0 ? `里程碑 v${selectedReq.confirmedVersion}` : '',
                  ].filter(Boolean);
                  if (metaParts.length === 0) return null;
                  return (
                    <span className="text-[11px] text-stone-400 hidden xl:inline">
                      {metaParts.join(' · ')}
                    </span>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Calm Unified Action Group (single green Confirm dropdown) */}
          <div className="flex max-w-full items-center gap-1.5 flex-wrap justify-end ml-auto">
            <a
              href={`/preview/${encodeURIComponent(project.slug)}?req=${encodeURIComponent(selectedReq.id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 transition"
              title="在新标签页实时预览本需求"
            >
              <ExternalLink className="w-3.5 h-3.5 text-brand" />
              <span>实时预览</span>
            </a>

            {onCreateWorkOrderForRequirement && (
              <Button
                variant="soft"
                icon={Sparkles}
                onClick={() => onCreateWorkOrderForRequirement(selectedReq.id, selectedPage?.id ?? undefined)}
                title="围绕本需求新建协作工单，由 Agent 完善 PRD 或迭代原型"
              >
                <span>发起工单</span>
              </Button>
            )}

            {/* Unified Single Green Confirm Dropdown */}
            <div ref={confirmMenuRef} className="relative">
              <Button
                variant="success"
                icon={Rocket}
                loading={confirmingPrd || confirmingPage}
                aria-expanded={confirmMenuOpen}
                onClick={() => setConfirmMenuOpen((v) => !v)}
                title="定稿当前 PRD、原型页或一键定稿全套"
              >
                <span>定稿</span>
                <ChevronDown className="w-3 h-3 opacity-85" />
              </Button>
              {confirmMenuOpen && (
                <div className="ui-pop origin-top-right absolute right-0 mt-1.5 w-60 rounded-xl border border-stone-200 bg-white py-1.5 shadow-lg z-30">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmMenuOpen(false);
                      setBatchConfirmNote('');
                      setBatchConfirmModalOpen(true);
                    }}
                    className="flex w-full items-start gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-emerald-50/70"
                  >
                    <Rocket className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-stone-900">定稿全套（PRD + 全部原型）</div>
                      <div className="text-[10px] text-stone-400">一次性固化本需求所有交付物里程碑</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={confirmingPrd || !prdContent.trim()}
                    onClick={() => {
                      setConfirmMenuOpen(false);
                      void handleConfirmPrdMilestone();
                    }}
                    className="flex w-full items-start gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50 disabled:opacity-45"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold text-stone-900">仅定稿当前 PRD</div>
                      <div className="text-[10px] text-stone-400">将当前 PRD 草稿生成不可变版本</div>
                    </div>
                  </button>
                  {selectedPage && (
                    <button
                      type="button"
                      disabled={confirmingPage}
                      onClick={() => {
                        setConfirmMenuOpen(false);
                        void handleConfirmPageMilestone();
                      }}
                      className="flex w-full items-start gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50 disabled:opacity-45"
                    >
                      <Layers className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold text-stone-900">
                          仅定稿当前页（{selectedPage.code}）
                        </div>
                        <div className="text-[10px] text-stone-400">固化当前选中原型页面里程碑</div>
                      </div>
                    </button>
                  )}
                </div>
              )}
            </div>

            <Button icon={Pencil} onClick={() => setEditReqModalOpen(true)}>编辑需求定义</Button>

            {/* Secondary quality/polish tools grouped in a clean dropdown */}
            <div ref={toolsMenuRef} className="relative">
              <Button
                iconOnly
                onClick={() => setToolsMenuOpen((v) => !v)}
                aria-expanded={toolsMenuOpen}
                aria-label="更多工具"
                title="更多工具（一致性体检、文案润色、删除）"
              >
                <MoreHorizontal className="w-3.5 h-3.5 text-stone-600" />
              </Button>
              {toolsMenuOpen && (
                <div className="ui-pop origin-top-right absolute right-0 mt-1.5 w-52 rounded-xl border border-stone-200 bg-white py-1.5 shadow-lg z-30">

                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleRunConsistencyCheck();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-brand shrink-0" />
                    <div>
                      <div className="font-semibold text-stone-900">一致性体检</div>
                      <div className="text-[10px] text-stone-400">检查 PRD 与原型字段术语一致</div>
                    </div>
                  </button>
                  {selectedPage && (
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        setCopyHumanizerOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <PenLine className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <div>
                        <div className="font-semibold text-stone-900">润色当前页文案</div>
                        <div className="text-[10px] text-stone-400">去除说明书味并回写原型</div>
                      </div>
                    </button>
                  )}
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    disabled={deletingReq}
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleDeleteRequirement();
                    }}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <div>
                      <div className="font-semibold">删除此需求</div>
                      <div className="text-[10px] text-rose-500/80">移入回收站，可撤销</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 3 Focused Tabs: Requirement Overview / PRD Document / Prototype Pages */}
        <div className="flex items-center justify-between gap-2 mt-2.5">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <WorkspaceTabButton
              active={activeTab === 'overview'}
              icon={<LayoutDashboard className="w-3.5 h-3.5" />}
              label="需求概览"
              onClick={() => selectTab('overview')}
            />
            <WorkspaceTabButton
              active={activeTab === 'prd'}
              icon={<FileText className="w-3.5 h-3.5" />}
              label="PRD 文档"
              badge={
                selectedReq.confirmedVersion > 0
                  ? `v${selectedReq.confirmedVersion}`
                  : prdMilestones.length > 0
                    ? `${prdMilestones.length}版`
                    : undefined
              }
              onClick={() => selectTab('prd')}
            />
            <WorkspaceTabButton
              active={activeTab === 'pages'}
              icon={<Layers className="w-3.5 h-3.5" />}
              label="原型页面"
              badge={`${pages.length} 页`}
              onClick={() => selectTab('pages')}
            />
            <WorkspaceTabButton
              active={activeTab === 'flows'}
              icon={<GitCompare className="w-3.5 h-3.5" />}
              label="主流程画板"
              onClick={() => selectTab('flows')}
            />
          </div>


        </div>
      </div>

      {/* Tab Body */}
      <div className={`flex-1 p-4 sm:p-6 ${isMobile ? 'pb-24' : ''}`}>
        {batchPublishBanner && (
          <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                已定稿 {batchPublishBanner.confirmedCount} 个里程碑
                {batchPublishBanner.skippedCount > 0
                  ? `（跳过 ${batchPublishBanner.skippedCount} 个无草稿或未变更项）`
                  : ''}
                。客户看到的仍是当前正式版，发布新正式版后才会更新。
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onOpenPublish && (
                <button
                  type="button"
                  onClick={() => {
                    setBatchPublishBanner(null);
                    onOpenPublish();
                  }}
                  className="ui-press inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1.5 text-xs font-semibold"
                >
                  <span>去发布正式版 →</span>
                </button>
              )}
              <a
                href={`/preview/${encodeURIComponent(project.slug)}?req=${encodeURIComponent(selectedReq.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
              >
                <span>内部实时预览 ↗</span>
              </a>
              <button
                type="button"
                onClick={() => setBatchPublishBanner(null)}
                className="p-1 rounded-lg text-emerald-700/70 hover:text-emerald-900 hover:bg-emerald-100 transition"
                aria-label="关闭提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        <ConflictPanel ws={ws} />
        {loadError.req && selectedReqId && <ReadFailure message={loadError.req} retry={()=>void loadRequirementWorkspace(selectedReqId)} />}
        {loadingWorkspace ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs text-stone-500">
            <Loader2 className="w-4 h-4 animate-spin text-brand" />
            <span>正在加载需求工作区...</span>
          </div>
        ) : null}
        {/* TAB 0: Structured Requirement Overview (Background, Goal, Scope, Acceptance) */}
        {!loadingWorkspace && reqReady && activeTab === 'overview' && (
          <RequirementOverviewTab
            requirement={selectedReq}
            endpoints={endpoints}
            pageCount={pages.length}
            prdScore={selectedReq.prdScore ?? prdGrade.score ?? null}
            hasPrdContent={Boolean(prdContent.trim() || prdMilestones.length > 0)}
            onEdit={() => {
              ws.setEditReqAutoAiMode(null);
              setEditReqModalOpen(true);
            }}
            onAiComplete={() => {
              const hasPrd = Boolean(prdContent.trim() || prdMilestones.length > 0);
              ws.setEditReqAutoAiMode(hasPrd ? 'from_prd' : 'fill_empty');
              setEditReqModalOpen(true);
            }}
            onOpenPrd={() => selectTab('prd')}
            onOpenPages={() => selectTab('pages')}
          />
        )}

        {/* TAB 1: PRD Preview & Version History */}
        {!loadingWorkspace && reqReady && activeTab === 'prd' && (
          <PrdTab ws={ws} />
        )}

        {/* TAB 2: Prototype Pages & Version History */}
        {!loadingWorkspace && reqReady && activeTab === 'pages' && (
          <PrototypeTab ws={ws} />
        )}

        {/* TAB 3: Requirement Main Flow Storyboard Editor (v1.2.2) */}
        {!loadingWorkspace && reqReady && activeTab === 'flows' && (
          <RequirementFlowsTab
            key={selectedReq.id + ':' + (ws.initialFlowId ?? '')}
            initialFlowId={ws.initialFlowId}
            onSelectFlow={id=>ws.onSelect?.(selectedReq.id,undefined,'flows',id || undefined)}
            project={project}
            requirementId={selectedReq.id}
            endpoints={endpoints}
            onNotify={ws.onNotify}
            onRefreshPages={() => void loadRequirementWorkspace(selectedReq.id)}
          />
        )}
      </div>

      {/* Mobile Sticky Thumb-Friendly Bottom Action Bar */}
      {isMobile && (activeTab === 'prd' ? reqReady : activeTab === 'pages' && pageReady) && (
        <div className="fixed bottom-[calc(64px+env(safe-area-inset-bottom))] inset-x-0 z-20 border-t border-stone-200 bg-white/95 backdrop-blur-md px-3 py-2.5 flex items-center gap-2">
          {(activeTab === 'prd' ? canComparePrd : canComparePage) && (
            <Button
              icon={GitCompare}
              iconOnly
              onClick={() => setDiffModalKind(activeTab === 'prd' ? 'prd' : 'page')}
              title="版本对比"
            />
          )}
          {/* v2.13: the PRD is read-only on phones, so roll back only appears for prototype pages. */}
          {activeTab !== 'prd' && (
            <>
              <Button
                icon={RotateCcw}
                iconOnly
                disabled={savingPage || !pageDraft?.previous}
                onClick={handleRestorePagePrevious}
                title="回退上一版修改"
              />
            </>
          )}
          <Button
            variant="success"
            size="md"
            icon={ShieldCheck}
            className="flex-1"
            disabled={
              activeTab === 'prd' ? confirmingPrd || !prdContent.trim() : confirmingPage || !selectedPage
            }
            onClick={activeTab === 'prd' ? handleConfirmPrdMilestone : handleConfirmPageMilestone}
          >
            <span>确认定稿</span>
          </Button>
        </div>
      )}
    </div>
  );
}
