import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { SiteContextReview } from '../src/lib/api-types';
import { AnnotationComposerForm } from '../src/review-site/AnnotationComposerForm';
import { AnnotationDrawer } from '../src/review-site/AnnotationDrawer';
import { ReviewViewerBoundary } from '../src/review-site/app/ReviewViewerBoundary';
import { bindReviewViewer } from '../src/review-site/review-session';

function elements(node: ReactNode): ReactElement<{ children?: ReactNode }>[] {
  return Children.toArray(node).flatMap(child => isValidElement<{ children?: ReactNode }>(child)
    ? [child, ...elements(child.props.children)] : []);
}

it('a viewer switch discards an open comment edit and unsent drafts', t => {
  // Reconcile the page boundary and the drawer's hooks. Inspect its returned controls in memory.
  const document = new EventTarget();
  Object.defineProperty(globalThis, 'window', { value: { document, HTMLIFrameElement: class {} }, configurable: true });
  const root = createRoot(Object.assign(new EventTarget(), {
    nodeType: 1, tagName: 'DIV', ownerDocument: document,
  }) as unknown as Element);
  t.after(async () => {
    root.unmount();
    await new Promise<void>(resolve => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, 'window');
  });

  let controls: ReturnType<typeof elements> = [];
  function Drawer() {
    controls = elements(AnnotationDrawer({
      open: true, projectId: 'p', targetTitle: 'Project', targetUnavailable: false, brandColor: '#000',
      canViewPrd: true, selection: null, defaultAuthorName: 'PM', authorRole: 'pm', loading: false, error: '',
      annotations: [{ id: 'a', projectId: 'p', content: 'published text', targetType: 'project', category: 'feedback',
        status: 'open', authorName: 'PM', createdAt: '2026-12-01' }],
      onClose() {}, setAnnotations() {}, async fetchAnnotations() {},
    }));
    return null;
  }
  function render(viewer: string) {
    bindReviewViewer(viewer);
    const context: SiteContextReview = { mode: 'formal-review', project: { id: 'p', slug: 'p', name: 'Project' },
      authenticated: true, authType: 'member', member: { id: 'm', username: 'pm', displayName: 'PM', role: 'pm' }, viewer };
    flushSync(() => root.render(createElement(ReviewViewerBoundary, { context, children: createElement(Drawer) })));
  }
  const button = (name: string) => controls.find(el => el.type === 'button' && Children.toArray(el.props.children).includes(name)) as
    ReactElement<{ onClick(): void }> | undefined;
  const editing = () => controls.find(el => el.type === 'textarea') as
    ReactElement<{ value: string; onChange(event: { target: { value: string } }): void }> | undefined;
  const composer = () => controls.find(el => el.type === AnnotationComposerForm) as
    ReactElement<Parameters<typeof AnnotationComposerForm>[0]>;

  render('viewer-a');
  flushSync(() => button('修改')!.props.onClick());
  const lateWrite = composer().props.onContentChange;
  flushSync(() => {
    editing()!.props.onChange({ target: { value: 'unsaved edit' } });
    lateWrite('unsent comment');
  });
  render('viewer-a');
  assert.equal(editing()?.props.value, 'unsaved edit');
  assert.equal(composer().props.content, 'unsent comment');
  render('viewer-b');
  assert.equal(editing()?.props.value, undefined);
  assert.equal(button('保存'), undefined);
  assert.equal(composer().props.content, '');
  flushSync(() => lateWrite('previous viewer’s late response'));
  assert.equal(composer().props.content, '');
  flushSync(() => button('修改')!.props.onClick());
  assert.equal(editing()?.props.value, 'published text');
});

it('the mounted review page sends its displayed viewer on project writes and preview logout', async t => {
  const { requestJson } = await import('../src/lib/api/client');
  const document = new EventTarget();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { document, HTMLIFrameElement: class {} } });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document }) as unknown as Element);
  t.after(async () => {
    root.unmount();
    await new Promise<void>(resolve => setImmediate(resolve));
    Reflect.deleteProperty(globalThis, 'window');
  });
  const context: SiteContextReview = { mode: 'formal-review', project: { id: 'p', slug: 'p', name: 'Project' },
    authenticated: true, authType: 'workbench', viewer: 'displayed' };
  flushSync(() => root.render(createElement(ReviewViewerBoundary, { context, children: null })));
  const seen: Headers[] = [];
  t.mock.method(globalThis, 'fetch', async (_url, init?: RequestInit) => {
    seen.push(new Headers(init?.headers));
    return new Response('{}');
  });
  for (const url of ['/api/projects/p/review-dev-prompt', '/api/projects/p/review-dev-token/revoke', '/api/auth/logout']) {
    await requestJson(url, { method: 'POST' });
  }
  assert.deepEqual(seen.map(h => h.get('x-expected-viewer')), ['displayed', 'displayed', 'displayed']);
  assert.equal(seen[2].get('x-review-project'), 'p');
  flushSync(() => root.render(null));
  await requestJson('/api/projects/p/review-status', { method: 'POST' });
  assert.equal(seen.at(-1)!.has('x-expected-viewer'), false);
});
