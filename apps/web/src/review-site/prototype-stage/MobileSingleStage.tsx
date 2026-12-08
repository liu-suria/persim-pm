import { defaultShellProfile, type EndpointKind } from '@persim/shared';
import { DeviceShell } from '../../components/DeviceShell';
import { FrameContent } from './FrameContent';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function MobileSingleStage({ m }: { m: PrototypeStageModel }) {
  const {
    projectId,
    page,
    allPages,
    flowRules,
    pageNotifications,
    onPageNotificationsChanged,
    displayCode,
    onOpenSpecialSpecs,
    canEditSpec,
    onSpecSaved,
    onSelectPage,
    frameMode,
    rawOuterW,
    rawOuterH,
    innerPhoneShellCount,
    mobileZoomMode,
    mobileFitZoom,
    mobileRailsVisible,
    skipOuterPhoneBezel,
    pinnedAnnotations,
    highlightedAnnotationId,
    setHighlightedAnnotationId,
    onOpenAnnotations,
    relatedPageVersions,
    setVersionModalOpen,
  } = m;

  return (
    <div className="box-border flex min-h-full w-full flex-col px-4 py-3">
      <div className="mx-auto flex min-h-0 w-full max-w-[1680px] flex-1 flex-col items-center gap-5 xl:flex-row xl:items-start xl:justify-start">
        {/* Left/Center Column: Phone Outer Bezel OR Frameless Inner-Shell Stage */}
        {(() => {
          const z = mobileZoomMode === 'fit' ? mobileFitZoom : 1;
          const outerW = Math.round(rawOuterW * z);
          const outerH = Math.round(rawOuterH * z);
          const isMultiPhoneFlow = skipOuterPhoneBezel && innerPhoneShellCount > 1;
          const shellKind: EndpointKind =
            (m.endpoint?.kind as EndpointKind | undefined) ??
            (frameMode === 'tablet' ? 'tablet' : 'mobile');
          const resolvedShell = defaultShellProfile(shellKind);
          const useRealisticShell = !skipOuterPhoneBezel && frameMode !== 'none';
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
                      ? 'relative h-[calc(100vh-146px)] min-h-[760px] w-full overflow-hidden rounded-2xl border border-[#e7e5e0] bg-white shadow-xs'
                      : 'relative h-[866px] w-[420px] max-w-full overflow-hidden rounded-2xl border border-[#e7e5e0] bg-white shadow-xs'
                  }
                >
                  <FrameContent m={m} />
                </div>
              ) : useRealisticShell ? (
                <DeviceShell shell={resolvedShell} mode="device" scale={z}>
                  <FrameContent m={m} />
                </DeviceShell>
              ) : (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{ width: outerW, height: outerH }}
                >
                  <div
                    className="box-border overflow-hidden rounded-2xl border border-[#e7e5e0] bg-white shadow-[0_12px_28px_rgba(28,25,23,0.10)]"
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
            isInternalPreview={m.isInternalPreview}
            pageId={page.id}
            page={page}
            activeEntryCode={displayCode}
            allPages={allPages}
            flowRules={flowRules}
            initialNotifications={pageNotifications?.filter(n => n.pageId === page.id)}
            onNotificationsChanged={onPageNotificationsChanged}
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
            onSelectPage={onSelectPage}
          />
        )}
      </div>
    </div>
  );
}
