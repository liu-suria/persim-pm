/**
 * ETag-validated cache for review-data (localStorage), extracted from ReviewSiteApp.
 *
 * Keys: `suria:review-cache:<version>:<projectId>:<principal>`. Bump CACHE_VERSION whenever
 * the review-data payload shape or the server ETag salt changes; older keys are pruned.
 */
const REVIEW_CACHE_ROOT = 'suria:review-cache:';
// v276: page notifications are no longer cached (see writeReviewCache).
const CACHE_VERSION = 'v276';
const REVIEW_CACHE_PREFIX = `${REVIEW_CACHE_ROOT}${CACHE_VERSION}:`;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface CachedReviewData<T> {
  etag: string | null;
  data: T;
}

export function reviewCacheKey(projectId: string, principal: string | null | undefined): string {
  return `${REVIEW_CACHE_PREFIX}${projectId}:${principal || 'anon'}`;
}

function listReviewCacheKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(REVIEW_CACHE_ROOT)) keys.push(key);
    }
  } catch {
    // storage unavailable
  }
  return keys;
}

function removeKey(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** Drop caches written by older releases (their payload shape / ETag salt differ). */
export function pruneStaleReviewCaches(): void {
  for (const key of listReviewCacheKeys()) {
    if (!key.startsWith(REVIEW_CACHE_PREFIX)) removeKey(key);
  }
}

/** Remove every cached principal of a project (logout / account switch). */
export function clearReviewCaches(projectId: string): void {
  for (const key of listReviewCacheKeys()) {
    if (key.includes(`:${projectId}:`)) removeKey(key);
  }
}

export function readReviewCache<T>(key: string): CachedReviewData<T> | null {
  try {
    const stored = window.localStorage.getItem(key);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as { etag?: string; data?: T; ts?: number };
    if (!parsed?.data || !parsed.ts || Date.now() - parsed.ts >= MAX_AGE_MS) return null;
    return { etag: parsed.etag || null, data: parsed.data };
  } catch {
    return null;
  }
}

export function writeReviewCache<T>(key: string, etag: string | null | undefined, data: T): void {
  try {
    // v2.13.4: page notifications may name pages a reader later loses access to. They are only shown from a
    // fresh server response, never from this cache (the spec panel fetches them, server-filtered, instead).
    const stored =
      data && typeof data === 'object' && 'pageNotifications' in (data as object)
        ? { ...(data as object), pageNotifications: undefined }
        : data;
    window.localStorage.setItem(key, JSON.stringify({ etag: etag || undefined, data: stored, ts: Date.now() }));
  } catch {
    // ignore quota errors
  }
}

export function removeReviewCache(key: string): void {
  removeKey(key);
}
