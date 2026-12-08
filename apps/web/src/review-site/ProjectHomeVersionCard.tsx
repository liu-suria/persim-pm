import { ArrowRight, Calendar } from 'lucide-react';
import { PriorityBadge, ReviewStatusBadge } from './badges';
import type { computeVersionStats } from './project-home-stats';
import type { MainSelection, ReviewPage, ReviewVersion, ViewMode } from './types';

type VersionStats = ReturnType<typeof computeVersionStats>;

/** The current-version card: version switcher, the version row, the status bar and chips, and its requirements. */
export function ProjectHomeVersionCard({ versions, activeVersion, versionStats, pagesByReqId, hideStatus, onSelectVersion, onNavigateMode }: {
  versions: ReviewVersion[];
  activeVersion: ReviewVersion | null;
  versionStats: VersionStats;
  pagesByReqId: Map<string, ReviewPage[]>;
  hideStatus: boolean;
  onSelectVersion: (versionId: string) => void;
  onNavigateMode: (mode: ViewMode, selection?: MainSelection) => void;
}) {
  const totalLatest = Math.max(versionStats.latestReqs.length, 1);
  return (
    <section className="overflow-hidden rounded-xl border border-[#e7e5e0] bg-white shadow-[0_1px_2px_rgba(28,25,23,0.03)]">
      {/* Header */}
      <header className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 border-b border-[#ece9e2] bg-[#f8fafc] px-5 py-3">
        <h2 className="text-[15px] font-semibold tracking-tight text-[#1e293b]">
          当前开发版本
        </h2>

        <div className="flex flex-wrap items-center gap-1.5">
          {versions.map(v => {
            const isSelected = activeVersion?.id === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onSelectVersion(v.id)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 font-mono text-xs font-medium transition ${
                  isSelected
                    ? 'border-[#1e293b] bg-[#1e293b] text-white'
                    : 'border-[#e2dfd8] bg-white text-[#44403c] hover:border-[#cbd5e1] hover:bg-[#f5f4f0] hover:text-[#1c1917]'
                }`}
              >
                <span>{v.code}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() =>
              activeVersion
                ? onNavigateMode('version', {
                    type: 'version',
                    versionId: activeVersion.id,
                  })
                : onNavigateMode('version')
            }
            className="ml-2 inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-[#475569] transition hover:text-[#0f172a]"
          >
            <span>查看全部版本 →</span>
          </button>
        </div>
      </header>

      {/* Body */}
      {activeVersion ? (
        <div className="bg-white">
          {/* Main version row */}
          <div
            onClick={() =>
              onNavigateMode('version', {
                type: 'version',
                versionId: activeVersion.id,
              })
            }
            role="button"
            tabIndex={0}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigateMode('version', {
                  type: 'version',
                  versionId: activeVersion.id,
                });
              }
            }}
            className="group grid w-full cursor-pointer grid-cols-1 items-center gap-4 border-b border-[#f0eeea] px-5 py-4 text-left transition hover:bg-[#faf9f6] lg:grid-cols-[minmax(220px,0.9fr)_auto_minmax(260px,1.1fr)_auto]"
          >
            <div className="min-w-0">
              <h3 className="truncate text-[17px] font-semibold leading-snug text-[#1c1917]">
                {activeVersion.code} · {activeVersion.title}
              </h3>
              {activeVersion.notes && (
                <p className="mt-0.5 truncate text-xs text-[#78716c]">
                  {activeVersion.notes}
                </p>
              )}
            </div>

            <div>
              {!hideStatus && (
                <ReviewStatusBadge status={activeVersion.status} kind="version" />
              )}
            </div>

            <dl className="grid grid-cols-2 gap-4">
              <div className="grid gap-1">
                <dt className="text-[11px] text-[#78716c]">计划上线</dt>
                <dd className="flex items-center gap-1.5 text-[13px] font-medium tabular-nums text-[#292524]">
                  <Calendar className="h-3.5 w-3.5 text-[#a8a29e]" />
                  <span>
                    {activeVersion.plannedDate || activeVersion.launchedDate || '待定'}
                  </span>
                </dd>
              </div>
              <div className="grid gap-1">
                <dt className="text-[11px] text-[#78716c]">需求范围</dt>
                <dd className="flex items-center gap-1 text-[13px] font-medium tabular-nums text-[#292524]">
                  {versionStats.latestReqs.length} 项需求 · {versionStats.latestPages.length} 个页面
                </dd>
              </div>
            </dl>

            <span className="inline-flex items-center gap-1 whitespace-nowrap text-[12px] font-medium text-[#475569] transition group-hover:text-[#0f172a]">
              <span>进入按版本查看</span>
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>

          {/* Segmented status progress bar + dynamic status counters (hidden for customer/guest) */}
          {!hideStatus && (
          <div className="border-b border-[#f0eeea] px-5 py-3.5">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#efede8]">
              {versionStats.barSegments.map(st => {
                const count = versionStats.statusCounts.get(st.key) ?? 0;
                if (count === 0) return null;
                const pct = (count / totalLatest) * 100;
                return (
                  <div
                    key={st.key}
                    style={{ width: `${pct}%`, backgroundColor: st.barColor }}
                    title={`${st.label}: ${count}`}
                    className="h-full opacity-90 ui-meter"
                  />
                );
              })}
            </div>

            <div
              className="mt-3 grid grid-cols-2 gap-2"
              style={{
                // v2.7.6: at least 110px per chip so labels stay readable on phones (wraps to more rows).
                gridTemplateColumns:
                  versionStats.summaryCards.length > 0
                    ? `repeat(auto-fit, minmax(110px, 1fr))`
                    : undefined,
              }}
            >
              {versionStats.summaryCards.map(card => (
                <div
                  key={card.key}
                  className="flex items-center justify-between rounded-lg border border-[#ece9e2] bg-[#faf9f6] px-3 py-2"
                >
                  <span className="truncate text-[11px] font-medium text-[#78716c]">{card.label}</span>
                  <span
                    className={`text-sm font-semibold tabular-nums ${card.count === 0 ? 'text-[#a8a29e]' : ''}`}
                    style={
                      card.count > 0
                        ? {
                            color: `light-dark(oklch(from ${card.color} min(l, .45) c h), oklch(from ${card.color} max(l, .8) c h))`,
                          }
                        : undefined
                    }
                  >
                    {card.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
          )}

          {/* Quick list of requirements bound to this active version */}
          <div className="px-5 py-3.5">
            <div className="mb-2.5 flex items-center justify-between text-xs">
              <span className="font-medium text-[#57534e]">
                本版本绑定需求（{versionStats.latestReqs.length} 项）
              </span>
            </div>

            {versionStats.latestReqs.length === 0 ? (
              <p className="py-3 text-center text-xs text-[#78716c]">
                当前版本暂未绑定需求
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {versionStats.latestReqs.map(r => {
                  const rPages = pagesByReqId.get(r.id) ?? [];
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() =>
                        onNavigateMode('requirements', {
                          type: 'requirement',
                          id: r.id,
                          tab: 'overview',
                        })
                      }
                      className="group flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#e7e5e0] bg-[#faf9f6] px-3 py-2 text-left transition hover:border-[#d6d3cd] hover:bg-white"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <PriorityBadge priority={r.priority} compact />
                        <span className="shrink-0 font-mono text-[11.5px] font-semibold text-[#92400e]">
                          {r.code}
                        </span>
                        <span className="truncate text-[12px] font-medium text-[#292524] group-hover:text-[#1c1917]">
                          {r.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[11px] tabular-nums text-[#78716c]">
                          {rPages.length} 页
                        </span>
                        {!hideStatus && (
                          <ReviewStatusBadge
                            status={r.status}
                            kind="requirement"
                            compact
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <p className="grid min-h-[72px] place-items-center p-3 text-xs text-[#78716c]">
          暂无版本
        </p>
      )}
    </section>
  );
}
