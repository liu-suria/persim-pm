import { useEffect, useState } from 'react';
import { MobilePreview } from './MobilePreview';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { Crosshair } from 'lucide-react';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function FrameContent({ m }: { m: PrototypeStageModel }) {
  const {
    page,
    pinMode,
    readOnly,
    onOpenAnnotations,
    isMobile,
    frameContainerRef,
    currentEntry,
    pinnedAnnotations,
    renderUrl,
    handleMobileFrameLoad,
    handleCanvasClick,
  } = m;
  // v2.13.2: desktop pages get the same fading loading veil as the phone frame, so switching pages
  // cross-fades instead of flashing an empty white frame.
  const [desktopReady, setDesktopReady] = useState(false);
  useEffect(() => {
    setDesktopReady(false);
    const t = window.setTimeout(() => setDesktopReady(true), 900);
    return () => window.clearTimeout(t);
  }, [renderUrl]);
  return (
    <>
      <div ref={frameContainerRef} className="relative h-full w-full overflow-hidden bg-white">
        {isMobile ? (
          <MobilePreview
            key={renderUrl}
            src={renderUrl}
            title={`${currentEntry?.code || page.code} · ${currentEntry?.title || page.title}`}
            onFrameLoad={handleMobileFrameLoad}
          />
        ) : (
          <IsolatedPrototypeFrame
            key={renderUrl}
            title={`${currentEntry?.code || page.code} · ${currentEntry?.title || page.title}`}
            src={renderUrl}
            className="h-full w-full border-0 bg-white"
            onLoad={() => setDesktopReady(true)}
          />
        )}
        {!isMobile && (
          <div
            role="status"
            aria-hidden={desktopReady}
            className={`pointer-events-none absolute inset-0 z-[5] grid place-items-center bg-white/80 text-xs font-medium text-slate-500 transition-opacity duration-[var(--dur-fast)] ease-[var(--ease-standard)] ${
              desktopReady ? 'opacity-0' : 'opacity-100'
            }`}
          >
            正在加载页面…
          </div>
        )}

        {!readOnly && pinnedAnnotations.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-10">
            {pinnedAnnotations.map((ann, idx) => (
              <button
                key={ann.id}
                type="button"
                onClick={onOpenAnnotations}
                title={`#${idx + 1} ${ann.authorName}: ${ann.content}`}
                style={{ left: `${ann.xPct}%`, top: `${ann.yPct}%` }}
                className="pointer-events-auto absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-review-600 text-[11px] font-bold text-white shadow-md transition hover:scale-110"
              >
                {idx + 1}
              </button>
            ))}
          </div>
        )}

        {!readOnly && pinMode && (
          <div
            onClick={handleCanvasClick}
            className="absolute inset-0 z-20 cursor-crosshair bg-[var(--review-brand)]/[0.06] ring-2 ring-inset ring-[var(--review-brand)]"
          >
            <div className="pointer-events-none sticky top-3 mx-auto flex w-fit items-center gap-2 rounded-full bg-[#1e293b]/90 px-4 py-1.5 text-xs font-medium text-white shadow-lg">
              <Crosshair className="h-3.5 w-3.5 text-[#ffda45]" />
              <span>点击页面任意位置打点添加评论（按 Esc 取消）</span>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
