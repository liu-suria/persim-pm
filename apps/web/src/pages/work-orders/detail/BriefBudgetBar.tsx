import { useMemo } from 'react';
import { Gauge } from 'lucide-react';

const STRATEGIC_BUDGET = 360;
const ARCHITECTURE_BUDGET = 210;

interface BriefBudgetMetrics {
  totalChars: number;
  strategicChars: number | null;
  architectureChars: number | null;
}

function cpLength(text: string): number {
  return Array.from(text).length;
}

function extractStrategicChars(markdown: string): number | null {
  const match = markdown.match(/(?:^|\n)## Strategic Context\n([\s\S]*?)(?=\n## |\n---|\s*$)/);
  if (!match) return null;
  const body = match[1].trim();
  return body ? cpLength(body) : null;
}

function extractArchitectureChars(markdown: string): number | null {
  const withPointer = markdown.match(/架构约束：\n[\s\S]*?详情调用 get_project_architecture/);
  if (withPointer) return cpLength(withPointer[0]);
  const fallback = markdown.match(/架构约束：\n[\s\S]*?(?=\n\n|\n## |\s*$)/);
  if (fallback) return cpLength(fallback[0].trim());
  return null;
}

function computeBriefBudget(displayedText: string, briefText?: string): BriefBudgetMetrics {
  const totalChars = cpLength(displayedText);
  const strategicChars =
    extractStrategicChars(displayedText) ??
    (briefText ? extractStrategicChars(briefText) : null);
  const architectureChars =
    extractArchitectureChars(displayedText) ??
    (briefText ? extractArchitectureChars(briefText) : null);
  return { totalChars, strategicChars, architectureChars };
}

function ratioTone(used: number, budget: number): string {
  const ratio = used / budget;
  if (ratio > 1) return 'text-rose-700 bg-rose-50 border-rose-200';
  if (ratio > 0.85) return 'text-amber-800 bg-amber-50 border-amber-200';
  return 'text-emerald-700 bg-emerald-50 border-emerald-200';
}

export function BriefBudgetBar({
  displayedText,
  briefText,
}: {
  displayedText: string;
  briefText?: string;
}) {
  const metrics = useMemo(
    () => computeBriefBudget(displayedText, briefText),
    [displayedText, briefText]
  );

  if (metrics.totalChars === 0 && metrics.strategicChars === null && metrics.architectureChars === null) {
    return null;
  }

  const basis = Math.max(
    metrics.totalChars,
    (metrics.strategicChars ?? 0) + (metrics.architectureChars ?? 0),
    1
  );
  const strategicPct = metrics.strategicChars ? Math.min(100, (metrics.strategicChars / basis) * 100) : 0;
  const archPct = metrics.architectureChars ? Math.min(100 - strategicPct, (metrics.architectureChars / basis) * 100) : 0;
  const corePct = Math.max(0, 100 - strategicPct - archPct);

  return (
    <div
      className="rounded-xl border border-stone-200/90 bg-white px-3.5 py-2.5 space-y-2"
      aria-label="简报字符预算分布"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-stone-700">
          <Gauge className="w-3.5 h-3.5 text-brand shrink-0" />
          <span>Brief 字符预算分布</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
          <span className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-2 py-0.5 text-stone-700 font-medium">
            <span className="w-2 h-2 rounded-full bg-stone-400" />
            <span>总计 {metrics.totalChars} 字符</span>
          </span>
          {metrics.strategicChars !== null && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${ratioTone(metrics.strategicChars, STRATEGIC_BUDGET)}`}
            >
              <span className="w-2 h-2 rounded-full bg-brand" />
              <span>战略上下文 {metrics.strategicChars} / {STRATEGIC_BUDGET}</span>
            </span>
          )}
          {metrics.architectureChars !== null && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${ratioTone(metrics.architectureChars, ARCHITECTURE_BUDGET)}`}
            >
              <span className="w-2 h-2 rounded-full bg-indigo-500" />
              <span>架构约束 {metrics.architectureChars} / {ARCHITECTURE_BUDGET}</span>
            </span>
          )}
        </div>
      </div>

      <div className="h-1.5 w-full rounded-full bg-stone-100 overflow-hidden flex">
        {strategicPct > 0 && (
          <div
            className="h-full bg-brand transition-all"
            style={{ width: `${strategicPct}%` }}
            title={`战略上下文 ${metrics.strategicChars} / ${STRATEGIC_BUDGET}`}
          />
        )}
        {archPct > 0 && (
          <div
            className="h-full bg-indigo-500 transition-all"
            style={{ width: `${archPct}%` }}
            title={`架构约束 ${metrics.architectureChars} / ${ARCHITECTURE_BUDGET}`}
          />
        )}
        {corePct > 0 && (
          <div
            className="h-full bg-stone-300 transition-all"
            style={{ width: `${corePct}%` }}
            title="核心指令与范围"
          />
        )}
      </div>
    </div>
  );
}
