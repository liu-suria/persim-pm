import { useEffect, useState } from 'react';
import type { MaterialFinding, MaterialReferenceTarget } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { Citation, buttonClass, fieldClass, useAction, write } from './controls';
export function MaterialReferences({ projectId, type, id }: { projectId: string } & MaterialReferenceTarget) {
  const base = '/api/projects/' + projectId + '/materials',
    [items, setItems] = useState<MaterialFinding[]>([]),
    [matches, setMatches] = useState<MaterialFinding[]>([]);
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState(false),
    [tick, setTick] = useState(0),
    [error, setError] = useState('');
  const action = useAction();
  const [canManage, setManage] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    setItems([]);
    setManage(false);
    setError('');
    requestJson<{ items: MaterialFinding[]; canManage: boolean }>(
      base + '/references?' + new URLSearchParams({ type, target: id }),
      {
        signal: c.signal
      }
    )
      .then((r) => {
        if (!c.signal.aborted) {
          setItems(r.items);
          setManage(r.canManage);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [base, type, id, tick]);
  useEffect(() => {
    if (!search) return;
    const c = new AbortController();
    setMatches([]);
    requestJson<{ items: MaterialFinding[] }>(base + '/knowledge?q=' + encodeURIComponent(query), { signal: c.signal })
      .then((r) => {
        if (!c.signal.aborted) setMatches(r.items);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [base, query, search]);
  const change = (findingId: string, remove: boolean) =>
    action.run(async () => {
      await write(base + '/references', { target: id, type, findingId, remove });
      setTick((n) => n + 1);
    });
  return (
    <section aria-label="引用的项目知识" className="space-y-2 rounded-xl border border-line bg-white p-4 text-sm">
      <h3 className="font-bold">引用的项目知识</h3>
      {items.map((i) => (
        <div key={i.id}>
          <Citation item={i} />
          <a
            className="underline"
            href={
              '/?' +
              new URLSearchParams({ project: projectId, tab: 'materials', material: i.sourceId, mv: i.versionId, finding:i.id })
            }
          >
            查看来源版本
          </a>
          {canManage && (
            <button className={buttonClass} disabled={action.busy} onClick={() => void change(i.id, true)}>
              移除引用
            </button>
          )}
        </div>
      ))}
      {!items.length && <p>尚无可见引用。</p>}
      {canManage && (
        <button className={buttonClass} onClick={() => setSearch(!search)}>
          {search ? '关闭知识选择' : '引用项目资料'}
        </button>
      )}
      {search && canManage && (
        <div className="space-y-2">
          <label>
            查找知识
            <input type="search" className={fieldClass} value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {matches
            .filter((m) => !items.some((i) => i.id === m.id))
            .map((m) => (
              <button
                className={buttonClass}
                key={m.id}
                disabled={action.busy}
                onClick={() => void change(m.id, false)}
              >
                {m.statement} · 引用 v{m.version}
              </button>
            ))}
        </div>
      )}
      {(action.message || error) && <p role="alert">{action.message || error}</p>}
    </section>
  );
}
