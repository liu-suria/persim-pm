import { useCallback, useEffect, useState } from 'react';
import { Activity, Database, Gavel, Landmark, Radar, Shield } from 'lucide-react';
import type { ArchitectureSummaryResponse, EndpointItem } from '@persim/shared';
import { api, architectureApi, phaseDApi } from '../../../lib/api';
import { useConfigAccess } from '../../../components/workbench-access';
import { ArchitectureEntitiesPanel } from './ArchitectureEntitiesPanel';
import { ArchitectureAdrsPanel } from './ArchitectureAdrsPanel';
import { ArchitectureCapabilitiesPanel } from './ArchitectureCapabilitiesPanel';
import { ArchitectureImpactPanel } from './ArchitectureImpactPanel';
import { ArchitectureTrackingPanel } from './ArchitectureTrackingPanel';

type ArchitectureSubTab = 'entities' | 'adrs' | 'capabilities' | 'impact' | 'tracking';

interface ArchitectureGovernanceSectionProps {
  projectId: string;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function ArchitectureGovernanceSection({
  projectId,
  onNotify,
}: ArchitectureGovernanceSectionProps) {
  const { config: canEdit } = useConfigAccess();
  const [subTab, setSubTab] = useState<ArchitectureSubTab>('entities');
  const [summary, setSummary] = useState<ArchitectureSummaryResponse | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointItem[]>([]);
  const [trackingCount, setTrackingCount] = useState<number | undefined>(undefined);

  const loadMeta = useCallback(async () => {
    try {
      const [sum, eps, trackingRes] = await Promise.all([
        architectureApi.getArchitecture(projectId),
        api.listEndpoints(projectId),
        phaseDApi.listTrackingEvents(projectId).catch(() => null),
      ]);
      setSummary(sum);
      setEndpoints(eps);
      if (trackingRes) setTrackingCount(trackingRes.events.length);
    } catch {
      // Panels will surface their own errors if needed
    }
  }, [projectId]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const entityKeys = (summary?.entities ?? []).map((e) => e.entityKey);

  const subTabs: Array<{
    id: ArchitectureSubTab;
    label: string;
    icon: typeof Database;
    count?: number;
  }> = [
    { id: 'entities', label: '核心实体与状态机', icon: Database, count: summary?.entities.length },
    { id: 'adrs', label: '架构拍板（ADR）', icon: Gavel, count: summary?.adrs.length },
    { id: 'capabilities', label: '角色 × 能力矩阵', icon: Shield, count: summary?.capabilities.length },
    { id: 'impact', label: '影响面反查 & 合规预检', icon: Radar },
    { id: 'tracking', label: '数据埋点方案', icon: Activity, count: trackingCount },
  ];

  return (
    <section className="rounded-2xl border border-line bg-white p-4 shadow-2xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 pb-3">
        <div className="flex items-center gap-2">
          <Landmark className="h-4 w-4 text-brand" />
          <h2 className="text-sm font-bold text-stone-900">项目架构与治理（TOGAF-Lite）</h2>
          {summary && summary.deliveryGapCount > 0 && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 tabular-nums">
              P0 战略缺口 {summary.deliveryGapCount}
            </span>
          )}
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-line bg-canvas/70 p-1 gap-1 text-xs">
          {subTabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-stone-900 text-white shadow-2xs'
                    : 'text-stone-600 hover:bg-white hover:text-stone-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-white text-stone-500 border border-line'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'entities' && (
        <ArchitectureEntitiesPanel
          projectId={projectId}
          endpoints={endpoints}
          canEdit={canEdit}
          onNotify={onNotify}
          onChanged={() => void loadMeta()}
        />
      )}
      {subTab === 'adrs' && (
        <ArchitectureAdrsPanel
          projectId={projectId}
          endpoints={endpoints}
          entityKeys={entityKeys}
          canEdit={canEdit}
          onNotify={onNotify}
          onChanged={() => void loadMeta()}
        />
      )}
      {subTab === 'capabilities' && (
        <ArchitectureCapabilitiesPanel
          projectId={projectId}
          endpoints={endpoints}
          canEdit={canEdit}
          onNotify={onNotify}
          onChanged={() => void loadMeta()}
        />
      )}
      {subTab === 'impact' && (
        <ArchitectureImpactPanel
          projectId={projectId}
          summary={summary}
          endpoints={endpoints}
          onNotify={onNotify}
        />
      )}
      {subTab === 'tracking' && (
        <ArchitectureTrackingPanel
          projectId={projectId}
          endpoints={endpoints}
          canEdit={canEdit}
          onNotify={onNotify}
          onChanged={() => void loadMeta()}
        />
      )}
    </section>
  );
}
