/** PRD reader helpers: annotation categories, font presets, anchor text and reading stats. */
import type { ReviewAnnotation } from './types';
export type AnnotationCategory = 'feedback' | 'question' | 'blocker' | 'copy';

export const ANNOTATION_CATEGORIES: Array<{
  id: AnnotationCategory;
  label: string;
  pillClass: string;
  activeClass: string;
}> = [
  {
    id: 'feedback',
    label: '建议',
    pillClass: 'border-stone-200 bg-stone-50 text-stone-700',
    activeClass: 'border-ink bg-ink text-white',
  },
  {
    id: 'question',
    label: '问题',
    pillClass: 'border-sky-200 bg-sky-50 text-sky-700',
    activeClass: 'border-sky-600 bg-sky-600 text-white',
  },
  {
    id: 'blocker',
    label: '阻塞 Bug',
    pillClass: 'border-rose-200 bg-rose-50 text-rose-700',
    activeClass: 'border-rose-600 bg-rose-600 text-white',
  },
  {
    id: 'copy',
    label: '文案',
    pillClass: 'border-violet-200 bg-violet-50 text-violet-700',
    activeClass: 'border-violet-600 bg-violet-600 text-white',
  },
];

export function getCategoryMeta(category: string) {
  return (
    ANNOTATION_CATEGORIES.find((c) => c.id === category) ?? {
      id: 'feedback' as AnnotationCategory,
      label: category || '建议',
      pillClass: 'border-stone-200 bg-stone-50 text-stone-700',
      activeClass: 'border-ink bg-ink text-white',
    }
  );
}

export function matchesRequirementAnnotation(ann: ReviewAnnotation, requirementId: string): boolean {
  const cleanAnchor = (ann.anchorText ?? '').replace(/^requirement:/, '');
  return (
    (ann.targetType === 'requirement' &&
      (ann.targetId === requirementId || cleanAnchor === requirementId)) ||
    cleanAnchor === requirementId
  );
}

export type FontSizePreset = 'sm' | 'md' | 'lg';

export interface PendingPin {
  anchorText: string;
  headingId?: string;
  headingText?: string;
  excerpt: string;
  yPct: number;
}

export const FONT_SIZE_PRESETS: Array<{ id: FontSizePreset; label: string; articleClass: string }> = [
  { id: 'sm', label: 'A-', articleClass: 'text-[14px] leading-[1.75]' },
  { id: 'md', label: 'A', articleClass: 'text-[15.5px] leading-[1.8]' },
  { id: 'lg', label: 'A+', articleClass: 'text-[17px] leading-[1.85]' },
];

export function extractHeadingFromAnchor(anchorText?: string | null): string | null {
  if (!anchorText) return null;
  const match = anchorText.match(/^\[([^\]]+)\]/);
  return match ? match[1].trim() : null;
}

export function getDisplayAnchorText(anchorText: string | null | undefined, requirementId: string): string | null {
  const clean = (anchorText ?? '').replace(/^requirement:/, '').trim();
  if (!clean || clean === requirementId) return null;
  return clean;
}

export function computeReadingStats(md: string): { wordCount: number; readMinutes: number } {
  const plain = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_\-|~]/g, ' ')
    .trim();
  if (!plain) return { wordCount: 0, readMinutes: 0 };
  const cjkCount = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
  const nonCjkWords = plain
    .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const wordCount = cjkCount + nonCjkWords;
  const readMinutes = Math.max(1, Math.ceil(wordCount / 380));
  return { wordCount, readMinutes };
}
