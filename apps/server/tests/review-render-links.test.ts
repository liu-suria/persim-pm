import assert from 'node:assert/strict';
import { it } from 'node:test';
import { reviewRenderHref } from '../../web/src/lib/review-links.js';

it('builds the same render destination for any page, without leaking the preceding entry or losing review context', () => {
  const base = '/api/projects/project%2Fone/review-pages/page%20two/render';
  assert.equal(reviewRenderHref('project/one', 'page two'), base);
  const queryParams = '?entry=previous.html&orderNo=123&flag=a&flag=b';
  const frozen = new URL(reviewRenderHref('project/one', 'page two', { queryParams }), 'http://example.test');
  assert.equal(frozen.pathname, base);
  assert.deepEqual([...frozen.searchParams], [['orderNo','123'], ['flag','a'], ['flag','b']]);
  const preview = new URL(reviewRenderHref('p', 's', {
    queryParams, entryFile: 'a b/订单.html', draft: true, mobileViewport: true,
  }), 'http://example.test');
  assert.equal(preview.searchParams.get('entry'), 'a b/订单.html');
  assert.equal(preview.searchParams.get('source'), 'draft');
  assert.equal(preview.searchParams.get('viewport'), 'mobile');
});
