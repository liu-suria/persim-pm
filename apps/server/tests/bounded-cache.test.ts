import test from 'node:test';
import assert from 'node:assert/strict';
import { BoundedCache } from '../src/utils/bounded-cache.js';

test('evicts the least recently used entry once the entry limit is reached', () => {
  const cache = new BoundedCache<string, number>({ maxEntries: 2 });
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // refresh a, so b is now the oldest
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size, 2);
});

test('a different stamp is a miss and drops the stale entry', () => {
  const cache = new BoundedCache<string, string>({ maxEntries: 4 });
  cache.set('page', 'old', 100);
  assert.equal(cache.get('page', 100), 'old');
  assert.equal(cache.get('page', 200), undefined);
  assert.equal(cache.size, 0);
  assert.equal(cache.get('page'), undefined);
});

test('weight accounting stays exact across replacement, stale reads and eviction', () => {
  const cache = new BoundedCache<string, string>({ maxEntries: 10, maxWeight: 10, maxItemWeight: 6, weigh: v => v.length });
  cache.set('a', 'xxxx', 1);
  cache.set('a', 'xxxxx', 2); // replacing the same key must not double count
  assert.equal(cache.weight, 5);
  cache.set('b', 'yyyy');
  assert.equal(cache.weight, 9);
  cache.set('c', 'zz'); // 11 > 10 evicts the oldest (a)
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.weight, 6);
  assert.equal(cache.get('b', 7), undefined); // stale stamp removes b's weight too
  assert.equal(cache.weight, 2);
  assert.equal(cache.set('huge', 'wwwwwww'), 'wwwwwww'); // heavier than maxItemWeight: returned, not kept
  assert.equal(cache.get('huge'), undefined);
  assert.equal(cache.weight, 2);
});

test('getOrLoad loads once per stamp and does not cache a failed load', () => {
  const cache = new BoundedCache<string, number>({ maxEntries: 4 });
  let loads = 0;
  const load = () => ++loads;
  assert.equal(cache.getOrLoad('k', 's1', load), 1);
  assert.equal(cache.getOrLoad('k', 's1', load), 1);
  assert.equal(cache.getOrLoad('k', 's2', load), 2);
  assert.throws(() => cache.getOrLoad('x', 's', () => { throw new Error('read failed'); }), /read failed/);
  assert.equal(cache.get('x'), undefined);
});

test('rejects configurations that cannot bound memory', () => {
  assert.throws(() => new BoundedCache({ maxEntries: 0 }), RangeError);
  assert.throws(() => new BoundedCache({ maxEntries: 1, maxWeight: 10 }), TypeError);
});
