import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { confirmMessage } from './ui/feedback';

interface UnsavedChangesContextValue {
  hasUnsavedChanges: boolean;
  setDirty: (id: string, isDirty: boolean, label?: string) => void;
  confirmLeaveIfDirty: (actionLabel?: string) => Promise<boolean>;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>({
  hasUnsavedChanges: false,
  setDirty: () => {},
  confirmLeaveIfDirty: async () => true,
});

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const dirtyMapRef = useRef<Map<string, string>>(new Map());
  const [dirtyCount, setDirtyCount] = useState(0);

  const setDirty = useCallback((id: string, isDirty: boolean, label = '当前页面') => {
    const map = dirtyMapRef.current;
    const had = map.has(id);
    if (isDirty) {
      map.set(id, label);
      if (!had) setDirtyCount(map.size);
    } else if (had) {
      map.delete(id);
      setDirtyCount(map.size);
    }
  }, []);

  const confirmLeaveIfDirty = useCallback(async (actionLabel = '离开当前页面') => {
    const map = dirtyMapRef.current;
    if (map.size === 0) return true;
    const labels = Array.from(new Set(map.values())).slice(0, 2).join('、');
    const ok = await confirmMessage(`「${labels}」有尚未保存的修改，确定要${actionLabel}并放弃修改吗？`, {
      confirmLabel: '放弃修改并继续',
      cancelLabel: '留在当前页',
      danger: true,
    });
    if (ok) {
      map.clear();
      setDirtyCount(0);
    }
    return ok;
  }, []);

  useEffect(() => {
    if (dirtyCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyCount]);

  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      hasUnsavedChanges: dirtyCount > 0,
      setDirty,
      confirmLeaveIfDirty,
    }),
    [dirtyCount, setDirty, confirmLeaveIfDirty]
  );

  return <UnsavedChangesContext.Provider value={value}>{children}</UnsavedChangesContext.Provider>;
}

export function useUnsavedChanges() {
  return useContext(UnsavedChangesContext);
}

/**
 * Register a component/editor's dirty state with the global navigation & beforeunload guard.
 * Automatically clears when the component unmounts.
 */
export function useUnsavedChangesGuard(id: string, isDirty: boolean, label?: string) {
  const { setDirty } = useContext(UnsavedChangesContext);

  useEffect(() => {
    setDirty(id, isDirty, label);
  }, [id, isDirty, label, setDirty]);

  useEffect(() => {
    return () => {
      setDirty(id, false);
    };
  }, [id, setDirty]);
}
