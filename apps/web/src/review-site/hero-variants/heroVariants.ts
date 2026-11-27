import type { ReviewPageEntry } from '../types';

/**
 * Draft hero visuals ("先出 2~3 版主视觉小样"): the AI delivers 2–3 sub-screens of one page,
 * named like `style-a.html` / `style-b.html` / `style-c.html`. A reviewer's preference is stored
 * as a regular page annotation with this category and `entryName` = the chosen file, so the
 * workbench sees it in the page's annotation list without a new table.
 */
export const STYLE_PICK_CATEGORY = 'style_pick';

export interface HeroVariant {
  file: string;
  code: string;
  title: string;
  /** Short label shown to reviewers, e.g. "方案 A". */
  label: string;
}

const FILE_PATTERN = /^(?:style|hero|variant|draft|kv)[-_]?([a-z]|\d{1,2})$/i;
const TITLE_PATTERN = /(?:风格|方案|小样)\s*([A-Za-z]|[1-9]|[一二三四])(?![A-Za-z0-9])/;
const CHINESE_DIGITS: Record<string, string> = { 一: '1', 二: '2', 三: '3', 四: '4' };

function variantKey(entry: ReviewPageEntry): string | null {
  const base = entry.file.split('/').pop()?.replace(/\.html?$/i, '') ?? '';
  const fileMatch = base.match(FILE_PATTERN);
  if (fileMatch) return fileMatch[1].toUpperCase();
  const titleMatch = (entry.title || '').match(TITLE_PATTERN);
  if (titleMatch) return (CHINESE_DIGITS[titleMatch[1]] ?? titleMatch[1]).toUpperCase();
  return null;
}

/** Returns the page's draft hero variants, or an empty list when it has fewer than two. */
export function detectHeroVariants(entries: ReviewPageEntry[]): HeroVariant[] {
  const found: HeroVariant[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = variantKey(entry);
    if (!key || seen.has(entry.file)) continue;
    seen.add(entry.file);
    found.push({ file: entry.file, code: entry.code, title: entry.title, label: `方案 ${key}` });
  }
  return found.length >= 2 ? found : [];
}

export interface StylePick {
  id: string;
  file: string;
  authorName: string;
  authorRole: string;
  comment: string;
  createdAt: string;
}

/** Content line written into the annotation, readable as-is in the workbench. */
export function buildStylePickContent(variant: HeroVariant, comment: string): string {
  const base = `【主视觉小样偏好】首选「${variant.label}」（${variant.file}）`;
  const note = comment.trim();
  return note ? `${base}：${note}` : base;
}

function commentFromContent(content: string): string {
  const match = content.match(/^【主视觉小样偏好】[^：]*：([\s\S]*)$/);
  return match ? match[1].trim() : '';
}

/** Picks recorded on a page, newest first. */
export function parseStylePicks(raw: Array<Record<string, unknown>>): StylePick[] {
  return raw
    .filter(item => String(item.category ?? '') === STYLE_PICK_CATEGORY)
    .map(item => ({
      id: String(item.id ?? ''),
      file: String(item.entryName ?? item.entry_name ?? ''),
      authorName: String(item.authorName ?? item.author_name ?? ''),
      authorRole: String(item.authorRole ?? item.author_role ?? ''),
      comment: commentFromContent(String(item.content ?? '')),
      createdAt: String(item.createdAt ?? item.created_at ?? ''),
    }))
    .filter(pick => pick.file)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** One vote per reviewer: only each author's latest pick counts. */
export function latestPickPerAuthor(picks: StylePick[]): Map<string, StylePick> {
  const latest = new Map<string, StylePick>();
  for (const pick of picks) {
    if (!latest.has(pick.authorName)) latest.set(pick.authorName, pick);
  }
  return latest;
}
