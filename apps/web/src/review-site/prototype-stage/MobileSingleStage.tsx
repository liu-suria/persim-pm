import { FrameContent } from './FrameContent';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function MobileSingleStage({ m }: { m: PrototypeStageModel }) {
  const {
    projectId,
    page,
    requirement,
    endpoint,
    viewMode,
    allPages,
    flowRules,
    pageNotifications,
    onPageNotificationsChanged,
    displayCode,
    onOpenSpecialSpecs,
    canEditSpec,
    onSpecSaved,
    onChangeItemsSaved,
    onSelectPage,
    frameMode,
    rawOuterW,
    rawOuterH,
    innerPhoneShellCount,
    mobileZoomMode,
    mobileFitZoom,
    mobileRailsVisible,
    skipOuterPhoneBezel,
    matchingRequirementFlows,
    activeFlowId,
    setActiveFlowId,
    setMobileDisplay,
    pinnedAnnotations,
    highlightedAnnotationId,
    setHighlightedAnnotationId,
    onOpenAnnotations,
    relatedPageVersions,
    setVersionModalOpen,
  } = m;

  return (
    <div className="box-border flex min-h-full w-full flex-col px-5 py-4">
      <div className="mx-auto flex min-h-0 w-full max-w-[1360px] flex-1 flex-col items-center gap-7 xl:flex-row xl:items-start xl:justify-center">
        {/* Left/Center Column: Phone Outer Bezel OR Frameless Inner-Shell Stage */}
        {(() => {
          const z = mobileZoomMode === 'fit' ? mobileFitZoom : 1;
          const outerW = Math.round(rawOuterW * z);
          const outerH = Math.round(rawOuterH * z);
          const isMultiPhoneFlow = skipOuterPhoneBezel && innerPhoneShellCount > 1;
          const radiusClass =
            frameMode === 'none'
              ? 'rounded-2xl border border-[#dfe5e9]'
              : frameMode === 'tablet'
                ? 'rounded-[24px] border-[6px] border-[#242832]'
                : 'rounded-[40px] border-[8px] border-[#242832]';
          return (
            <div
              className={`flex flex-col items-center gap-3 max-w-full ${
                isMultiPhoneFlow ? 'min-w-0 flex-1' : 'shrink-0'
              }`}
            >
              {skipOuterPhoneBezel ? (
                <div
                  className={
                    isMultiPhoneFlow
                      ? 'relative h-[calc(100vh-146px)] min-h-[760px] w-full overflow-hidden rounded-2xl border border-[#dfe5e9] bg-white shadow-xs'
                      : 'relative h-[866px] w-[420px] max-w-full overflow-hidden rounded-2xl border border-[#dfe5e9] bg-white shadow-xs'
                  }
                >
                  <FrameContent m={m} />
                </div>
              ) : (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{ width: outerW, height: outerH }}
                >
                  <div
                    className={`box-border overflow-hidden bg-white shadow-[0_12px_28px_rgba(32,36,44,0.1)] ${radiusClass}`}
                    style={{
                      width: rawOuterW,
                      height: rawOuterH,
                      minHeight: rawOuterH,
                      transform: `scale(${z})`,
                      transformOrigin: 'top left',
                    }}
                  >
                    <FrameContent m={m} />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Right Side Panel: Focused Screen Spec & Context Panel */}
        {mobileRailsVisible && (
          <MobilePageSpecPanel
            projectId={projectId}
            pageId={page.id}
            page={page}
            endpointId={endpoint?.id}
            currentRequirementId={viewMode === 'pages' ? null : requirement?.id}
            currentRequirementCode={viewMode === 'pages' ? null : requirement?.code}
            activeEntryCode={displayCode}
            allPages={allPages}
            flowRules={flowRules}
            initialNotifications={pageNotifications?.filter(n => n.pageId === page.id)}
            onNotificationsChanged={onPageNotificationsChanged}
            matchingFlows={matchingRequirementFlows}
            activeFlowId={activeFlowId}
            onOpenFlowStoryboard={flowId => {
              setActiveFlowId(flowId);
              setMobileDisplay('storyboard');
            }}
            pinnedAnnotations={pinnedAnnotations}
            highlightedAnnotationId={highlightedAnnotationId}
            onHoverAnnotation={setHighlightedAnnotationId}
            onOpenAnnotations={onOpenAnnotations}
            relatedVersionCount={relatedPageVersions?.length ?? 0}
            onOpenVersionCompare={() => setVersionModalOpen(true)}
            specMd={page.specMd}
            onOpenSpecialSpecs={onOpenSpecialSpecs}
            canEditSpec={canEditSpec}
            onSpecSaved={onSpecSaved}
            onChangeItemsSaved={onChangeItemsSaved}
            onSelectPage={onSelectPage}
          />
        )}
      </div>
    </div>
  );
}
