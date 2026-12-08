import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { ifNoneMatchHits } from '../src/utils/etag.js';

test('If-None-Match: exact strong and weak tags match', () => {
  assert.equal(ifNoneMatchHits('"abc"', '"abc"'), true);
  assert.equal(ifNoneMatchHits('W/"abc"', 'W/"abc"'), true);
  assert.equal(ifNoneMatchHits('  "abc"  ', '"abc"'), true);
});

test('If-None-Match uses weak comparison: W/ on either side still matches', () => {
  assert.equal(ifNoneMatchHits('W/"abc"', '"abc"'), true);
  assert.equal(ifNoneMatchHits('"abc"', 'W/"abc"'), true);
});

test('If-None-Match: lists, repeated headers and *', () => {
  assert.equal(ifNoneMatchHits('"x", "y", W/"abc"', '"abc"'), true);
  assert.equal(ifNoneMatchHits(['"x"', '"abc"'], '"abc"'), true);
  assert.equal(ifNoneMatchHits('*', '"abc"'), true);
  assert.equal(ifNoneMatchHits('"x", *', '"abc"'), true);
  assert.equal(ifNoneMatchHits('"a,b", "c"', '"a,b"'), true, 'a comma inside a quoted tag is not a separator');
});

test('If-None-Match: misses', () => {
  assert.equal(ifNoneMatchHits(undefined, '"abc"'), false);
  assert.equal(ifNoneMatchHits('', '"abc"'), false);
  assert.equal(ifNoneMatchHits('"abcd"', '"abc"'), false);
  assert.equal(ifNoneMatchHits('"ab"', '"abc"'), false);
  assert.equal(ifNoneMatchHits('abc', '"abc"'), false, 'an unquoted value is not the tag');
  assert.equal(ifNoneMatchHits('"a", "b"', '"abc"'), false);
  assert.equal(ifNoneMatchHits(['"a"', '"b"'], '"abc"'), false);
});

test('no route compares If-None-Match by hand: every check goes through ifNoneMatchHits', () => {
  const root = join(import.meta.dirname, '..', 'src');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.ts')) {
        const text = readFileSync(full, 'utf8');
        for (const line of text.split('\n')) {
          if (/\['if-none-match'\]/.test(line) && !/ifNoneMatchHits\(/.test(line)) offenders.push(`${full}: ${line.trim()}`);
        }
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
