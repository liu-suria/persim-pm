import { useCallback, useEffect, useRef, useState } from 'react';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

export function useFlowResources<T>(read: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    setError('');
    try {
      const next = await read(active.signal);
      if (!active.signal.aborted) setData(next);
    } catch (err) {
      if (!active.signal.aborted) setError(errorText(err, '读取流程失败'));
    }
  }, [read]);
  useEffect(() => {
    void load();
    return () => controller.current?.abort();
  }, [load]);
  return { data, setData, error, load };
}

function changes<T extends object>(base: T, current: T): Partial<T> {
  const patch: Partial<T> = {};
  for (const key of Object.keys(current) as (keyof T)[]) {
    if (JSON.stringify(base[key]) !== JSON.stringify(current[key])) patch[key] = current[key];
  }
  return patch;
}

export function useFlowDraft<T extends object>(id: string, updatedAt: string, serverFields: T) {
  const [edit, setEdit] = useState<{ base: T; fields: T; revision: string } | null>(null);
  const fields = edit?.fields ?? serverFields;
  const patch: Partial<T> = edit ? changes(edit.base, fields) : {};
  const dirty = Object.keys(patch).length > 0;
  useUnsavedChangesGuard('flow-draft-' + id, dirty, '流程编排');
  return {
    fields,
    patch,
    dirty,
    expectedUpdatedAt: edit?.revision ?? updatedAt,
    stale: !!edit && dirty && updatedAt !== edit.revision,
    change: (next: Partial<T>) =>
      setEdit((prev) => {
        const draft = prev ?? { base: serverFields, fields: serverFields, revision: updatedAt };
        const fields = { ...draft.fields, ...next };
        return Object.keys(changes(draft.base, fields)).length ? { ...draft, fields } : null;
      }),
    rebase: () => setEdit({ base: serverFields, fields: { ...serverFields, ...patch }, revision: updatedAt }),
    reset: () => setEdit(null),
  };
}

export function FlowConflict({
  onRebase,
  onReset,
  children,
}: {
  onRebase: () => void;
  onReset: () => void;
  children: React.ReactNode;
}) {
  return (
    <div role="alert" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
      <strong>其他人已更新此流程。你的修改已保留。</strong>
      <div>{children}</div>
      <div className="flex flex-wrap gap-2">
        <Button size="xs" onClick={onRebase}>
          基于最新版本继续编辑
        </Button>
        <Button size="xs" onClick={onReset}>
          放弃我的修改并读取最新版本
        </Button>
      </div>
    </div>
  );
}
