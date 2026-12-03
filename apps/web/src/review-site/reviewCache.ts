/**
 * ETag-validated cache for review-data (localStorage), extracted from ReviewSiteApp.
 *
 * Keys: `suria:review-cache:<version>:<projectId>:<principal>`. Bump CACHE_VERSION whenever
 * the review-data payload shape or the server ETag salt changes; older keys are pruned.
 */
const REVIEW_CACHE_ROOT = 'suria:review-cache:';
// v276: page notifications are no longer cached (see writeReviewCache).
// v277: the principal carries an access fingerprint (see reviewCachePrincipal).
const CACHE_VERSION = 'v277';
const REVIEW_CACHE_PREFIX = `${REVIEW_CACHE_ROOT}${CACHE_VERSION}:`;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface CachedReviewData<T> {
  etag: string | null;
  data: T;
}

type Viewer = { id?: string; linkId?: string } & Record<string, unknown>;

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).sort().join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object).sort().map(k => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Who is viewing, with what access. The whole member or guest record from site-context
 * (role, scope, permissions) is fingerprinted, so a narrowed scope or a revoked permission
 * never renders the copy cached under the old access while the server is being asked.
 */
export function reviewCachePrincipal(member: Viewer | null | undefined, guest: Viewer | null | undefined, live: boolean): string {
  const mode = live ? 'live' : 'formal';
  if (member?.id) return `m-${member.id}-${fnv1a(stableJson(member))}:${mode}`;
  if (guest?.linkId) return `g-${guest.linkId}-${fnv1a(stableJson(guest))}:${mode}`;
  return `anon:${mode}`;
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
    if (!parsed?.data || !parsed.ts || Date.now() - parsed.ts >= MAX_AGE_MS) {
      removeKey(key);
      return null;
    }
    return { etag: parsed.etag || null, data: parsed.data };
  } catch {
    removeKey(key);
    return null;
  }
}

export function writeReviewCache<T>(key: string, etag: string | null | undefined, data: T): void {
  const stored =
    data && typeof data === 'object' && 'pageNotifications' in (data as object)
      ? { ...(data as object), pageNotifications: undefined }
      : data;
  const serialized = JSON.stringify({ etag: etag || undefined, data: stored, ts: Date.now() });
  try {
    window.localStorage.setItem(key, serialized);
  } catch {
    // QuotaExceededError: evict older review-cache entries (oldest first) and retry once.
    const candidates: Array<{ key: string; ts: number }> = [];
    for (const k of listReviewCacheKeys()) {
      if (k === key) continue;
      let ts = 0;
      try {
        const raw = window.localStorage.getItem(k);
        if (raw) ts = Number((JSON.parse(raw) as { ts?: number }).ts ?? 0);
      } catch {
        // corrupt entry — evict first
      }
      candidates.push({ key: k, ts });
    }
    candidates.sort((a, b) => a.ts - b.ts);
    for (const c of candidates) {
      removeKey(c.key);
      try {
        window.localStorage.setItem(key, serialized);
        return;
      } catch {
        // keep evicting
      }
    }
  }
}
