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

export function extractEntryLastSegment(title: string): string {
  return (
    String(title ?? '')
      .split(/\s*(?:→|->|>|\/)\s*/)
      .map(s => s.trim())
      .filter(Boolean)
      .pop() || String(title ?? '').trim()
  );
}

export function normalizePageEntries(
  rawEntries: ReviewPageEntry[] | undefined,
  pageTitle: string
): ReviewPageEntry[] {
  const raw = rawEntries ?? [];
  const rank = (label: string, code: string, file: string, idx: number) => {
    const f = file.split('/').pop()?.toLowerCase() ?? '';
    const sm = f.match(/^screen-?(\d+)\.html?$/i);
    if (sm) return 100 + Number(sm[1]);
    if (/^state-/i.test(f)) return 200 + idx;
    const c = code.toUpperCase();
    // Canonical PC/admin sub-view order: 列表 -> 详情 -> 新增 -> 编辑 -> 配置/其他 -> 弹窗汇总
    if (f === 'list.html' || f === 'index.html' || /(?:^|[-_])(INDEX|LIST|MAIN)$/.test(c) || /列表$/.test(label) || label === pageTitle) return 0;
    if (f === 'detail.html' || f === 'view.html' || /(?:^|[-_])(DETAIL|VIEW)$/.test(c) || /详情|查看/.test(label)) return 1;
    if (/^(?:create|new|add)\.html?$/.test(f) || /(?:^|[-_])(CREATE|NEW|ADD)$/.test(c) || /新建|新增|添加|创建/.test(label)) return 2;
    if (/^edit\.html?$/.test(f) || /(?:^|[-_])EDIT$/.test(c) || /编辑|修改/.test(label)) return 3;
    if (/^(?:dialog|dialogs|modal|modals|popup)\.html?$/.test(f) || /(?:^|[-_])(DIALOG|DIALOGS|MODAL|MODALS)$/.test(c) || /弹窗/.test(label)) return 5;
    return 4;
  };
  const mapped = raw.map((e, idx) => {
    const label = extractEntryLastSegment(e.title) || e.code || e.file;
    return { ...e, title: label, idx, r: rank(label, e.code || '', e.file || '', idx) };
  });
  mapped.sort((a, b) => a.r - b.r || a.idx - b.idx);
  // v2.14.1: a sub-screen's identity is its file, never its (shortened) title — 「线下 / 详情」 and
  // 「线上 / 详情」 are two screens. Same-named screens get their parent segment back so they read apart.
  const seen = new Set<string>();
  const unique = mapped.filter(e => {
    const key = e.file || e.code || e.title;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const labelCount = new Map<string, number>();
  for (const e of unique) labelCount.set(e.title, (labelCount.get(e.title) ?? 0) + 1);
  return unique.map(({ code, title, file, idx }) => {
    if ((labelCount.get(title) ?? 0) < 2) return { code, title, file };
    const parts = String(raw[idx]?.title ?? '')
      .split(/\s*(?:→|->|>|\/)\s*/)
      .map(x => x.trim())
      .filter(Boolean);
    return { code, title: parts.length >= 2 ? parts.slice(-2).join(' / ') : title, file };
  });
}

function normalizeScreenTitle(title: string): string {
  return extractEntryLastSegment(title)
    .replace(/^\s*\d+\s*[.、．)\-]\s*/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeScreenCodeSuffix(code: string): string {
  const upper = String(code ?? '').trim().toUpperCase();
  if (!upper) return '';
  const screenMatch = upper.match(/(?:^|[-_])SCREEN[-_]?(\d+)$/);
  if (screenMatch) return `SCREEN-${Number(screenMatch[1])}`;
  const subViewMatch = upper.match(
    /(?:^|[-_])(INDEX|LIST|CREATE|NEW|ADD|EDIT|DETAIL|VIEW|DIALOGS?|MODAL)$/
  );
  if (subViewMatch) return subViewMatch[1];
  const shortScreenMatch = upper.match(/(?:^|[-_])(S\d+)$/);
  if (shortScreenMatch) return shortScreenMatch[1];
  return upper;
}

function normalizeEntryFile(file: string): string {
  return String(file ?? '')
    .trim()
    .replace(/^\.\//, '')
    .toLowerCase();
}

export function alignVersionEntries(
  leftEntries: ReviewPageEntry[],
  rightEntries: ReviewPageEntry[]
): AlignedVersionResult {
  const leftToRight = new Map<number, number>();
  const rightMatched = new Set<number>();

  // Priority 1: Normalized title match (trim, ignore leading "1. " numbering)
  const leftTitles = leftEntries.map(e => normalizeScreenTitle(e.title));
  const rightTitles = rightEntries.map(e => normalizeScreenTitle(e.title));
  for (let li = 0; li < leftEntries.length; li++) {
    const lt = leftTitles[li];
    if (!lt) continue;
    for (let ri = 0; ri < rightEntries.length; ri++) {
      if (rightMatched.has(ri)) continue;
      if (rightTitles[ri] === lt) {
        leftToRight.set(li, ri);
        rightMatched.add(ri);
        break;
      }
    }
  }

  // Priority 2: Normalized code suffix match (e.g. SCREEN-6)
  const leftCodes = leftEntries.map(e => normalizeScreenCodeSuffix(e.code));
  const rightCodes = rightEntries.map(e => normalizeScreenCodeSuffix(e.code));
  for (let li = 0; li < leftEntries.length; li++) {
    if (leftToRight.has(li)) continue;
    const lc = leftCodes[li];
    if (!lc) continue;
    for (let ri = 0; ri < rightEntries.length; ri++) {
      if (rightMatched.has(ri)) continue;
      if (rightCodes[ri] === lc) {
        leftToRight.set(li, ri);
        rightMatched.add(ri);
        break;
      }
    }
  }

  // Priority 3: Exact file match (only if neither side matched by title or code)
  const leftFiles = leftEntries.map(e => normalizeEntryFile(e.file));
  const rightFiles = rightEntries.map(e => normalizeEntryFile(e.file));
  for (let li = 0; li < leftEntries.length; li++) {
    if (leftToRight.has(li)) continue;
    const lf = leftFiles[li];
    if (!lf) continue;
    for (let ri = 0; ri < rightEntries.length; ri++) {
      if (rightMatched.has(ri)) continue;
      if (rightFiles[ri] === lf) {
        leftToRight.set(li, ri);
        rightMatched.add(ri);
        break;
      }
    }
  }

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
