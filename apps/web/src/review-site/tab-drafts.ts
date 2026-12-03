import { useCallback, useEffect, useReducer } from 'react';

/**
 * Unsent comment and reply text, kept for the life of the tab rather than of the component.
 * A refresh that fails swaps the review site for its error page and unmounts the drawers;
 * the text the reviewer typed must survive that and be there again after the retry.
 *
 * Memory only (never storage). The store belongs to one viewer: binding another one (a new
 * sign-in, a guest becoming a member) or logging out empties it. Every change touches one
 * entry of the live store, so a late send receipt can only clear the text it sent, never
 * write back an older copy of the others or bring back what a logout cleared.
 */
const store = new Map<string, string>();
const listeners = new Set<() => void>();
let owner: string | null = null;

function notify() {
  for (const listener of listeners) listener();
}

export function clearTabDrafts(): void {
  store.clear();
  notify();
}

/** Ties the drafts to whoever is viewing; a different viewer starts with none. */
export function bindTabDrafts(viewer: string): void {
  if (owner !== null && owner !== viewer) {
    // Called while the review site renders: drop the text now, tell other hooks after render.
    store.clear();
    queueMicrotask(notify);
  }
  owner = viewer;
}

interface TabDrafts {
  read: (key: string) => string;
  write: (key: string, text: string) => void;
  /** Clears the entry only if it still holds the text that was sent. */
  clearIfSent: (key: string, sent: string) => void;
}

export function useTabDrafts(namespace: string): TabDrafts {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(rerender);
    return () => { listeners.delete(rerender); };
  }, []);
  const id = useCallback((key: string) => `${namespace}\u0000${key}`, [namespace]);
  const read = useCallback((key: string) => store.get(id(key)) ?? '', [id]);
  const write = useCallback((key: string, text: string) => {
    if (text) store.set(id(key), text); else store.delete(id(key));
    notify();
  }, [id]);
  const clearIfSent = useCallback((key: string, sent: string) => {
    if ((store.get(id(key)) ?? '').trim() === sent.trim()) write(key, '');
  }, [id, write]);
  return { read, write, clearIfSent };
}
