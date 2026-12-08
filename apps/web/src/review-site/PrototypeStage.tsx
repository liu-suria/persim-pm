import { lazy, Suspense, useEffect, useState } from 'react';
import { endpointFormFactor } from '@persim/shared';
import { DesktopCanvas } from './prototype-stage/DesktopCanvas';
import type { BoardViewMode } from './prototype-stage/FlowBoardToolbar';
import { FlowStoryboardCanvas } from './prototype-stage/FlowStoryboardCanvas';
import { MobileSingleStage } from './prototype-stage/MobileSingleStage';
import { ToolbarIdentityRow } from './prototype-stage/ToolbarIdentityRow';
import { usePrototypeStageModel } from './prototype-stage/usePrototypeStageModel';
import type { PrototypeStageProps } from './prototype-stage/prototype-stage-props';

const HistoryVersionCompareModal = lazy(() =>
  import('./HistoryVersionCompareModal').then(mod => ({ default: mod.HistoryVersionCompareModal }))
);
const MobileStoryboardView = lazy(() =>
  import('./MobileStoryboardView').then(mod => ({ default: mod.MobileStoryboardView }))
);
const HeroVariantCompareView = lazy(() =>
  import('./hero-variants/HeroVariantCompareView').then(mod => ({ default: mod.HeroVariantCompareView }))
);

// v2.7.13: the prototype stage is split into a model hook (entries, URL sync, zoom,
// inner phone-frame probe) and section components for the toolbar rows and each canvas mode.
export function PrototypeStage(props: PrototypeStageProps) {
  const m = usePrototypeStageModel(props);
  const {
    projectId,
    page,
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
    buildPreviewUrl,
    buildRenderUrl,
    rawInnerW,
    rawInnerH,
    readOnly,
    reviewerName,
    reviewerRole,
    onCopySuccess,
  } = m;

  const isTabletEndpoint = Boolean(endpoint && endpointFormFactor(endpoint.kind) === 'tablet');
  const [immersiveBoard, setImmersiveBoard] = useState(false);
  const [boardViewMode, setBoardViewMode] = useState<BoardViewMode>('flowchart');
  const hasStoryboardCanvas = isMobile && mobileDisplay === 'storyboard' && matchingRequirementFlows.length > 0;
  const isImmersiveBoard = hasStoryboardCanvas && immersiveBoard;

  useEffect(() => {
    if (!hasStoryboardCanvas) {
      setImmersiveBoard(false);
    }
  }, [hasStoryboardCanvas]);

  // Switching to another page/flow from the sidebar always exits panorama back to flowchart
  useEffect(() => {
    setBoardViewMode(prev => (prev === 'panorama' ? 'flowchart' : prev));
  }, [page.id, activeFlowId]);

  const storyboardViewportW = isTabletEndpoint
    ? rawInnerW
    : endpoint?.viewportWidth && endpoint.viewportWidth > 0
      ? endpoint.viewportWidth
      : undefined;
  const storyboardViewportH = isTabletEndpoint
    ? rawInnerH
    : endpoint?.viewportHeight && endpoint.viewportHeight > 0
      ? endpoint.viewportHeight
      : undefined;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#f5f4f0]">
      {/* Single-Row PrototypeToolbar: hidden in immersive board mode (merged into 44px FlowBoardToolbar) */}
      {!isImmersiveBoard && (
        <header
          aria-label="原型工具栏"
          className="z-20 flex shrink-0 flex-col border-b border-[#e7e5e0] bg-[#faf9f6] text-xs font-semibold text-[#78716c]"
        >
          <ToolbarIdentityRow
            m={m}
            boardViewMode={boardViewMode}
            onSelectBoardViewMode={setBoardViewMode}
          />
        </header>
      )}

      {/* Full-Height Canvas */}
      <div
        ref={scrollArea}
        data-prototype-scroll
        className={`min-h-0 flex-1 bg-[#f5f4f0] ${
          isMobile && mobileDisplay === 'storyboard' && matchingRequirementFlows.length > 0
            ? 'flex flex-col overflow-hidden'
            : 'overflow-auto'
        }`}
      >
        {isMobile ? (
          mobileDisplay === 'storyboard' ? (
            matchingRequirementFlows.length > 0 ? (
              <FlowStoryboardCanvas key={JSON.stringify([projectId,m.requirement?.id,m.page.endpointId])}
                projectId={projectId}
                canEditCanvas={Boolean(props.canEditCanvas)}
                flows={matchingRequirementFlows}
                allProjectFlows={props.requirementFlows ?? matchingRequirementFlows}
                activePageId={page.id}
                preferredFlowId={activeFlowId}
                zoom={m.storyboardZoom}
                registerScrollToStep={m.registerScrollToStep}
                onSelectFlowId={setActiveFlowId}
                onJumpToFlow={(targetFlow, targetPageId) => {
                  if (props.onSelectFlow) {
                    props.onSelectFlow(targetFlow, targetPageId);
                    return;
                  }
                  setActiveFlowId(targetFlow.id);
                  const isOtherEndpoint =
                    Boolean(targetFlow.endpointId) && targetFlow.endpointId !== page.endpointId;
                  const resolvedPageId = targetPageId || targetFlow.nodes[0]?.pageId;
                  if (isOtherEndpoint && resolvedPageId) {
                    onSelectPage?.(resolvedPageId);
                  }
                }}
                roleFilter={m.flowRoleFilter}
                viewLatestPreview={m.flowViewLatest}
                assetMapMode={m.viewMode === 'pages'}
                annotations={allAnnotations}
                pinMode={pinMode}
                canAnnotate={m.canAnnotate}
                onTogglePinMode={m.onTogglePinMode ? () => m.onTogglePinMode!(!pinMode) : undefined}
                onCapturePin={onCapturePin}
                onOpenAnnotations={onOpenAnnotations}
                onImmersiveChange={setImmersiveBoard}
                boardViewMode={boardViewMode}
                onBoardViewModeChange={setBoardViewMode}
                flowBadgeCode={m.activeRequirementFlow?.projectFlowCode || m.displayCode}
                flowHeaderTitle={
                  m.activeRequirementFlow?.projectFlowTitle || m.activeRequirementFlow?.title || page.title
                }
                buildRenderUrl={buildPreviewUrl}
                onOpenSingle={m.openSingleScreen}
                viewportWidth={storyboardViewportW}
                viewportHeight={storyboardViewportH}
                isTablet={isTabletEndpoint}
                endpointKind={endpoint?.kind}
              />
            ) : (
              <Suspense fallback={null}>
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
                  viewportWidth={storyboardViewportW}
                  viewportHeight={storyboardViewportH}
                  isTablet={isTabletEndpoint}
                  buildPreviewUrl={(targetPage, entryFile) => buildPreviewUrl(targetPage.id, entryFile)}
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
              </Suspense>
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
      {versionModalOpen && (
        <Suspense fallback={null}>
          <HistoryVersionCompareModal
            open={versionModalOpen}
            buildPreviewUrl={buildPreviewUrl}
            page={page}
            pageEntries={pageEntries}
            activeEntryFile={activeEntryFile}
            isMobile={isMobile}
            relatedPageVersions={relatedPageVersions}
            onSelectPageVersion={onSelectPageVersion}
            onClose={() => setVersionModalOpen(false)}
          />
        </Suspense>
      )}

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
            reviewSource={props.isInternalPreview ? 'live' : 'snapshot'}
            onClose={() => setHeroCompareOpen(false)}
            onNotify={onCopySuccess}
          />
        </Suspense>
      )}
    </div>
  );
}
