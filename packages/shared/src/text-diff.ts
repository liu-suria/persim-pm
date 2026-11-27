export interface TextDiffLine {
  type: 'equal' | 'add' | 'remove';
  text: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface TextDiffSummary {
  lines: TextDiffLine[];
  added: number;
  removed: number;
  unchanged: number;
  truncated: boolean;
}

const MAX_LCS_LINES = 1500;

/**
 * Zero-dependency deterministic line-level diff (LCS with safe cap for huge documents).
 */
export function computeLineDiff(beforeText: string, afterText: string): TextDiffSummary {
  const aAll = beforeText.replace(/\r\n/g, '\n').split('\n');
  const bAll = afterText.replace(/\r\n/g, '\n').split('\n');
  const truncated = aAll.length > MAX_LCS_LINES || bAll.length > MAX_LCS_LINES;
  const a = truncated ? aAll.slice(0, MAX_LCS_LINES) : aAll;
  const b = truncated ? bAll.slice(0, MAX_LCS_LINES) : bAll;

  const m = a.length;
  const n = b.length;

  // Trim common prefix & suffix to keep DP matrix tiny on typical edits
  let prefix = 0;
  while (prefix < m && prefix < n && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < m - prefix && suffix < n - prefix && a[m - 1 - suffix] === b[n - 1 - suffix]) suffix++;

  const midA = a.slice(prefix, m - suffix);
  const midB = b.slice(prefix, n - suffix);
  const mm = midA.length;
  const nn = midB.length;

  const lines: TextDiffLine[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;

  for (let i = 0; i < prefix; i++) {
    lines.push({ type: 'equal', text: a[i]!, oldLineNo: i + 1, newLineNo: i + 1 });
    unchanged++;
  }

  if (mm === 0) {
    for (let j = 0; j < nn; j++) {
      lines.push({ type: 'add', text: midB[j]!, oldLineNo: null, newLineNo: prefix + j + 1 });
      added++;
    }
  } else if (nn === 0) {
    for (let i = 0; i < mm; i++) {
      lines.push({ type: 'remove', text: midA[i]!, oldLineNo: prefix + i + 1, newLineNo: null });
      removed++;
    }
  } else {
    // Classic LCS DP over trimmed middle slice
    const dp: Uint16Array[] = Array.from({ length: mm + 1 }, () => new Uint16Array(nn + 1));
    for (let i = mm - 1; i >= 0; i--) {
      const row = dp[i]!;
      const nextRow = dp[i + 1]!;
      for (let j = nn - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          row[j] = nextRow[j + 1]! + 1;
        } else {
          row[j] = Math.max(nextRow[j]!, row[j + 1]!);
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < mm && j < nn) {
      if (midA[i] === midB[j]) {
        lines.push({ type: 'equal', text: midA[i]!, oldLineNo: prefix + i + 1, newLineNo: prefix + j + 1 });
        unchanged++;
        i++;
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        lines.push({ type: 'remove', text: midA[i]!, oldLineNo: prefix + i + 1, newLineNo: null });
        removed++;
        i++;
      } else {
        lines.push({ type: 'add', text: midB[j]!, oldLineNo: null, newLineNo: prefix + j + 1 });
        added++;
        j++;
      }
    }
    while (i < mm) {
      lines.push({ type: 'remove', text: midA[i]!, oldLineNo: prefix + i + 1, newLineNo: null });
      removed++;
      i++;
    }
    while (j < nn) {
      lines.push({ type: 'add', text: midB[j]!, oldLineNo: null, newLineNo: prefix + j + 1 });
      added++;
      j++;
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = m - suffix + k;
    const newIdx = n - suffix + k;
    lines.push({ type: 'equal', text: a[oldIdx]!, oldLineNo: oldIdx + 1, newLineNo: newIdx + 1 });
    unchanged++;
  }

  return { lines, added, removed, unchanged, truncated };
}
