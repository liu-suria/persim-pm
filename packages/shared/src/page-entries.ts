export interface SubViewEntryLike {
  code?: string | null;
  title?: string | null;
  file: string;
}

function inferSemanticSuffix(entry: SubViewEntryLike, index: number): string {
  const fileBase = String(entry.file ?? '')
    .split('/')
    .pop()
    ?.replace(/\.html?$/i, '')
    .trim()
    .toLowerCase() ?? '';
  const title = String(entry.title ?? '').trim();

  if (fileBase === 'list' || /列表$/.test(title)) return 'LIST';
  if (/^(create|new|add)$/.test(fileBase) || /新建|新增|添加|创建/.test(title)) return 'CREATE';
  if (/^edit$/.test(fileBase) || /编辑|修改/.test(title)) return 'EDIT';
  if (/^(detail|view)$/.test(fileBase) || /详情|查看/.test(title)) return 'DETAIL';
  if (/^(config|setting|settings)$/.test(fileBase) || /配置|设置/.test(title)) return 'CONFIG';
  if (/^(dialog|dialogs|modal|modals|popup)$/.test(fileBase) || /弹窗/.test(title)) return 'DIALOGS';
  if (/^empty$/.test(fileBase) || /空态|无数据|无订单|暂无/.test(title)) return 'EMPTY';
  if (/^(error|fail|failed)$/.test(fileBase) || /异常|失败|报错/.test(title)) return 'ERROR';
  if (/^loading$/.test(fileBase) || /加载/.test(title)) return 'LOADING';
  if (/^(success|done|complete)$/.test(fileBase) || /成功|已完成/.test(title)) return 'SUCCESS';

  if (index === 0 || /^(index|main|default|home)$/.test(fileBase) || /默认|主态|主视图/.test(title)) {
    return 'MAIN';
  }

  const screenMatch = fileBase.match(/^screen[-_]?(\d+)$/i);
  if (screenMatch) {
    return `S${Number(screenMatch[1])}`;
  }

  const slug = fileBase
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
  if (slug && slug.length <= 16) {
    return slug;
  }

  return `S${index + 1}`;
}

/**
 * Resolve a single sub-view's canonical code relative to its parent page code.
 * - Single-entry pages keep their plain `pageCode` (e.g. `OP-023-v1`, `C-009-v1`).
 * - Multi-entry pages always produce `{pageCode}-{SUFFIX}` (e.g. `OP-023-v1-LIST`, `C-009-v1-MAIN`, `C-009-v1-EMPTY`).
 */
export function resolveEntrySubCode(
  pageCode: string,
  entry: SubViewEntryLike,
  index: number,
  totalEntries: number
): string {
  const base = String(pageCode ?? '').trim();
  if (!base) return String(entry.code ?? '').trim();
  if (totalEntries <= 1) return base;

  const rawCode = String(entry.code ?? '').trim();
  if (rawCode) {
    const upperBase = base.toUpperCase();
    const upperRaw = rawCode.toUpperCase();

    // Already prefixed with `{pageCode}-...`
    if (upperRaw.startsWith(`${upperBase}-`)) {
      const rest = rawCode
        .slice(base.length + 1)
        .trim()
        .replace(/^(?:[A-Za-z]{1,4}-(?:[A-Za-z]{1,3})?\d{1,4}(?:-v\d+)?-)+/i, '')
        .replace(/^[-_]+|[-_]+$/g, '')
        .toUpperCase();
      if (rest) return `${base}-${rest}`;
    }

    // Strip any stale/duplicated page-code or legacy module-code prefixes
    // (e.g. `OP-011-v1-NET-007-LIST` -> `LIST`, `SP-006-v1-OP-SP02-DETAIL` -> `DETAIL`, `M-050-v1-PWD-ERR` -> `PWD-ERR`)
    const stripped = rawCode
      .replace(/^(?:[A-Za-z]{1,4}-(?:[A-Za-z]{1,3})?\d{1,4}(?:-v\d+)?-)+/i, '')
      .replace(/^[-_]+|[-_]+$/g, '')
      .replace(/^screen[-_]?(\d+)$/i, 'S$1')
      .toUpperCase();

    if (stripped && stripped !== upperBase && /^[A-Z0-9_-]{1,16}$/.test(stripped)) {
      return `${base}-${stripped}`;
    }
  }

  return `${base}-${inferSemanticSuffix(entry, index)}`;
}

/**
 * Assign guaranteed-unique canonical sub-view codes for all entries of a page.
 */
export function resolvePageEntryCodes<T extends SubViewEntryLike>(
  pageCode: string,
  entries: T[]
): Array<T & { resolvedCode: string }> {
  const total = entries.length;
  const used = new Set<string>();
  return entries.map((entry, idx) => {
    const candidate = resolveEntrySubCode(pageCode, entry, idx, total);
    let finalCode = candidate;
    if (total > 1 && used.has(finalCode.toUpperCase())) {
      let n = 2;
      while (used.has(`${candidate}-${n}`.toUpperCase())) n++;
      finalCode = `${candidate}-${n}`;
    }
    used.add(finalCode.toUpperCase());
    return { ...entry, resolvedCode: finalCode };
  });
}

/**
 * Pick the primary (main flow) entry of a page for gallery / storyboard views.
 */
export function getPrimaryPageEntry<T extends SubViewEntryLike>(
  entries: T[] | undefined,
  fallbackFile?: string | null
): T | null {
  if (!entries || entries.length === 0) return null;
  const mainByCode = entries.find(e => /-(MAIN|INDEX|LIST)$/i.test(String(e.code ?? '').trim()));
  if (mainByCode) return mainByCode;
  if (fallbackFile) {
    const matchFallback = entries.find(e => e.file === fallbackFile);
    if (matchFallback) return matchFallback;
  }
  return entries[0];
}
