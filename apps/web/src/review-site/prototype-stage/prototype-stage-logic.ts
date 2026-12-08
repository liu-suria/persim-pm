import { prototypePinScope } from '../annotation-utils';
import { STYLE_PICK_CATEGORY } from '../hero-variants/heroVariants';
import type { StoryboardItem } from '../MobileStoryboardView';
import type { ReviewAnnotation, ReviewPage, ReviewRequirementPageRef } from '../types';

/** Menu path segments for the breadcrumb, ending with the page title when the path does not already. */
export function menuBreadcrumbSegments(menuPath: string | null | undefined, title: string | null | undefined): string[] {
  const raw = (menuPath ?? '')
    .split('/')
    .map(s => s.trim())
    .filter(Boolean);
  if (raw.length === 0) return [];
  const titleTrimmed = (title ?? '').trim();
  if (titleTrimmed && raw[raw.length - 1] !== titleTrimmed) return [...raw, titleTrimmed];
  return raw;
}

/** Keys typed into a form field or editable region belong to that field, not to stage navigation. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || Boolean(el.isContentEditable);
}

/** Screens of the mobile storyboard: the endpoint's sibling pages, then the requirement's referenced pages as context. */
export function buildStoryboardItems({ page, siblingPages, allPages, endpointId, requirementId, requirementPageRefs }: {
  page: ReviewPage;
  siblingPages: ReviewPage[];
  allPages: ReviewPage[];
  endpointId: string | undefined;
  requirementId: string | null;
  requirementPageRefs: ReviewRequirementPageRef[];
}): StoryboardItem[] {
  const baseList = siblingPages.length > 0 ? siblingPages : [page];
  const items: StoryboardItem[] = baseList
    .filter(p => !p.endpointId || p.endpointId === endpointId)
    .map(p => ({
      page: p,
      effectiveRole: p.changeRole ?? 'new',
      note: p.changeNote || undefined,
      isContextRef: false,
    }));
  if (!requirementId) return items;
  const seenIds = new Set(items.map(i => i.page.id));
  const pagesById = new Map((allPages.length > 0 ? allPages : baseList).map(p => [p.id, p]));
  for (const r of requirementPageRefs.filter(ref => ref.requirementId === requirementId)) {
    if (seenIds.has(r.pageId)) continue;
    const target = pagesById.get(r.pageId);
    if (!target || (target.endpointId && target.endpointId !== endpointId)) continue;
    seenIds.add(target.id);
    items.push({ page: target, effectiveRole: 'context', note: r.note || undefined, isContextRef: true });
  }
  return items;
}

/**
 * Pins drawn on the current screen: open, positioned annotations (not style picks, not (0,0) page comments).
 * On a multi-screen page a pin shows on the sub-screen its anchor names; legacy pins without one show on the first.
 */
export function pinnedAnnotationsForEntry(annotations: ReviewAnnotation[], { isMultiEntry, activeCodes, currentEntryIdx }: {
  isMultiEntry: boolean;
  activeCodes: Array<string | null | undefined>;
  currentEntryIdx: number;
}): ReviewAnnotation[] {
  const codes = new Set(
    activeCodes.filter((v): v is string => Boolean(v && v.trim())).map(v => v.trim().toLowerCase())
  );
  return annotations.filter(a => {
    if (
      a.category === STYLE_PICK_CATEGORY ||
      typeof a.xPct !== 'number' ||
      typeof a.yPct !== 'number' ||
      Number.isNaN(a.xPct) ||
      Number.isNaN(a.yPct) ||
      // v2.14.1: plain page comments are stored at (0, 0) — they are not pins; resolved pins leave the canvas.
      (a.xPct === 0 && a.yPct === 0) ||
      a.status === 'resolved' ||
      a.status === 'dismissed'
    ) {
      return false;
    }
    if (!isMultiEntry) return true;
    const scope = prototypePinScope(a.anchorText);
    if (scope) return codes.has(scope.toLowerCase());
    return currentEntryIdx <= 0;
  });
}

type RevisionSource = { id: string; confirmedVersion?: number | null; updatedAt?: string | null };

/** Cache-busting revision per page id, skipped for pages with neither a confirmed version nor an update time. */
export function pageRevisionMap(page: RevisionSource, allPages: RevisionSource[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of [page, ...allPages]) {
    const rev = `r2-${p.confirmedVersion ?? 0}-${p.updatedAt ?? ''}`;
    if (rev !== 'r2-0-') map.set(p.id, rev);
  }
  return map;
}

/** Pin position on the single-screen canvas, rounded to 0.1% and kept 2% clear of the edges. */
export function stagePinPercent(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { xPct: number; yPct: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const xPct = Math.round(((clientX - rect.left) / rect.width) * 1000) / 10;
  const yPct = Math.round(((clientY - rect.top) / rect.height) * 1000) / 10;
  return { xPct: Math.min(98, Math.max(2, xPct)), yPct: Math.min(98, Math.max(2, yPct)) };
}
