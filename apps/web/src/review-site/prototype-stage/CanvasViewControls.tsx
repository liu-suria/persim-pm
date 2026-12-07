import { BookOpen, History, Layers, Palette, ZoomIn } from 'lucide-react';
import type { DesktopZoomPreset, PrototypeStageModel } from './usePrototypeStageModel';

export function CanvasViewControls({ m }: { m: PrototypeStageModel }) {
  const {
    page,
    readOnly,
    relatedPageVersions,
    isMobile,
    setVersionModalOpen,
    mobileDisplay,
    setMobileDisplay,
    storyboardItems,
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
    desktopZoom,
    setDesktopZoom,
    specCopyCount,
    heroVariants,
    setHeroCompareOpen,
  } = m;
  return (
    <>
      {!isMobile && (
        <label
          title="调整桌面原型预览缩放比例"
          className="inline-flex h-[28px] items-center gap-1 rounded-[4px] border border-[#d5dde3] bg-white px-2 text-xs font-medium text-[#576476] transition hover:border-review-400 hover:text-review-700"
        >
          <ZoomIn className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
          <select
            aria-label="桌面预览缩放比例"
            value={String(desktopZoom)}
            onChange={e => {
              const v = e.target.value;
              setDesktopZoom((v === 'fit' ? 'fit' : Number(v)) as DesktopZoomPreset);
            }}
            className="cursor-pointer bg-transparent text-xs font-semibold text-slate-700 outline-none"
          >
            <option value="fit">适应宽度</option>
            <option value="75">75%</option>
            <option value="85">85%</option>
            <option value="90">90%</option>
            <option value="100">100%</option>
          </select>
        </label>
      )}

      {isMobile && storyboardItems.length > 0 && (
        <button
          type="button"
          onClick={() =>
            setMobileDisplay(mobileDisplay === 'storyboard' ? 'single' : 'storyboard')
          }
          title={mobileDisplay === 'storyboard' ? '切换为单屏详情视图' : '切换为横向主流程画板视图'}
          className={[
            'inline-flex h-[28px] items-center gap-1 rounded-[4px] border px-2.5 text-xs font-semibold transition cursor-pointer',
            mobileDisplay === 'storyboard'
              ? 'border-review-600 bg-review-600 text-white shadow-xs'
              : 'border-review-200 bg-review-50/70 text-review-700 hover:border-review-400 hover:bg-review-100',
          ].join(' ')}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>
            {mobileDisplay === 'storyboard' ? '单屏视图' : '流程画板'}
          </span>
        </button>
      )}

      {!isMobile && !readOnly && (
        <button
          type="button"
          onClick={() => setDesktopSpecDrawerOpen(v => !v)}
          title="查看本页字段规则、校验与弹窗文案（快捷键 I）"
          className={[
            'inline-flex h-[28px] items-center gap-1.5 rounded-[4px] border px-2.5 text-xs font-semibold transition cursor-pointer',
            desktopSpecDrawerOpen
              ? 'border-review-600 bg-review-600 text-white shadow-xs'
              : page.specMd
                ? 'border-review-200 bg-review-50/80 text-review-700 hover:border-review-400 hover:bg-review-100'
                : 'border-[#d5dde3] bg-white text-[#576476] hover:border-review-400 hover:text-review-700',
          ].join(' ')}
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" />
          <span>交互说明</span>
          {specCopyCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                desktopSpecDrawerOpen
                  ? 'bg-white/20 text-white'
                  : 'bg-review-100 text-review-700'
              }`}
            >
              {specCopyCount}
            </span>
          )}
        </button>
      )}

      {relatedPageVersions && relatedPageVersions.length > 1 && (
        <button
          type="button"
          onClick={() => setVersionModalOpen(true)}
          title="查看并对比该页面在不同需求迭代中的历史版本"
          className="inline-flex h-[28px] items-center gap-1 rounded-[4px] border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 transition hover:border-amber-400 hover:bg-amber-100"
        >
          <History className="h-3.5 w-3.5 text-amber-700" />
          <span>历史版本 ({relatedPageVersions.length})</span>
        </button>
      )}

      {heroVariants.length >= 2 && (
        <button
          type="button"
          onClick={() => setHeroCompareOpen(true)}
          title="把 AI 先出的几版主视觉小样按同一比例并排对比，并选出首选"
          className="inline-flex h-[28px] items-center gap-1 rounded-[4px] border border-[var(--review-brand)] bg-white px-2.5 text-xs font-semibold text-review-700 transition hover:bg-review-50"
        >
          <Palette className="h-3.5 w-3.5" />
          <span>主视觉小样对比 ({heroVariants.length})</span>
        </button>
      )}
    </>
  );
}
