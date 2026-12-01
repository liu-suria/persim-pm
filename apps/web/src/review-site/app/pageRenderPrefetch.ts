/**
 * Lightweight hover-intent prefetcher for prototype `/render` URLs.
 * Debounces rapid mouse sweeps (80ms) so moving across a list doesn't fire
 * wasted requests, respects Save-Data / 2G connections, and strictly deduplicates.
 */
const MAX_PREFETCHED = 64;
const HOVER_INTENT_MS = 80;
const prefetchedUrls = new Set<string>();
let pendingTimer: number | null = null;

function isConstrainedNetwork(): boolean {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!conn) return false;
  return Boolean(conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g');
}

export function prefetchPageRender(url: string | null | undefined): void {
  if (!url || typeof window === 'undefined' || prefetchedUrls.has(url) || isConstrainedNetwork()) return;
  if (pendingTimer !== null) {
    window.clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  pendingTimer = window.setTimeout(() => {
    pendingTimer = null;
    if (prefetchedUrls.has(url)) return;
    if (prefetchedUrls.size >= MAX_PREFETCHED) {
      const oldest = prefetchedUrls.values().next().value;
      if (oldest) prefetchedUrls.delete(oldest);
    }
    prefetchedUrls.add(url);
    void fetch(url, { credentials: 'same-origin', priority: 'low' } as RequestInit).catch(() => {
      prefetchedUrls.delete(url);
    });
  }, HOVER_INTENT_MS);
}
