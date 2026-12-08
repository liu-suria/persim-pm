import { ReviewPrototypePreview } from './ReviewPrototypePreview';
import { Crosshair } from 'lucide-react';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function FrameContent({ m }: { m: PrototypeStageModel }) {
  const {
    page,
    pinMode,
    canAnnotate,
    onOpenAnnotations,
    frameContainerRef,
    currentEntry,
    pinnedAnnotations,
    highlightedAnnotationId,
    renderUrl,
    handleCanvasClick,
  } = m;
  return (
    <>
      <div ref={frameContainerRef} className="relative h-full w-full overflow-hidden bg-white">
        <ReviewPrototypePreview key={renderUrl} src={renderUrl}
          title={`${currentEntry?.code || page.code} · ${currentEntry?.title || page.title}`} />

        {canAnnotate && pinnedAnnotations.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-10">
            {pinnedAnnotations.map((ann, idx) => {
              const highlighted = highlightedAnnotationId === ann.id;
              return (
                <button
                  key={ann.id}
                  type="button"
                  onClick={onOpenAnnotations}
                  title={`#${idx + 1} ${ann.authorName}: ${ann.content}`}
                  style={{ left: `${ann.xPct}%`, top: `${ann.yPct}%` }}
                  className={`pointer-events-auto absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white text-[11px] font-bold text-white shadow-md transition ${
                    highlighted
                      ? 'z-30 scale-125 bg-rose-600 ring-4 ring-rose-400/60'
                      : 'bg-review-600 hover:scale-110'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        )}

        {canAnnotate && pinMode && (
          <div
            onClick={handleCanvasClick}
            className="absolute inset-0 z-20 cursor-crosshair bg-[var(--review-brand)]/[0.06] ring-2 ring-inset ring-[var(--review-brand)]"
          >
            <div className="pointer-events-none sticky top-3 mx-auto flex w-fit items-center gap-2 rounded-full bg-slate-800/90 px-4 py-1.5 text-xs font-medium text-white shadow-lg">
              <Crosshair className="h-3.5 w-3.5 text-[#ffda45]" />
              <span>点击页面任意位置打点添加评论（按 Esc 取消）</span>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
