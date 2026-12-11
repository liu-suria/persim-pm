import { useMemo } from 'react';
import { defaultShellProfile, familyKey, resolveViewTarget, type EndpointKind, type NavContext } from '@persim/shared';
import { DeviceShell } from '../../components/DeviceShell';
import { FrameContent } from './FrameContent';
import { useNavigateBridge } from './useNavigateBridge';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import type { PrototypeStageModel } from './usePrototypeStageModel';

/** Module-level back stack for click-through navigation across single-screen mobile pages. */
const mobileNavHistory: Array<{ projectId: string; pageId: string; entryFile?: string }> = [];
const MAX_MOBILE_NAV_HISTORY = 50;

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
    pageEntries,
    activeEntryFile,
    setActiveEntryFile,
    syncEntryParamInUrl,
    openSingleScreen,
    prevFlowScreen,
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
    onBack: () => {
      while (mobileNavHistory.length > 0 && mobileNavHistory[mobileNavHistory.length - 1].projectId !== projectId) {
        mobileNavHistory.pop();
      }
      const prev = mobileNavHistory.pop();
      if (prev) {
        openSingleScreen(prev.pageId, prev.entryFile ?? null);
        return;
      }
      const fallback = pageEntries[0];
      if (fallback && activeEntryFile && activeEntryFile !== fallback.file) {
        setActiveEntryFile(fallback.file);
        syncEntryParamInUrl(fallback.file);
        return;
      }
      if (prevFlowScreen) {
        openSingleScreen(prevFlowScreen.pageId);
        return;
      }
      if (fallback) {
        setActiveEntryFile(fallback.file);
        syncEntryParamInUrl(fallback.file);
      }
    },
    onResolved: res => {
      if (!res.ok) return;
      if (res.pageId === page.id) {
        if (!res.viewKey) return;
        const matched = resolveViewTarget(
          pageEntries.map(e => ({ key: e.file.replace(/\.html$/i, ''), code: e.code, entry: e })),
          res.viewKey
        )?.entry;
        if (matched) {
          setActiveEntryFile(matched.file);
          syncEntryParamInUrl(matched.file);
        }
        return;
      }
      mobileNavHistory.push({ projectId, pageId: page.id, entryFile: activeEntryFile || undefined });
      if (mobileNavHistory.length > MAX_MOBILE_NAV_HISTORY) {
        mobileNavHistory.splice(0, mobileNavHistory.length - MAX_MOBILE_NAV_HISTORY);
      }
      openSingleScreen(res.pageId, res.viewKey);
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
