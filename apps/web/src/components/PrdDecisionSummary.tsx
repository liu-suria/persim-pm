import type { PrdGradeResult } from '@persim/shared';

export function PrdDecisionSummary({ grade }: { grade: PrdGradeResult }) {
  if (!grade.pendingDecisions || grade.structureScore === undefined) return null;
  const pending = grade.pendingDecisions;
  return (
    <section className="border-b border-stone-200 px-4 py-3 text-xs" aria-label="PRD 结构与待决事项">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-semibold text-stone-700">
        <span>结构覆盖 {grade.structureScore}%</span>
        <span>待决业务事项 {pending.length} 项</span>
      </div>
      {pending.length > 0 && (
        <ul className="mt-2 space-y-1.5 text-amber-900">
          {pending.map((item) => (
            <li key={item.question} className="break-words">
              {item.line && <span className="mr-1 text-stone-500">第 {item.line} 行</span>}
              {item.question}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
