import { useCallback, useEffect, useReducer } from 'react';
import { bindReviewWrites } from '../lib/api/client';
import { ApiError } from '../lib/api-types';

/**
 * The review session of this tab (ADR-024): whom the server last answered for, and the text that
 * viewer has typed but not sent. Review cookies are shared by every tab, so the viewer can change
 * under the page; every answer names it (`X-Review-Viewer`), and every project write names the viewer
 * it was made for (`X-Expected-Viewer`), which the server refuses with 409 VIEWER_CHANGED when the
 * cookies now belong to someone else.
 *
 * Unsent comment and reply text, kept for the life of the tab rather than of the component.
 * A refresh that fails swaps the review site for its error page and unmounts the drawers;
 * the text the reviewer typed must survive that and be there again after the retry.
 *
 * Memory only (never storage). The store belongs to the viewer the server last answered for:
 * a different viewer (a sign-in in another tab, a guest becoming a member) or a logout empties it.
 * A send takes a receipt of the entry it sent; its late reply clears that entry only while it is
 * untouched since and the store still belongs to the same viewer, so it can never drop text typed
 * afterwards, by the same reviewer or by the next one.
 */
interface Entry { text: string; version: number }
const store = new Map<string, Entry>();
const listeners = new Set<() => void>();
const conflictListeners = new Set<() => void>();
let owner: string | null = null;
let epoch = 0;
let versions = 0;

function notify() {
  for (const listener of listeners) listener();
}

export function clearTabDrafts(): void {
  epoch++;
  store.clear();
  notify();
}

/** Ties the session to the viewer the server answered for; returns true when that viewer changed. */
export function bindReviewViewer(viewer: string): boolean {
  const changed = owner !== null && owner !== viewer;
  if (changed) clearTabDrafts();
  owner = viewer;
  return changed;
}

/** Bind writes to the identity on screen for the lifetime of this review page. */
export function mountReviewViewer(projectId: string, viewer: string) {
  bindReviewViewer(viewer);
  return bindReviewWrites({ projectId, viewer, onConflict: reportViewerConflict });
}

function reportViewerConflict(): void {
  for (const listener of conflictListeners) listener();
}

/**
 * Reads an answer only if it was made for the bound viewer. An answer for someone else (the cookies
 * changed since the page was bound) is never shown: it may hold what only the new viewer may see.
 * The session is re-read instead, and the caller gets the same refusal as a write. An answer that
 * names no viewer is refused too, without a re-read.
 */
export async function readAsReviewViewer<T>(res: Response): Promise<T> {
  const viewer = res.headers.get('x-review-viewer');
  if (owner && viewer && viewer !== owner) {
    reportViewerConflict();
    throw new ApiError('登录身份已变化，请刷新页面后重试。', 409, { code: 'VIEWER_CHANGED' });
  }
  // Every review read names its viewer (review-viewer.ts on the server). An answer without the name
  // cannot be checked against the bound page, so it is not shown either; this is not a viewer change,
  // so the session is not re-read (that would loop against a server or proxy that drops the header).
  if (owner && !viewer) {
    throw new ApiError('无法确认这次返回属于当前登录身份，请刷新页面后重试。', res.status, { code: 'VIEWER_UNKNOWN' });
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError('请求被登录页或代理拦截，未到达服务器，请刷新页面后重试', res.status);
  }
}

/** Subscribes to writes the server refused because the viewer changed; returns the unsubscribe. */
export function onReviewViewerConflict(listener: () => void): () => void {
  conflictListeners.add(listener);
  return () => { conflictListeners.delete(listener); };
}

interface DraftReceipt { entryId: string; epoch: number; version: number }

/**
 * Clears several entries sent together (a comment's text, pin and category) only if none of them
 * changed since the send and the session still belongs to the same viewer; returns whether it did.
 */
export function clearDraftsIfUnchanged(sent: DraftReceipt[]): boolean {
  if (sent.some(r => r.epoch !== epoch || (store.get(r.entryId)?.version ?? 0) !== r.version)) return false;
  for (const r of sent) store.delete(r.entryId);
  notify();
  return true;
}

export function useTabDrafts(namespace: string) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(rerender);
    return () => { listeners.delete(rerender); };
  }, []);
  const id = useCallback((key: string) => `${namespace}\u0000${key}`, [namespace]);
  const read = useCallback((key: string) => store.get(id(key))?.text ?? '', [id]);
  const renderEpoch = epoch;
  const write = useCallback((key: string, text: string) => {
    if (renderEpoch !== epoch) return;
    if (text) store.set(id(key), { text, version: ++versions }); else store.delete(id(key));
    notify();
  }, [id, renderEpoch]);
  /** Taken when a draft is sent: which entry, in which state, for which viewer. */
  const receipt = useCallback((key: string): DraftReceipt => {
    const entryId = id(key);
    return { entryId, epoch, version: store.get(entryId)?.version ?? 0 };
  }, [id]);
  /** Clears the sent entry if nothing changed it since; returns whether it did. */
  const clearIfUnchanged = useCallback((sent: DraftReceipt): boolean => clearDraftsIfUnchanged([sent]), []);
  return { read, write, receipt, clearIfUnchanged };
}
