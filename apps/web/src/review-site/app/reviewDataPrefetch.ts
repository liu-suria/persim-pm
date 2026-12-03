/**
 * One-shot in-flight prefetch for `review-data?lite=1` started alongside `getSiteContext`
 * so cold opens of `/preview/:slug` or formal review hosts don't wait for 3 serial hops.
 */
import { withGuestView } from '../../lib/api/guest-view';

interface PrefetchEntry {
  key: string;
  startedAt: number;
  promise: Promise<Response | null>;
}

let inFlight: PrefetchEntry | null = null;
const MAX_PREFETCH_AGE_MS = 10_000;

export function prefetchReviewData(projectId: string, isInternalPreview: boolean): void {
  const pid = projectId.trim();
  if (!pid) return;
  const key = `${pid}:${isInternalPreview ? 'live' : 'formal'}`;
  if (inFlight && inFlight.key === key && Date.now() - inFlight.startedAt < MAX_PREFETCH_AGE_MS) {
    return;
  }
  const sourceQuery = isInternalPreview ? '&source=live' : '';
  const promise = fetch(withGuestView(`/api/projects/${encodeURIComponent(pid)}/review-data?lite=1${sourceQuery}`), {
    credentials: 'include',
  })
    .then(res => (res.ok ? res : null))
    .catch(() => null);
  inFlight = { key, startedAt: Date.now(), promise };
}

export function consumePrefetchedReviewData(
  projectId: string,
  isInternalPreview: boolean
): Promise<Response | null> | null {
  if (!inFlight) return null;
  const key = `${projectId.trim()}:${isInternalPreview ? 'live' : 'formal'}`;
  const entry = inFlight;
  inFlight = null;
  if (entry.key !== key || Date.now() - entry.startedAt > MAX_PREFETCH_AGE_MS) {
    return null;
  }
  return entry.promise;
}

/** Drops any in-flight prefetch, for example when the signed-in identity may have changed. */
export function discardPrefetchedReviewData(): void {
  inFlight = null;
}
