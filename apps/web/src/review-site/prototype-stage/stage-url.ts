type StageEntry = { code: string; title: string; file: string };

/**
 * The sub-screen named by `entry`: first in the stage's own query params, then in the address bar —
 * but only when the address bar's `page` and `req` (if present) point at this page and requirement.
 */
export function matchEntryFromUrl<E extends StageEntry>({ queryParams, search, page, requirement, pageEntries }: {
  queryParams: string;
  search: string;
  page: { id: string; code: string };
  requirement: { id: string; code: string } | null;
  pageEntries: E[];
}): E | undefined {
  const matches = (key: string | undefined) =>
    pageEntries.find(e => e.file.toLowerCase() === key || e.code.toLowerCase() === key);
  const qpFile = new URLSearchParams(queryParams.replace(/^\?/, '')).get('entry')?.toLowerCase();
  if (qpFile) {
    const matched = matches(qpFile);
    if (matched) return matched;
  }
  const params = new URLSearchParams(search);
  const resource = params.get('page')?.toLowerCase();
  const req = params.get('req')?.toLowerCase();
  if (resource && resource !== page.id.toLowerCase() && resource !== page.code.toLowerCase()) return undefined;
  if (req && requirement && req !== requirement.id.toLowerCase() && req !== requirement.code.toLowerCase()) return undefined;
  return matches(params.get('entry')?.toLowerCase());
}

/** Sets (or with null removes) one query parameter in place, without a history entry. */
export function replaceUrlSearchParam(name: string, value: string | null) {
  try {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
    const nextRelative = `${url.pathname}${url.search}${url.hash}`;
    const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextRelative !== currentRelative) window.history.replaceState(null, '', nextRelative);
  } catch {
    // ignore URL update errors
  }
}
