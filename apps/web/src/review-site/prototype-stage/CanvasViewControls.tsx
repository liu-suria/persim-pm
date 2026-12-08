import { BookOpen, History, LayoutGrid, Network, Palette, Smartphone, Square } from 'lucide-react';
import type { BoardViewMode } from './FlowBoardToolbar';
import type { PrototypeStageModel } from './usePrototypeStageModel';

export function CanvasViewControls({
  m,
  boardViewMode = 'flowchart',
  onSelectBoardViewMode,
}: {
  m: PrototypeStageModel;
  boardViewMode?: BoardViewMode;
  onSelectBoardViewMode?: (mode: BoardViewMode) => void;
}) {
  const {
    page,
    readOnly,
    relatedPageVersions,
    isMobile,
    setVersionModalOpen,
    mobileDisplay,
    setMobileDisplay,
    storyboardItems,
    matchingRequirementFlows,
    desktopSpecDrawerOpen,
    setDesktopSpecDrawerOpen,
    specCopyCount,
    heroVariants,
    setHeroCompareOpen,
  } = m;
  const hasFlowBoard = matchingRequirementFlows.length > 0;
  const isFlowchart = mobileDisplay === 'storyboard' && boardViewMode === 'flowchart';
  const isRoam = mobileDisplay === 'storyboard' && boardViewMode === 'roam';
  const isPanorama = mobileDisplay === 'storyboard' && boardViewMode === 'panorama';
  const isSingle = mobileDisplay === 'single';

  return (
    <>
      {isMobile && storyboardItems.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5">
          {hasFlowBoard ? (
            <>
              <div
                className="inline-flex h-[28px] items-center rounded-md bg-[#efede8] p-0.5 text-[11.5px]"
                role="group"
                aria-label="移动端原型视图"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMobileDisplay('storyboard');
                    onSelectBoardViewMode?.('flowchart');
                  }}
                  className={`inline-flex h-full items-center gap-1 rounded px-2 font-medium transition cursor-pointer ${
                    isFlowchart
                      ? 'bg-[#1c1917] text-white shadow-2xs'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  <Network className="h-3 w-3 shrink-0" />
                  <span>流程画板</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileDisplay('storyboard');
                    onSelectBoardViewMode?.('roam');
                  }}
                  className={`inline-flex h-full items-center gap-1 rounded px-2 font-medium transition cursor-pointer ${
                    isRoam
                      ? 'bg-[#1c1917] text-white shadow-2xs'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  <Smartphone className="h-3 w-3 shrink-0" />
                  <span>交互演示</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileDisplay('single')}
                  className={`inline-flex h-full items-center gap-1 rounded px-2 font-medium transition cursor-pointer ${
                    isSingle
                      ? 'bg-[#1c1917] text-white shadow-2xs'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  <Square className="h-3 w-3 shrink-0" />
                  <span>单屏详情</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileDisplay('storyboard');
                  onSelectBoardViewMode?.(isPanorama ? 'flowchart' : 'panorama');
                }}
                title="查看当前产品端全部流程与页面的全景地图"
                className={`inline-flex h-[28px] items-center gap-1 rounded-md border px-2 text-xs font-medium transition cursor-pointer ${
                  isPanorama
                    ? 'border-[#1c1917] bg-[#1c1917] text-white'
                    : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
                }`}
              >
                <LayoutGrid className={`h-3.5 w-3.5 shrink-0 ${isPanorama ? 'text-white' : 'text-[#78716c]'}`} />
                <span>全景</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                setMobileDisplay(mobileDisplay === 'storyboard' ? 'single' : 'storyboard')
              }
              title={mobileDisplay === 'storyboard' ? '切换为单屏详情视图' : '切换为流程画板视图'}
              className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#1c1917] bg-[#1c1917] px-2.5 text-xs font-medium text-white transition hover:bg-[#292524] cursor-pointer"
            >
              <Network className="h-3.5 w-3.5 shrink-0" />
              <span>{mobileDisplay === 'storyboard' ? '单屏详情' : '流程画板'}</span>
            </button>
          )}
        </div>
      )}

      {!isMobile && !readOnly && (
        <button
          type="button"
          onClick={() => setDesktopSpecDrawerOpen(v => !v)}
          title="查看本页字段规则、校验与弹窗文案（快捷键 I）"
          className={[
            'inline-flex h-[28px] items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer',
            desktopSpecDrawerOpen || page.specMd
              ? 'border-[#1c1917] bg-[#1c1917] text-white hover:bg-[#292524]'
              : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]',
          ].join(' ')}
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" />
          <span>交互说明</span>
          {specCopyCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                desktopSpecDrawerOpen || page.specMd
                  ? 'bg-white/20 text-white'
                  : 'bg-[#f0eeea] text-[#57534e]'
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
          className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-2.5 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
        >
          <History className="h-3.5 w-3.5 text-[#78716c]" />
          <span>历史版本</span>
          <span className="rounded bg-[#f0eeea] px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-[#57534e]">
            {relatedPageVersions.length}
          </span>
        </button>
      )}

      {heroVariants.length >= 2 && (
        <button
          type="button"
          onClick={() => setHeroCompareOpen(true)}
          title="把 AI 先出的几版主视觉小样按同一比例并排对比，并选出首选"
          className="inline-flex h-[28px] items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-2.5 text-xs font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
        >
          <Palette className="h-3.5 w-3.5 text-[#78716c]" />
          <span>主视觉对比 ({heroVariants.length})</span>
        </button>
      )}
    </>
  );
}
