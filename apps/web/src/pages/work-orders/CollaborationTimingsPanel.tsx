import { useEffect, useState } from 'react';
import type { CollaborationTimings, DecisionProgress } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { Button } from '../../components/ui/Button';

function elapsed(from: string | null, to: string | null) {
  if (!from || !to) return '暂无间隔资料';
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (seconds < 60) return seconds + ' 秒';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒';
  return Math.floor(seconds / 3600) + ' 小时 ' + Math.floor((seconds % 3600) / 60) + ' 分';
}
function when(at: string) {
  return new Date(at).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'medium' });
}
const labels: Record<DecisionProgress['kind'], string> = {
  write: '写入产物',
  delivery: '交付步骤',
  conversation: '原会话上报',
  task_report: '登记步骤进展',
};
export function CollaborationTimingsPanel({ orderId, updatedAt }: { orderId: string; updatedAt: string }) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState<CollaborationTimings | null>(null),
    [error, setError] = useState('');
  const [epoch, reload] = useState(0),
    [draft, setDraft] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    requestJson<CollaborationTimings>('/api/work-orders/' + orderId + '/executions?view=timing')
      .then((r) => {
        if (live) {
          setData(r);
          setError('');
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [orderId, updatedAt, open, epoch]);
  async function record(id: string) {
    setBusy(true);
    try {
      await requestJson('/api/work-orders/' + orderId + '/decisions', {
        method: 'POST',
        body: JSON.stringify({ action: 'record_progress', decisionId: id, evidence: draft[id] }),
      });
      reload((n) => n + 1);
      setDraft((prev) => ({ ...prev, [id]: '' }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="rounded-2xl border border-line bg-white p-4 text-sm"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold">协作时间复盘</summary>
      {open && (
        <div className="mt-3 space-y-3">
          {error && <p role="alert">{error}</p>}
          {data && (
            <>
              <p className="text-xs text-stone-600">
                以下为平台记录的事件间隔。离线进展使用负责人登记时间，实际执行耗时未知。
              </p>
              <h4 className="font-semibold">派出到认领</h4>
              {!data.assignments.length && <p>暂无委派或认领记录。</p>}
              {data.assignments.map((a, i) => (
                <div key={a.attemptId || i} className="border-l-2 border-line pl-3">
                  <strong>
                    {a.task} · {a.agent}
                  </strong>
                  <p>
                    派出 {a.assignedAt ? when(a.assignedAt) : '无时间资料'} · 认领{' '}
                    {a.claimedAt ? when(a.claimedAt) : '尚无可见记录'}
                  </p>
                  {a.claimedAt && (
                    <p>
                      {elapsed(a.assignedAt, a.claimedAt)} · {a.source === 'manual' ? '工作台登记' : a.source} ·{' '}
                      {a.attemptId}
                    </p>
                  )}
                </div>
              ))}
              <h4 className="font-semibold">提问、答复与下一次进展</h4>
              {!data.decisions.length && <p>暂无可见提问。</p>}
              {data.decisions.map((d) => (
                <article key={d.id} className="space-y-1 border-l-2 border-line pl-3">
                  <strong>
                    {d.task} · {d.question}
                  </strong>
                  <p>
                    提问 {when(d.askedAt)} · {d.askedBy}
                  </p>
                  {d.answeredAt ? (
                    <>
                      <p>
                        答复 {when(d.answeredAt)} · {d.answeredBy} · {d.answer}
                      </p>
                      <p>
                        提问到答复{' '}
                        {d.id.startsWith('decision_offline_')
                          ? '离线原会话的提问时间无资料'
                          : elapsed(d.askedAt, d.answeredAt)}
                      </p>
                      {d.progress ? (
                        <>
                          <p>
                            答复到首次有记录的进展 {elapsed(d.answeredAt, d.progress.at)} · {when(d.progress.at)}
                          </p>
                          <p>
                            {labels[d.progress.kind]} · {d.progress.actor} ·{' '}
                            {d.progress.source === 'manual' ? '工作台登记' : d.progress.source} ·{' '}
                            {d.progress.evidence}
                            {d.progress.referenceId && <small> · {d.progress.referenceId}</small>}
                          </p>
                        </>
                      ) : (
                        <>
                          <p>
                            {d.answeredAt < data.capturedSince
                              ? '历史记录缺少首个后续进展的资料。'
                              : '暂无可核对的后续进展。'}
                          </p>
                          {data.canRecord && (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void record(d.id);
                              }}
                            >
                              <label>
                                离线进展及证据位置
                                <textarea
                                  value={draft[d.id] || ''}
                                  maxLength={3000}
                                  required
                                  className="block w-full rounded border p-2"
                                  onChange={(e) => setDraft((prev) => ({ ...prev, [d.id]: e.target.value }))}
                                />
                              </label>
                              <Button type="submit" size="xs" disabled={busy || !draft[d.id]?.trim()}>
                                登记离线进展
                              </Button>
                            </form>
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <p>等待答复。</p>
                  )}
                </article>
              ))}
              <Button size="xs" onClick={() => reload((n) => n + 1)}>
                刷新记录
              </Button>
            </>
          )}
        </div>
      )}
    </details>
  );
}
