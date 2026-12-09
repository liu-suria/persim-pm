import { useMemo } from 'react';
import { defaultShellProfile, familyKey, type EndpointKind, type NavContext } from '@persim/shared';
import { DeviceShell } from '../../components/DeviceShell';
import { FrameContent } from './FrameContent';
import { useNavigateBridge } from './useNavigateBridge';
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
    mobileZoomMode,
    mobileFitZoom,
    mobileRailsVisible,
    pinnedAnnotations,
    highlightedAnnotationId,
    setHighlightedAnnotationId,
    onOpenAnnotations,
    relatedPageVersions,
    setVersionModalOpen,
  } = m;

  // Enable live prototype click-through navigation inside the single-screen phone shell
  const navCatalog = useMemo(() => {
    const pages = (allPages ?? []).map(p => ({
      pageId: p.id,
      code: p.code,
      baseCode: p.baseCode ?? null,
      title: p.title,
      endpointId: p.endpointId ?? null,
      requirementId: p.requirementId ?? null,
      versionNumber: p.confirmedVersion ?? 1,
      confirmed: true,
      familyKey: familyKey({ base_code: p.baseCode, code: p.code }),
    }));
    const context: NavContext = {
      mode: 'draft',
      sourcePageId: page.id,
      requirementId: page.requirementId ?? null,
      catalog: { pages },
    };
    return { context };
  }, [allPages, page.id, page.requirementId]);

  useNavigateBridge({
    pageId: page.id,
    context: navCatalog.context,
    onResolved: res => {
      if (res.ok && res.pageId !== page.id) {
        onSelectPage(res.pageId);
      }
    },
  });

  return (
    <div className="box-border flex min-h-full w-full flex-col px-4 py-3">
      <div className="mx-auto flex min-h-0 w-full max-w-[1680px] flex-1 flex-col items-center gap-5 xl:flex-row xl:items-start xl:justify-start">
        {/* Left/Center Column: device shell around the prototype frame */}
        {(() => {
          const z = mobileZoomMode === 'fit' ? mobileFitZoom : 1;
          const outerW = Math.round(rawOuterW * z);
          const outerH = Math.round(rawOuterH * z);
          const shellKind: EndpointKind =
            (m.endpoint?.kind as EndpointKind | undefined) ??
            (frameMode === 'tablet' ? 'tablet' : 'mobile');
          const resolvedShell = defaultShellProfile(shellKind);
          const useRealisticShell = frameMode !== 'none';
          return (
            <div className="flex max-w-full shrink-0 flex-col items-center gap-3">
              {useRealisticShell ? (
                <DeviceShell shell={resolvedShell} mode="device" scale={z}>
                  <FrameContent m={m} />
                </DeviceShell>
              ) : (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{ width: outerW, height: outerH }}
                >
                  <div
                    className="box-border overflow-hidden rounded-2xl border border-line bg-white shadow-[0_12px_28px_rgba(28,25,23,0.10)]"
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
