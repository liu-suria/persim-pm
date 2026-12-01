import { useWorkbenchRefresh } from '../hooks/useWorkbenchRefresh';
import { OwnerDecisionPanel } from '../pages/work-orders/OwnerDecisionPanel';
import { plainTextPreview } from '@persim/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  GitBranch,
  Inbox,
  Loader2,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { api, type TodoInboxItem, type TodosSummary } from '../lib/api';
import { Button } from './ui/Button';

type TodoFilter = 'owner_decision' | 'all' | 'work_order_review' | 'work_order_scope' | 'annotation' | 'dev_issue' | 'review_verdict' | 'outcome_review';

interface TodosInboxCardProps {
  projectId?: string;
  onNavigateTodo: (item: TodoInboxItem) => void;
  title?: string;
  compact?: boolean;
  /** Nothing to do → one quiet line instead of a full card (home page gives the space to projects). */
  collapseWhenEmpty?: boolean;
}

const EMPTY_SUMMARY: TodosSummary = {
  total: 0,
  workOrderReview: 0,
  workOrderScope: 0,
  annotations: 0,
  devIssues: 0,
};

const KIND_META: Record<
  Exclude<TodoFilter, 'all'>,
  {
    label: string;
    badgeCls: string;
    dotCls: string;
    icon: typeof ClipboardCheck;
  }
> = {
  owner_decision:{label:'给我拍板',badgeCls:'bg-amber-50 text-amber-700 border-amber-200',dotCls:'bg-amber-500',icon:MessageSquareWarning},
  work_order_review: {
    label: '待验收协作工单',
    badgeCls: 'bg-brand-soft text-brand-ink border-brand-border',
    dotCls: 'bg-brand',
    icon: ClipboardCheck,
  },
  work_order_scope: {
    label: '待确认范围',
    badgeCls: 'bg-amber-50 text-amber-700 border-amber-200',
    dotCls: 'bg-amber-500',
    icon: ShieldAlert,
  },
  annotation: {
    label: '待处理评论',
    badgeCls: 'bg-sky-50 text-sky-700 border-sky-200',
    dotCls: 'bg-sky-500',
    icon: MessageSquareWarning,
  },
  review_verdict: {
    label: '业务方要求修改',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
    dotCls: 'bg-rose-500',
    icon: MessageSquareWarning,
  },
  outcome_review: { label: '到期需求回看', badgeCls: 'bg-amber-50 text-amber-700 border-amber-200', dotCls: 'bg-amber-500', icon: ClipboardCheck },
  dev_issue: {
    label: '待回复联调问题',
    badgeCls: 'bg-violet-50 text-violet-700 border-violet-200',
    dotCls: 'bg-violet-500',
    icon: GitBranch,
  },
};

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} 天前`;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function TodosInboxCard({
  projectId,
  onNavigateTodo,
  title = '待我处理',
  compact = false,
  collapseWhenEmpty = false,
}: TodosInboxCardProps) {
  const [items, setItems] = useState<TodoInboxItem[]>([]);
  const [summary, setSummary] = useState<TodosSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answering,setAnswering]=useState<TodoInboxItem|null>(null);
  const [filter, setFilter] = useState<TodoFilter>('all');

  const [cursors, setCursors] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const cursor = cursors.at(-1);
  function changeFilter(value: TodoFilter) {
    setFilter(value);
    setCursors([]);
  }

  const generation=useRef(0);
  const fetchTodos = useCallback(
    async (isManual = false, background = false) => {
      const request=++generation.current;
      if (isManual) setRefreshing(true);
      else if (!background) setLoading(true);
      setLoadError(null);
      try {
        const kind = filter === 'annotation' ? 'open_annotation' : filter === 'dev_issue' ? 'open_dev_issue' : filter;
        const res = await api.getTodos(projectId, {limit: 30, cursor, kind: kind === 'all' ? undefined : kind});
        if(request!==generation.current) return;
        if (cursor && res.items.length === 0) {
          setCursors(previous => previous.slice(0,-1));
          return;
        }
        setNextCursor(res.nextCursor ?? null);
        setItems(res.items);
        setSummary(res.summary);
      } catch (err) {
        if(request!==generation.current || background) return;
        setItems([]);
        setSummary(EMPTY_SUMMARY);
        setLoadError(err instanceof Error ? err.message : '加载待处理事项失败，请稍后重试');
      } finally {
        if(request===generation.current){setLoading(false);setRefreshing(false);}
      }
    },
    [projectId, filter, cursor]
  );

  useEffect(() => {
    setAnswering(null);
    void fetchTodos(false);
    return ()=>{generation.current++;};
  }, [fetchTodos]);
  useWorkbenchRefresh(useCallback(()=>{void fetchTodos(false,true);},[fetchTodos]));

  const summaryCards: Array<{
    key: Exclude<TodoFilter, 'all'>;
    label: string;
    count: number;
  }> = [
    { key:'owner_decision',label:'给我拍板',count:summary.ownerDecisions ?? 0 },
    { key: 'work_order_review', label: '待验收协作工单', count: summary.workOrderReview },
    { key: 'work_order_scope', label: '待确认范围', count: summary.workOrderScope },
    { key: 'annotation', label: '待处理评论', count: summary.annotations },
    { key: 'outcome_review', label: '到期需求回看', count: summary.outcomeReviews ?? 0 },
    { key: 'dev_issue', label: '待回复联调问题', count: summary.devIssues },
    // Formal review verdicts were retired (v2.18.3): they no longer produce to-dos.
  ];

  if (collapseWhenEmpty && !loading && !loadError && summary.total === 0) {
    return (
      <section className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-white px-5 py-3">
        <div className="flex items-center gap-2 text-[13px] text-stone-600">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span>
            <span className="font-semibold text-stone-800">{title}</span> · 当前没有需要你处理的事项
          </span>
        </div>
        <button
          type="button"
          onClick={() => void fetchTodos(true)}
          disabled={refreshing}
          aria-label="刷新待办"
          title="刷新"
          className="ui-press rounded-md p-1 text-stone-400 transition hover:text-stone-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-brand' : ''}`} />
        </button>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-line bg-white overflow-hidden">
      {answering?.workOrderId && <div role="dialog" aria-modal="true" aria-label="回答待拍板问题" className="ui-overlay ui-overlay-solo fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onClick={e => { if (e.target === e.currentTarget) setAnswering(null); }}>
        <div className="w-full max-w-xl max-h-[85vh] overflow-auto rounded-xl bg-white p-5">
          <Button onClick={()=>setAnswering(null)}>关闭</Button>
          <OwnerDecisionPanel orderId={answering.workOrderId} questionId={answering.id}
            onChange={()=>{setAnswering(null);void fetchTodos(true);}}/>
        </div></div>}
      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 ${compact ? 'px-4 py-3' : 'px-5 py-3.5'}`}>
        <div className="flex items-center gap-2">
          <Inbox className="w-4 h-4 text-brand" />
          <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
          <span className="inline-flex items-center rounded-full bg-brand-soft border border-brand-border px-2 py-0.5 text-[11px] font-semibold text-brand-ink tabular-nums">
            {summary.total}
          </span>
          {filter !== 'all' && (
            <button
              type="button"
              onClick={() => changeFilter('all')}
              className="text-[11px] font-medium text-brand-ink hover:underline"
            >
              查看全部
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-stone-400 hidden sm:inline">
            {projectId ? '本项目待决策与待处理事项' : '跨项目汇总待验收、待确认与待回复事项'}
          </span>
          <Button aria-label="刷新待办" variant="ghost" onClick={() => void fetchTodos(true)} disabled={refreshing} title="刷新待办">
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-brand' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Summary Cards — 点击即筛选，再次点击回到全部（v2.7.14 去掉重复的筛选胶囊行） */}
      <div className={`grid grid-cols-2 ${summaryCards.length > 4 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-2 border-b border-stone-100 bg-canvas/50 ${compact ? 'px-4 py-2.5' : 'px-5 py-3'}`}>
        {summaryCards.map((card) => {
          const meta = KIND_META[card.key];
          const Icon = meta.icon;
          const active = filter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              aria-pressed={active}
              onClick={() => changeFilter(active ? 'all' : card.key)}
              className={`rounded-xl border px-3 py-2 text-left transition flex items-center justify-between gap-2 ${
                active
                  ? 'border-brand bg-white shadow-2xs ring-1 ring-brand/20'
                  : 'border-line/80 bg-white hover:border-brand-border'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[11px] text-stone-500 truncate">{card.label}</div>
                <div className="text-base font-bold text-stone-900 tabular-nums mt-0.5">
                  {card.count}
                </div>
              </div>
              <span
                className={`w-7 h-7 rounded-lg shrink-0 flex items-center justify-center border ${meta.badgeCls}`}
              >
                <Icon className="w-3.5 h-3.5" />
              </span>
            </button>
          );
        })}
      </div>

      {/* List */}
      <div className="divide-y divide-stone-100">
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-stone-400">
            <Loader2 className="w-4 h-4 animate-spin text-brand" />
            <span>正在加载待处理事项...</span>
          </div>
        ) : loadError ? (
          <div className="py-9 px-4 text-center space-y-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-500 mx-auto" />
            <div className="text-xs font-medium text-rose-700">{loadError}</div>
            <Button onClick={() => void fetchTodos(true)} disabled={refreshing}>
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>重新加载</span>
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center text-xs text-stone-500">
            <CheckCircle2 className="w-5 h-5 text-emerald-500 mx-auto mb-2" />
            {filter === 'all'
              ? '当前没有待处理阻塞项，所有流程运转顺畅。'
              : '该分类下暂无待处理事项。'}
          </div>
        ) : (
          items.map((item) => {
            const meta =
              KIND_META[item.kind as Exclude<TodoFilter, 'all'>] ?? KIND_META.work_order_review;
            const timeText = formatShortTime(item.updatedAt ?? item.createdAt);
            return (
              <div
                key={`${item.kind}-${item.id}`}
                onClick={() => item.kind==='owner_decision' ? setAnswering(item) : onNavigateTodo(item)}
                className={`cursor-pointer hover:bg-canvas/80 transition flex items-center justify-between gap-3 ${
                  compact ? 'px-4 py-3' : 'px-5 py-3.5'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${meta.dotCls}`} />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md border ${meta.badgeCls}`}
                      >
                        {meta.label}
                      </span>
                      {!projectId && item.projectName && (
                        <span className="shrink-0 text-[11px] font-medium text-stone-500 truncate max-w-[140px]">
                          {item.projectName}
                        </span>
                      )}
                      {item.priority && (
                        <span
                          className={`shrink-0 text-[10px] font-mono font-semibold uppercase px-1.5 py-0.5 rounded ${
                            item.priority.toLowerCase() === 'p0'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-stone-100 text-stone-600'
                          }`}
                        >
                          {item.priority}
                        </span>
                      )}
                      {timeText && <span className="text-[10px] text-stone-400">{timeText}</span>}
                    </div>
                    <div className="text-xs font-semibold text-stone-900 truncate">{plainTextPreview(item.title)}</div>
                    {item.subtitle && (
                      <div className="text-[11px] text-stone-500 truncate">{plainTextPreview(item.subtitle)}</div>
                    )}
                  </div>
                </div>
                <Button
                  variant="soft"
                  size="xs"
                  className="shrink-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    if(item.kind==='owner_decision') setAnswering(item); else onNavigateTodo(item);
                  }}
                >
                  <span>{item.kind==='owner_decision'?'直接回答':'去处理'}</span>
                  <ArrowRight className="w-3 h-3" />
                </Button>
              </div>
            );
          })
        )}
      </div>
      {!loading && !loadError && (cursor || nextCursor) && (
        <nav aria-label="待办分页" className="flex items-center justify-end gap-3 border-t border-line p-3">
          <Button size="xs" disabled={!cursor} onClick={() => setCursors(previous => previous.slice(0,-1))}>上一页</Button>
          <span className="text-xs">第 {cursors.length + 1} 页</span>
          <Button size="xs" disabled={!nextCursor} onClick={() => {if (nextCursor) setCursors([...cursors,nextCursor]);}}>下一页</Button>
        </nav>
      )}
    </section>
  );
}
