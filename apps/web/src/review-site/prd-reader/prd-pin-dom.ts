import { smoothScroll } from '../../motion';
import type { ReviewAnnotation } from '../types';
import {
  extractHeadingFromAnchor,
  getDisplayAnchorText,
  type PendingPin,
} from '../prd-reader-helpers';

export function computePinFromArticleClick(
  article: HTMLElement,
  target: HTMLElement | null
): PendingPin {
  const block =
    target?.closest('p, li, h1, h2, h3, h4, blockquote, tr, pre') ?? target ?? article;
  const rawText = (block.textContent ?? '').replace(/\s+/g, ' ').trim();
  const excerpt = rawText.length > 84 ? `${rawText.slice(0, 84)}…` : rawText || '当前文档位置';

  const articleRect = article.getBoundingClientRect();
  const blockRect = block.getBoundingClientRect();
  const relativeY = Math.max(0, blockRect.top - articleRect.top + Math.min(blockRect.height / 2, 24));
  const yPct =
    articleRect.height > 0
      ? Math.min(99, Math.max(0.5, Math.round((relativeY / articleRect.height) * 1000) / 10))
      : 0;

  // Find nearest preceding heading
  const headingEls = [...article.querySelectorAll('h1,h2,h3')];
  let nearestHeading: { id: string; text: string } | undefined;
  for (const h of headingEls) {
    if (h === block || (h.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
      nearestHeading = { id: h.id, text: (h.textContent ?? '').trim() };
    }
  }

  const anchorText = nearestHeading?.text
    ? `[${nearestHeading.text}] ${excerpt}`
    : excerpt;

  return {
    anchorText,
    headingId: nearestHeading?.id,
    headingText: nearestHeading?.text,
    excerpt,
    yPct,
  };
}

export function locateAndScrollToPin(params: {
  container: HTMLElement;
  article: HTMLElement;
  ann: ReviewAnnotation;
  requirementId: string;
  chapters: Array<{ id: string; text: string }>;
  onScrollToChapter: (chapterId: string) => void;
}) {
  const { container, article, ann, requirementId, chapters, onScrollToChapter } = params;

  const excerpt = getDisplayAnchorText(ann.anchorText, requirementId)
    ?.replace(/^\[[^\]]+\]\s*/, '')
    .replace(/…$/, '')
    .trim();
  const blocks = [...article.querySelectorAll<HTMLElement>('p, li, h1, h2, h3, h4, blockquote, tr, pre')];
  const matching = excerpt
    ? blocks.filter(block => (block.textContent ?? '').replace(/\s+/g, ' ').trim().startsWith(excerpt))
    : [];
  // A repeated sentence can appear under several headings. Preserve its original relative position.
  const expectedTop = article.getBoundingClientRect().top + article.offsetHeight * (ann.yPct ?? 0) / 100;
  const block = matching.sort(
    (a, b) =>
      Math.abs(a.getBoundingClientRect().top - expectedTop) -
      Math.abs(b.getBoundingClientRect().top - expectedTop)
  )[0];
  article.querySelector('[data-review-anchor]')?.removeAttribute('data-review-anchor');
  if (block) {
    block.dataset.reviewAnchor = ann.id;
    block.tabIndex = -1;
    block.focus({ preventScroll: true });
    block.scrollIntoView({ behavior: smoothScroll(), block: 'center' });
    return;
  }

  // Earlier pins may only contain coordinates.
  if (typeof ann.yPct === 'number' && ann.yPct > 0) {
    const containerRect = container.getBoundingClientRect();
    const articleRect = article.getBoundingClientRect();
    const articleOffsetTop = articleRect.top - containerRect.top + container.scrollTop;
    const targetScrollTop = Math.max(
      0,
      articleOffsetTop + (article.scrollHeight * ann.yPct) / 100 - container.clientHeight * 0.3
    );
    container.scrollTo({ top: targetScrollTop, behavior: smoothScroll() });
    return;
  }

  // Fallback: match heading title from anchorText
  const headingTitle = extractHeadingFromAnchor(ann.anchorText);
  if (headingTitle) {
    const match = chapters.find((ch) => ch.text === headingTitle);
    if (match) {
      onScrollToChapter(match.id);
    }
  }
}
