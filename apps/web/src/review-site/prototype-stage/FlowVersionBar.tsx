import { History } from 'lucide-react';
import { useMemo } from 'react';
import type { ReviewRequirementFlow } from '../types';

export function FlowVersionBar({
  activeFlow,
  allProjectFlows,
  flows,
  assetMapMode,
  onSelectVersion,
}: {
  activeFlow: ReviewRequirementFlow;
  allProjectFlows?: ReviewRequirementFlow[];
  flows: ReviewRequirementFlow[];
  assetMapMode: boolean;
  onSelectVersion: (target: ReviewRequirementFlow) => void;
}) {
  const flowVersionChain = useMemo(() => {
    if (!activeFlow.projectFlowId) return [];
    const pool = allProjectFlows && allProjectFlows.length > 0 ? allProjectFlows : flows;
    return pool
      .filter(f => f.projectFlowId === activeFlow.projectFlowId)
      .sort((a, b) => (a.flowVersionNum ?? 1) - (b.flowVersionNum ?? 1) || a.createdAt.localeCompare(b.createdAt));
  }, [activeFlow, allProjectFlows, flows]);

  const roleCounts = useMemo(() => {
    let added = 0;
    let modified = 0;
    let reused = 0;
    for (const n of activeFlow.nodes) {
      if (n.nodeRole === 'new') added++;
      else if (n.nodeRole === 'modified') modified++;
      else reused++;
      for (const b of n.branches) {
        if (b.targetFlowId) continue;
        if (b.nodeRole === 'new') added++;
        else if (b.nodeRole === 'modified') modified++;
        else reused++;
      }
    }
    return { added, modified, reused };
  }, [activeFlow]);

  if (flowVersionChain.length <= 1 && !activeFlow.flowVersionCode) return null;

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/90 bg-white/90 px-4 py-1.5 text-[11px] backdrop-blur-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-slate-800">
          <History className="h-3.5 w-3.5 text-amber-600" />
          {activeFlow.flowVersionCode || activeFlow.projectFlowCode}
        </span>
        <span className="truncate font-semibold text-slate-700">
          {activeFlow.projectFlowTitle || activeFlow.title}
        </span>
        {flowVersionChain.length > 1 && (
          <div className="ml-1 inline-flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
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
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold transition ${
                    isCur
                      ? 'bg-slate-800 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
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
        )}
      </div>
      {!assetMapMode && (
        <div className="flex shrink-0 items-center gap-2 text-[10.5px] font-medium">
          {roleCounts.added > 0 && (
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">+{roleCounts.added} 新增</span>
          )}
          {roleCounts.modified > 0 && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">{roleCounts.modified} 改动</span>
          )}
          {roleCounts.reused > 0 && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">{roleCounts.reused} 沿用</span>
          )}
        </div>
      )}
    </div>
  );
}
