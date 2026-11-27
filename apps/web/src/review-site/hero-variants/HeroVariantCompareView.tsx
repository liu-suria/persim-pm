import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, Loader2, Palette, X } from 'lucide-react';
import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { formatReviewDate } from '../statusConfig';
import type { ReviewPage } from '../types';
import {
  buildStylePickContent,
  latestPickPerAuthor,
  parseStylePicks,
  STYLE_PICK_CATEGORY,
  type HeroVariant,
  type StylePick,
} from './heroVariants';

export interface HeroVariantCompareViewProps {
  projectId: string;
  page: ReviewPage;
  variants: HeroVariant[];
  /** Prototype size every variant is laid out at before scaling (all variants share one scale). */
  nativeWidth: number;
  nativeHeight: number;
  buildRenderUrl: (entryFile: string) => string;
  readOnly: boolean;
  authorName: string;
  authorRole: string;
  onClose: () => void;
  onNotify: (message: string) => void;
}

const COLUMN_GAP = 16;
const MIN_COLUMN_WIDTH = 260;

/**
 * Side-by-side comparison of a page's 2–3 draft hero visuals at one shared scale. A reviewer
 * marks one as preferred with an optional comment; the choice is saved as a page annotation.
 */
export function HeroVariantCompareView({
  projectId,
  page,
  variants,
  nativeWidth,
  nativeHeight,
  buildRenderUrl,
  readOnly,
  authorName,
  authorRole,
  onClose,
  onNotify,
}: HeroVariantCompareViewProps) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.4);
  const [picks, setPicks] = useState<StylePick[]>([]);
  const [loadingPicks, setLoadingPicks] = useState(true);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // One scale for every column: fit the column width and keep the frame within the viewport height.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const measure = () => {
      const count = Math.max(1, variants.length);
      const columnWidth = Math.max(
        MIN_COLUMN_WIDTH,
        (grid.clientWidth - COLUMN_GAP * (count - 1)) / count
      );
      const availableHeight = Math.max(320, window.innerHeight - 300);
      const next = Math.min(1, columnWidth / nativeWidth, availableHeight / nativeHeight);
      setScale(Math.round(next * 1000) / 1000);
    };
    measure();
    window.addEventListener('resize', measure);
    if (typeof ResizeObserver === 'undefined') return () => window.removeEventListener('resize', measure);
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [nativeHeight, nativeWidth, variants.length]);

  const loadPicks = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/annotations?pageId=${encodeURIComponent(page.id)}`,
        { credentials: 'include' }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { annotations?: Array<Record<string, unknown>> };
      setPicks(parseStylePicks(data.annotations ?? []));
    } catch {
      // the comparison still works without the earlier picks
    } finally {
      setLoadingPicks(false);
    }
  }, [page.id, projectId]);

  useEffect(() => {
    void loadPicks();
  }, [loadPicks]);

  useEscapeKey(onClose);

  const latestByAuthor = useMemo(() => latestPickPerAuthor(picks), [picks]);
  const votesByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pick of latestByAuthor.values()) counts.set(pick.file, (counts.get(pick.file) ?? 0) + 1);
    return counts;
  }, [latestByAuthor]);
  const myPick = latestByAuthor.get(authorName) ?? null;

  useEffect(() => {
    if (myPick && selectedFile === null) setSelectedFile(myPick.file);
  }, [myPick, selectedFile]);

  const variantByFile = useMemo(() => new Map(variants.map(v => [v.file, v])), [variants]);
  const selectedVariant = selectedFile ? variantByFile.get(selectedFile) ?? null : null;

  const handleSubmit = async () => {
    if (readOnly || !selectedVariant || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/annotations`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'page',
          targetId: page.id,
          pageId: page.id,
          category: STYLE_PICK_CATEGORY,
          entryName: selectedVariant.file,
          content: buildStylePickContent(selectedVariant, comment),
          authorName,
          authorRole,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `提交失败（HTTP ${res.status}）`);
      }
      setComment('');
      await loadPicks();
      onNotify(`已记录首选：${selectedVariant.label}`);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '提交失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const frameWidth = Math.round(nativeWidth * scale);
  const frameHeight = Math.round(nativeHeight * scale);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="主视觉小样对比"
      className="ui-overlay ui-overlay-fade fixed inset-0 z-[70] flex flex-col bg-[#f3f5f7] text-[#283743]"
    >
      <header className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-[#dfe5e9] bg-white px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Palette className="h-4 w-4 shrink-0 text-[var(--review-brand)]" />
          <h2 className="shrink-0 text-sm font-bold text-[#202d3d]">主视觉小样对比</h2>
          <span className="hidden min-w-0 truncate text-xs text-[#7b8790] sm:inline">
            <span className="font-mono font-semibold text-[#34444e]">{page.code}</span> · {page.title} · 共 {variants.length} 版，按同一比例（{Math.round(scale * 100)}%）并排
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭主视觉小样对比"
          className="inline-flex h-[28px] items-center gap-1 rounded-[4px] border border-[#d5dde3] bg-white px-2.5 text-xs font-medium text-[#34444e] transition hover:border-[#95a8b6] hover:bg-[#f8fafc]"
        >
          <X className="h-3.5 w-3.5" />
          <span>关闭</span>
        </button>
      </header>

      {variants.length > 1 && <p className="px-4 pt-2 text-xs text-stone-500 sm:hidden">左右滑动对比各版小样</p>}
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        <div
          ref={gridRef}
          className="grid items-start"
          style={{
            gap: COLUMN_GAP,
            gridTemplateColumns: `repeat(${variants.length}, minmax(${MIN_COLUMN_WIDTH}px, 1fr))`,
          }}
        >
          {variants.map(variant => {
            const selected = selectedFile === variant.file;
            const votes = votesByFile.get(variant.file) ?? 0;
            const isMine = myPick?.file === variant.file;
            const src = buildRenderUrl(variant.file);
            return (
              <article
                key={variant.file}
                data-testid="hero-variant-card"
                aria-label={variant.label}
                className={`flex min-w-0 flex-col border bg-white transition ${
                  selected
                    ? 'border-[var(--review-brand)] shadow-[0_0_0_2px_var(--review-brand-soft)]'
                    : 'border-[#dfe5ea]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#edf1f5] px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] font-bold text-[#202d3d]">{variant.label}</span>
                      {votes > 0 && (
                        <span className="rounded-full bg-[#fff3e4] px-1.5 py-0.5 text-[10px] font-semibold text-[#b95400]">
                          {votes} 人首选
                        </span>
                      )}
                      {isMine && (
                        <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                          我的选择
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[#8a97a6]">
                      {variant.file}
                      {variant.title && variant.title !== variant.file ? ` · ${variant.title}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.open(src, '_blank', 'noopener,noreferrer')}
                    title={`在新标签页打开${variant.label}`}
                    className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-[4px] border border-[#d5dde3] bg-white px-2 text-[11px] font-medium text-[#34444e] transition hover:border-[#95a8b6] hover:bg-[#f8fafc]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>原尺寸</span>
                  </button>
                </div>

                <div className="flex justify-center bg-[#f5f6f8] p-3">
                  <div
                    className="relative overflow-hidden border border-[#dfe5e9] bg-white"
                    style={{ width: frameWidth, height: frameHeight }}
                  >
                    <div
                      style={{
                        width: nativeWidth,
                        height: nativeHeight,
                        transform: `scale(${scale})`,
                        transformOrigin: 'top left',
                      }}
                    >
                      <IsolatedPrototypeFrame
                        src={src}
                        title={`${variant.label} · ${variant.file}`}
                        className="block h-full w-full border-0 bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#edf1f5] px-3 py-2">
                  <button
                    type="button"
                    disabled={readOnly}
                    aria-pressed={selected}
                    aria-label={`选择${variant.label}为首选`}
                    onClick={() => setSelectedFile(variant.file)}
                    className={`inline-flex h-[30px] w-full items-center justify-center gap-1.5 rounded-[4px] border text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      selected
                        ? 'border-[var(--review-brand)] bg-review-600 text-white'
                        : 'border-[#d5dde3] bg-white text-[#34444e] hover:border-[var(--review-brand)] hover:text-review-700'
                    }`}
                  >
                    {selected && <Check className="h-3.5 w-3.5" />}
                    <span>{selected ? '已选为首选' : '设为首选'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <footer className="shrink-0 border-t border-[#dfe5e9] bg-white px-4 py-3">
        {readOnly ? (
          <p className="text-xs text-[#7b8790]">访客只读：可以并排查看各版小样，选择首选需由项目成员登录后操作。</p>
        ) : (
          <div className="flex flex-col gap-2 lg:flex-row lg:items-start">
            <label className="min-w-0 flex-1">
              <span className="sr-only">首选说明（可选）</span>
              <textarea
                value={comment}
                onChange={e => setComment(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder={
                  selectedVariant
                    ? `补充说明（可选）：为什么选「${selectedVariant.label}」，哪些地方还想调整`
                    : '先在上方选一版作为首选，再补充说明（可选）'
                }
                className="w-full resize-none rounded-[4px] border border-[#d5dde3] bg-white px-2.5 py-1.5 text-xs text-[#283743] outline-none placeholder:text-[#a3adb6] focus:border-[var(--review-brand)]"
              />
            </label>
            <div className="flex shrink-0 items-center gap-2">
              {submitError && <span className="text-xs font-medium text-rose-600">{submitError}</span>}
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!selectedVariant || submitting}
                className="inline-flex h-[32px] items-center gap-1.5 rounded-[4px] border border-[var(--review-brand)] bg-review-600 px-4 text-xs font-semibold text-white transition hover:bg-review-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>{myPick ? '更新我的首选' : '提交首选'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="mt-2 max-h-[96px] overflow-y-auto text-[11px] text-[#67757e]" aria-label="已记录的首选">
          {loadingPicks ? (
            <span>正在读取已记录的首选…</span>
          ) : latestByAuthor.size === 0 ? (
            <span>还没有人选择首选。</span>
          ) : (
            <ul className="space-y-0.5">
              {[...latestByAuthor.values()].map(pick => (
                <li key={pick.id} className="truncate">
                  <span className="font-semibold text-[#34444e]">{pick.authorName}</span>
                  {' 首选 '}
                  <span className="font-semibold text-[#b95400]">{variantByFile.get(pick.file)?.label ?? pick.file}</span>
                  {pick.comment ? `：${pick.comment}` : ''}
                  <span className="ml-1.5 text-[#a3adb6]">{formatReviewDate(pick.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </footer>
    </div>
  );
}
