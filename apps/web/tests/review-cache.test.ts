import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewCacheKey, reviewCachePrincipal } from '../src/review-site/reviewCache.js';

const member = { id: 'mem_1', username: 'li', role: 'dev', canViewPrd: true, scopeType: 'project', scopeIds: [] as string[] };

test('review cache: a changed access never reads the copy cached under the old one', () => {
  const before = reviewCacheKey('p1', reviewCachePrincipal(member, null, false));
  // Same member, same access in another key order or scope order: same cache.
  assert.equal(reviewCacheKey('p1', reviewCachePrincipal({ ...member, scopeIds: [] }, null, false)), before);
  const narrowed = { ...member, scopeType: 'requirement', scopeIds: ['req_b', 'req_a'] };
  assert.notEqual(reviewCacheKey('p1', reviewCachePrincipal(narrowed, null, false)), before);
  assert.equal(
    reviewCachePrincipal(narrowed, null, false),
    reviewCachePrincipal({ ...narrowed, scopeIds: ['req_a', 'req_b'] }, null, false),
  );
  assert.notEqual(reviewCachePrincipal({ ...member, canViewPrd: false }, null, false), reviewCachePrincipal(member, null, false));
  assert.notEqual(reviewCachePrincipal({ ...member, role: 'pm' }, null, false), reviewCachePrincipal(member, null, false));
  // Live preview and the formal site never share a copy.
  assert.notEqual(reviewCachePrincipal(member, null, true), reviewCachePrincipal(member, null, false));
  const guest = { linkId: 'glk_1', watermark: 'x', scopeType: 'version', scopeId: 'ms_1' };
  assert.notEqual(reviewCachePrincipal(null, guest, false), reviewCachePrincipal(null, { ...guest, scopeId: 'ms_2' }, false));
  assert.match(reviewCachePrincipal(member, guest, false), /^m-mem_1-/);
  assert.equal(reviewCachePrincipal(null, null, false), 'anon:formal');
});
