import { BookOpen, ExternalLink, FileText, Layers } from 'lucide-react';
import type { PageItem, RequirementItem, WorkOrderScopeRecord } from '@persim/shared';
import type { WorkOrderItem } from '../../lib/api';

interface Props {
  order: WorkOrderItem;
  scope: WorkOrderScopeRecord;
  confirmed?: boolean;
  linkedRequirement: RequirementItem | null;
  requirements: RequirementItem[];
  pages: PageItem[];
  onOpenRequirement?: (id: string) => void;
  pageUrl: (page: PageItem) => string;
}

export function WorkOrderAcceptanceScope({
  order, scope, confirmed, linkedRequirement, requirements, pages, onOpenRequirement, pageUrl,
}: Props) {
  const referenceRequirements: RequirementItem[] = (order.linkedRequirementIds ?? [])
    .filter((id) => id !== order.requirementId)
    .map((id) => requirements.find((r) => r.id === id))
    .filter((r): r is RequirementItem => Boolean(r));

  const referencePages: PageItem[] = (order.linkedPageIds ?? [])
    .map((id) => pages.find((p) => p.id === id))
    .filter((p): p is PageItem => Boolean(p));

  const hasStructuredScope = Boolean(
    scope.understanding ||
      scope.inScope ||
      scope.outOfScope ||
      (scope.deliverables && scope.deliverables.length > 0) ||
      (scope.acceptance && scope.acceptance.length > 0) ||
      (scope.openQuestions && scope.openQuestions.length > 0)
  );

  const full = order.goal || order.brief || order.description || '暂无目标描述';
  const cut = full.search(/\n\s*\n【(?:Agent 执行纪律|已上传参考资料|本次重点要求)/);
  const own = cut > 0 ? full.slice(0, cut).trim() : full;
  const extra = cut > 0 ? full.slice(cut).trim() : '';

  return <>
    <div className="flex items-center justify-between gap-2">
      <h3 id="work-order-acceptance-scope" className="text-xs font-bold text-stone-900">验收对照 · 需求目标与范围</h3>
      {/* 已定界 only once the scope is confirmed; written-but-unconfirmed scope is 待确认. */}
      <span
        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
          confirmed
            ? 'bg-emerald-50 text-emerald-700'
            : hasStructuredScope
              ? 'bg-amber-50 text-amber-700'
              : 'bg-stone-100 text-stone-500'
        }`}
      >
        {confirmed ? '已定界' : hasStructuredScope ? '待确认' : '待梳理'}
      </span>
    </div>

    {linkedRequirement && (
      <button
        type="button"
        onClick={() => onOpenRequirement?.(linkedRequirement.id)}
        className="w-full text-left inline-flex items-center gap-1.5 rounded-lg border border-brand-border bg-brand-soft/70 px-2.5 py-1.5 text-xs text-brand-ink font-semibold hover:bg-brand-soft-hover transition"
      >
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">
          {linkedRequirement.code} · {linkedRequirement.title}
        </span>
      </button>
    )}

    <div className="space-y-1.5">
      <p className="text-xs text-stone-700 leading-relaxed whitespace-pre-wrap rounded-xl bg-canvas/70 border border-stone-100 p-3">
        {own}
      </p>
      {extra && (
        <details className="group rounded-xl border border-stone-100 bg-white px-3 py-1.5 text-[11px] text-stone-500">
          <summary className="cursor-pointer select-none font-medium text-stone-500 hover:text-stone-700">
            给 Agent 的执行要求（系统自动附带）
          </summary>
          <p className="mt-2 whitespace-pre-wrap leading-relaxed">{extra}</p>
        </details>
      )}
    </div>

    {hasStructuredScope && (
      <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/40 p-3 space-y-1.5 text-[11.5px]">
        {scope.understanding && (
          <div>
            <span className="font-semibold text-stone-700">核心理解：</span>
            <span className="text-stone-700">{scope.understanding}</span>
          </div>
        )}
        {scope.inScope && (
          <div>
            <span className="font-semibold text-emerald-800">本期范围：</span>
            <span className="text-stone-700">{scope.inScope}</span>
          </div>
        )}
        {scope.outOfScope && (
          <div>
            <span className="font-semibold text-stone-500">暂不做：</span>
            <span className="text-stone-600">{scope.outOfScope}</span>
          </div>
        )}
        {scope.deliverables && scope.deliverables.length > 0 && (
          <div>
            <span className="font-semibold text-stone-700">计划产出：</span>
            <span className="text-stone-700">{scope.deliverables.join('、')}</span>
          </div>
        )}
        {scope.acceptance && scope.acceptance.length > 0 && <div>
          <span className="font-semibold text-stone-600">验收条件</span>
          <ul className="list-inside list-disc">{scope.acceptance.map((item, i) => <li key={i}>{item}</li>)}</ul>
        </div>}
        {scope.openQuestions && scope.openQuestions.length > 0 && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 space-y-1 mt-1">
            <div className="font-semibold text-amber-900 text-[11px]">待确认问题：</div>
            <ul className="list-disc pl-4 text-amber-800 space-y-0.5 text-[11px]">
              {scope.openQuestions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    )}

    {(referenceRequirements.length > 0 || referencePages.length > 0) && (
      <div className="pt-2 border-t border-stone-100 space-y-1.5">
        <div className="text-[11px] font-semibold text-stone-500">只读参考上下文</div>
        <div className="flex flex-wrap gap-1.5">
          {referenceRequirements.map((refReq) => (
            <button
              key={refReq.id}
              type="button"
              onClick={() => onOpenRequirement?.(refReq.id)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 px-2 py-1 text-[11px] text-stone-600 transition"
              title="只读参考需求（用于对齐业务与复用）"
            >
              <BookOpen className="w-3 h-3 text-stone-400" />
              <span>
                {refReq.code} · {refReq.title}
              </span>
            </button>
          ))}
          {referencePages.map((refPg) => (
            <a
              key={refPg.id}
              href={pageUrl(refPg)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50/70 hover:bg-sky-100 px-2 py-1 text-[11px] text-sky-700 transition"
              title="在新标签页查看参考原型页"
            >
              <Layers className="w-3 h-3" />
              <span>
                {refPg.code} · {refPg.title}
              </span>
              <ExternalLink className="w-2.5 h-2.5 opacity-70" />
            </a>
          ))}
        </div>
      </div>
    )}
  </>;
}
