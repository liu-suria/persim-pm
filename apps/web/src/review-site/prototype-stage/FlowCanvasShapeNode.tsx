import type { MouseEvent } from 'react';
import { getFlowNodeLabel, type FlowchartNodeLayout } from './flow-dag-layout';

/** Entry (rounded box) and decision (diamond) nodes of the flow canvas; page nodes are FlowCanvasPageCard. */
export function FlowCanvasShapeNode({ item, isSelected, isHighlighted, onMouseDown, onClick }: {
  item: FlowchartNodeLayout;
  isSelected: boolean;
  isHighlighted: boolean;
  onMouseDown: (e: MouseEvent<HTMLDivElement>) => void;
  onClick: (e: MouseEvent<HTMLDivElement>) => void;
}) {
  const { node, kind } = item;
  if (kind === 'entry') {
    return (
      <div
        onMouseDown={onMouseDown}
        onClick={onClick}
        title={getFlowNodeLabel(node)}
        className={`group relative flex cursor-pointer items-center justify-center rounded-[6px] border px-3 text-center transition ${
          isSelected
            ? 'border-[#0284c7] bg-slate-200 ring-2 ring-[#0284c7]/30'
            : isHighlighted
              ? 'border-violet-500 bg-slate-100 ring-2 ring-violet-400/40'
              : 'border-slate-300 bg-slate-100 hover:border-slate-400 hover:bg-[#e5e7eb]'
        }`}
        style={{ width: item.width, height: item.height }}
      >
        <span className="line-clamp-2 text-[12px] font-bold leading-tight text-slate-700">
          {getFlowNodeLabel(node)}
        </span>
      </div>
    );
  }
  if (kind !== 'decision') return null;
  return (
    <div
      onMouseDown={onMouseDown}
      onClick={onClick}
      title={getFlowNodeLabel(node)}
      className="group relative flex cursor-pointer items-center justify-center"
      style={{ width: item.width, height: item.height }}
    >
      <svg
        width={item.width}
        height={item.height}
        viewBox={`0 0 ${item.width} ${item.height}`}
        className="absolute inset-0 overflow-visible drop-shadow-[0_1px_2px_rgba(28,25,23,0.06)]"
      >
        <polygon
          points={`${item.width / 2},2 ${item.width - 2},${item.height / 2} ${item.width / 2},${item.height - 2} 2,${item.height / 2}`}
          fill="#ffffff"
          stroke={isSelected ? '#0284c7' : isHighlighted ? '#7c3aed' : '#0ea5e9'}
          strokeWidth={isSelected ? 2.4 : 1.75}
        />
      </svg>
      <span className="relative z-10 line-clamp-2 max-w-[116px] px-1 text-center text-[11px] font-semibold leading-tight text-slate-800">
        {getFlowNodeLabel(node)}
      </span>
    </div>
  );
}
