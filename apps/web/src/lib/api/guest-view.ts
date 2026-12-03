/**
 * A page opened from a guest link (`?guest=1`) acts as that guest on every API call, as
 * /api/site-context does, even if the browser also holds a workbench session for the project. The
 * server reads the same flag and ignores the workbench session for that request; it only narrows access.
 */
function isGuestView(): boolean {
  if (typeof window === 'undefined') return false;
  const guest = new URLSearchParams(window.location.search).get('guest');
  return guest === '1' || guest === 'true';
}

/** Adds `guest=1` to a same-origin `/api/` URL while the page is a guest view; other URLs pass through. */
export function withGuestView(url: string): string {
  if (!isGuestView() || !url.startsWith('/api/')) return url;
  const parsed = new URL(url, window.location.origin);
  parsed.searchParams.set('guest', '1');
  return parsed.pathname + parsed.search + parsed.hash;
}
