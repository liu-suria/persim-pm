import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  Layers,
  RefreshCw,
  Target,
} from 'lucide-react';
import type {
  StrategyDeliveryKpiGroup,
  StrategyDeliveryResponse,
  StrategyDeliveryRetroStatus,
} from '@persim/shared';
import { architectureApi } from '../../lib/api';

interface StrategyDeliveryCardProps {
  projectId: string;
  onOpenRequirement: (requirementId?: string) => void;
}

const KPI_STATUS_META: Record<string, { label: string; cls: string }> = {
  on_track: { label: '推进中', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  at_risk: { label: '有风险', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  achieved: { label: '已达成', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  paused: { label: '已暂停', cls: 'bg-stone-100 text-stone-500 border-stone-200' },
  unassigned: { label: '未关联', cls: 'bg-stone-100 text-stone-600 border-stone-200' },
};

const RETRO_STATUS_META: Record<StrategyDeliveryRetroStatus, { label: string; cls: string }> = {
  no_version: { label: '无版本', cls: 'bg-stone-100 text-stone-500 border-stone-200' },
  no_retrospective: { label: '待复盘', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  kpi_unreported: { label: '已复盘(未填KPI)', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  kpi_met: { label: 'KPI 已达标', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  kpi_missed: { label: 'KPI 未达标', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
};

function groupKeyOf(group: StrategyDeliveryKpiGroup): string {
  return group.kpiId ?? '__unassigned__';
}

export function StrategyDeliveryCard({ projectId, onOpenRequirement }: StrategyDeliveryCardProps) {
  const [data, setData] = useState<StrategyDeliveryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await architectureApi.getStrategyDelivery(projectId);
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setExpandedKeys({});
    void load();
  }, [load]);

  const pendingRetroVersionCount = useMemo(() => {
    if (!data) return 0;
    const ids = new Set<string>();
    for (const g of data.groups) {
      for (const req of g.requirements) {
        for (const v of req.versions) {
          if (v.retroStatus === 'no_retrospective') {
            ids.add(v.versionId);
          }
        }
      }
    }
    return ids.size;
  }, [data]);

  const toggleGroup = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (loading && !data) {
    return (
      <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
        <div className="h-4 w-48 rounded bg-canvas animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="h-14 rounded-xl bg-canvas animate-pulse" />
          <div className="h-14 rounded-xl bg-canvas animate-pulse" />
          <div className="h-14 rounded-xl bg-canvas animate-pulse" />
          <div className="h-14 rounded-xl bg-canvas animate-pulse" />
        </div>
      </section>
    );
  }

  if (!data) return null;

  const { totals, groups, unallocatedContracts } = data;
  const linkedRequirementCount = Math.max(0, totals.requirementCount - totals.unassignedRequirementCount);

  return (
    <section className="rounded-2xl border border-line bg-white overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 text-left cursor-pointer"
        >
          {collapsed ? (
            <ChevronRight className="w-4 h-4 text-stone-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-stone-400" />
          )}
          <GitBranch className="w-4 h-4 text-brand" />
          <h2 className="text-sm font-bold text-stone-900">战略 → 需求 → 交付穿透</h2>
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas/70 hover:bg-canvas px-2 py-1 text-[11px] font-medium text-stone-600 transition cursor-pointer disabled:opacity-50"
            title="刷新穿透数据"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="text-xs font-medium text-brand-ink hover:underline cursor-pointer"
          >
            {collapsed ? '展开穿透视图' : '收起'}
          </button>
        </div>
      </div>

      {/* Top Summary Strip */}
      <div className="px-4 py-3 bg-canvas/60 grid grid-cols-2 sm:grid-cols-4 gap-2.5 border-b border-stone-100">
        <div className="rounded-xl border border-line/80 bg-white px-3 py-2">
          <div className="text-[11px] text-stone-500">KPI 总数</div>
          <div className="text-base font-bold text-stone-900 tabular-nums mt-0.5">
            {totals.kpiCount}
            <span className="text-[11px] font-normal text-stone-400 ml-1">项</span>
          </div>
        </div>

        <div className="rounded-xl border border-line/80 bg-white px-3 py-2">
          <div className="text-[11px] text-stone-500">关联需求数</div>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-base font-bold text-stone-900 tabular-nums">{linkedRequirementCount}</span>
            <span className="text-[11px] text-stone-400 tabular-nums">/ {totals.requirementCount}</span>
            {totals.unassignedRequirementCount > 0 && (
              <span className="text-[10px] font-medium text-amber-700 bg-amber-50 rounded px-1 py-0.2">
                {totals.unassignedRequirementCount} 未关联
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-line/80 bg-white px-3 py-2">
          <div className="text-[11px] text-stone-500">累计投入胃口</div>
          <div className="flex flex-wrap items-baseline gap-1.5 mt-0.5">
            <span className="text-base font-bold text-stone-900 tabular-nums">
              {totals.totalAppetiteDays}
              <span className="text-[11px] font-normal text-stone-400 ml-1">人天</span>
            </span>
            {totals.missingAppetiteCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-700 bg-amber-50 rounded px-1 py-0.2">
                <AlertCircle className="w-2.5 h-2.5" />
                缺 {totals.missingAppetiteCount} 项
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-line/80 bg-white px-3 py-2">
          <div className="text-[11px] text-stone-500">待补复盘版本</div>
          <div
            className={`text-base font-bold tabular-nums mt-0.5 ${
              pendingRetroVersionCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {pendingRetroVersionCount}
            <span className="text-[11px] font-normal text-stone-400 ml-1">版</span>
          </div>
        </div>
      </div>

      {!collapsed && (
        <div className="p-4 space-y-2.5">
          {groups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-canvas/50 py-6 text-center text-xs text-stone-400">
              尚未配置北极星 KPI 或需求，补充后将自动呈现战略到交付的穿透链路。
            </div>
          ) : (
            groups.map((group) => {
              const gKey = groupKeyOf(group);
              const isExpanded = Boolean(expandedKeys[gKey]);
              const isUnassigned = group.kpiId === null;
              const statusBadge = isUnassigned
                ? KPI_STATUS_META.unassigned
                : KPI_STATUS_META[group.status] ?? KPI_STATUS_META.on_track;

              const ownedTotal = group.requirements.reduce((sum, r) => sum + r.ownedPages.length, 0);
              const refTotal = group.requirements.reduce((sum, r) => sum + r.referencedPages.length, 0);
              const contractTotal = group.requirements.reduce((sum, r) => sum + r.contracts.length, 0);

              return (
                <div
                  key={gKey}
                  className="rounded-xl border border-line/90 bg-canvas/40 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => toggleGroup(gKey)}
                    className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-canvas/80 transition text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                      )}
                      <Target
                        className={`w-3.5 h-3.5 shrink-0 ${isUnassigned ? 'text-stone-400' : 'text-brand'}`}
                      />
                      <span className="text-xs font-semibold text-stone-900 truncate">
                        {isUnassigned ? '未关联 KPI 需求' : group.kpiName}
                      </span>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.2 text-[10px] font-medium ${statusBadge.cls}`}
                      >
                        {statusBadge.label}
                      </span>
                      {!isUnassigned && (group.currentValue || group.targetValue) && (
                        <span className="hidden sm:inline text-[11px] font-mono text-stone-500 truncate">
                          {group.currentValue || '—'} → {group.targetValue || '—'}
                          {group.metricUnit ? ` ${group.metricUnit}` : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-600 shrink-0 tabular-nums">
                      <span className="rounded bg-white border border-line px-1.5 py-0.5">
                        {group.requirementCount} 需求
                      </span>
                      <span className="rounded bg-white border border-line px-1.5 py-0.5">
                        {group.totalAppetiteDays} 人天
                        {group.missingAppetiteCount > 0 && (
                          <span className="text-amber-700 ml-1">({group.missingAppetiteCount}缺)</span>
                        )}
                      </span>
                      <span className="hidden md:inline text-stone-400">
                        归属 {ownedTotal} 页 · 引用 {refTotal} 页 · 契约 {contractTotal}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="border-t border-line/70 bg-white divide-y divide-stone-100">
                      {group.requirements.length === 0 ? (
                        <div className="px-4 py-3 text-[11px] text-stone-400">
                          该 KPI 暂未关联任何需求。
                        </div>
                      ) : (
                        group.requirements.map((req) => (
                          <div
                            key={req.requirementId}
                            className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-canvas/50 transition"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => onOpenRequirement(req.requirementId)}
                                  className="text-left text-xs font-semibold text-stone-900 hover:text-brand-ink transition cursor-pointer truncate max-w-full"
                                >
                                  <span className="font-mono text-brand-ink mr-1.5">{req.code}</span>
                                  {req.title}
                                </button>
                                <span className="rounded bg-stone-100 px-1.5 py-0.2 text-[10px] font-mono uppercase text-stone-600">
                                  {req.priority}
                                </span>
                                <span className="rounded bg-canvas border border-line px-1.5 py-0.2 text-[10px] text-stone-600">
                                  {req.appetiteDays !== null ? `${req.appetiteDays} 人天` : '缺胃口'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Layers className="w-3 h-3 text-stone-400" />
                                  归属 {req.ownedPages.length} 页 · 引用 {req.referencedPages.length} 页
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <FileCode2 className="w-3 h-3 text-stone-400" />
                                  契约 {req.contracts.length}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {req.versions.length === 0 ? (
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${RETRO_STATUS_META.no_version.cls}`}
                                >
                                  {RETRO_STATUS_META.no_version.label}
                                </span>
                              ) : (
                                req.versions.map((ver) => {
                                  const meta = RETRO_STATUS_META[ver.retroStatus] ?? RETRO_STATUS_META.no_version;
                                  return (
                                    <span
                                      key={ver.versionId}
                                      title={`${ver.versionCode} ${ver.versionTitle}${ver.kpiReportedValue ? ` · 实测 ${ver.kpiReportedValue}` : ''}`}
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${meta.cls}`}
                                    >
                                      <span className="font-mono">{ver.versionCode}</span>
                                      <span>·</span>
                                      <span>{meta.label}</span>
                                    </span>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {unallocatedContracts.length > 0 && (
            <div className="rounded-xl border border-line/70 bg-canvas/50 px-3 py-2 text-[11px] text-stone-500 flex flex-wrap items-center justify-between gap-2">
              <span>未归属到具体需求的 API 契约：{unallocatedContracts.length} 份</span>
              <span className="truncate max-w-md text-stone-400">
                {unallocatedContracts.slice(0, 4).map((c) => `${c.title}(${c.version})`).join('、')}
                {unallocatedContracts.length > 4 ? '…' : ''}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
