/** One screen of a page: a view of its v2 package (`file` is the view key). */
export interface SubViewEntryLike {
  code?: string | null;
  title?: string | null;
  file: string;
}

/**
 * Canonical screen codes for a page's views: a single-view page keeps its plain page code; each view of a
 * multi-view page is `{pageCode}-{VIEWKEY}` (unique by construction: view keys are unique in a package).
 */
export function resolvePageEntryCodes<T extends SubViewEntryLike>(
  pageCode: string,
  entries: T[]
): Array<T & { resolvedCode: string }> {
  const base = String(pageCode ?? '').trim();
  return entries.map(entry => ({
    ...entry,
    resolvedCode: entries.length <= 1 || !base ? base || String(entry.code ?? '').trim() : `${base}-${String(entry.file).trim().toUpperCase()}`,
  }));
}

/** The view a page opens on: its default view, which the server lists first. */
export function getPrimaryPageEntry<T extends SubViewEntryLike>(entries: T[] | undefined): T | null {
  return entries?.[0] ?? null;
}
