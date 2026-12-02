import { useState } from 'react';
import { Check, Flag, Plus, Trash2, X } from 'lucide-react';
import type { FlowEdgeType, RequirementFlowEdge } from '@persim/shared';
import type { ReviewFlowNode } from '../types';
import { EDGE_STYLE_META, getFlowNodeLabel, getFlowNodeShortRef, type FlowchartNodeLayout } from './flow-dag-layout';

const EDGE_TYPE_OPTIONS: Array<{ value: FlowEdgeType; label: string }> = [
  { value: 'main', label: '主干 (↓)' },
  { value: 'branch', label: '分支 (↳)' },
  { value: 'merge', label: '合流 (↪)' },
  { value: 'loop_back', label: '回环 (↺)' },
];

/**
 * The popover under a selected canvas node: rename or delete an entry/decision box, mark a screen as the
 * flow's end, list and delete its outgoing links, and add a link. Mounted per open node, so the drafts
 * start from that node: the first other node as target, a branch from a decision, otherwise main.
 */
export function FlowNodeEditor({
  node, kind, nodes, nodeMap, outgoing, onClose, onRenameNodeLabel, onDeleteNode, onToggleTerminal, onAddEdge, onDeleteEdge,
}: {
  node: ReviewFlowNode;
  kind: FlowchartNodeLayout['kind'];
  nodes: FlowchartNodeLayout[];
  nodeMap: Map<string, FlowchartNodeLayout>;
  outgoing: RequirementFlowEdge[];
  onClose: () => void;
  onRenameNodeLabel: (nodeId: string, label: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onToggleTerminal: (nodeId: string, terminal: boolean) => void;
  onAddEdge: (edge: { sourceNodeId: string; targetNodeId: string; edgeType: FlowEdgeType; conditionLabel: string; triggerLabel: string }) => void;
  onDeleteEdge: (edgeId: string) => void;
}) {
  const [newTargetId, setNewTargetId] = useState(() => nodes.find(n => n.node.id !== node.id)?.node.id ?? '');
  const [newEdgeType, setNewEdgeType] = useState<FlowEdgeType>(kind === 'decision' ? 'branch' : 'main');
  const [newConditionLabel, setNewConditionLabel] = useState('');
  const [newTriggerLabel, setNewTriggerLabel] = useState('');
  const [labelDraft, setLabelDraft] = useState(() => getFlowNodeLabel(node));

  const saveEdge = () => {
    if (!newTargetId || newTargetId === node.id) return;
    onAddEdge({
      sourceNodeId: node.id,
      targetNodeId: newTargetId,
      edgeType: newEdgeType,
      conditionLabel: newConditionLabel.trim(),
      triggerLabel: newTriggerLabel.trim(),
    });
    setNewConditionLabel('');
    setNewTriggerLabel('');
  };

  return (
    <div
      data-canvas-interactive
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      className="mt-2 w-[304px] rounded-xl border border-slate-200 bg-white p-3 text-[11px] shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
        <span className="truncate font-bold text-slate-800">
          {getFlowNodeShortRef(node)}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Entry / Decision Label Editor + Delete */}
      {kind !== 'page' && (
        <div className="mb-2.5 space-y-1.5 rounded-lg bg-slate-50 p-2">
          <div className="text-[10px] font-semibold text-slate-500">
            {kind === 'decision' ? '判断条件文案' : '入口名称'}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={labelDraft}
              onChange={e => setLabelDraft(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
            />
            <button
              type="button"
              onClick={() => {
                const trimmed = labelDraft.trim();
                if (trimmed) onRenameNodeLabel(node.id, trimmed);
              }}
              title="保存名称"
              className="inline-flex items-center gap-0.5 rounded-md bg-sky-600 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-sky-700"
            >
              <Check className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteNode(node.id);
                onClose();
              }}
              title="删除该节点"
              className="inline-flex items-center rounded-md border border-rose-200 bg-white p-1 text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Page Node Terminal Marker */}
      {kind === 'page' && (
        <div className="mb-2.5 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
            <Flag className="h-3 w-3 text-slate-500" />
            流程闭环终点
          </span>
          <button
            type="button"
            onClick={() => onToggleTerminal(node.id, !node.isTerminal)}
            className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
              node.isTerminal
                ? 'bg-slate-800 text-white'
                : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            {node.isTerminal ? '已设为终点' : '设为终点'}
          </button>
        </div>
      )}

      {/* Existing Outgoing Edges */}
      {outgoing.length > 0 && (
        <div className="mb-2.5 space-y-1">
          <div className="text-[10px] font-semibold text-slate-400">当前发出连线</div>
          {outgoing.map(edge => {
            const target = nodeMap.get(edge.targetNodeId);
            const style = EDGE_STYLE_META[edge.edgeType];
            return (
              <div
                key={edge.id}
                className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-100 bg-slate-50/70 px-2 py-1"
              >
                <div className="min-w-0 flex-1 truncate">
                  <span
                    className="mr-1 inline-block rounded px-1 py-0.2 text-[9.5px] font-bold"
                    style={{
                      backgroundColor: style.pillBg,
                      color: style.pillText,
                    }}
                  >
                    {style.label}
                  </span>
                  <span className="font-medium text-slate-700">
                    → {target ? getFlowNodeShortRef(target.node) : edge.targetNodeId}
                  </span>
                  {edge.conditionLabel && (
                    <span className="ml-1 text-[10px] text-slate-400">
                      ({edge.conditionLabel})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteEdge(edge.id)}
                  title="删除该连线"
                  className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Add New Edge Form */}
      {nodes.length > 1 && (
        <div className="space-y-1.5 border-t border-slate-100 pt-2">
          <div className="text-[10px] font-semibold text-slate-400">新增连线</div>
          <div className="grid grid-cols-2 gap-1.5">
            <select
              aria-label="目标节点"
              value={newTargetId}
              onChange={e => setNewTargetId(e.target.value)}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
            >
              {nodes
                .filter(n => n.node.id !== node.id)
                .map(n => (
                  <option key={n.node.id} value={n.node.id}>
                    {getFlowNodeShortRef(n.node)}
                  </option>
                ))}
            </select>
            <select
              aria-label="连线类型"
              value={newEdgeType}
              onChange={e => setNewEdgeType(e.target.value as FlowEdgeType)}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
            >
              {EDGE_TYPE_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              placeholder="条件（如：有 / 无）"
              value={newConditionLabel}
              onChange={e => setNewConditionLabel(e.target.value)}
              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
            />
            <input
              type="text"
              placeholder="触发（如：点击提交）"
              value={newTriggerLabel}
              onChange={e => setNewTriggerLabel(e.target.value)}
              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700"
            />
          </div>
          <button
            type="button"
            onClick={saveEdge}
            disabled={!newTargetId || newTargetId === node.id}
            className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-sky-700 disabled:opacity-40"
          >
            <Plus className="h-3 w-3" />
            <span>添加连线</span>
          </button>
        </div>
      )}
    </div>
  );
}
