/**
 * Lightweight hover-intent prefetcher for prototype `/render` URLs.
 * Warms both server-side `renderedHtmlCache` and browser ETag cache during
 * the 150–300ms hover-to-click interval; strictly deduplicated per URL.
 */
const MAX_PREFETCHED = 64;
const prefetchedUrls = new Set<string>();

export function prefetchPageRender(url: string | null | undefined): void {
  if (!url || typeof window === 'undefined' || prefetchedUrls.has(url)) return;
  if (prefetchedUrls.size >= MAX_PREFETCHED) {
    const oldest = prefetchedUrls.values().next().value;
    if (oldest) prefetchedUrls.delete(oldest);
  }
  prefetchedUrls.add(url);
  void fetch(url, { credentials: 'same-origin', priority: 'low' } as RequestInit).catch(() => {
    prefetchedUrls.delete(url);
  });
}
