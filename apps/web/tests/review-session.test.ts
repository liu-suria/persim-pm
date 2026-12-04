import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import {
  convertReviewAnnotationsToWorkOrder,
  createReviewAnnotation,
  deleteReviewAnnotation,
  listReviewAnnotations,
  listReviewNotifications,
  postReviewReply,
  updateReviewAnnotation,
} from '../src/review-site/review-api';
import { mountReviewViewer, onReviewViewerConflict } from '../src/review-site/review-session';
import { ApiError } from '../src/lib/api-types';
import { shouldClearInboxOnError } from '../src/lib/inbox';

// ADR-024: every comment write names the viewer the page was made for, so the server can refuse it
// once the shared cookies belong to someone else; that refusal makes the page re-read the session.
it('every review comment write carries the bound viewer, and a viewer conflict is reported', async () => {
  const seen: Array<{ url: string; method: string; viewer: string | null }> = [];
  let answer: () => Response = () => new Response(JSON.stringify({ annotation: { id: 'a1', content: 'x', comments: [] } }), { status: 200 });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url, method: init?.method ?? 'GET', viewer: headers.get('x-expected-viewer') });
    return answer();
  }) as typeof fetch;

  const unmount = mountReviewViewer('p1', 'viewer-a');
  await createReviewAnnotation('p1', {
    targetType: 'project', targetId: null, pageId: null, content: 'c', authorName: 'n', authorRole: 'pm', category: 'other',
  });
  await updateReviewAnnotation('p1', 'a1', { status: 'resolved' });
  await postReviewReply('p1', 'a1', 'r', 'n', 'pm');
  await deleteReviewAnnotation('p1', 'a1');
  answer = () => new Response(JSON.stringify({ workOrderId: 'w1', created: true }), { status: 200 });
  await convertReviewAnnotationsToWorkOrder('p1', ['a1']);
  assert.deepEqual(seen.map(s => [s.method, s.viewer]), [
    ['POST', 'viewer-a'], ['PATCH', 'viewer-a'], ['POST', 'viewer-a'], ['DELETE', 'viewer-a'], ['POST', 'viewer-a'],
  ]);

  let conflicts = 0;
  const stop = onReviewViewerConflict(() => { conflicts++; });
  answer = () => new Response(JSON.stringify({ error: 'changed', code: 'VIEWER_CHANGED' }), { status: 409 });
  await assert.rejects(postReviewReply('p1', 'a1', 'r', 'n', 'pm'));
  assert.equal(conflicts, 1);
  answer = () => new Response(JSON.stringify({ error: 'conflict' }), { status: 409 });
  await assert.rejects(postReviewReply('p1', 'a1', 'r', 'n', 'pm'));
  assert.equal(conflicts, 1, 'other conflicts are not viewer changes');

  // A comment list answered for someone else is never shown: it may hold what only they may see.
  const list = (viewer: string) => () => new Response(JSON.stringify({ annotations: [{ id: 'secret', content: 's', comments: [] }] }), {
    status: 200, headers: { 'X-Review-Viewer': viewer },
  });
  answer = list('viewer-b');
  await assert.rejects(listReviewAnnotations('p1'), (err: { status?: number }) => err.status === 409);
  assert.equal(conflicts, 2, 'and the session is re-read');
  answer = list('viewer-a');
  assert.equal((await listReviewAnnotations('p1')).length, 1);

  // So is the bell's inbox: after a sign-in in another tab the poll must not show their messages.
  const inbox = (viewer: string) => () => new Response(JSON.stringify({ items: [{ id: 'n1', title: 'theirs' }], unreadCount: 1 }), {
    status: 200, headers: { 'X-Review-Viewer': viewer },
  });
  answer = inbox('viewer-b');
  await assert.rejects(listReviewNotifications('p1', 60), (err: { status?: number }) => err.status === 409);
  assert.equal(conflicts, 3, 'and the session is re-read');
  answer = inbox('viewer-a');
  assert.equal((await listReviewNotifications('p1', 60)).unreadCount, 1);
  // An answer that names no viewer (an older server, a proxy dropping the header) cannot be checked:
  // it is refused, but it is not a viewer change, so the session is not re-read in a loop.
  answer = () => new Response(JSON.stringify({ items: [{ id: 'n1', title: 'unknown' }], unreadCount: 1 }), { status: 200 });
  await assert.rejects(listReviewNotifications('p1', 60), (err: { data?: { code?: string } }) => err.data?.code === 'VIEWER_UNKNOWN');
  await assert.rejects(listReviewAnnotations('p1'));
  assert.equal(conflicts, 3);
  stop();
  unmount();
  // Once the re-read session remounts the page for B, the bell shows B's inbox again.
  const remounted = mountReviewViewer('p1', 'viewer-b');
  answer = inbox('viewer-b');
  assert.equal((await listReviewNotifications('p1', 60)).unreadCount, 1);
  remounted();
});

// The guard above only holds while review-api is the one place that reads and writes comments.
it('no review-site file but review-api calls the project annotation routes', () => {
  const root = join(import.meta.dirname, '../src/review-site');
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (!/\.tsx?$/.test(name) || path.endsWith(join('review-site', 'review-api.ts'))) continue;
      // Any literal holding an annotations path segment, however the URL is assembled around it.
      if (/['"`][^'"`\n]*\/annotations\b/.test(readFileSync(path, 'utf8'))) offenders.push(path);
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});

it('clears the bell badge and pauses silent polling on 401/403, VIEWER_CHANGED, or stripped X-Review-Viewer', () => {
  assert.equal(shouldClearInboxOnError(new ApiError('未登录', 401)), true);
  assert.equal(shouldClearInboxOnError(new ApiError('无权访问', 403)), true);
  assert.equal(shouldClearInboxOnError(new ApiError('身份变化', 409, { code: 'VIEWER_CHANGED' })), true);
  assert.equal(shouldClearInboxOnError(new ApiError('缺少查看者头', 200, { code: 'VIEWER_UNKNOWN' })), true);
  assert.equal(shouldClearInboxOnError(new ApiError('服务暂不可用', 503)), false);
  assert.equal(shouldClearInboxOnError(new Error('network error')), false);
});
