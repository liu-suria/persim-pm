import { History } from 'lucide-react';
import { useMemo } from 'react';
import type { ReviewRequirementFlow } from '../types';

export function FlowVersionBar({
  activeFlow,
  allProjectFlows,
  flows,
  onSelectVersion,
}: {
  activeFlow: ReviewRequirementFlow;
  allProjectFlows?: ReviewRequirementFlow[];
  flows: ReviewRequirementFlow[];
  assetMapMode?: boolean;
  onSelectVersion: (target: ReviewRequirementFlow) => void;
}) {
  const flowVersionChain = useMemo(() => {
    if (!activeFlow.projectFlowId) return [];
    const pool = allProjectFlows && allProjectFlows.length > 0 ? allProjectFlows : flows;
    return pool
      .filter(f => f.projectFlowId === activeFlow.projectFlowId)
      .sort((a, b) => (a.flowVersionNum ?? 1) - (b.flowVersionNum ?? 1) || a.createdAt.localeCompare(b.createdAt));
  }, [activeFlow, allProjectFlows, flows]);

  if (flowVersionChain.length <= 1) return null;

  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-slate-200/80 bg-[#f8fafc] px-4 py-1 text-[11px]">
      <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold text-slate-500">
        <History className="h-3 w-3 text-amber-600" />
        流程版本
      </span>
      <div className="inline-flex flex-wrap items-center gap-1">
        {flowVersionChain.map((vf, idx) => {
          const isCur = vf.id === activeFlow.id;
          const isLatest = idx === flowVersionChain.length - 1;
          return (
            <button
              key={vf.id}
              type="button"
              onClick={() => {
                if (!isCur) onSelectVersion(vf);
              }}
              title={`${vf.flowVersionCode || `v${vf.flowVersionNum ?? idx + 1}`} · ${vf.requirementCode} ${vf.requirementTitle}`}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold transition ${
                isCur
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200/90 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span>v{vf.flowVersionNum ?? idx + 1}</span>
              <span className={`font-sans text-[10px] font-normal ${isCur ? 'text-slate-300' : 'text-slate-400'}`}>
                {vf.requirementCode}
              </span>
              {isLatest && (
                <span
                  className={`rounded px-1 font-sans text-[9px] ${
                    isCur ? 'bg-amber-400/20 text-amber-300' : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  最新
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
