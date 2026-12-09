import type { ReviewPageEntry } from './types';

export type AlignedScreenStatus = 'shared' | 'added' | 'removed';

export interface AlignedScreenRow {
  key: string;
  status: AlignedScreenStatus;
  title: string;
  leftEntry: ReviewPageEntry | null;
  rightEntry: ReviewPageEntry | null;
}

export interface AlignedVersionResult {
  rows: AlignedScreenRow[];
  counts: {
    total: number;
    shared: number;
    added: number;
    removed: number;
  };
}

function extractEntryLastSegment(title: string): string {
  return (
    String(title ?? '')
      .split(/\s*(?:→|->|>|\/)\s*/)
      .map(s => s.trim())
      .filter(Boolean)
      .pop() || String(title ?? '').trim()
  );
}

/**
 * A page's screens as the reader sees them: its package views in package order (default first), one per
 * view key. Same-titled screens get their parent title segment back so they read apart.
 */
export function normalizePageEntries(
  rawEntries: ReviewPageEntry[] | undefined,
  _pageTitle?: string
): ReviewPageEntry[] {
  const seen = new Set<string>();
  const unique = (rawEntries ?? []).filter(e => {
    if (!e.file || seen.has(e.file)) return false;
    seen.add(e.file);
    return true;
  });
  const labels = unique.map(e => extractEntryLastSegment(e.title) || e.code || e.file);
  const labelCount = new Map<string, number>();
  for (const label of labels) labelCount.set(label, (labelCount.get(label) ?? 0) + 1);
  return unique.map(({ code, title, file }, i) => {
    const label = labels[i];
    if ((labelCount.get(label) ?? 0) < 2) return { code, title: label, file };
    const parts = String(title ?? '').split(/\s*(?:→|->|>|\/)\s*/).map(x => x.trim()).filter(Boolean);
    return { code, title: parts.length >= 2 ? parts.slice(-2).join(' / ') : label, file };
  });
}

function normalizeScreenTitle(title: string): string {
  return extractEntryLastSegment(title)
    .replace(/^\s*\d+\s*[.、．)\-]\s*/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Pairs `left` index to `right` index for the first unmatched pair whose keys are equal. */
function matchBy(
  left: string[],
  right: string[],
  leftToRight: Map<number, number>,
  rightMatched: Set<number>
) {
  for (let li = 0; li < left.length; li++) {
    if (leftToRight.has(li) || !left[li]) continue;
    for (let ri = 0; ri < right.length; ri++) {
      if (rightMatched.has(ri) || right[ri] !== left[li]) continue;
      leftToRight.set(li, ri);
      rightMatched.add(ri);
      break;
    }
  }
}

export function alignVersionEntries(
  leftEntries: ReviewPageEntry[],
  rightEntries: ReviewPageEntry[]
): AlignedVersionResult {
  const leftToRight = new Map<number, number>();
  const rightMatched = new Set<number>();

  // A view keeps its key across versions; a renamed key still lines up by its title.
  matchBy(leftEntries.map(e => e.file), rightEntries.map(e => e.file), leftToRight, rightMatched);
  matchBy(leftEntries.map(e => normalizeScreenTitle(e.title)), rightEntries.map(e => normalizeScreenTitle(e.title)), leftToRight, rightMatched);

  // Build aligned rows in natural flow order
  const rows: AlignedScreenRow[] = [];
  const emittedRight = new Set<number>();
  let nextRightIdx = 0;

  for (let li = 0; li < leftEntries.length; li++) {
    const leftEntry = leftEntries[li];
    const matchedRi = leftToRight.get(li);
    if (matchedRi !== undefined) {
      while (nextRightIdx < matchedRi) {
        if (!rightMatched.has(nextRightIdx) && !emittedRight.has(nextRightIdx)) {
          const rightOnly = rightEntries[nextRightIdx];
          emittedRight.add(nextRightIdx);
          rows.push({
            key: `removed:${rightOnly.file || nextRightIdx}`,
            status: 'removed',
            title: rightOnly.title || rightOnly.code || rightOnly.file,
            leftEntry: null,
            rightEntry: rightOnly,
          });
        }
        nextRightIdx++;
      }
      const rightEntry = rightEntries[matchedRi];
      emittedRight.add(matchedRi);
      rows.push({
        key: `shared:${leftEntry.file || li}::${rightEntry.file || matchedRi}`,
        status: 'shared',
        title:
          leftEntry.title ||
          rightEntry.title ||
          leftEntry.code ||
          rightEntry.code ||
          leftEntry.file,
        leftEntry,
        rightEntry,
      });
      nextRightIdx = Math.max(nextRightIdx, matchedRi + 1);
    } else {
      rows.push({
        key: `added:${leftEntry.file || li}`,
        status: 'added',
        title: leftEntry.title || leftEntry.code || leftEntry.file,
        leftEntry,
        rightEntry: null,
      });
    }
  }

  for (let ri = 0; ri < rightEntries.length; ri++) {
    if (!rightMatched.has(ri) && !emittedRight.has(ri)) {
      const rightOnly = rightEntries[ri];
      emittedRight.add(ri);
      rows.push({
        key: `removed:${rightOnly.file || ri}`,
        status: 'removed',
        title: rightOnly.title || rightOnly.code || rightOnly.file,
        leftEntry: null,
        rightEntry: rightOnly,
      });
    }
  }

  let shared = 0;
  let added = 0;
  let removed = 0;
  for (const row of rows) {
    if (row.status === 'shared') shared++;
    else if (row.status === 'added') added++;
    else removed++;
  }

  return {
    rows,
    counts: {
      total: rows.length,
      shared,
      added,
      removed,
    },
  };
}
