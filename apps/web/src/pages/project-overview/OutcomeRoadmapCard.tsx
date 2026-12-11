import { useMemo, type ReactNode } from 'react';
import { CalendarRange, Clock3, RefreshCw, Target } from 'lucide-react';
import type { StrategyDeliveryRequirementItem } from '@persim/shared';
import { useStrategyDelivery } from './useStrategyDelivery';

interface OutcomeRoadmapCardProps {
  projectId: string;
  onOpenRequirement: (requirementId?: string) => void;
  headerSwitch?: ReactNode;
}

type HorizonKey = 'now' | 'next' | 'later';

interface RoadmapEntry {
  req: StrategyDeliveryRequirementItem;
  kpiName: string | null;
  horizon: HorizonKey;
}

const NOW_STATUSES = new Set([
  'in_progress',
  'active',
  'review',
  'in_review',
  'reviewing',
  'developing',
  'testing',
  'qa',
  'doing',
  'wip',
  'rework',
  'pending_review',
]);

const NEXT_STATUSES = new Set([
  'confirmed',
  'ready',
  'planned',
  'approved',
  'scheduled',
  'todo',
  'open',
]);

const LAUNCHED_VERSION_STATUSES = new Set(['launched', 'released', 'published', 'done']);
const ACTIVE_VERSION_STATUSES = new Set([
  'active',
  'draft',
  'in_progress',
  'developing',
  'testing',
  'planning',
  'planned',
]);

function classifyHorizon(req: StrategyDeliveryRequirementItem): HorizonKey {
  const status = (req.status || '').trim().toLowerCase();
  const hasActiveVersion = req.versions.some((v) =>
    ACTIVE_VERSION_STATUSES.has((v.versionStatus || '').trim().toLowerCase())
  );
  const allLaunched =
    req.versions.length > 0 &&
    req.versions.every((v) => LAUNCHED_VERSION_STATUSES.has((v.versionStatus || '').trim().toLowerCase()));

  if (NOW_STATUSES.has(status) || hasActiveVersion) {
    return 'now';
  }
  if (NEXT_STATUSES.has(status) && !allLaunched) {
    return 'next';
  }
  return 'later';
}

const COLUMNS: Array<{
  key: HorizonKey;
  title: string;
  subtitle: string;
  dotCls: string;
  badgeCls: string;
  borderCls: string;
}> = [
  {
    key: 'now',
    title: 'Now（当前进行中）',
    subtitle: '活跃 / 评审中或已绑定当前版本',
    dotCls: 'bg-brand',
    badgeCls: 'bg-brand-soft text-brand-ink border-brand-border',
    borderCls: 'border-brand-border/70 bg-brand-soft/20',
  },
  {
    key: 'next',
    title: 'Next（下一阶段待推进）',
    subtitle: '已确认 / 就绪 / 待排期上线',
    dotCls: 'bg-sky-500',
    badgeCls: 'bg-sky-50 text-sky-700 border-sky-200',
    borderCls: 'border-sky-200/80 bg-sky-50/20',
  },
  {
    key: 'later',
    title: 'Later（远期探索 / 草稿）',
    subtitle: '草稿 / 需求池 / 未排期构想',
    dotCls: 'bg-stone-400',
    badgeCls: 'bg-stone-100 text-stone-600 border-stone-200',
    borderCls: 'border-line bg-canvas/50',
  },
];

export function OutcomeRoadmapCard({
  projectId,
  onOpenRequirement,
  headerSwitch,
}: OutcomeRoadmapCardProps) {
  const { data, loading, reload: load } = useStrategyDelivery(projectId);

  const buckets = useMemo(() => {
    const map: Record<HorizonKey, RoadmapEntry[]> = { now: [], next: [], later: [] };
    if (!data) return map;
    const seen = new Set<string>();
    for (const group of data.groups) {
      const kpiLabel = group.kpiId ? group.kpiName : null;
      for (const req of group.requirements) {
        if (seen.has(req.requirementId)) continue;
        seen.add(req.requirementId);
        const horizon = classifyHorizon(req);
        map[horizon].push({ req, kpiName: kpiLabel, horizon });
      }
    }
    return map;
  }, [data]);

  if (loading && !data) {
    return (
      <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
        <div className="h-5 w-52 rounded bg-canvas animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="h-36 rounded-xl bg-canvas animate-pulse" />
          <div className="h-36 rounded-xl bg-canvas animate-pulse" />
          <div className="h-36 rounded-xl bg-canvas animate-pulse" />
        </div>
      </section>
    );
  }

  if (!data) return null;

  return (
    <section className="rounded-2xl border border-line bg-white overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarRange className="w-4 h-4 text-brand shrink-0" />
          <h2 className="text-sm font-bold text-stone-900">Outcome 路线图（Now · Next · Later）</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {headerSwitch}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas/70 hover:bg-canvas px-2 py-1 text-[11px] font-medium text-stone-600 transition cursor-pointer disabled:opacity-50"
            title="刷新路线图数据"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        {COLUMNS.map((col) => {
          const items = buckets[col.key];
          const totalDays = items.reduce((sum, item) => sum + (item.req.appetiteDays ?? 0), 0);

          return (
            <div
              key={col.key}
              className={`rounded-xl border p-3 flex flex-col gap-2.5 min-w-0 ${col.borderCls}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotCls}`} />
                    <h3 className="text-xs font-bold text-stone-900 truncate">{col.title}</h3>
                  </div>
                  <p className="text-[10.5px] text-stone-500 mt-0.5">{col.subtitle}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.2 text-[10.5px] font-semibold tabular-nums ${col.badgeCls}`}
                >
                  {items.length} 项
                </span>
              </div>

              <div className="flex items-center justify-between text-[11px] text-stone-500 bg-white/80 rounded-lg border border-line/70 px-2.5 py-1 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Clock3 className="w-3 h-3 text-stone-400" />
                  <span>合计胃口</span>
                </span>
                <span className="font-semibold text-stone-800">{totalDays} 人天</span>
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
                {items.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-line bg-white/60 py-6 text-center text-[11px] text-stone-400">
                    暂无需求
                  </div>
                ) : (
                  items.map(({ req, kpiName }) => (
                    <button
                      key={req.requirementId}
                      type="button"
                      onClick={() => onOpenRequirement(req.requirementId)}
                      className="w-full text-left rounded-lg border border-line/90 bg-white hover:border-brand/60 hover:shadow-2xs px-2.5 py-2 transition cursor-pointer space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="text-xs font-semibold text-stone-900 line-clamp-2 leading-snug">
                          <span className="font-mono text-brand-ink mr-1">{req.code}</span>
                          {req.title}
                        </div>
                        <span className="shrink-0 rounded bg-stone-100 px-1.5 py-0.2 text-[10px] font-mono uppercase text-stone-600">
                          {req.priority}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-stone-500 tabular-nums">
                        <span className="rounded bg-canvas border border-line/80 px-1.5 py-0.2">
                          {req.appetiteDays !== null ? `${req.appetiteDays} 人天` : '未估胃口'}
                        </span>
                        {kpiName && (
                          <span
                            className="inline-flex items-center gap-0.5 rounded-full bg-brand-soft/70 text-brand-ink px-1.5 py-0.2 max-w-[140px] truncate"
                            title={kpiName}
                          >
                            <Target className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">{kpiName}</span>
                          </span>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
