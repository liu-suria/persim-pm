import { useRef } from 'react';
import { BookOpen, History, LayoutGrid, Network, Palette, Smartphone } from 'lucide-react';
import { useSlidingIndicator } from '../../components/ui/motion';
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
  const isFlowchart = mobileDisplay === 'storyboard' && boardViewMode !== 'panorama';
  const isPanorama = mobileDisplay === 'storyboard' && boardViewMode === 'panorama';
  const isSingle = mobileDisplay === 'single';
  const mobileModeRef = useRef<HTMLDivElement>(null);
  const mobileModeKey = isFlowchart ? 'flowchart' : isSingle ? 'single' : null;
  const mobileModePill = useSlidingIndicator(mobileModeRef, mobileModeKey, true);

  return (
    <>
      {isMobile && storyboardItems.length > 0 && (
        <div className="flex shrink-0 items-center gap-1.5">
          {hasFlowBoard ? (
            <>
              <div
                ref={mobileModeRef}
                className="relative inline-flex h-[28px] items-center rounded-md bg-subtle p-0.5 text-[11.5px]"
                role="group"
                aria-label="移动端原型视图"
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0.5 left-0 rounded bg-stone-900 shadow-2xs will-change-transform"
                  style={mobileModePill}
                />
                <button
                  type="button"
                  data-tab-key="flowchart"
                  onClick={() => {
                    setMobileDisplay('storyboard');
                    onSelectBoardViewMode?.('flowchart');
                  }}
                  className={`ui-press relative z-10 inline-flex h-full items-center gap-1 rounded px-2.5 font-medium transition cursor-pointer ${
                    isFlowchart
                      ? 'text-white'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <Network className="h-3 w-3 shrink-0" />
                  <span>流程画板</span>
                </button>
                <button
                  type="button"
                  data-tab-key="single"
                  onClick={() => {
                    onSelectBoardViewMode?.('flowchart');
                    setMobileDisplay('single');
                  }}
                  title="单屏高清原型（支持直接点击交互跳转）+ 右侧完整交互说明"
                  className={`ui-press relative z-10 inline-flex h-full items-center gap-1 rounded px-2.5 font-medium transition cursor-pointer ${
                    isSingle
                      ? 'text-white'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <Smartphone className="h-3 w-3 shrink-0" />
                  <span>单屏交互</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileDisplay('storyboard');
                  onSelectBoardViewMode?.(isPanorama ? 'flowchart' : 'panorama');
                }}
                title="查看当前产品端全部流程与页面的全景地图"
                className={`ui-press inline-flex h-[28px] items-center gap-1 rounded-md border px-2 text-xs font-medium transition cursor-pointer ${
                  isPanorama
                    ? 'border-stone-900 bg-stone-900 text-white'
                    : 'border-line-control bg-white text-ink-body hover:border-line-strong hover:bg-canvas hover:text-ink'
                }`}
              >
                <LayoutGrid className={`h-3.5 w-3.5 shrink-0 ${isPanorama ? 'text-white' : 'text-ink-muted'}`} />
                <span>全景</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() =>
                setMobileDisplay(mobileDisplay === 'storyboard' ? 'single' : 'storyboard')
              }
              title={mobileDisplay === 'storyboard' ? '切换为单屏交互视图' : '切换为流程画板视图'}
              className="ui-press inline-flex h-[28px] items-center gap-1.5 rounded-md border border-stone-900 bg-stone-900 px-2.5 text-xs font-medium text-white transition hover:bg-stone-800 cursor-pointer"
            >
              <Network className="h-3.5 w-3.5 shrink-0" />
              <span>{mobileDisplay === 'storyboard' ? '单屏交互' : '流程画板'}</span>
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
            'ui-press inline-flex h-[28px] items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition cursor-pointer',
            desktopSpecDrawerOpen || page.specMd
              ? 'border-stone-900 bg-stone-900 text-white hover:bg-stone-800'
              : 'border-line-control bg-white text-ink-body hover:border-line-strong hover:bg-canvas hover:text-ink',
          ].join(' ')}
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" />
          <span>交互说明</span>
          {specCopyCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                desktopSpecDrawerOpen || page.specMd
                  ? 'bg-white/20 text-white'
                  : 'bg-subtle text-ink-secondary'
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
          className="ui-press inline-flex h-[28px] items-center gap-1.5 rounded-md border border-line-control bg-white px-2.5 text-xs font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
        >
          <History className="h-3.5 w-3.5 text-ink-muted" />
          <span>历史版本</span>
          <span className="rounded bg-subtle px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-ink-secondary">
            {relatedPageVersions.length}
          </span>
        </button>
      )}

      {heroVariants.length >= 2 && (
        <button
          type="button"
          onClick={() => setHeroCompareOpen(true)}
          title="把 AI 先出的几版主视觉小样按同一比例并排对比，并选出首选"
          className="ui-press inline-flex h-[28px] items-center gap-1.5 rounded-md border border-line-control bg-white px-2.5 text-xs font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
        >
          <Palette className="h-3.5 w-3.5 text-ink-muted" />
          <span>主视觉对比 ({heroVariants.length})</span>
        </button>
      )}
    </>
  );
}
