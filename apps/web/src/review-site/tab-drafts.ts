import { useCallback, useEffect, useReducer } from 'react';

/**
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

/** Ties the drafts to the viewer the server answered for; returns true when that viewer changed. */
export function bindTabDrafts(viewer: string): boolean {
  const changed = owner !== null && owner !== viewer;
  if (changed) clearTabDrafts();
  owner = viewer;
  return changed;
}

export function useTabDrafts(namespace: string) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(rerender);
    return () => { listeners.delete(rerender); };
  }, []);
  const id = useCallback((key: string) => `${namespace}\u0000${key}`, [namespace]);
  const read = useCallback((key: string) => store.get(id(key))?.text ?? '', [id]);
  const write = useCallback((key: string, text: string) => {
    if (text) store.set(id(key), { text, version: ++versions }); else store.delete(id(key));
    notify();
  }, [id]);
  /** Taken when a draft is sent: which entry, in which state, for which viewer. */
  const receipt = useCallback((key: string) => {
    const entryId = id(key);
    return { entryId, epoch, version: store.get(entryId)?.version ?? 0 };
  }, [id]);
  const clearIfUnchanged = useCallback((sent: { entryId: string; epoch: number; version: number }) => {
    if (sent.epoch !== epoch || (store.get(sent.entryId)?.version ?? 0) !== sent.version) return;
    store.delete(sent.entryId);
    notify();
  }, []);
  return { read, write, receipt, clearIfUnchanged };
}
