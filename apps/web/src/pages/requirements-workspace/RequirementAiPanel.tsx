import { FileText, Lightbulb, Loader2, RotateCcw, Sparkles, Wand2 } from 'lucide-react';
import type { RequirementAiCopilot } from './useRequirementAiCopilot';

/** The requirement form's built-in AI card: idea input, context switches, the three run modes and the result. */
export function RequirementAiPanel({ ai, isEdit, pageCount, hasPrdContent, prdBadgeText }: {
  ai: RequirementAiCopilot;
  isEdit: boolean;
  pageCount: number;
  hasPrdContent: boolean;
  prdBadgeText?: string;
}) {
  return (
    <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/90 via-violet-50/70 to-white p-3.5 space-y-3 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="flex h-5 w-5 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-2xs">
            <Sparkles className="w-3 h-3" />
          </span>
          <span className="text-xs font-bold text-indigo-950">内置 AI 完善需求定义</span>
        </div>
        <span className="rounded-full border border-indigo-200 bg-white/90 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-600">
          {ai.model || '工作台内置 LLM'}
        </span>
      </div>

      <div>
        <label className="block text-[11px] font-medium text-indigo-900/80 mb-1">
          补充想法 / 改动意图（可选，越具体越准）
        </label>
        <textarea
          rows={3}
          value={ai.idea}
          onChange={e => ai.setIdea(e.target.value)}
          placeholder={
            isEdit
              ? '例如：把缺失的范围边界和验收标准补全，顺便去掉背景和目标里的套话...'
              : '例如：帮运营把每月的服务商对账改成线上自动出账，服务商在后台核对确认或提异议...'
          }
          className="w-full rounded-xl border border-indigo-200 bg-white/95 px-2.5 py-2 text-xs text-stone-800 leading-relaxed resize-none focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200/70"
        />
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-indigo-900/75">自动挂载项目上下文</div>
        <div className="flex flex-wrap gap-1.5">
          <label className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2 py-1 text-[11px] text-indigo-900 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ai.includeSpecs}
              onChange={e => ai.setIncludeSpecs(e.target.checked)}
              className="accent-indigo-600"
            />
            <span>项目规范 & 多端</span>
          </label>
          <label className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2 py-1 text-[11px] text-indigo-900 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ai.includeRules}
              onChange={e => ai.setIncludeRules(e.target.checked)}
              className="accent-indigo-600"
            />
            <span>知识库规则</span>
          </label>
          <label className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2 py-1 text-[11px] text-indigo-900 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ai.includePages}
              onChange={e => ai.setIncludePages(e.target.checked)}
              className="accent-indigo-600"
            />
            <span>{isEdit && pageCount > 0 ? `关联页面 (${pageCount}页)` : '已有需求/页面'}</span>
          </label>
        </div>
      </div>

      <div className="space-y-1.5 pt-0.5">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={ai.loading}
            onClick={() => void ai.run('fill_empty')}
            className="inline-flex items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 px-2.5 py-2 text-xs font-bold text-white shadow-xs transition disabled:opacity-50 cursor-pointer"
            title="只填充尚未填写的空字段，绝不覆盖人工已写内容"
          >
            {ai.loading && ai.activeMode === 'fill_empty' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>仅补全空白</span>
          </button>
          <button
            type="button"
            disabled={ai.loading}
            onClick={() => void ai.run('polish_all')}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-white hover:bg-indigo-50 hover:border-indigo-400 px-2.5 py-2 text-xs font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
            title="保留核心意图，整体去 AI 味润色并补全边界与验收标准"
          >
            {ai.loading && ai.activeMode === 'polish_all' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>全面梳理润色</span>
          </button>
        </div>

        {isEdit && hasPrdContent && (
          <button
            type="button"
            disabled={ai.loading}
            onClick={() => void ai.run('from_prd')}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-gradient-to-r from-violet-50 to-indigo-50 hover:border-indigo-400 px-2.5 py-2 text-xs font-semibold text-indigo-700 transition disabled:opacity-50 cursor-pointer"
            title="直接读取当前需求的 PRD 正文与关联页面，忠实提炼结构化定义"
          >
            {ai.loading && ai.activeMode === 'from_prd' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileText className="w-3.5 h-3.5" />
            )}
            <span>
              {prdBadgeText
                ? `从「${prdBadgeText}」反推定义`
                : '从当前 PRD 正文反推定义'}
            </span>
          </button>
        )}
      </div>

      {ai.loading && (
        <div className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-[11px] text-indigo-800">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 shrink-0" />
          <span className="ui-num">
            内置 AI 正在结合项目资料梳理定义…{ai.elapsedSec > 0 ? ` ${ai.elapsedSec}s` : ''}
          </span>
        </div>
      )}

      {ai.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 leading-relaxed">
          {ai.error}
        </div>
      )}

      {ai.model && !ai.loading && (
        <div className="rounded-xl border border-emerald-200 bg-white overflow-hidden text-[11px]">
          <div className="flex items-center justify-between gap-2 px-2.5 py-2">
            <span className="font-semibold text-emerald-700">
              {ai.changed.size > 0
                ? `✓ AI 已更新 ${ai.changed.size} 项（可逐项撤销）`
                : '✓ 所有字段均已填写，未覆盖已有内容'}
            </span>
            {ai.snapshot && ai.changed.size > 0 && (
              <button
                type="button"
                onClick={ai.undoAll}
                className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:text-indigo-800 underline underline-offset-2 shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>全部还原</span>
              </button>
            )}
          </div>
          {ai.questions.length > 0 && (
            <div className="border-t border-amber-100 bg-amber-50/75 px-2.5 py-2 space-y-1">
              <div className="flex items-center gap-1 font-bold text-amber-800">
                <Lightbulb className="w-3 h-3 shrink-0 text-amber-600" />
                <span>AI 建议人工确认的业务点：</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-amber-900/85 leading-relaxed">
                {ai.questions.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
