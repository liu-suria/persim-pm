import type { FlowNodeView } from '@persim/shared';
import { FlowBoardEditControls } from './FlowBoardEditControls';
import { Crosshair, LayoutGrid, Maximize2, Menu, Minimize2, Minus, Network, Plus, RotateCcw } from 'lucide-react';

export type BoardViewMode = 'panorama' | 'flowchart';

/**
 * Flow Canvas controls:
 * - Normal mode: ultra-clean bottom floating dock ONLY on flowchart view (zoom, fit width, reset layout, immersive).
 *   View switching lives in the unified top toolbar; workbench editors also get the quick edits (entry, decision, links) and layout reset.
 * - Immersive mode: slim top bar with drawer, flow identity, view switcher, pin comments, exit immersion.
 */
export function FlowBoardToolbar({
  viewMode, onViewMode, canEdit = false, selectedNodeId = null, connectOpen = false, onToggleConnect, nodes, defaultTargetId = '',
  onCreateNode, saving, error, zoomPct, onZoomPct, onFitWidth, onResetLayout,
  immersive = false, flowBadgeCode, flowHeaderTitle, canAnnotate = false, pinMode = false,
  onTogglePinMode, onToggleSidebarDrawer, onEnterImmersive, onExitImmersive,
}: {
  viewMode: BoardViewMode;
  onViewMode: (mode: BoardViewMode) => void;
  canEdit?: boolean;
  selectedNodeId?: string | null;
  connectOpen?: boolean;
  onToggleConnect?: () => void;
  nodes?: FlowNodeView[];
  defaultTargetId?: string;
  onCreateNode?: (kind: 'entry' | 'decision', label: string, targetId: string) => Promise<boolean>;
  saving: boolean;
  error: string;
  zoomPct: number;
  onZoomPct: (pct: number) => void;
  onFitWidth: () => void;
  onResetLayout: () => void;
  immersive?: boolean;
  flowBadgeCode?: string;
  flowHeaderTitle?: string;
  canAnnotate?: boolean;
  pinMode?: boolean;
  onTogglePinMode?: () => void;
  onToggleSidebarDrawer?: () => void;
  onEnterImmersive?: () => void;
  onExitImmersive?: () => void;
}) {
  // Quick edits and layout reset save through a workbench-only route, so only editors see them.
  const editControls = viewMode === 'flowchart' && canEdit && onToggleConnect && onCreateNode ? (
    <FlowBoardEditControls immersive={immersive} selectedNodeId={selectedNodeId} connectOpen={connectOpen}
      onToggleConnect={onToggleConnect} nodes={nodes ?? []} defaultTargetId={defaultTargetId}
      onCreateNode={onCreateNode} saving={saving} />
  ) : null;
  const viewSwitcher = (
    <div
      className="inline-flex items-center rounded-lg bg-subtle p-0.5"
      role="group"
      aria-label="视图模式"
    >
      <button
        type="button"
        onClick={() => onViewMode('flowchart')}
        className={`inline-flex h-[24px] items-center gap-1 rounded-md px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
          viewMode === 'flowchart'
            ? 'bg-stone-900 text-white shadow-2xs'
            : 'text-ink-secondary hover:text-ink'
        }`}
      >
        <Network className="h-3 w-3" />
        <span>流程画板</span>
      </button>
      <button
        type="button"
        onClick={() => onViewMode('panorama')}
        className={`inline-flex h-[24px] items-center gap-1 rounded-md px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
          viewMode === 'panorama'
            ? 'bg-stone-900 text-white shadow-2xs'
            : 'text-ink-secondary hover:text-ink'
        }`}
      >
        <LayoutGrid className="h-3 w-3" />
        <span>产品全景</span>
      </button>
    </div>
  );

  const flowchartZoomControls = viewMode === 'flowchart' ? (
    <div className="flex flex-wrap items-center gap-1.5">
      {saving && (
        <span className="text-[10.5px] font-medium text-ink-muted">保存中…</span>
      )}
      {error && (
        <span className="text-[10.5px] font-medium text-rose-600" role="alert">
          {error}
        </span>
      )}
      <div className="inline-flex h-[26px] items-center rounded-md border border-line-control bg-white">
        <button
          type="button"
          onClick={() => onZoomPct(Math.max(40, zoomPct - 10))}
          disabled={zoomPct <= 40}
          title="缩小画布"
          className="flex h-full items-center px-1.5 text-ink-secondary hover:bg-canvas hover:text-ink disabled:opacity-35 cursor-pointer"
        >
          <Minus className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onZoomPct(100)}
          title="重置为 100%"
          className="h-full min-w-[40px] border-x border-line-control px-1.5 font-mono text-[10.5px] font-semibold text-ink-body hover:bg-canvas cursor-pointer"
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          onClick={() => onZoomPct(Math.min(150, zoomPct + 10))}
          disabled={zoomPct >= 150}
          title="放大画布"
          className="flex h-full items-center px-1.5 text-ink-secondary hover:bg-canvas hover:text-ink disabled:opacity-35 cursor-pointer"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => onFitWidth()}
        className="inline-flex h-[26px] items-center gap-1 rounded-md border border-line-control bg-white px-2 text-[11px] font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
      >
        <Maximize2 className="h-3 w-3 text-ink-muted" />
        <span>适应宽度</span>
      </button>
      {canEdit && <button
        type="button"
        onClick={onResetLayout}
        className="inline-flex h-[26px] items-center gap-1 rounded-md border border-line-control bg-white px-2 text-[11px] font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
        title="清除手动拖拽坐标，恢复自动自顶向下排版"
      >
        <RotateCcw className="h-3 w-3 text-ink-muted" />
        <span>重置排布</span>
      </button>}
    </div>
  ) : null;

  if (immersive) {
    return (
      <>
        <div className="relative z-20 flex shrink-0 flex-col">
          <div className="flex h-11 items-center justify-between gap-3 border-b border-line bg-wash/95 px-3.5 text-[11.5px] backdrop-blur-xs">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {onToggleSidebarDrawer && (
                <button
                  type="button"
                  onClick={onToggleSidebarDrawer}
                  title="展开流程与页面目录"
                  className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-line-control bg-white px-2.5 font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
                >
                  <Menu className="h-3.5 w-3.5 text-ink-muted" />
                  <span>目录</span>
                </button>
              )}
              {flowBadgeCode && (
                <span className="shrink-0 rounded-md border border-line-control bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                  {flowBadgeCode}
                </span>
              )}
              {flowHeaderTitle && (
                <span className="truncate font-semibold text-ink">{flowHeaderTitle}</span>
              )}
            </div>

            <div className="shrink-0">{viewSwitcher}</div>

            <div className="flex flex-1 items-center justify-end gap-2">
              {canAnnotate && onTogglePinMode && (
                <button
                  type="button"
                  onClick={onTogglePinMode}
                  title={pinMode ? '退出打点评论模式' : '点击原型页面任意位置添加打点评论'}
                  className={`inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 font-medium transition cursor-pointer ${
                    pinMode
                      ? 'border-stone-900 bg-stone-900 text-white'
                      : 'border-line-control bg-white text-ink-body hover:border-line-strong hover:bg-canvas hover:text-ink'
                  }`}
                >
                  <Crosshair className={`h-3.5 w-3.5 ${pinMode ? 'text-white' : 'text-ink-muted'}`} />
                  <span>{pinMode ? '退出打点' : '打点评论'}</span>
                </button>
              )}
              {onExitImmersive && (
                <button
                  type="button"
                  onClick={onExitImmersive}
                  title="退出沉浸视图（或连按两次 Esc）"
                  className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-line-control bg-white px-2.5 font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
                >
                  <Minimize2 className="h-3.5 w-3.5 text-ink-muted" />
                  <span>退出沉浸</span>
                </button>
              )}
            </div>
          </div>
        </div>
        {viewMode === 'flowchart' && flowchartZoomControls && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
            <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-line-control bg-white/95 px-2.5 py-1.5 shadow-[0_10px_30px_rgba(28,25,23,0.12)] backdrop-blur-md">
              {editControls && <>{editControls}<div className="h-4 w-[1px] shrink-0 bg-line" /></>}
              {flowchartZoomControls}
            </div>
          </div>
        )}
      </>
    );
  }

  // Non-immersive mode: only show the ultra-clean floating canvas dock on flowchart view
  if (viewMode !== 'flowchart') return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
      <div className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-line-control bg-white/95 px-2.5 py-1.5 text-[11px] shadow-[0_10px_30px_rgba(28,25,23,0.12)] backdrop-blur-md">
        {editControls && <>{editControls}<div className="h-4 w-[1px] shrink-0 bg-line" /></>}
        {flowchartZoomControls}
        {onEnterImmersive && (
          <>
            <div className="h-4 w-[1px] shrink-0 bg-line" />
            <button
              type="button"
              onClick={onEnterImmersive}
              title="收起顶部与侧栏，进入沉浸模式"
              className="inline-flex h-[26px] items-center gap-1 rounded-md border border-line-control bg-white px-2 text-[11px] font-medium text-ink-body transition hover:border-line-strong hover:bg-canvas hover:text-ink cursor-pointer"
            >
              <Maximize2 className="h-3 w-3 text-ink-muted" />
              <span>沉浸</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
