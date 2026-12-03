import type { FormEvent } from 'react';
import { Crosshair, FileText, Globe, Layers, Loader2, Send } from 'lucide-react';
import type { AnnotationCategory } from './annotation-utils';
import type { PendingPin, SelectionTarget } from './types';

interface AnnotationCategoryOption {
  id: AnnotationCategory;
  label: string;
  activeClass?: string;
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
}

interface AnnotationComposerFormProps {
  selection: SelectionTarget | null;
  targetTitle: string;
  targetCode?: string;
  pendingPin?: PendingPin | null;
  /** The pinned page has left the visible scope: show that instead of its name. */
  pinPageUnavailable?: boolean;
  onClearPendingPin?: () => void;
  authorName: string;
  onAuthorNameChange: (value: string) => void;
  category: AnnotationCategory;
  onCategoryChange: (value: AnnotationCategory) => void;
  categoryItems: AnnotationCategoryOption[];
  content: string;
  onContentChange: (value: string) => void;
  submitError: string | null;
  submitting: boolean;
  onSubmit: (e: FormEvent) => void;
}

export function AnnotationComposerForm({
  selection,
  targetTitle,
  targetCode,
  pendingPin,
  pinPageUnavailable = false,
  onClearPendingPin,
  authorName,
  onAuthorNameChange,
  category,
  onCategoryChange,
  categoryItems,
  content,
  onContentChange,
  submitError,
  submitting,
  onSubmit,
}: AnnotationComposerFormProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="border-t border-[#e2e8f0] bg-white px-4 py-3.5 space-y-2.5"
    >
      {/* Context Pill showing where this new annotation will attach */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748b]">
        <div className="flex items-center gap-1.5 min-w-0">
          {selection ? (
            <>
              {selection.type === 'page' ? (
                <Layers className="h-3.5 w-3.5 shrink-0 text-[#0284c7]" />
              ) : (
                <FileText className="h-3.5 w-3.5 shrink-0 text-[#7c3aed]" />
              )}
              <span className="truncate">
                提交到：{targetCode ? `${targetCode} · ` : ''}
                {targetTitle}
              </span>
            </>
          ) : (
            <>
              <Globe className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
              <span>提交到：项目全局评论</span>
            </>
          )}
        </div>
        {pendingPin && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
            <Crosshair className="h-2.5 w-2.5" />
            {pinPageUnavailable ? '原页面已不可见 · ' : pendingPin.pageCode ? `${pendingPin.pageCode} ${pendingPin.pageTitle ?? ''} · ` : ''}
            {Math.round(pendingPin.xPct)}%, {Math.round(pendingPin.yPct)}%
            <button
              type="button"
              onClick={onClearPendingPin}
              className="ml-0.5 hover:text-amber-900"
              aria-label="清除坐标"
            >
              ×
            </button>
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={authorName}
          onChange={e => onAuthorNameChange(e.target.value)}
          placeholder="署名"
          className="w-28 shrink-0 rounded-lg border border-[#d6dee6] bg-[#f8fafc] px-2.5 py-1.5 text-xs text-[#0f172a] focus:border-[#0f172a] focus:bg-white focus:outline-none"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {categoryItems.map(cat => {
          const isSelected = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onCategoryChange(cat.id)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                isSelected
                  ? cat.activeClass || 'shadow-2xs ring-1 ring-[#0f172a]/20'
                  : 'border-[#d6dee6] bg-[#f8fafc] text-[#475569] hover:border-[#94a3b8] hover:text-[#0f172a]'
              }`}
              style={
                isSelected && cat.bgColor
                  ? {
                      backgroundColor: cat.borderColor || cat.textColor || '#0f172a',
                      color: '#ffffff',
                      borderColor: cat.borderColor || cat.textColor || '#0f172a',
                    }
                  : undefined
              }
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      <textarea
        rows={2}
        value={content}
        onChange={e => onContentChange(e.target.value)}
        placeholder={
          selection
            ? '输入针对当前页面/需求的修改建议或评论...'
            : '输入针对本项目的全局评论...'
        }
        className="w-full resize-none rounded-lg border border-[#d6dee6] bg-[#f8fafc] px-3 py-2 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#0f172a] focus:bg-white focus:outline-none"
      />

      {submitError && (
        <div role="alert" className="text-xs font-medium text-rose-600">{submitError}</div>
      )}

      <div className="flex items-center justify-end">
        <button
          type="submit"
          disabled={submitting || !content.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white shadow-xs transition-opacity hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-45"
          style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          发表评论
        </button>
      </div>
    </form>
  );
}
