import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Circle, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ProjectCompleteness } from '@persim/shared';

type CheckKey = 'endpoints' | 'versions' | 'rules' | 'golden' | 'snapshot' | 'contracts';
/** Where each missing item is fixed; the page owns navigation. */
export type HealthFixes = Record<CheckKey, () => void>;

/**
 * "项目配置健康度": the server's completeness counts as six checks with a score. Collapsed once
 * everything is ready unless the reader opens it; incomplete checks offer a jump to their fix.
 */
export function ProjectHealthCard({ completeness, fixes }: { completeness: ProjectCompleteness; fixes: HealthFixes }) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const completenessChecks = useMemo((): Array<{ key: CheckKey; label: string; done: boolean; value: string; actionLabel: string }> => {
    const {
      endpointsConfigured,
      endpointsTotal,
      requirementsVersioned,
      requirementsTotal,
      projectRulesCount,
      goldenPagesCount,
      hasPublishedSnapshot,
      apiContractsCount,
    } = completeness;
    return [
      {
        key: 'endpoints',
        label: '产品端规格',
        done: endpointsTotal > 0 && endpointsConfigured === endpointsTotal,
        value: endpointsTotal > 0 ? `${endpointsConfigured}/${endpointsTotal} 已配置` : '尚未创建',
        actionLabel: '去配置',
      },
      {
        key: 'versions',
        label: '需求版本归属',
        done: requirementsTotal > 0 && requirementsVersioned === requirementsTotal,
        value: requirementsTotal > 0 ? `${requirementsVersioned}/${requirementsTotal} 已关联` : '暂无需求',
        actionLabel: '去管理版本',
      },
      {
        key: 'rules',
        label: '项目级 AI 规则',
        done: projectRulesCount > 0,
        value: projectRulesCount > 0 ? `${projectRulesCount} 条生效` : '未配置',
        actionLabel: '去配置',
      },
      {
        key: 'golden',
        label: '标杆基准页面',
        done: goldenPagesCount > 0,
        value: goldenPagesCount > 0 ? `${goldenPagesCount} 页` : '未指定',
        actionLabel: '去设置',
      },
      {
        key: 'snapshot',
        label: '正式评审快照',
        done: hasPublishedSnapshot,
        value: hasPublishedSnapshot ? '已发布' : '尚未发布',
        actionLabel: '去发布',
      },
      {
        key: 'contracts',
        label: '接口契约文档',
        done: apiContractsCount > 0,
        value: apiContractsCount > 0 ? `${apiContractsCount} 份` : '未导入',
        actionLabel: '去维护',
      },
    ];
  }, [completeness]);
  const completedChecksCount = completenessChecks.filter((c) => c.done).length;
  const completenessPercent = Math.round((completedChecksCount / completenessChecks.length) * 100);
  const isHealthExpanded = expanded ?? completenessPercent < 100;

  return (
      <section className="rounded-2xl border border-line bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded(!isHealthExpanded)}
          className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-canvas/60 transition cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck
              className={`w-4 h-4 shrink-0 ${
                completenessPercent === 100 ? 'text-emerald-600' : 'text-brand'
              }`}
            />
            <span className="text-xs font-bold text-stone-900">项目配置健康度</span>
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                completenessPercent === 100
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-brand-soft text-brand-ink'
              }`}
            >
              {completedChecksCount}/{completenessChecks.length} · {completenessPercent}%
            </span>
            {completenessPercent === 100 && !isHealthExpanded && (
              <span className="text-[11px] text-stone-400 hidden sm:inline">全部关键配置已就绪</span>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block w-24 h-1.5 rounded-full bg-line overflow-hidden">
              <div
                className={`ui-meter h-full rounded-full ${
                  completenessPercent === 100 ? 'bg-emerald-600' : 'bg-brand'
                }`}
                style={{ transform: `scaleX(${completenessPercent / 100})` }}
              />
            </div>
            {isHealthExpanded ? (
              <ChevronDown className="w-4 h-4 text-stone-400" />
            ) : (
              <ChevronRight className="w-4 h-4 text-stone-400" />
            )}
          </div>
        </button>
        {isHealthExpanded && (
          <div className="px-5 py-3.5 border-t border-line bg-canvas/40 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {completenessChecks.map((item) => (
              <div
                key={item.key}
                className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-xs transition ${
                  item.done
                    ? 'border-stone-200/80 bg-white/80 text-stone-600'
                    : 'border-amber-200/80 bg-amber-50/40 text-stone-900'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {item.done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium truncate">{item.label}</div>
                    <div className="text-[11px] text-stone-500 truncate">{item.value}</div>
                  </div>
                </div>
                {!item.done && (
                  <button
                    type="button"
                    onClick={fixes[item.key]}
                    className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand-ink hover:text-brand-deep cursor-pointer"
                  >
                    <span>{item.actionLabel}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
  );
}
