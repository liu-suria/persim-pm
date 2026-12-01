import { useEffect, useRef, useState } from 'react';

import { requestJson } from '../lib/api/client';

import { buildWorkbenchUrl } from '../lib/workbench-router';

import { Button } from './ui/Button';

import { useUnsavedChangesGuard } from './UnsavedChangesProvider';
import { formatTimestamp } from '../lib/format';


type Kind = 'requirement' | 'work_order';
type Entry = {
  id: string;
  source: string;
  quote: string;
  kind: Kind | null;
  target: string | null;
  action: string | null;
  createdAt: string;
  recoveryRevision:number;
  targetDeleted:boolean;
  canRecover:boolean;
  history:Array<{kind:Kind;target:string;restoredAt:string}>;
};
type Candidate = { id: string; kind: Kind | 'source'; title: string; category: string };
const field = 'mt-1 block w-full rounded-lg border border-line px-2 py-1.5';
function targetUrl(projectId: string, kind: Kind, id: string) {
  return buildWorkbenchUrl(
    kind === 'requirement'
      ? { scope: 'project', projectId, route: 'requirements', requirementId: id }
      : { scope: 'project', projectId, route: 'work-orders', workOrderId: id },
    [],
  );
}
export function IntakeSources({ projectId, kind, target }: { projectId: string; kind: Kind; target: string }) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [revision, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setRows([]);
    setError('');
    requestJson<{ items: Entry[] }>(
      '/api/projects/' + projectId + '/intake?' + new URLSearchParams({ kind, target }),
    )
      .then((r) => {
        if (live) setRows(r.items);
      })
      .catch(e => { if (live) setError(e.message); });
    return () => {
      live = false;
    };
  }, [projectId, kind, target, revision]);
  return (
    (rows.length > 0 || Boolean(error)) && (
      <section aria-label="来源原话" className="space-y-2 rounded-xl border border-line bg-white p-4 text-sm">
        <h3 className="font-bold">来源原话</h3>
        {error && <div><p role="alert">{error}</p>
          <Button size="xs" onClick={() => retry(n => n + 1)}>重新读取来源原话</Button></div>}
        {rows.map((r) => (
          <article key={r.id}>
            <blockquote className="whitespace-pre-wrap">{r.quote}</blockquote>
            <a
              className="text-brand underline"
              href={'/?' + new URLSearchParams({ project: projectId, tab: 'overview', intake: r.id })}
            >
              {r.source} · 查看原始记录
            </a>
          </article>
        ))}
      </section>
    )
  );
}
export function ProjectIntake({ projectId }: { projectId: string }) {
  const url = '/api/projects/' + projectId + '/intake';
  const [draft, setDraft] = useState({ source: '', quote: '' });
  const [active, setActive] = useState(new URLSearchParams(location.search).get('intake') || '');
  const selectionRevision = useRef(0);
  const saving = useRef(false);
  useUnsavedChangesGuard('project-intake:' + projectId, Boolean(draft.source || draft.quote), '先记原话');
  const [data, setData] = useState<{
    items: Entry[];
    canManage: boolean;
    needsRequirement: boolean;
    requirementChoices: { id: string; title: string }[];
  }>({ items: [], canManage: false, needsRequirement: false, requirementChoices: [] });
  const [matches, setMatches] = useState<Candidate[]>([]),
    [query, setQuery] = useState(''),
    [goal, setGoal] = useState('');
  const [bound, setBound] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [tick, reload] = useState(0);

  const chosen = data.items.find((r) => r.id === active);
  useEffect(() => {
    let live = true;
    requestJson<typeof data>(url + (active ? '?entry=' + encodeURIComponent(active) : ''))
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [url, tick, active]);
  useEffect(() => {
    let live = true;
    setMatches([]);
    if (active && chosen)
      requestJson<{ items: Candidate[] }>(url + '/' + active + '/matches?q=' + encodeURIComponent(query))
        .then((r) => {
          if (live) setMatches(r.items);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [active, chosen, query, url]);
  function open(id: string) {
    selectionRevision.current++;
    setActive(id);
    setQuery('');
    setGoal('');
    setBound('');
    setError('');
  }
  async function save(action: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      reload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const send = <T,>(path: string, body: unknown) =>
    requestJson<T>(path, { method: 'POST', body: JSON.stringify(body) });
  return (
    <section aria-label="先记原话" className="space-y-3 rounded-xl border border-line bg-white p-4 text-sm">
      <h3 className="font-bold">先记原话</h3>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save(async () => {
            const selected = selectionRevision.current;
            const r = await send<Entry>(url, draft);
            setDraft(current => current.source === draft.source && current.quote === draft.quote
              ? { source: '', quote: '' } : current);
            if (selectionRevision.current === selected && !active) open(r.id);
          });
        }}
      >
        <label className="block">
          来源
          <input
            className={field}
            placeholder="门店、访谈或反馈单号"
            maxLength={350}
            required
            value={draft.source}
            onChange={(e) => setDraft({ ...draft, source: e.target.value })}
          />
        </label>
        <label className="block">
          原话
          <textarea
            className={field}
            maxLength={5000}
            required
            value={draft.quote}
            onChange={(e) => setDraft({ ...draft, quote: e.target.value })}
          />
        </label>
        <Button type="submit" disabled={busy}>
          收藏暂存
        </Button>
      </form>
      {data.items.map((r) => (
        <button key={r.id} onClick={() => open(r.id)} className="block w-full text-left text-brand">
          {r.kind ? '已处理' : '待处理'} · {r.source} · {r.quote.slice(0, 65)}
        </button>
      ))}
      {chosen && (
        <article className="space-y-2 border-t border-line pt-3">
          <strong>{chosen.source}</strong>
          <blockquote className="whitespace-pre-wrap">{chosen.quote}</blockquote>
          {chosen.history?.map(h=><p key={h.restoredAt+h.target}>原目标 {h.target} 在删除后于 {formatTimestamp(h.restoredAt)} 转回待处理。</p>)}
          {chosen.targetDeleted && <div><p>原目标已删除，原话和办理记录已保留。</p>
            {chosen.canRecover && <Button size="xs" disabled={busy} onClick={()=>void save(async()=>{
              await send(url+'/'+chosen.id+'/recover',{kind:chosen.kind,target:chosen.target});
            })}>将原话转回待处理</Button>}</div>}
          {chosen.kind && chosen.target && !chosen.targetDeleted && (
            <a className="text-brand underline" href={targetUrl(projectId, chosen.kind, chosen.target)}>
              {chosen.action === 'investigate'
                ? '查看调查工单'
                : chosen.kind === 'requirement'
                  ? '查看已补充的需求'
                  : '查看已补充的工单'}
            </a>
          )}
          <label className="block">
            查找相关记录
            <input
              className={field}
              value={query}
              placeholder="按原话自动匹配，也可输入关键词"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {matches.length === 0 && <p>没有匹配的可见记录。</p>}
          {matches.map((m) => (
            <div className="flex flex-wrap items-center gap-2" key={m.kind + m.id}>
              {m.kind === 'source' ? (
                <button onClick={() => open(m.id)} className="text-brand">
                  {m.category} · {m.title}
                </button>
              ) : (
                <a className="text-brand underline" href={targetUrl(projectId, m.kind, m.id)}>
                  {m.category} · {m.title}
                </a>
              )}
              {data.canManage && !chosen.kind && m.kind !== 'source' && (
                <Button
                  size="xs"
                  disabled={busy}
                  onClick={() =>
                    void save(async () => {
                      await send(url + '/' + chosen.id + '/attach', { kind: m.kind, target: m.id, recoveryRevision:chosen.recoveryRevision });
                    })
                  }
                >
                  补充为证据
                </Button>
              )}
            </div>
          ))}
          {data.canManage && !chosen.kind && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void save(async () => {
                  await send('/api/projects/' + projectId + '/work-orders', {
                    intakeId: chosen.id, recoveryRevision:chosen.recoveryRevision,
                    goal,
                    workflowType: 'research',
                    requirementId: bound || null,
                  });
                });
              }}
            >
              <label>
                调查目标
                <input
                  className={field}
                  maxLength={500}
                  required
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              <label>
                关联需求
                <select
                  className={field}
                  required={data.needsRequirement}
                  value={bound}
                  onChange={(e) => setBound(e.target.value)}
                >
                  <option value="">未指定需求</option>
                  {data.requirementChoices.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.title}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" disabled={busy || !goal.trim()}>
                创建调查工单
              </Button>
            </form>
          )}
          <Button size="xs" onClick={() => open('')}>
            {chosen.kind ? '收起' : '稍后处理'}
          </Button>
        </article>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
