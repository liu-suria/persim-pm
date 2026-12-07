import { useEffect, useState } from 'react';
import type { MaterialFinding, MaterialReferenceTarget } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { MaterialKnowledgeResults } from './MaterialKnowledgeResults';
import { Citation, buttonClass, fieldClass, useAction, write } from './controls';
export function MaterialReferences({ projectId, type, id }: { projectId: string } & MaterialReferenceTarget) {
  const base = '/api/projects/' + projectId + '/materials',
    [items, setItems] = useState<MaterialFinding[]>([]);
  const [query, setQuery] = useState(''),
    [search, setSearch] = useState(false),
    [tick, setTick] = useState(0),
    [error, setError] = useState(''),
    [ready, setReady] = useState(false);
  const action = useAction();
  const [canManage, setManage] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    setItems([]);
    setReady(false);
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
          setReady(true);
          setManage(r.canManage);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [base, type, id, tick]);
  const change = (findingId: string, remove: boolean) =>
    action.run(async () => {
      await write(base + '/references', { target: id, type, findingId, remove });
      setTick((n) => n + 1);
    });
  return (
    <section aria-label="引用的项目知识" className="space-y-2 rounded-xl border border-line bg-white p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-stone-800">引用的项目知识 {ready && items.length > 0 ? `(${items.length})` : ''}</h3>
        {canManage && (
          <button className={buttonClass} onClick={() => setSearch(!search)}>
            {search ? '关闭选择' : '引用资料'}
          </button>
        )}
      </div>
      {items.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas/70 px-2.5 py-2">
          <Citation item={i} />
          <div className="flex items-center gap-2 shrink-0">
            <a
              className="text-brand-ink hover:underline"
              href={
                '/?' +
                new URLSearchParams({ project: projectId, tab: 'materials', material: i.sourceId, mv: i.versionId, finding:i.id })
              }
            >
              来源
            </a>
            {canManage && (
              <button className={buttonClass} disabled={action.busy} onClick={() => void change(i.id, true)}>
                移除
              </button>
            )}
          </div>
        </div>
      ))}
      {ready && !items.length && <p className="text-stone-400">暂无引用</p>}
      {!ready && !error && <p role="status" className="text-stone-400">加载中…</p>}
      {error && <div className="flex items-center gap-2"><p role="alert" className="text-rose-600">{error}</p><button className={buttonClass} onClick={() => setTick(n => n + 1)}>重试</button></div>}
      {search && canManage && (
        <div className="space-y-2 pt-1">
          <input type="search" placeholder="搜索项目知识..." className={fieldClass} value={query} onChange={(e) => setQuery(e.target.value)} />
          <MaterialKnowledgeResults base={base} query={query} cited={items}>
            {item => <button className={buttonClass} disabled={action.busy} onClick={() => void change(item.id, false)}>
              {item.statement} · v{item.version}
            </button>}
          </MaterialKnowledgeResults>
        </div>
      )}
      {action.message && <p role="alert" className="text-rose-600">{action.message}</p>}
    </section>
  );
}
