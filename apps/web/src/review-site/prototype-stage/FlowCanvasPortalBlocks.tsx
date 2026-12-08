import { ArrowUpRight } from 'lucide-react';
import type { RequirementFlowView } from '@persim/shared';
import type { computePortalLayout } from './flow-portal-layout';

type PortalBlock = ReturnType<typeof computePortalLayout>['blocks'][number];

/** Standalone cross-flow jump blocks, connected to their screens by the dashed indigo lines. */
export function FlowCanvasPortalBlocks({ blocks, onJumpToFlow }: {
  blocks: PortalBlock[];
  onJumpToFlow: (targetFlow: RequirementFlowView) => void;
}) {
  return (
    <>
      {blocks.map(pb => {
        const target = pb.jump.targetFlow;
        const pageCount = target.nodes.filter(n => Boolean(n.pageId)).length;
        return (
          <button
            key={pb.key}
            type="button"
            data-canvas-interactive
            onClick={e => {
              e.stopPropagation();
              onJumpToFlow(target);
            }}
            onMouseDown={e => e.stopPropagation()}
            style={{
              left: pb.x,
              top: pb.y,
              width: pb.width,
              height: pb.height,
            }}
            title={`点击跳转到流程：${target.projectFlowCode ?? ''} ${target.title}`}
            className="group absolute z-20 flex flex-col justify-between rounded-2xl border-2 border-dashed border-indigo-300 bg-white/95 px-3.5 py-2.5 text-left shadow-[0_6px_18px_rgba(79,70,229,0.08)] transition hover:-translate-y-0.5 hover:border-solid hover:border-indigo-500 hover:bg-indigo-50/40 hover:shadow-[0_10px_24px_rgba(79,70,229,0.16)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200/80">
                <span>跳转流程</span>
                {target.projectFlowCode && <span>· {target.projectFlowCode}</span>}
              </span>
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100/80 text-indigo-600 transition group-hover:bg-indigo-600 group-hover:text-white">
                <ArrowUpRight className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="truncate text-[12.5px] font-bold text-slate-900 group-hover:text-indigo-700">
              {target.title}
            </div>
            <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
              <span className="truncate">
                {pb.sourceLabel ? `${pb.sourceLabel} → ` : ''}
                {pb.jump.triggerLabel || '点击进入下游流程'}
              </span>
              {pageCount > 0 && <span className="shrink-0 font-medium text-slate-400">{pageCount} 屏</span>}
            </div>
          </button>
        );
      })}
    </>
  );
}
