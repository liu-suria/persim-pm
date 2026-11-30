import { lazy, Suspense } from 'react';
import { HistoryVersionCompareModal } from './HistoryVersionCompareModal';
import { MobileStoryboardView } from './MobileStoryboardView';
import { DesktopCanvas } from './prototype-stage/DesktopCanvas';
import { FlowStoryboardCanvas } from './prototype-stage/FlowStoryboardCanvas';
import { MobileSingleStage } from './prototype-stage/MobileSingleStage';
import { ToolbarIdentityRow } from './prototype-stage/ToolbarIdentityRow';
import {
  usePrototypeStageModel,
  type PrototypeStageProps,
} from './prototype-stage/usePrototypeStageModel';

const HeroVariantCompareView = lazy(() =>
  import('./hero-variants/HeroVariantCompareView').then(mod => ({ default: mod.HeroVariantCompareView }))
);

// v2.7.13: the prototype stage is split into a model hook (entries, URL sync, zoom, lineage,
// inner phone-frame probe) and section components for the toolbar rows and each canvas mode.
export function PrototypeStage(props: PrototypeStageProps) {
  const m = usePrototypeStageModel(props);
  const {
    projectId,
    page,
    queryParams,
    requirement,
    endpoint,
    pageLinks,
    flowRules,
    relatedPageVersions,
    onSelectPageVersion,
    onSelectPage,
    onCapturePin,
    onOpenAnnotations,
    allAnnotations,
    pinMode,
    pageEntries,
    isMobile,
    versionModalOpen,
    setVersionModalOpen,
    activeEntryFile,
    setActiveEntryFile,
    mobileDisplay,
    setMobileDisplay,
    matchingRequirementFlows,
    activeFlowId,
    setActiveFlowId,
    storyboardItems,
    scrollArea,
    syncEntryParamInUrl,
    heroVariants,
    heroCompareOpen,
    setHeroCompareOpen,
    buildRenderUrl,
    rawInnerW,
    rawInnerH,
    readOnly,
    reviewerName,
    reviewerRole,
    onCopySuccess,
  } = m;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#f3f5f7]">
      {/* Single-Row PrototypeToolbar: 编号 | PRD | 子视图 | 目录 | 标点 | 交互说明 */}
      <header
        aria-label="原型工具栏"
        className="z-20 flex shrink-0 flex-col border-b border-[#dfe5e9] bg-white text-xs font-semibold text-[#7b8790]"
      >
        <ToolbarIdentityRow m={m} />
      </header>

      {/* Full-Height Canvas */}
      <div
        ref={scrollArea}
        data-prototype-scroll
        className="min-h-0 flex-1 overflow-auto bg-[#f5f6f8]"
      >
        {isMobile ? (
          mobileDisplay === 'storyboard' ? (
            matchingRequirementFlows.length > 0 ? (
              <FlowStoryboardCanvas key={JSON.stringify([projectId,m.requirement?.id,m.page.endpointId])}
                flows={matchingRequirementFlows}
                activePageId={page.id}
                preferredFlowId={activeFlowId}
                onSelectFlowId={setActiveFlowId}
                roleFilter={m.flowRoleFilter}
                viewLatestPreview={m.flowViewLatest}
                assetMapMode={m.viewMode === 'pages'}
                annotations={allAnnotations}
                pinMode={pinMode}
                onCapturePin={onCapturePin}
                onOpenAnnotations={onOpenAnnotations}
                buildRenderUrl={(targetPageId, entryFile) => {
                  const base = `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(targetPageId)}/render`;
                  const params = new URLSearchParams(queryParams.replace(/^\?/, ''));
                  params.delete('entry');
                  if (entryFile) params.set('entry', entryFile);
                  params.set('viewport', 'mobile');
                  if (!readOnly && typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/')) {
                    params.set('source', 'draft');
                  }
                  const qs = params.toString();
                  return qs ? `${base}?${qs}` : base;
                }}
                onOpenSingle={m.openSingleScreen}
              />
            ) : (
              <MobileStoryboardView
              title={
                requirement
                  ? `横向连拍 · ${requirement.code} ${requirement.title}`
                  : `横向连拍 · ${endpoint?.name || '移动端'}`
              }
              subtitle={endpoint?.name ? `当前产品端：${endpoint.name}` : undefined}
              items={storyboardItems}
              pageLinks={pageLinks}
              flowRules={flowRules}
              activePageId={page.id}
              buildPreviewUrl={(targetPage, entryFile) => {
                const base = `/api/projects/${encodeURIComponent(projectId)}/review-pages/${encodeURIComponent(targetPage.id)}/render`;
                const params = new URLSearchParams(queryParams.replace(/^\?/, ''));
                params.delete('entry');
                if (entryFile) params.set('entry', entryFile);
                params.set('viewport', 'mobile');
                if (!readOnly && typeof window !== 'undefined' && window.location.pathname.startsWith('/preview/')) {
                  params.set('source', 'draft');
                }
                const qs = params.toString();
                return qs ? `${base}?${qs}` : base;
              }}
              onFocusPage={(targetPageId, entryFile) => {
                setMobileDisplay('single');
                if (targetPageId === page.id) {
                  if (entryFile) {
                    setActiveEntryFile(entryFile);
                    syncEntryParamInUrl(entryFile);
                  }
                } else {
                  onSelectPage(targetPageId);
                }
              }}
            />
            )
          ) : (
            <MobileSingleStage m={m} />
          )
        ) : (
          /* Desktop Web Canvas + Slide-Out Page Spec Drawer (Shortcut: I) */
          <DesktopCanvas m={m} />
        )}
      </div>

      {/* Extracted Historical Versions & Side-by-Side Comparison Modal */}
      <HistoryVersionCompareModal
        open={versionModalOpen}
        projectId={projectId}
        page={page}
        pageEntries={pageEntries}
        activeEntryFile={activeEntryFile}
        queryParams={queryParams}
        isMobile={isMobile}
        relatedPageVersions={relatedPageVersions}
        onSelectPageVersion={onSelectPageVersion}
        onClose={() => setVersionModalOpen(false)}
      />

      {heroCompareOpen && heroVariants.length >= 2 && (
        <Suspense fallback={null}>
          <HeroVariantCompareView
            projectId={projectId}
            page={page}
            variants={heroVariants}
            nativeWidth={isMobile ? rawInnerW : endpoint?.viewportWidth && endpoint.viewportWidth > 0 ? endpoint.viewportWidth : 1440}
            nativeHeight={isMobile ? rawInnerH : endpoint?.viewportHeight && endpoint.viewportHeight > 0 ? endpoint.viewportHeight : 900}
            buildRenderUrl={file => buildRenderUrl(file, isMobile)}
            readOnly={readOnly}
            authorName={reviewerName}
            authorRole={reviewerRole}
            onClose={() => setHeroCompareOpen(false)}
            onNotify={onCopySuccess}
          />
        </Suspense>
      )}
    </div>
  );
}
