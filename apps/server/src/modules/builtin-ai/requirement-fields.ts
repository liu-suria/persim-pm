const PLACEHOLDER_RE = /^(?:无|暂无|无明确|暂无明确|无特殊|n\/a|none|null|-+|—+)$/i;
// Important: `\.(?!\d)` avoids stripping decimals like `99.9%`!
const LEADING_PREFIX_RE =
  /^\s*(?:[-*•·▪▫◦]|(?:\[\s*)?(?:AC|ac|指标|条款|规则)?\s*\d+(?:\.(?!\d)|[\])】、:：])|[(（]\s*\d+\s*[)）]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/;

// Protect thousands-separator commas inside numbers (e.g. 1,000 or 10,000.5) before splitting on commas.
function splitSafeTokens(text: string): string[] {
  const withoutLeading = text.replace(LEADING_PREFIX_RE, '');
  const protectedThousands = withoutLeading.replace(/(\d),(?=\d{3}(?!\d))/g, '$1\uE000');
  return protectedThousands
    .split(/(?:\r?\n|;|；|,|，|、|\||(?:\s+\/\s+))+/)
    .map(part => part.replace(/\uE000/g, ','));
}

function stripMarkdownNoise(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function objectItemToString(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const name = obj.name ?? obj.metric ?? obj.label ?? obj.role ?? obj.title ?? obj.item;
    const target = obj.target ?? obj.value ?? obj.goal ?? obj.threshold ?? obj.criteria ?? obj.description;
    if (typeof name === 'string' && typeof target === 'string' && name.trim() && target.trim()) {
      return `${name.trim()} ${target.trim()}`;
    }
    const single = [name, target, obj.text, obj.content].find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    if (single) return single.trim();
  }
  return '';
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function normalizePlainParagraph(val: unknown): string {
  if (typeof val === 'string') {
    const cleaned = stripMarkdownNoise(val).trim();
    return PLACEHOLDER_RE.test(cleaned) ? '' : cleaned;
  }
  if (Array.isArray(val)) {
    return val
      .map(v => stripMarkdownNoise(objectItemToString(v)))
      .filter(s => s && !PLACEHOLDER_RE.test(s))
      .join('\n');
  }
  return '';
}

/**
 * Normalizes metrics into crisp, comma-safe short items so joining with `，` and
 * re-splitting by comma on save never breaks an item in half.
 */
function normalizeListItems(value: unknown, limit: number, clean: (item: string) => string): string[] {
  const entries = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const items: string[] = [];
  for (const entry of entries) {
    for (const part of splitSafeTokens(stripMarkdownNoise(objectItemToString(entry)))) {
      const item = clean(part.replace(LEADING_PREFIX_RE, '').replace(/[。.;；,，、]+$/g, '').trim());
      if (item && !PLACEHOLDER_RE.test(item)) items.push(item);
    }
  }
  return dedupeStrings(items).slice(0, limit);
}

export function normalizeMetricsList(val: unknown, maxCount = 6): string[] {
  return normalizeListItems(val, maxCount, item => item.replace(/\s+/g, ' '));
}

/** Long parenthetical biographies are omitted from concise role names. */
export function normalizeTargetUsersList(val: unknown, maxCount = 8): string[] {
  return normalizeListItems(val, maxCount, item => {
    const parenthetical = item.match(/^([^（(]{2,16})\s*[（(]([^）)]{10,})[）)]$/);
    return parenthetical ? parenthetical[1].trim() : item;
  });
}

/**
 * Normalizes multi-item scope/feature fields into clean `1. xxx\n2. yyy` numbered lines.
 */
export function normalizeNumberedLines(val: unknown, maxCount = 10): string {
  const rawItems: string[] = [];
  const pushLine = (raw: string) => {
    const cleaned = stripMarkdownNoise(raw);
    if (!cleaned) return;
    // First split by newline; if single long line has inline "1. ... 2. ..." or "；", split cleanly
    const lines = cleaned.includes('\n')
      ? cleaned.split(/\r?\n/)
      : cleaned.split(/(?:[;；]+|(?=\s+\d+[.、)]\s+))/);
    for (const line of lines) {
      const item = line
        .replace(LEADING_PREFIX_RE, '')
        .replace(/[;；]+$/g, '')
        .trim();
      if (item && !PLACEHOLDER_RE.test(item)) {
        rawItems.push(item);
      }
    }
  };

  if (Array.isArray(val)) {
    for (const entry of val) {
      pushLine(objectItemToString(entry));
    }
  } else if (typeof val === 'string') {
    pushLine(val);
  }

  const deduped = dedupeStrings(rawItems).slice(0, maxCount);
  if (deduped.length === 0) return '';
  return deduped.map((item, idx) => `${idx + 1}. ${item}`).join('\n');
}

export function normalizeAcceptanceList(val: unknown, maxCount = 10): string[] {
  const rawItems: string[] = [];
  const pushLine = (raw: string) => {
    const cleaned = stripMarkdownNoise(raw);
    if (!cleaned) return;
    for (const line of cleaned.split(/\r?\n/)) {
      const item = line.replace(LEADING_PREFIX_RE, '').trim();
      if (item && !PLACEHOLDER_RE.test(item)) {
        rawItems.push(item);
      }
    }
  };

  if (Array.isArray(val)) {
    for (const entry of val) {
      pushLine(objectItemToString(entry));
    }
  } else if (typeof val === 'string') {
    pushLine(val);
  }
  return dedupeStrings(rawItems).slice(0, maxCount);
}
