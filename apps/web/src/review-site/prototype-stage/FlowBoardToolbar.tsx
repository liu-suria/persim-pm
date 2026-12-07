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
      className="inline-flex items-center rounded-lg border border-slate-200/80 bg-white p-0.5 shadow-2xs"
      role="group"
      aria-label="视图模式"
    >
      <button
        type="button"
        onClick={() => onViewMode('flowchart')}
        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold transition ${
          viewMode === 'flowchart'
            ? 'bg-slate-900 text-white shadow-2xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Network className="h-3 w-3" />
        <span>流程画板</span>
      </button>
      <button
        type="button"
        onClick={() => onViewMode('roam')}
        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold transition ${
          viewMode === 'roam'
            ? 'bg-slate-900 text-white shadow-2xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Smartphone className="h-3 w-3" />
        <span>交互演示</span>
      </button>
      <button
        type="button"
        onClick={() => onViewMode('panorama')}
        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-0.5 font-semibold transition ${
          viewMode === 'panorama'
            ? 'bg-slate-900 text-white shadow-2xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <LayoutGrid className="h-3 w-3" />
        <span>产品全景</span>
      </button>
    </div>
  );

  const flowchartEditControls = viewMode === 'flowchart' && canEdit ? (
    <div className="relative flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => {
          setAddNodePopover(prev => (prev === 'entry' ? null : 'entry'));
          setAddNodeLabel('');
          setAddNodeTargetId(defaultTargetId);
        }}
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
          addNodePopover === 'entry'
            ? 'border-sky-500 bg-sky-50 text-sky-700'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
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
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
          addNodePopover === 'decision'
            ? 'border-sky-500 bg-sky-50 text-sky-700'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
      >
        <Diamond className="h-3 w-3 text-sky-600" />
        <span>+ 判断 ◇</span>
      </button>
      <button
        type="button"
        disabled={!selectedNodeId}
        onClick={() => {
          if (!selectedNodeId) return;
          onToggleConnect();
        }}
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition disabled:opacity-40 ${
          connectOpen
            ? 'border-slate-800 bg-slate-800 text-white'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
        }`}
        title="编辑当前选中节点的连线、合流与属性"
      >
        <Link2 className="h-3 w-3" />
        <span>连线</span>
      </button>

      {/* Inline Add Entry / Decision Popover */}
      {addNodePopover && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-[290px] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-bold text-slate-800">
              {addNodePopover === 'entry' ? '添加流程入口框' : '添加条件判断菱形 ◇'}
            </span>
            <button
              type="button"
              onClick={() => setAddNodePopover(null)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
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
              className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-sky-400"
            />
            {nodes.length > 0 && (
              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-slate-400">
                  默认连向目标节点（可选）
                </label>
                <select
                  value={addNodeTargetId}
                  onChange={e => setAddNodeTargetId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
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
              className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-sky-700 disabled:opacity-40"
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
    <div className="flex flex-wrap items-center gap-1.5">
      {saving && (
        <span className="text-[10.5px] font-medium text-slate-400">保存中…</span>
      )}
      {error && (
        <span className="text-[10.5px] font-medium text-rose-600" role="alert">
          {error}
        </span>
      )}
      <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
        <button
          type="button"
          onClick={() => onZoomPct(Math.max(40, zoomPct - 10))}
          disabled={zoomPct <= 40}
          title="缩小画布"
          className="px-1.5 py-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
        >
          <Minus className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onZoomPct(100)}
          title="重置为 100%"
          className="min-w-[40px] border-x border-slate-200 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          onClick={() => onZoomPct(Math.min(150, zoomPct + 10))}
          disabled={zoomPct >= 150}
          title="放大画布"
          className="px-1.5 py-0.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => onFitWidth()}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      >
        <Maximize2 className="h-3 w-3" />
        <span>适应宽度</span>
      </button>
      <button
        type="button"
        onClick={onResetLayout}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        title="清除手动拖拽坐标，恢复自动自顶向下排版"
      >
        <RotateCcw className="h-3 w-3" />
        <span>重置排布</span>
      </button>
    </div>
  ) : null;

  if (immersive) {
    return (
      <div className="relative z-20 flex shrink-0 flex-col">
        <div className="flex h-11 items-center justify-between gap-3 border-b border-slate-200/90 bg-white/95 px-3.5 text-[11.5px] backdrop-blur-xs">
          {/* Left: Drawer Toggle + Flow Identity */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {onToggleSidebarDrawer && (
              <button
                type="button"
                onClick={onToggleSidebarDrawer}
                title="展开流程与页面目录"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
              >
                <Menu className="h-3.5 w-3.5" />
                <span>目录</span>
              </button>
            )}
            {flowBadgeCode && (
              <span className="shrink-0 rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                {flowBadgeCode}
              </span>
            )}
            {flowHeaderTitle && (
              <span className="truncate font-bold text-slate-800">{flowHeaderTitle}</span>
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
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold transition ${
                  pinMode
                    ? 'border-amber-400 bg-amber-50 text-amber-800 ring-1 ring-amber-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Crosshair className={`h-3.5 w-3.5 ${pinMode ? 'text-amber-600' : 'text-slate-500'}`} />
                <span>{pinMode ? '退出打点' : '打点评论'}</span>
              </button>
            )}
            {onExitImmersive && (
              <button
                type="button"
                onClick={onExitImmersive}
                title="退出沉浸视图（或连按两次 Esc）"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
              >
                <Minimize2 className="h-3.5 w-3.5" />
                <span>退出沉浸</span>
              </button>
            )}
          </div>
        </div>

        {/* Slim secondary utility strip when viewing Flowchart inside Immersive Mode */}
        {viewMode === 'flowchart' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/95 px-3.5 py-1 text-[11px]">
            <div className="flex items-center gap-2">{flowchartEditControls}</div>
            {flowchartZoomControls}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/95 px-3.5 py-1 text-[11px]">
      <div className="flex flex-wrap items-center gap-2">
        {/* View Switcher: 流程画板 | 交互演示 | 产品全景 */}
        {viewSwitcher}

        {/* Flowchart Quick Edit Actions: + 入口 | + 判断 ◇ | 连线 */}
        {flowchartEditControls}
      </div>

      {/* Right-Side Zoom & Layout Controls + Enter Immersion */}
      <div className="flex flex-wrap items-center gap-1.5">
        {flowchartZoomControls}
        {onEnterImmersive && (
          <button
            type="button"
            onClick={onEnterImmersive}
            title="收起顶部与侧栏，进入沉浸模式"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <Maximize2 className="h-3 w-3" />
            <span>沉浸</span>
          </button>
        )}
      </div>
    </div>
  );
}
