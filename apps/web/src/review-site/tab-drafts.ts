import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * Unsent comment and reply text, kept for the life of the tab rather than of the component.
 * A refresh that fails swaps the review site for its error page and unmounts the drawers;
 * the text the reviewer typed must survive that and be there again after the retry.
 * Memory only (never storage), and cleared on logout so a shared device keeps nothing.
 */
const drafts = new Map<string, Record<string, string>>();

export function useTabDrafts(namespace: string): [Record<string, string>, Dispatch<SetStateAction<Record<string, string>>>] {
  const [value, setValue] = useState<Record<string, string>>(() => drafts.get(namespace) ?? {});
  useEffect(() => {
    setValue(drafts.get(namespace) ?? {});
  }, [namespace]);
  const update = useCallback<Dispatch<SetStateAction<Record<string, string>>>>(next => {
    setValue(prev => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      drafts.set(namespace, resolved);
      return resolved;
    });
  }, [namespace]);
  return [value, update];
}

export function clearTabDrafts(): void {
  drafts.clear();
}
