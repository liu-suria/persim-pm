import test from 'node:test';
import assert from 'node:assert/strict';

// A minimal localStorage, installed before the module under test reads `window`.
class MemoryStorage {
  private map = new Map<string, string>();
  failWrites = 0;
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) {
    if (this.failWrites > 0) { this.failWrites -= 1; throw new Error('QuotaExceededError'); }
    this.map.set(k, v);
  }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
const storage = new MemoryStorage();
(globalThis as { window?: unknown }).window = { localStorage: storage };

const { reviewCacheKey, readReviewCache, writeReviewCache, clearReviewCaches, pruneStaleReviewCaches } =
  await import('../src/review-site/reviewCache.js');

test('review cache: each viewer of a project has its own entry', () => {
  storage.clear();
  const guest = reviewCacheKey('prj_1', null);
  const member = reviewCacheKey('prj_1', 'member:m1');
  assert.notEqual(guest, member);
  writeReviewCache(guest, 'W/"g"', { who: 'guest' });
  writeReviewCache(member, 'W/"m"', { who: 'member' });
  assert.deepEqual(readReviewCache(guest), { etag: 'W/"g"', data: { who: 'guest' } });
  assert.deepEqual(readReviewCache(member), { etag: 'W/"m"', data: { who: 'member' } });
});

test('review cache: page notifications are never stored', () => {
  storage.clear();
  const key = reviewCacheKey('prj_1', 'member:m1');
  writeReviewCache(key, null, { pages: [1], pageNotifications: [{ secret: true }] });
  assert.deepEqual(readReviewCache<{ pageNotifications?: unknown }>(key)?.data.pageNotifications, undefined);
});

test('review cache: entries older than a day and corrupt entries read as missing and are dropped', () => {
  storage.clear();
  const key = reviewCacheKey('prj_1', null);
  storage.setItem(key, JSON.stringify({ etag: 'x', data: { a: 1 }, ts: Date.now() - 25 * 60 * 60 * 1000 }));
  assert.equal(readReviewCache(key), null);
  assert.equal(storage.getItem(key), null);
  storage.setItem(key, '{not json');
  assert.equal(readReviewCache(key), null);
  assert.equal(storage.getItem(key), null);
});

test('review cache: logout clears every viewer of that project only; old cache versions are pruned', () => {
  storage.clear();
  writeReviewCache(reviewCacheKey('prj_1', null), null, { a: 1 });
  writeReviewCache(reviewCacheKey('prj_1', 'member:m1'), null, { a: 2 });
  writeReviewCache(reviewCacheKey('prj_2', null), null, { a: 3 });
  storage.setItem('suria:review-cache:v1:prj_9:anon', '{}');
  storage.setItem('unrelated', 'keep');
  clearReviewCaches('prj_1');
  pruneStaleReviewCaches();
  assert.equal(readReviewCache(reviewCacheKey('prj_1', null)), null);
  assert.equal(readReviewCache(reviewCacheKey('prj_1', 'member:m1')), null);
  assert.deepEqual(readReviewCache(reviewCacheKey('prj_2', null))?.data, { a: 3 });
  assert.equal(storage.getItem('suria:review-cache:v1:prj_9:anon'), null);
  assert.equal(storage.getItem('unrelated'), 'keep');
});

test('review cache: a full storage evicts the oldest review entries and keeps the new one', () => {
  storage.clear();
  const old = reviewCacheKey('prj_2', null);
  storage.setItem(old, JSON.stringify({ data: { a: 0 }, ts: 1 }));
  const key = reviewCacheKey('prj_1', null);
  storage.failWrites = 1;
  writeReviewCache(key, null, { a: 1 });
  assert.equal(storage.getItem(old), null);
  assert.deepEqual(readReviewCache(key)?.data, { a: 1 });
});
