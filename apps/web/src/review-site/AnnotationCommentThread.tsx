import { useLayoutEffect, useRef, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { formatMonthDayTime } from '../lib/format';
import type { ReviewAnnotation } from './types';

type Comment = NonNullable<ReviewAnnotation['comments']>[number];

/** Short role tag so a reader can tell "the product answer" from other discussion at a glance. */
const ROLE_TAGS: Record<string, { label: string; cls: string }> = {
  ai: { label: 'AI', cls: 'bg-emerald-50 text-emerald-700' },
  admin: { label: '产品', cls: 'bg-review-50 text-review-700' },
  pm: { label: '产品', cls: 'bg-review-50 text-review-700' },
  designer: { label: '设计', cls: 'bg-fuchsia-50 text-fuchsia-700' },
  fullstack: { label: '研发', cls: 'bg-sky-50 text-sky-700' },
  frontend: { label: '研发', cls: 'bg-sky-50 text-sky-700' },
  backend: { label: '研发', cls: 'bg-sky-50 text-sky-700' },
  developer: { label: '研发', cls: 'bg-sky-50 text-sky-700' },
  qa: { label: '测试', cls: 'bg-violet-50 text-violet-700' },
  customer: { label: '业务', cls: 'bg-amber-50 text-amber-700' },
  reviewer: { label: '业务', cls: 'bg-amber-50 text-amber-700' },
};

/** Long threads keep the first reply and the latest two in view. */
const FOLD_OVER = 4;

/**
 * v2.14.1 (A11): one reply thread for an annotation, shared by the review drawer and the PRD reader,
 * so a PM's answer shows up — and can be answered — wherever the comment is read.
 * v2.14.4: multi-line replies (Enter sends, Shift+Enter breaks the line), role tags, folding, inline error.
 * `onSubmit` posts the reply; it rejects on failure (the draft is kept and the error shown here).
 */
export function AnnotationCommentThread({
  comments,
  canReply,
  brandColor,
  onSubmit,
  draft,
  onDraftChange,
  submitting,
}: {
  comments: Comment[];
  canReply: boolean;
  brandColor: string;
  onSubmit: (text: string) => Promise<void> | void;
  /** Controlled draft (the drawer keeps drafts per annotation); omit to keep it local. */
  draft?: string;
  onDraftChange?: (text: string) => void;
  submitting?: boolean;
}) {
  const [localDraft, setLocalDraft] = useState('');
  const [localBusy, setLocalBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const value = draft ?? localDraft;
  const setValue = onDraftChange ?? setLocalDraft;
  const busy = submitting ?? localBusy;

  // Grow with the text up to ~5 lines, then scroll inside.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [value]);

  const send = async () => {
    const text = value.trim();
    if (!text || busy) return;
    setError(null);
    if (submitting === undefined) setLocalBusy(true);
    try {
      await onSubmit(text);
      if (draft === undefined) setLocalDraft((prev) => (prev.trim() === text ? '' : prev));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '发送失败，请重试');
    } finally {
      if (submitting === undefined) setLocalBusy(false);
    }
  };

  const folded = !expanded && comments.length > FOLD_OVER;
  const hiddenCount = folded ? comments.length - 3 : 0;
  const visible = folded ? [comments[0], ...comments.slice(-2)] : comments;

  if (!canReply && comments.length === 0) {
    return <div className="mt-2.5 text-[11px] text-[#94a3b8]">暂无回复</div>;
  }

  return (
    <div className="mt-2.5 space-y-2 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-2.5" onClick={(e) => e.stopPropagation()}>
      {visible.length > 0 && (
        <div className="space-y-2">
          {visible.map((c, i) => {
            const tag = c.authorRole ? ROLE_TAGS[c.authorRole.toLowerCase()] : undefined;
            return (
              <div key={c.id}>
                {folded && i === 1 && (
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="mb-2 w-full rounded-md border border-dashed border-[#cbd5e1] py-1 text-[11px] font-medium text-[#475569] transition hover:border-[#94a3b8] hover:text-[#0f172a]"
                  >
                    展开其余 {hiddenCount} 条回复
                  </button>
                )}
                <div className="rounded-md border border-[#eef2f6] bg-white px-2.5 py-2 text-xs">
                  <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-[#64748b]">
                    <span className="flex min-w-0 items-center gap-1 font-semibold text-[#334155]">
                      <span className="truncate">{c.authorName}</span>
                      {tag && <span className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-semibold ${tag.cls}`}>{tag.label}</span>}
                    </span>
                    <span className="shrink-0">{formatMonthDayTime(c.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-[#1e293b]">{c.content}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {canReply && (
        <div className="space-y-1 pt-0.5">
          <div className="flex items-end gap-1.5">
            <textarea
              ref={inputRef}
              rows={1}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="写下你的回复…（Shift+Enter 换行）"
              aria-label="回复"
              className="min-h-[30px] flex-1 resize-none rounded-md border border-[#cbd5e1] bg-white px-2.5 py-1.5 text-xs leading-relaxed text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#0f172a] focus:outline-none"
            />
            <button
              type="button"
              disabled={busy || !value.trim()}
              onClick={() => void send()}
              className="inline-flex h-[30px] shrink-0 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
              {busy ? '发送中…' : '回复'}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-[11px] text-rose-600">
              {error}（内容已保留）
            </p>
          )}
        </div>
      )}
    </div>
  );
}
