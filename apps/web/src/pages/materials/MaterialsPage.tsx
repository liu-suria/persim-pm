import { useEffect, useRef, useState } from 'react';
import { BookOpen, FileText, Plus, Search } from 'lucide-react';
import type { MaterialKind, MaterialSource } from '@persim/shared';
import { ApiError } from '../../lib/api-types';
import { requestJson } from '../../lib/api/client';
import { useProjectReadonly } from '../../components/workbench-access';
import { Button } from '../../components/ui/Button';
import { PageContainer, PageHeader } from '../../components/ui/PageLayout';
import { MaterialKnowledgeResults } from './MaterialKnowledgeResults';
import { MaterialForm } from './MaterialForm';
import { DetailDrafts, mayLeaveDetail } from './detail-drafts';
import { MaterialReview } from './MaterialReview';
import { buttonClass, Citation, kindNames, type Choice } from './controls';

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
  const [data, setData] = useState<{ sources: MaterialSource[]; requirements: Choice[]; scoped: boolean } | null>(null);
  const [tick, setTick] = useState(0),
    [err, setError] = useState('');
  useEffect(() => {
    const c = new AbortController();
    setError('');
    requestJson<NonNullable<typeof data>>(base, { signal: c.signal })
      .then((v) => {
        if (!c.signal.aborted) {
          setData(v);
          setId((prev) => prev || v.sources[0]?.id || '');
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setData(null);
          setError(e.message);
        }
      });
    return () => c.abort();
  }, [base, tick]);
  async function open(source: string, v = '') {
    if (tab === 'sources' && (source !== id || v !== version) && !(await mayLeaveDetail(detailDrafts))) return;
    setReceipt('');
    setId(source);
    setVersion(v);
    setTab('sources');
  }
  const visibleSources = data?.sources.filter(source =>
    (!kind || source.kind === kind) &&
    (!pending || source.pending > 0) &&
    [source.title, source.origin, source.period].some(text => text.toLowerCase().includes(query.trim().toLowerCase()))
  ) ?? [];
  return (
    <PageContainer className="space-y-4">
      <PageHeader
        title="项目资料"
        actions={
          <Button
            variant="primary"
            icon={Plus}
            disabled={readonly}
            title={readonly ? '项目已只读归档' : undefined}
            onClick={async () => {
              if (readonly) return;
              if (!(await mayLeaveDetail(detailDrafts))) return;
              setReceipt(''); setFormOpen(true); setTab('add');
            }}
          >
            <span>收录资料</span>
          </Button>
        }
      />

      {/* Unified Tab + Filter Toolbar */}
      <div className="rounded-2xl border border-line bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <nav className="inline-flex rounded-xl border border-line bg-canvas p-0.5" aria-label="资料视图">
          {(
            [
              ['sources', '原始资料', FileText],
              ['knowledge', '已确认知识', BookOpen]
            ] as const
          ).map(([v, n, Icon]) => (
            <button
              type="button"
              aria-pressed={v === tab}
              key={v}
              onClick={async () => {
                if (v !== tab && !(await mayLeaveDetail(detailDrafts))) return;
                setReceipt('');
                setTab(v);
                setQuery('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                v === tab
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{n}</span>
              {v === 'sources' && data && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-subtle text-stone-600 tabular-nums">
                  {data.sources.length}
                </span>
              )}
            </button>
          ))}
        </nav>

        {tab !== 'add' && (
          <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end min-w-[240px]">
            <div className="relative flex-1 max-w-xs min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label={tab === 'knowledge' ? '搜索已确认知识' : '搜索原始资料'}
                placeholder={tab === 'knowledge' ? '搜索已确认知识...' : '搜索资料标题或来源...'}
                value={query}
                className="w-full rounded-xl border border-line bg-canvas/60 pl-8 pr-3 py-1.5 text-xs text-stone-800 placeholder:text-stone-400 focus:bg-white focus:border-brand focus:outline-none"
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {tab === 'sources' && (
              <>
                <select
                  aria-label="筛选资料类别"
                  className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs text-stone-700 focus:border-brand focus:outline-none"
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                >
                  <option value="">全部类别</option>
                  {Object.entries(kindNames).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={pending}
                    onChange={(e) => setPending(e.target.checked)}
                    className="rounded border-stone-300 text-brand focus:ring-brand"
                  />
                  <span>仅看待核对</span>
                </label>
              </>
            )}
          </div>
        )}
      </div>

      {tab !== 'knowledge' && (err ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center justify-between gap-2 text-xs text-rose-700">
          <p role="alert">{err}</p>
          <Button size="xs" onClick={() => setTick(n => n + 1)}>重试</Button>
        </div>
      ) : !data && <p role="status" className="text-xs text-stone-400 py-8 text-center">加载中…</p>)}

      {receipt && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800">
          {receipt}
        </p>
      )}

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
              setReceipt('资料已保存');
            }}
          />
        </div>
      )}

      {data && tab === 'sources' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <aside className="lg:col-span-4 xl:col-span-3 rounded-2xl border border-line bg-white overflow-hidden" aria-label="来源列表">
            <div className="max-h-[70vh] overflow-y-auto divide-y divide-stone-100">
              {visibleSources.length === 0 ? (
                <div className="p-6 text-center text-xs text-stone-400">
                  {data.sources.length > 0 ? '无匹配资料' : '暂无资料'}
                </div>
              ) : (
                visibleSources.map((s) => {
                  const selected = s.id === id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={selected}
                      className={`block w-full px-3.5 py-3 text-left transition ${
                        selected
                          ? 'bg-brand-soft/65 border-l-2 border-l-brand'
                          : 'hover:bg-canvas/80 border-l-2 border-l-transparent'
                      }`}
                      onClick={() => void open(s.id)}
                    >
                      <div className={`text-xs font-semibold truncate ${selected ? 'text-brand-deep' : 'text-stone-900'}`}>
                        {s.title}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-stone-500">
                        <span className="px-1.5 py-0.2 rounded bg-subtle text-stone-600">{kindNames[s.kind as MaterialKind]}</span>
                        <span className="font-mono text-stone-400">v{s.latest}</span>
                        {s.pending > 0 && (
                          <span className="ml-auto px-1.5 py-0.2 rounded-full bg-amber-50 text-amber-700 font-semibold">
                            待核对 {s.pending}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          <div className="lg:col-span-8 xl:col-span-9 min-w-0">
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
              <div className="rounded-2xl border border-line bg-white py-16 px-6 text-center text-xs text-stone-400">
                {data.sources.length ? '选择左侧资料查看详情' : '点击右上角「收录资料」添加项目资料'}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'knowledge' && (
        <section className="rounded-2xl border border-line bg-white p-4 space-y-2.5" aria-label="已确认知识列表">
          <MaterialKnowledgeResults base={base} query={query}>
            {item => (
              <div className="rounded-xl border border-line/80 bg-canvas/50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <Citation item={item} />
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => onOpenFinding
                    ? onOpenFinding(item.sourceId, item.versionId, item.id)
                    : void open(item.sourceId, item.versionId)}
                >
                  查看原件
                </button>
              </div>
            )}
          </MaterialKnowledgeResults>
        </section>
      )}
    </PageContainer>
  );
}

export function MaterialsPage(props: Parameters<typeof ProjectMaterials>[0]) {
  return <ProjectMaterials key={props.projectId} {...props} />;
}
