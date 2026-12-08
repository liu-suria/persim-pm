import type { FlowNodeView } from '@persim/shared';
import { useState } from 'react';
import { Crosshair, Diamond, LayoutGrid, Link2, LogIn, Maximize2, Menu, Minimize2, Minus, Network, Plus, RotateCcw, Smartphone, X } from 'lucide-react';
import { getFlowNodeShortRef } from './flow-dag-layout';

export type BoardViewMode = 'roam' | 'panorama' | 'flowchart' | 'gallery' | 'classic';

/**
 * The Flow Canvas toolbar: view switch, quick edits (add an entry box or decision diamond, open the
 * selected node's link editor) and, on the flowchart, zoom, fit width and layout reset. Owns the
 * add-node popover; remount it (key on the server flow's id and version) so a switch or a newer server
 * copy closes the popover and a removed target cannot be submitted.
 */
export function FlowBoardToolbar({
  viewMode, onViewMode, canEdit, selectedNodeId, connectOpen, onToggleConnect, nodes, defaultTargetId,
  onCreateNode, saving, error, zoomPct, onZoomPct, onFitWidth, onResetLayout,
  immersive = false, flowBadgeCode, flowHeaderTitle, canAnnotate = false, pinMode = false,
  onTogglePinMode, onToggleSidebarDrawer, onEnterImmersive, onExitImmersive,
}: {
  viewMode: BoardViewMode;
  onViewMode: (mode: BoardViewMode) => void;
  canEdit: boolean;
  selectedNodeId: string | null;
  connectOpen: boolean;
  onToggleConnect: () => void;
  nodes: FlowNodeView[];
  defaultTargetId: string;
  /** Resolves true once saved. */
  onCreateNode: (kind: 'entry' | 'decision', label: string, targetId: string) => Promise<boolean>;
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
  const [addNodePopover, setAddNodePopover] = useState<'entry' | 'decision' | null>(null);
  const [addNodeLabel, setAddNodeLabel] = useState('');
  const [addNodeTargetId, setAddNodeTargetId] = useState('');
  const createNode = async () => {
    if (!addNodePopover || !addNodeLabel.trim()) return;
    if (await onCreateNode(addNodePopover, addNodeLabel.trim(), addNodeTargetId)) {
      setAddNodePopover(null);
      setAddNodeLabel('');
      setAddNodeTargetId('');
    }
  };
  const viewSwitcher = (
    <div
      className="inline-flex items-center rounded-lg bg-[#efede8] p-0.5"
      role="group"
      aria-label="视图模式"
    >
      <button
        type="button"
        onClick={() => onViewMode('flowchart')}
        className={`inline-flex h-[24px] items-center gap-1 rounded-md px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
          viewMode === 'flowchart'
            ? 'bg-[#1c1917] text-white shadow-2xs'
            : 'text-[#57534e] hover:text-[#1c1917]'
        }`}
      >
        <Network className="h-3 w-3" />
        <span>流程画板</span>
      </button>
      <button
        type="button"
        onClick={() => onViewMode('roam')}
        className={`inline-flex h-[24px] items-center gap-1 rounded-md px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
          viewMode === 'roam'
            ? 'bg-[#1c1917] text-white shadow-2xs'
            : 'text-[#57534e] hover:text-[#1c1917]'
        }`}
      >
        <Smartphone className="h-3 w-3" />
        <span>交互演示</span>
      </button>
      <button
        type="button"
        onClick={() => onViewMode('panorama')}
        className={`inline-flex h-[24px] items-center gap-1 rounded-md px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
          viewMode === 'panorama'
            ? 'bg-[#1c1917] text-white shadow-2xs'
            : 'text-[#57534e] hover:text-[#1c1917]'
        }`}
      >
        <LayoutGrid className="h-3 w-3" />
        <span>产品全景</span>
      </button>
    </div>
  );

  const flowchartEditControls = viewMode === 'flowchart' && canEdit ? (
    <div className="relative flex items-center gap-1">
      <button
        type="button"
        onClick={() => {
          setAddNodePopover(prev => (prev === 'entry' ? null : 'entry'));
          setAddNodeLabel('');
          setAddNodeTargetId(defaultTargetId);
        }}
        className={`inline-flex h-[26px] items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition cursor-pointer ${
          addNodePopover === 'entry'
            ? 'border-[#1c1917] bg-[#1c1917] text-white'
            : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
        }`}
      >
        <LogIn className="h-3 w-3" />
        <span>+ 入口</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setAddNodePopover(prev => (prev === 'decision' ? null : 'decision'));
          setAddNodeLabel('');
          setAddNodeTargetId(defaultTargetId);
        }}
        className={`inline-flex h-[26px] items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition cursor-pointer ${
          addNodePopover === 'decision'
            ? 'border-[#1c1917] bg-[#1c1917] text-white'
            : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
        }`}
      >
        <Diamond className="h-3 w-3 text-[#78716c]" />
        <span>+ 判断 ◇</span>
      </button>
      <button
        type="button"
        disabled={!selectedNodeId}
        onClick={() => {
          if (!selectedNodeId) return;
          onToggleConnect();
        }}
        className={`inline-flex h-[26px] items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition disabled:opacity-40 cursor-pointer ${
          connectOpen
            ? 'border-[#1c1917] bg-[#1c1917] text-white'
            : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
        }`}
        title="编辑当前选中节点的连线、合流与属性"
      >
        <Link2 className="h-3 w-3" />
        <span>连线</span>
      </button>

      {/* Inline Add Entry / Decision Popover (opens upward on floating bottom dock, downward in immersive top bar) */}
      {addNodePopover && (
        <div
          className={`absolute left-0 z-50 w-[290px] rounded-xl border border-[#e5dfd6] bg-white p-3 shadow-[0_12px_32px_rgba(28,25,23,0.14)] ${
            immersive ? 'top-full mt-1.5' : 'bottom-full mb-2'
          }`}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-[#1c1917]">
              {addNodePopover === 'entry' ? '添加流程入口框' : '添加条件判断菱形 ◇'}
            </span>
            <button
              type="button"
              onClick={() => setAddNodePopover(null)}
              className="rounded-md p-0.5 text-[#78716c] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-2">
            <input
              type="text"
              autoFocus
              value={addNodeLabel}
              onChange={e => setAddNodeLabel(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') void createNode();
              }}
              placeholder={
                addNodePopover === 'entry'
                  ? '入口名称（如：首页 Banner / 服务包）'
                  : '判断问题（如：是否有默认地址？）'
              }
              className="w-full rounded-md border border-[#e2dfd8] px-2.5 py-1.5 text-[11.5px] text-[#1c1917] outline-none focus:border-[#1c1917]"
            />
            {nodes.length > 0 && (
              <div>
                <label className="mb-0.5 block text-[10px] font-medium text-[#78716c]">
                  默认连向目标节点（可选）
                </label>
                <select
                  value={addNodeTargetId}
                  onChange={e => setAddNodeTargetId(e.target.value)}
                  className="w-full rounded-md border border-[#e2dfd8] bg-white px-2 py-1 text-[11px] text-[#44403c]"
                >
                  <option value="">暂不连线</option>
                  {nodes.map(n => (
                    <option key={n.id} value={n.id}>
                      {getFlowNodeShortRef(n)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              disabled={!addNodeLabel.trim() || saving}
              onClick={() => void createNode()}
              className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#1c1917] px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-[#292524] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>添加到流程图</span>
            </button>
          </div>
        </div>
      )}
    </div>
  ) : null;

  const flowchartZoomControls = viewMode === 'flowchart' ? (
    <div className="flex flex-wrap items-center gap-1">
      {saving && (
        <span className="text-[10.5px] font-medium text-[#78716c]">保存中…</span>
      )}
      {error && (
        <span className="text-[10.5px] font-medium text-rose-600" role="alert">
          {error}
        </span>
      )}
      <div className="inline-flex h-[26px] items-center rounded-md border border-[#e2dfd8] bg-white">
        <button
          type="button"
          onClick={() => onZoomPct(Math.max(40, zoomPct - 10))}
          disabled={zoomPct <= 40}
          title="缩小画布"
          className="flex h-full items-center px-1.5 text-[#57534e] hover:bg-[#f5f4f0] hover:text-[#1c1917] disabled:opacity-35 cursor-pointer"
        >
          <Minus className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onZoomPct(100)}
          title="重置为 100%"
          className="h-full min-w-[40px] border-x border-[#e2dfd8] px-1.5 font-mono text-[10.5px] font-semibold text-[#44403c] hover:bg-[#f5f4f0] cursor-pointer"
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          onClick={() => onZoomPct(Math.min(150, zoomPct + 10))}
          disabled={zoomPct >= 150}
          title="放大画布"
          className="flex h-full items-center px-1.5 text-[#57534e] hover:bg-[#f5f4f0] hover:text-[#1c1917] disabled:opacity-35 cursor-pointer"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => onFitWidth()}
        className="inline-flex h-[26px] items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-2 text-[11px] font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
      >
        <Maximize2 className="h-3 w-3 text-[#78716c]" />
        <span>适应宽度</span>
      </button>
      <button
        type="button"
        onClick={onResetLayout}
        className="inline-flex h-[26px] items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-2 text-[11px] font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
        title="清除手动拖拽坐标，恢复自动自顶向下排版"
      >
        <RotateCcw className="h-3 w-3 text-[#78716c]" />
        <span>重置排布</span>
      </button>
    </div>
  ) : null;

  if (immersive) {
    return (
      <div className="relative z-20 flex shrink-0 flex-col">
        <div className="flex h-11 items-center justify-between gap-3 border-b border-[#e7e5e0] bg-[#faf9f6]/95 px-3.5 text-[11.5px] backdrop-blur-xs">
          {/* Left: Drawer Toggle + Flow Identity */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {onToggleSidebarDrawer && (
              <button
                type="button"
                onClick={onToggleSidebarDrawer}
                title="展开流程与页面目录"
                className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-2.5 font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
              >
                <Menu className="h-3.5 w-3.5 text-[#78716c]" />
                <span>目录</span>
              </button>
            )}
            {flowBadgeCode && (
              <span className="shrink-0 rounded-md border border-[#e2dfd8] bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1c1917]">
                {flowBadgeCode}
              </span>
            )}
            {flowHeaderTitle && (
              <span className="truncate font-semibold text-[#1c1917]">{flowHeaderTitle}</span>
            )}
          </div>

          {/* Center: View Switcher (stays in immersive mode across all 3 views) */}
          <div className="shrink-0">{viewSwitcher}</div>

          {/* Right: Pin Comments + Exit Immersion */}
          <div className="flex flex-1 items-center justify-end gap-2">
            {canAnnotate && onTogglePinMode && (
              <button
                type="button"
                onClick={onTogglePinMode}
                title={pinMode ? '退出打点评论模式' : '点击原型页面任意位置添加打点评论'}
                className={`inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 font-medium transition cursor-pointer ${
                  pinMode
                    ? 'border-[#1c1917] bg-[#1c1917] text-white'
                    : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
                }`}
              >
                <Crosshair className={`h-3.5 w-3.5 ${pinMode ? 'text-white' : 'text-[#78716c]'}`} />
                <span>{pinMode ? '退出打点' : '打点评论'}</span>
              </button>
            )}
            {onExitImmersive && (
              <button
                type="button"
                onClick={onExitImmersive}
                title="退出沉浸视图（或连按两次 Esc）"
                className="inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-md border border-[#e2dfd8] bg-white px-2.5 font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
              >
                <Minimize2 className="h-3.5 w-3.5 text-[#78716c]" />
                <span>退出沉浸</span>
              </button>
            )}
          </div>
        </div>

        {/* Slim secondary utility strip when viewing Flowchart inside Immersive Mode */}
        {viewMode === 'flowchart' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e7e5e0] bg-[#f5f4f0]/95 px-3.5 py-1 text-[11px]">
            <div className="flex items-center gap-2">{flowchartEditControls}</div>
            {flowchartZoomControls}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border border-[#e2dfd8] bg-white/95 px-2.5 py-1.5 text-[11px] shadow-[0_10px_30px_rgba(28,25,23,0.12)] backdrop-blur-md">
        {/* View Switcher: 流程画板 | 交互演示 | 产品全景 */}
        {viewSwitcher}

        {/* Flowchart Quick Edit Actions: + 入口 | + 判断 ◇ | 连线 */}
        {flowchartEditControls && (
          <>
            <div className="h-4 w-[1px] shrink-0 bg-[#e7e5e0]" />
            {flowchartEditControls}
          </>
        )}

        {/* Zoom & Layout Controls + Enter Immersion */}
        {(flowchartZoomControls || onEnterImmersive) && (
          <>
            <div className="h-4 w-[1px] shrink-0 bg-[#e7e5e0]" />
            <div className="flex flex-wrap items-center gap-1">
              {flowchartZoomControls}
              {onEnterImmersive && (
                <button
                  type="button"
                  onClick={onEnterImmersive}
                  title="收起顶部与侧栏，进入沉浸模式"
                  className="inline-flex h-[26px] items-center gap-1 rounded-md border border-[#e2dfd8] bg-white px-2 text-[11px] font-medium text-[#44403c] transition hover:border-[#d6d3cd] hover:bg-[#f5f4f0] hover:text-[#1c1917] cursor-pointer"
                >
                  <Maximize2 className="h-3 w-3 text-[#78716c]" />
                  <span>沉浸</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
