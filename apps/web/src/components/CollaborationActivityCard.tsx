import { useCallback, useEffect, useRef, useState } from 'react';

import { useWorkbenchRefresh } from '../hooks/useWorkbenchRefresh';

import { COLLABORATION_STATES, type CollaborationActivity } from '@persim/shared';

import { requestJson } from '../lib/api/client';
import { formatTimestamp } from '../lib/format';
import { errorText } from '../lib/error-text';


export function CollaborationActivityCard() {
  const [rows, setRows] = useState<CollaborationActivity[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const { activity } = await requestJson<{ activity: CollaborationActivity[] }>(
        '/api/workbench/collaboration-activity',
        { signal: controller.signal }
      );
      if (!controller.signal.aborted) {
        setRows(activity);
        setError('');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setRows(null);
        setError(errorText(err, '读取失败'));
      }
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => pending.current?.abort();
  }, [refresh]);
  useWorkbenchRefresh(refresh);
  const filtered = (rows || []).filter((row) => !filter || row.state === filter);
  return (
    <section aria-label="协作动态" className="rounded-2xl border border-line bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">协作动态</h2>
        <select
          aria-label="协作动态状态"
          className="rounded border border-line p-1 text-xs"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setExpanded(false);
          }}
        >
          <option value="">全部状态</option>
          {Object.entries(COLLABORATION_STATES).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p role="alert">协作动态加载失败 · {error}</p>
      ) : !rows ? (
        <p>正在读取协作记录…</p>
      ) : !filtered.length ? (
        <p className="text-sm text-stone-500">当前没有符合条件的协作记录。</p>
      ) : (
        <ul className="space-y-2">
          {(expanded ? filtered : filtered.slice(0, 6)).map((r) => {
            const query = new URLSearchParams({
              project: r.projectId,
              tab: 'work-orders',
              wo: r.workOrderId,
              step: r.taskId
            });
            if (r.attemptId) query.set('attempt', r.attemptId);
            return (
              <li key={r.workOrderId + '/' + r.taskId}>
                <a className="block rounded-lg border border-line p-2 text-sm hover:bg-canvas" href={'/?' + query}>
                  <strong>
                    {r.title} · {r.taskName}
                  </strong>
                  <span className="block text-xs text-stone-600">
                    {r.projectName} · {COLLABORATION_STATES[r.state]}
                    {r.agent && ' · ' + r.agent} · {r.at ? formatTimestamp(r.at) : '历史派出时间未记录'}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {filtered.length > 6 && (
        <button className="mt-2 text-sm text-brand" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : '查看全部 ' + filtered.length + ' 项'}
        </button>
      )}
    </section>
  );
}
