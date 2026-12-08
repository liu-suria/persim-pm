import type { FlowNodeView } from '@persim/shared';
import { useState } from 'react';
import { Diamond, Link2, LogIn, Plus, X } from 'lucide-react';
import { getFlowNodeShortRef } from './flow-dag-layout';

/**
 * Flowchart quick edits for workbench editors: add an entry box or a decision diamond (with an optional
 * default target), and open the selected node's link editor. Remount it (key on the server flow's id and
 * version) so a switch or a newer server copy closes the popover and a removed target cannot be submitted.
 */
export function FlowBoardEditControls({ immersive, selectedNodeId, connectOpen, onToggleConnect, nodes, defaultTargetId, onCreateNode, saving }: {
  immersive: boolean;
  selectedNodeId: string | null;
  connectOpen: boolean;
  onToggleConnect: () => void;
  nodes: FlowNodeView[];
  defaultTargetId: string;
  /** Resolves true once saved. */
  onCreateNode: (kind: 'entry' | 'decision', label: string, targetId: string) => Promise<boolean>;
  saving: boolean;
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
  return (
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
  );
}
