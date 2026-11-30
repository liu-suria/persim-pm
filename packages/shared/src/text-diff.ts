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
  approximate: boolean;
}

/** Bound the LCS matrix after trimming shared content. Historical API consumers
 * get at most 1,500 lines per side; the workbench also compares document tails. */
export function computeLineDiff(oldText: string, newText: string, maxLines = 1500): TextDiffSummary {
  const before = oldText.split(/\r?\n/);
  const after = newText.split(/\r?\n/);
  const truncated = before.length > maxLines || after.length > maxLines;
  const a = truncated ? before.slice(0, maxLines) : before;
  const b = truncated ? after.slice(0, maxLines) : after;
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(a.length, b.length) - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix])
    suffix++;
  const m = a.length - prefix - suffix;
  const n = b.length - prefix - suffix;
  const matrixBudget = Number.isFinite(maxLines) ? 1500 * 1500 : 600_000;
  const approximate = m * n > matrixBudget;
  const stride = n + 1;
  const lengths = new Uint32Array(approximate || !m || !n ? 0 : (m + 1) * stride);

  for (let i = lengths.length ? m - 1 : -1; i >= 0; i -= 1) {
    const row = i * stride;
    for (let j = n - 1; j >= 0; j -= 1) {
      const cell = row + j;
      if (a[prefix + i] === b[prefix + j]) {
        lengths[cell] = lengths[cell + stride + 1] + 1;
      } else {
        lengths[cell] = Math.max(lengths[cell + stride], lengths[cell + 1]);
      }
    }
  }

  const lines: TextDiffLine[] = [];
  for (let k = 0; k < prefix; k++) {
    lines.push({ type: 'equal', text: a[k], oldLineNo: k + 1, newLineNo: k + 1 });
  }
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = prefix + suffix;

  while (i < m && j < n) {
    if (a[prefix + i] === b[prefix + j]) {
      lines.push({ type: 'equal', text: a[prefix + i], oldLineNo: prefix + i + 1, newLineNo: prefix + j + 1 });
      unchangedCount += 1;
      i += 1;
      j += 1;
    } else if (approximate || lengths[(i + 1) * stride + j] >= lengths[i * stride + j + 1]) {
      lines.push({ type: 'remove', text: a[prefix + i], oldLineNo: prefix + i + 1, newLineNo: null });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ type: 'add', text: b[prefix + j], oldLineNo: null, newLineNo: prefix + j + 1 });
      addedCount += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ type: 'remove', text: a[prefix + i], oldLineNo: prefix + i + 1, newLineNo: null });
    removedCount += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ type: 'add', text: b[prefix + j], oldLineNo: null, newLineNo: prefix + j + 1 });
    addedCount += 1;
    j += 1;
  }

  for (let k = suffix; k > 0; k--) {
    lines.push({ type: 'equal', text: a[a.length - k], oldLineNo: a.length - k + 1, newLineNo: b.length - k + 1 });
  }
  return { approximate, truncated, lines, added: addedCount, removed: removedCount, unchanged: unchangedCount };
}
