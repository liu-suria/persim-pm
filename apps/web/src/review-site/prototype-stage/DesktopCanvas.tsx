import { useEffect, useRef, useState } from 'react';
import { FrameContent } from './FrameContent';
import { MobilePageSpecPanel } from '../MobilePageSpecPanel';
import type { PrototypeStageModel } from './usePrototypeStageModel';

const DESKTOP_FIT_BASE_WIDTH = 1440;

export function DesktopCanvas({ m }: { m: PrototypeStageModel }) {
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
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
    desktopZoom,
  } = m;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hostWidth, setHostWidth] = useState<number>(1280);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    setHostWidth(el.clientWidth || 1280);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number' && w > 0) setHostWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effectiveScale =
    desktopZoom === 'fit'
      ? Math.min(1, Math.max(0.65, hostWidth / DESKTOP_FIT_BASE_WIDTH))
      : desktopZoom / 100;
  const isScaled = effectiveScale < 0.999;

  return (
    <>
      <div ref={hostRef} className="relative h-full w-full overflow-hidden bg-white">
        {isScaled ? (
          <div
            style={{
              width: `${100 / effectiveScale}%`,
              height: `${100 / effectiveScale}%`,
              transform: `scale(${effectiveScale})`,
              transformOrigin: 'top left',
            }}
          >
            <FrameContent m={m} />
          </div>
        ) : (
          <FrameContent m={m} />
        )}
        {!m.readOnly && desktopSpecDrawerOpen && (
          <MobilePageSpecPanel
            asDrawer
            onCloseDrawer={() => setDesktopSpecDrawerOpen(false)}
            projectId={projectId}
            isInternalPreview={m.isInternalPreview}
            pageId={page.id}
            page={page}
            activeEntryCode={displayCode}
            allPages={allPages}
            flowRules={flowRules}
            initialNotifications={pageNotifications?.filter(n => n.pageId === page.id)}
            onNotificationsChanged={onPageNotificationsChanged}
            specMd={page.specMd}
            onOpenSpecialSpecs={onOpenSpecialSpecs}
            canEditSpec={canEditSpec}
            onSpecSaved={onSpecSaved}
            onSelectPage={targetId => {
              setDesktopSpecDrawerOpen(false);
              onSelectPage(targetId);
            }}
          />
        )}
      </div>
    </>
  );
}
