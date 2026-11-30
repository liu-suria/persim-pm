import { useEffect, useRef, useState } from 'react';
import type { MaterialFinding, MaterialKind, MaterialSource } from '@persim/shared';
import { ApiError } from '../../lib/api-types';
import { requestJson } from '../../lib/api/client';
import { useProjectReadonly } from '../../components/workbench-access';
import { MaterialForm } from './MaterialForm';
import { DetailDrafts, mayLeaveDetail } from './detail-drafts';
import { MaterialReview } from './MaterialReview';
import { buttonClass, Citation, fieldClass, kindNames, type Choice } from './controls';

function ProjectMaterials({
  projectId,
  initialId,
  initialVersion, findingId, onOpenFinding
}: {
  projectId: string;
  initialId?: string;
  initialVersion?: string;
  findingId?: string;
  onOpenFinding?: (source:string,version:string,finding:string) => void;
}) {
  const readonly = useProjectReadonly();
  const [detailDrafts] = useState(() => new Map<string, string>());
  const [formOpen, setFormOpen] = useState(false);
  const [receipt, setReceipt] = useState('');
  const base = '/api/projects/' + projectId + '/materials';
  const [id, setId] = useState(initialId ?? ''),
    [version, setVersion] = useState(initialVersion ?? '');
  const [tab, setTab] = useState<'sources' | 'knowledge' | 'add'>('sources'),
    [query, setQuery] = useState(''),
    [kind, setKind] = useState(''),
    [pending, setPending] = useState(false);
  const currentTab = useRef(tab);
  currentTab.current = tab;
  const [data, setData] = useState<{ sources: MaterialSource[]; requirements: Choice[]; scoped: boolean } | null>(null),
    [items, setItems] = useState<MaterialFinding[]>([]);
  const [tick, setTick] = useState(0),
    [offset, setOffset] = useState(0),
    [err, setError] = useState('');
  useEffect(() => {
    const c = new AbortController();
    setError('');
    requestJson<NonNullable<typeof data>>(base, { signal: c.signal })
      .then((v) => {
        if (!c.signal.aborted) setData(v);
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setData(null);
          setError(e.message);
        }
      });
    return () => c.abort();
  }, [base, tick]);
  useEffect(() => {
    if (tab !== 'knowledge') return;
    const c = new AbortController();
    setItems([]);
    setError('');
    requestJson<{ items: MaterialFinding[] }>(
      base + '/knowledge?' + new URLSearchParams({ q: query, offset: String(offset) }),
      { signal: c.signal }
    )
      .then((v) => {
        if (!c.signal.aborted) setItems(v.items);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [base, tab, query, tick, offset]);
  async function open(source: string, v = '') {
    if (tab === 'sources' && (source !== id || v !== version) && !(await mayLeaveDetail(detailDrafts))) return;
    setReceipt('');
    setId(source);
    setVersion(v);
    setTab('sources');
  }
  return (
    <main className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">项目资料</h1>
          <p className="text-sm text-stone-600">运营数据、战略决定、客户原话与研究依据</p>
        </div>
        <button
          className={buttonClass}
          disabled={readonly}
          title={readonly ? '项目已只读归档，请解除归档后再收录资料' : undefined}
          onClick={async () => {
            if (readonly) return;
            if (!(await mayLeaveDetail(detailDrafts))) return;
            setReceipt(''); setFormOpen(true); setTab('add');
          }}
        >
          收录资料
        </button>
      </header>
      <nav className="flex gap-2" aria-label="资料视图">
        {(
          [
            ['sources', '原始资料'],
            ['knowledge', '已确认知识']
          ] as const
        ).map(([v, n]) => (
          <button
            className={buttonClass}
            aria-pressed={v === tab}
            key={v}
            onClick={async () => {
              if (v !== tab && !(await mayLeaveDetail(detailDrafts))) return;
              setReceipt('');
              setTab(v);
              setQuery('');
              setOffset(0);
            }}
          >
            {n}
          </button>
        ))}
      </nav>
      {err && <p role="alert">{err}</p>}
      {receipt && <p role="status" className="text-sm text-stone-700">{receipt}</p>}
      {data && formOpen && (
        <div hidden={tab !== 'add'}>
          <MaterialForm
            base={base}
            choices={data.requirements}
            scoped={data.scoped}
            onCancel={() => { setFormOpen(false); setTab('sources'); }}
            onCreated={(next) => {
              setFormOpen(false);
              setTick((n) => n + 1);
              if (currentTab.current === 'add') void open(next);
              setReceipt('原件已保存。');
            }}
          />
        </div>
      )}
      {tab !== 'add' && (
        <div className="flex flex-wrap items-center gap-3">
          <label>
            搜索{tab === 'knowledge' ? '已确认知识' : '原始资料'}
            <input
              type="search"
              value={query}
              className={fieldClass}
              onChange={(e) => {
                setQuery(e.target.value);
                setOffset(0);
              }}
            />
          </label>
          {tab === 'sources' && (
            <>
              <label>
                筛选资料类别
                <select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="">全部</option>
                  {Object.entries(kindNames).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} />{' '}
                只看有待核对候选的资料
              </label>
            </>
          )}
        </div>
      )}
      {data && tab === 'sources' && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(180px,23%)_1fr]">
          <aside className="max-h-[65vh] space-y-2 overflow-auto" aria-label="来源列表">
            {data.sources
              .filter(
                (s) =>
                  (!kind || s.kind === kind) &&
                  (!pending || s.pending > 0) &&
                  [s.title, s.origin, s.period].some((v) => v.toLowerCase().includes(query.toLowerCase()))
              )
              .map((s) => (
                <button
                  key={s.id}
                  aria-pressed={s.id === id}
                  className="block w-full rounded-lg border border-line bg-white p-3 text-left text-sm hover:bg-brand-soft"
                  onClick={() => open(s.id)}
                >
                  <strong>{s.title}</strong>
                  <small className="block text-stone-500">
                    {kindNames[s.kind as MaterialKind]} · v{s.latest}
                    {s.pending > 0 ? ' · 待核对 ' + s.pending : ''}
                  </small>
                </button>
              ))}
          </aside>
          {id ? (
            <DetailDrafts.Provider value={detailDrafts}>
              <MaterialReview
                projectId={projectId}
                key={id + '-' + version}
                base={base}
                id={id}
                initialVersion={version}
                findingId={id === initialId && version === initialVersion ? findingId : undefined}
                choices={data.requirements}
                scoped={data.scoped}
                onUpdated={() => setTick((n) => n + 1)}
              />
            </DetailDrafts.Provider>
          ) : (
            <p className="rounded-lg border border-line bg-white p-5 text-sm">
              {data.sources.length
                ? '选择资料，查看原文和核对记录。'
                : '尚未收录资料。可粘贴原文、上传文件或引用客户反馈。'}
            </p>
          )}
        </div>
      )}
      {tab === 'knowledge' && (
        <section className="space-y-3" aria-label="已确认知识列表">
          {items.map((i) => (
            <div key={i.id}>
              <Citation item={i} />
              <button className={buttonClass} onClick={() => onOpenFinding ? onOpenFinding(i.sourceId,i.versionId,i.id) : open(i.sourceId, i.versionId)}>
                查看引用原件
              </button>
            </div>
          ))}
          {!items.length && <p>暂无匹配的已确认知识。</p>}
          {offset > 0 && (
            <button className={buttonClass} onClick={() => setOffset((n) => Math.max(0, n - 50))}>
              上一页
            </button>
          )}
          {items.length === 50 && (
            <button className={buttonClass} onClick={() => setOffset((n) => n + 50)}>
              下一页
            </button>
          )}
        </section>
      )}
    </main>
  );
}

export function MaterialsPage(props: Parameters<typeof ProjectMaterials>[0]) {
  return <ProjectMaterials key={props.projectId} {...props} />;
}
