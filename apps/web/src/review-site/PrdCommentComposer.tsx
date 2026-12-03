import { useLayoutEffect, useRef, useState, type Dispatch, type FormEvent, type RefObject, type SetStateAction } from 'react';
import { Loader2, MapPin, Send, X } from 'lucide-react';
import { errorText } from '@persim/shared';
import { createReviewAnnotation } from './review-api';
import { ANNOTATION_CATEGORIES, type AnnotationCategory, type PendingPin } from './prd-reader-helpers';
import type { ReviewAnnotation } from './types';

/**
 * The PRD comment being written: category, text, submit state. Lives in the reader (not the panel) so the
 * draft survives closing the panel. A draft edited while the save was in flight is kept after it lands.
 */
export function usePrdCommentComposer(opts: {
  projectId: string;
  requirementId: string;
  readOnly: boolean;
  pendingPin: PendingPin | null;
  clearPin: () => void;
  authorName: string;
  authorRole: string;
  setAnnotations: Dispatch<SetStateAction<ReviewAnnotation[]>>;
  fetchAnnotations: () => Promise<void>;
  onCreated: (annotationId: string) => void;
}) {
  const { projectId, requirementId, readOnly, pendingPin, clearPin, authorName, authorRole, setAnnotations, fetchAnnotations, onCreated } = opts;
  const [category, setCategory] = useState<AnnotationCategory>('feedback');
  const [draft, setDraftText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ draft, pendingPin, category });
  // Every keystroke counts as an edit: a late receipt clears only text untouched since its send,
  // even when the reviewer has retyped the same words.
  const edits = useRef(0);
  useLayoutEffect(() => { latest.current = { draft, pendingPin, category }; }, [draft, pendingPin, category]);

  const setDraft = (text: string) => {
    edits.current++;
    setDraftText(text);
    if (error) setError(null);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (readOnly || submitting) return;
    const trimmed = draft.trim();
    if (!trimmed) {
      setError('请输入评论内容');
      return;
    }
    setSubmitting(true);
    setError(null);
    const editsAtSend = edits.current;
    try {
      const created = await createReviewAnnotation(projectId, {
        targetType: 'requirement',
        targetId: requirementId,
        pageId: null,
        anchorText: pendingPin?.anchorText || requirementId,
        xPct: 0,
        yPct: pendingPin?.yPct ?? 0,
        content: trimmed,
        authorName: authorName || '项目成员',
        authorRole,
        category,
      });
      if (created) {
        setAnnotations(prev => [...prev.filter(item => item.id !== created.id), created]);
        onCreated(created.id);
      } else {
        await fetchAnnotations();
      }
      const now = latest.current;
      if (edits.current === editsAtSend && now.pendingPin === pendingPin && now.category === category) {
        setDraftText('');
        clearPin();
      }
    } catch (err) {
      setError(errorText(err, '发表评论失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return { category, setCategory, draft, setDraft, submitting, error, submit };
}

type PrdCommentComposerState = ReturnType<typeof usePrdCommentComposer>;

/** The comment form at the bottom of the PRD comments panel. */
export function PrdCommentComposer({ composer, pendingPin, onClearPin, textareaRef, requirementCode, defaultAuthorName }: {
  composer: PrdCommentComposerState;
  pendingPin: PendingPin | null;
  onClearPin: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  requirementCode: string;
  defaultAuthorName: string;
}) {
  return (
    <form
      onSubmit={(e) => void composer.submit(e)}
      className="border-t border-[#e6dfd7] bg-[#fbf9f5] p-3.5"
    >
      {pendingPin && (
        <div className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11.5px] text-amber-900">
          <div className="flex min-w-0 items-start gap-1.5">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span className="line-clamp-2">{pendingPin.anchorText}</span>
          </div>
          <button aria-label="取消段落定位"
            type="button"
            onClick={onClearPin}
            className="shrink-0 rounded p-0.5 text-amber-700 hover:bg-amber-100"
            title="取消段落定位"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {ANNOTATION_CATEGORIES.map((cat) => {
          const active = composer.category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => composer.setCategory(cat.id)}
              className={[
                'rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                active
                  ? cat.activeClass
                  : 'border-[#e6dfd7] bg-white text-ink-secondary hover:border-[#d4c8ba]',
              ].join(' ')}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      <textarea
        ref={textareaRef}
        value={composer.draft}
        onChange={(e) => {
          composer.setDraft(e.target.value);
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            void composer.submit();
          }
        }}
        rows={3}
        placeholder={
          pendingPin
            ? '输入该位置的评论内容… (⌘/Ctrl + Enter 提交)'
            : `针对 ${requirementCode} 发表 PRD 评论… (⌘/Ctrl + Enter 提交)`
        }
        className="w-full resize-none rounded-lg border border-[#dfd7cd] bg-white px-3 py-2 text-[13px] leading-relaxed text-ink placeholder:text-[#a8a29e] focus:border-[#a89f93] focus:outline-none"
      />

      {composer.error && (
        <p role="alert" className="mt-1.5 text-[11.5px] text-rose-600">{composer.error}</p>
      )}

      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-ink-muted">
          以 <strong className="font-medium text-ink-secondary">{defaultAuthorName}</strong> 身份提交
        </span>
        <button
          type="submit"
          disabled={composer.submitting || !composer.draft.trim()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white shadow-xs transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
          style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
        >
          {composer.submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          <span>发表评论</span>
        </button>
      </div>
    </form>
  );
}
