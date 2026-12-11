import { useState } from 'react';
import { AlertOctagon, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import type { ArchitectureFinding, ArchitectureFindingCode } from '@persim/shared';

const FINDING_CODE_LABELS: Record<ArchitectureFindingCode, string> = {
  deprecated_id_prefix: '废弃编码前缀',
  undocumented_state: '未声明状态',
  illegal_state_transition: '非法状态流转',
  adr_contradiction: '违背已生效 ADR',
  superseded_adr_adopted: '引用已替代 ADR',
  actor_forbidden_action: '角色越权操作',
  actor_scope_exceeded: '角色数据范围超限',
  strategy_gap: '战略对齐缺口',
};

interface ArchitectureFindingsAlertProps {
  findings: ArchitectureFinding[];
  title?: string;
  compact?: boolean;
}

export function ArchitectureFindingsAlert({
  findings,
  title = '架构合规预检发现',
  compact = false,
}: ArchitectureFindingsAlertProps) {
  const [expanded, setExpanded] = useState(true);
  if (!findings || findings.length === 0) return null;

  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const hasErrors = errors.length > 0;

  return (
    <div
      role="alert"
      className={`rounded-xl border px-3 py-2.5 text-xs space-y-2 ${
        hasErrors
          ? 'border-rose-200 bg-rose-50/70 text-rose-900'
          : 'border-amber-200 bg-amber-50/70 text-amber-900'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 font-semibold text-left cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          {hasErrors ? (
            <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-rose-600" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          )}
          <span>{title}</span>
        </button>
        <div className="flex items-center gap-1.5 text-[11px]">
          {errors.length > 0 && (
            <span className="rounded-full bg-rose-100 border border-rose-200 px-2 py-0.5 font-semibold text-rose-700 tabular-nums">
              阻断 {errors.length}
            </span>
          )}
          {warnings.length > 0 && (
            <span className="rounded-full bg-amber-100 border border-amber-200 px-2 py-0.5 font-semibold text-amber-700 tabular-nums">
              提醒 {warnings.length}
            </span>
          )}
        </div>
      </div>

      {expanded && (
        <ul className={`space-y-1.5 ${compact ? 'max-h-60 overflow-y-auto pr-0.5' : ''}`}>
          {[...errors, ...warnings].map((f, idx) => {
            const isErr = f.severity === 'error';
            const codeLabel = FINDING_CODE_LABELS[f.code] ?? f.code;
            return (
              <li
                key={`${f.code}:${f.sourceKind}:${f.sourceId}:${idx}`}
                className={`rounded-lg border px-2.5 py-2 space-y-1 bg-white/90 ${
                  isErr ? 'border-rose-200/90' : 'border-amber-200/90'
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      isErr ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {isErr ? '阻断' : '提醒'}
                  </span>
                  <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                    {codeLabel}
                  </span>
                  <span className="font-semibold text-stone-900 truncate">
                    {f.sourceTitle || f.sourceId}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-stone-600">
                  <div>
                    <span className="text-stone-400">现状：</span>
                    <span className={isErr ? 'text-rose-700 font-medium' : 'text-amber-800 font-medium'}>
                      {f.observed}
                    </span>
                  </div>
                  <div>
                    <span className="text-stone-400">期望：</span>
                    <span className="text-stone-800">{f.expected}</span>
                  </div>
                </div>
                {f.remediation && (
                  <div className="text-[11px] text-stone-600 pt-0.5 border-t border-stone-100">
                    <span className="font-medium text-stone-500">修复建议：</span>
                    {f.remediation}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
