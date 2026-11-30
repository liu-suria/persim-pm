import { DEFAULT_FILTERS } from './useReviewSiteModel';
import { ReadError } from '../../components/ui/ReadError';
import { reviewCacheKey, removeReviewCache } from '../reviewCache';
import { AlertCircle, Loader2 } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { openPrdReader } from '../prdLink';
import type { RequirementTab, ReviewDataResponse } from '../types';
import type { ReviewSiteModel } from './useReviewSiteModel';

// v2.7.13: the four stage views load on first use, so the review-site entry chunk stays small.
const ProjectHomeView = lazy(() => import('../ProjectHomeView').then(m => ({ default: m.ProjectHomeView })));
const VersionOverviewView = lazy(() => import('../VersionOverviewView').then(m => ({ default: m.VersionOverviewView })));
const RequirementOverviewView = lazy(() =>
  import('../RequirementOverviewView').then(m => ({ default: m.RequirementOverviewView }))
);
const PrototypeStage = lazy(() => import('../PrototypeStage').then(m => ({ default: m.PrototypeStage })));

function StageLoading({ text = '正在加载正式评审内容…' }: { text?: string }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 text-[#68768a]">
      <Loader2 className="h-7 w-7 animate-spin motion-reduce:animate-none text-review-700" />
      <p className="text-sm font-medium">{text}</p>
    </div>
  );
}

export function refreshReviewFlowRules(
  model: Pick<ReviewSiteModel, 'project' | 'member' | 'guest' | 'isInternalPreview' | 'setReviewData' | 'fetchReviewData'>,
  nextRules: NonNullable<ReviewDataResponse['flowRules']>
) {
  model.setReviewData(prev => prev ? { ...prev, flowRules: nextRules } : prev);
  const principal = model.member?.id || model.guest?.linkId || 'anon';
  removeReviewCache(reviewCacheKey(model.project.id, `${principal}:${model.isInternalPreview ? 'live' : 'formal'}`));
  return model.fetchReviewData();
}

export function ReviewStageContent({ m }: { m: ReviewSiteModel }) {
  const {
    project,
    authorName,
    authorRole,
    member,
    guest,
    brandColor,
    reviewData,
    setReviewData,
    loading,
    error,
    isGuest,
    selection,
    setSelection,
    setAnnotationsOpen,
    setContractsOpen,
    setDevCollabOpen,
    canEditSpec,
    pinMode,
    setPinMode,
    setStatusMenu,
    pageQueryParams,
    setPageQueryParams,
    showToast,
    fetchReviewData,
    versions,
    scopedRequirements,
    scopedPages,
    endpoints,
    pageDirectory,
    milestones,
    contracts,
    effectiveViewMode,
    filteringCurrentPages,
    canViewPrd,
    canDownloadPrd,
    hideStatus,
    canChangeStatus,
    canUseDevPrompt,
    promptMode,
    canViewContracts,
    canViewDevIssues,
    activePage,
    activeRequirement,
    activeEndpoint,
    siblingPages,
    relatedPageVersions,
    pageAnnotations,
    handleSwitchMode,
    handleSelectTarget,
    handleDownloadPrd,
    handleCapturePin,
  } = m;
  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#f3f5f7]">
        <Suspense fallback={<StageLoading text="正在打开…" />}>
        {/* v2.13: switching between home / version / requirement / page views fades instead of cutting;
            keyed on the view kind only, so moving between pages keeps the stage's own state. */}
        <div key={selection.type} className="ui-fade flex min-h-0 flex-1 flex-col">
        {loading && !reviewData ? (
          <StageLoading />
        ) : error && !reviewData ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertCircle className="h-8 w-8 text-rose-500" />
            <p className="text-sm font-semibold text-rose-700">{error}</p>
            <button
              type="button"
              onClick={() => void fetchReviewData()}
              className="rounded-lg border border-[#cbd3da] bg-white px-4 py-2 text-xs font-semibold text-[#202d3d] hover:bg-[#f8fafc]"
            >
              重试加载
            </button>
          </div>
        ) : effectiveViewMode === 'pages' && filteringCurrentPages && !pageDirectory.length ? (
          <div className="grid flex-1 place-items-center text-sm text-[#68768a]"><div>暂无符合当前筛选的页面。<button className="underline" onClick={() => m.setFilters(DEFAULT_FILTERS)}>清空筛选</button></div></div>
        ) : !isGuest && (effectiveViewMode === 'home' || selection.type === 'home') ? (
          <div className="flex-1 overflow-y-auto">
            <ProjectHomeView
              project={{
                id: project.id,
                name: project.name,
                description: project.description || reviewData?.project.summary,
                brandColor,
                brandLogoUrl: project.brandLogoUrl || reviewData?.project.logoUrl
              }}
              endpoints={endpoints}
              versions={versions}
              requirements={scopedRequirements}
              pages={scopedPages}
              requirementFlows={reviewData?.requirementFlows ?? []}
              milestones={milestones}
              contracts={contracts}
              hideStatus={hideStatus}
              canViewContracts={canViewContracts}
              canViewDevIssues={canViewDevIssues}
              onNavigateMode={handleSwitchMode}
              onOpenContracts={() => setContractsOpen(true)}
              onOpenDevCollab={() => setDevCollabOpen(true)}
            />
          </div>
        ) : selection.type === 'version' ? (
          (() => {
            const activeVer = versions.find((v) => v.id === selection.versionId) ?? versions[0];
            if (!activeVer) {
              return (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-[#68768a]">
                  <p className="text-sm font-semibold text-[#202d3d]">暂未配置上线版本</p>
                  <p className="text-xs">暂未配置上线版本，请联系项目负责人添加</p>
                </div>
              );
            }
            return (
              <div className="flex-1 overflow-y-auto">
                <VersionOverviewView
                  key={activeVer.id}
                  version={activeVer}
                  endpoints={endpoints}
                  requirements={scopedRequirements}
                  pages={scopedPages}
                  requirementFlows={reviewData?.requirementFlows ?? []}
                  milestones={milestones}
                  canChangeStatus={canChangeStatus}
                  isGuest={isGuest}
                  hideStatus={hideStatus}
                  onSelect={handleSelectTarget}
                  onOpenStatusMenu={setStatusMenu}
                  onCopySuccess={(msg) => showToast(msg)}
                />
              </div>
            );
          })()
        ) : selection.type === 'requirement' && activeRequirement ? (
          <div className="flex-1 overflow-y-auto">
            {m.prdFailure && <ReadError message={m.prdFailure} retry={m.retryPrd} />}
            <RequirementOverviewView
              key={activeRequirement.id}
              requirement={activeRequirement}
              activeTab={isGuest ? 'overview' : (selection.tab ?? 'overview')}
              endpoints={endpoints}
              versions={versions}
              pages={scopedPages.filter((pg) => pg.requirementId === activeRequirement.id)}
              requirementFlows={reviewData?.requirementFlows ?? []}
              milestones={milestones}
              contracts={contracts}
              canViewPrd={canViewPrd}
              canDownloadPrd={canDownloadPrd}
              canChangeStatus={canChangeStatus}
              canUseDevPrompt={canUseDevPrompt}
              promptMode={promptMode}
              canViewContracts={canViewContracts}
              isGuest={isGuest}
              hideStatus={hideStatus}
              onChangeTab={(tab: RequirementTab) =>
                tab === 'prd' && canViewPrd
                  ? openPrdReader(activeRequirement.id)
                  : setSelection({ type: 'requirement', id: activeRequirement.id, tab })
              }
              onSelect={handleSelectTarget}
              onDownloadPrd={handleDownloadPrd}
              onOpenAnnotations={() => setAnnotationsOpen(true)}
              onOpenContracts={() => setContractsOpen(true)}
              onOpenStatusMenu={setStatusMenu}
              onCopySuccess={(msg) => showToast(msg)}
            />
          </div>
        ) : selection.type === 'page' && activePage ? (
          <PrototypeStage
            key={activePage.id}
            projectId={project.id}
            page={activePage}
            queryParams={pageQueryParams}
            requirement={activeRequirement}
            endpoint={activeEndpoint}
            siblingPages={siblingPages}
            allPages={scopedPages}
            requirementPageRefs={reviewData?.requirementPageRefs ?? []}
            pageLinks={reviewData?.pageLinks ?? []}
            flowRules={reviewData?.flowRules ?? []}
            requirementFlows={reviewData?.requirementFlows ?? []}
            preferredFlowId={selection.type === 'page' ? selection.flowId : undefined}
            onFlowRulesChanged={nextRules => void refreshReviewFlowRules(m, nextRules)}
            pageNotifications={reviewData?.pageNotifications}
            onPageNotificationsChanged={(pid, next) =>
              m.setReviewData(prev =>
                prev
                  ? { ...prev, pageNotifications: [...(prev.pageNotifications ?? []).filter(n => n.pageId !== pid), ...next] }
                  : prev
              )
            }
            viewMode={effectiveViewMode}
            onOpenSpecialSpecs={!isGuest && reviewData?.specialSpecs?.length ? () => m.setSpecialSpecsOpen(true) : undefined}
            canEditSpec={canEditSpec}
            onChangeItemsSaved={(savedPageId, next) =>
              setReviewData(prev =>
                prev ? { ...prev, pages: prev.pages.map(pg => (pg.id === savedPageId ? { ...pg, changeItems: next } : pg)) } : prev
              )
            }
            onSpecSaved={(savedPageId, nextSpecMd) => {
              setReviewData(prev => {
                if (!prev) return prev;
                const updated: ReviewDataResponse = {
                  ...prev,
                  pages: prev.pages.map(pg =>
                    pg.id === savedPageId ? { ...pg, specMd: nextSpecMd } : pg
                  ),
                };
                // (v2.13.4: a stale direct cache write under an old key was removed; the review cache module
                // refreshes on the next load.)
                return updated;
              });
              showToast('页面交互与文案说明已保存生效');
            }}
            annotations={pageAnnotations}
            allAnnotations={m.annotations}
            pinMode={pinMode}
            canViewPrd={canViewPrd}
            canDownloadPrd={canDownloadPrd}
            canChangeStatus={canChangeStatus}
            readOnly={isGuest}
            hideStatus={hideStatus}
            relatedPageVersions={relatedPageVersions}
            onSelectPageVersion={(pageId) => {
              setPageQueryParams('');
              setSelection({ type: 'page', id: pageId });
            }}
            onTogglePinMode={setPinMode}
            onCapturePin={handleCapturePin}
            onSelectPage={(pageId) => {
              setPageQueryParams('');
              setSelection({ type: 'page', id: pageId });
            }}
            onOpenRequirementPrd={openPrdReader}
            onDownloadPrd={handleDownloadPrd}
            onOpenAnnotations={() => setAnnotationsOpen(true)}
            onOpenStatusMenu={setStatusMenu}
            onCopySuccess={(msg) => showToast(msg)}
            reviewerName={authorName}
            reviewerRole={authorRole}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-[#68768a]">
            <p className="text-sm font-semibold text-[#202d3d]">请从左侧目录选择版本、需求或原型页面</p>
            {canChangeStatus && (
              <p className="text-xs">提示：有权限的成员可在左侧目录右键修改需求或页面研发状态</p>
            )}
          </div>
        )}
        </div>
        </Suspense>
      </section>
    </>
  );
}
