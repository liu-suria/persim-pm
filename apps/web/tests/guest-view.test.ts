import test from 'node:test';
import assert from 'node:assert/strict';
import { withGuestView } from '../src/lib/api/guest-view.js';

function at(search: string) {
  (globalThis as { window?: unknown }).window = { location: { search, origin: 'https://review.example.com' } };
}

test('withGuestView: a guest-link page marks its own API calls', () => {
  at('?guest=1&page=x');
  assert.equal(withGuestView('/api/projects/p/annotations'), '/api/projects/p/annotations?guest=1');
  assert.equal(withGuestView('/api/projects/p/review-data?lite=1'), '/api/projects/p/review-data?lite=1&guest=1');
  assert.equal(withGuestView('https://other.example.com/api/x'), 'https://other.example.com/api/x');
});

test('withGuestView: other pages leave URLs unchanged', () => {
  at('?page=x');
  assert.equal(withGuestView('/api/projects/p/annotations'), '/api/projects/p/annotations');
  delete (globalThis as { window?: unknown }).window;
  assert.equal(withGuestView('/api/x'), '/api/x');
});
