import { BookOpen, History, Layers, Palette } from 'lucide-react';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function CanvasViewControls({ m }: { m: PrototypeStageModel }) {
  const {
    page,
    readOnly,
    viewMode,
    relatedPageVersions,
    isMobile,
    setVersionModalOpen,
    mobileDisplay,
    setMobileDisplay,
    storyboardItems,
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
    specCopyCount,
    heroVariants,
    setHeroCompareOpen,
  } = m;
  return (
    <>
      {isMobile && viewMode !== 'pages' && storyboardItems.length > 0 && (
        <button
          type="button"
          onClick={() =>
            setMobileDisplay(prev => (prev === 'storyboard' ? 'single' : 'storyboard'))
          }
          title="横向并排查看本需求/当前产品端多台手机原型与跳转链路（支持过滤仅串联旧页）"
          className={[
            'inline-flex h-[28px] items-center gap-1 rounded-[4px] border px-2.5 text-xs font-semibold transition cursor-pointer',
            mobileDisplay === 'storyboard'
              ? 'border-review-600 bg-review-600 text-white shadow-xs'
              : 'border-review-200 bg-review-50/70 text-review-700 hover:border-review-400 hover:bg-review-100',
          ].join(' ')}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>
            {mobileDisplay === 'storyboard'
              ? '返回单页'
              : `流程泳道 (${storyboardItems.length})`}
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
