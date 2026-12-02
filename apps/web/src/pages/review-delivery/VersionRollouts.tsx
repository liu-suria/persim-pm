import { createRequestId } from '../../lib/request-id';

import { useEffect, useRef, useState, type FormEvent } from 'react';

import type { VersionRollout } from '@persim/shared';
import type { ProjectVersionItem } from '../../lib/api';
import { requestJson } from '../../lib/api/client';

import { Button } from '../../components/ui/Button';

import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';


import { RolloutObservation } from './RolloutObservation';
import { formatTimestamp } from '../../lib/format';
import { errorText } from '../../lib/error-text';


type RolloutIndex = {
  unverifiedDate: string | null;
  rollouts: VersionRollout[];
  choices: VersionRollout['requirements'];
  canRecordUnbound: boolean;
};
function localMinute() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function VersionRollouts({
  projectId,
  version,
  onRefresh
}: {
  projectId: string;
  version: ProjectVersionItem;
  onRefresh: () => Promise<void>;
}) {
  const path =
    '/api/projects/' + encodeURIComponent(projectId) + '/versions/' + encodeURIComponent(version.id) + '/rollouts';
  const { config } = useConfigAccess();
  const archived = useProjectReadonly();
  const canEdit = config && !archived;
  const [open, setOpen] = useState(false);
  const [observing, setObserving] = useState('');
  const [data, setData] = useState<RolloutIndex | null>(null);
  const [coverage, setCoverage] = useState('');
  const [evidence, setEvidence] = useState('');
  const [releasedAt, setReleasedAt] = useState(localMinute);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const attempt = useRef({ payload: '', id: '' });
  useEffect(() => {
    if (!open) return;
    let live = true;
    requestJson<RolloutIndex>(path)
      .then((res) => {
        if (live) {
          setData(res);
          setError('');
          setIds((previous) => previous.filter((id) => res.choices.some((r) => r.id === id)));
        }
      })
      .catch((err) => {
        if (live) setError(err.message);
      });
    return () => {
      live = false;
    };
  }, [open, path, version.updatedAt, reload]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !releasedAt) return;
    const body = {
      coverage: coverage.trim(),
      evidence: evidence.trim(),
      releasedAt: new Date(releasedAt).toISOString(),
      requirementIds: ids
    };
    const signature = JSON.stringify(body);
    if (signature !== attempt.current.payload) {
      attempt.current = {
        payload: signature,
        id: createRequestId()
      };
    }
    setBusy(true);
    setError('');
    try {
      const result = await requestJson<{ id: string }>(path, {
        method: 'POST',
        body: JSON.stringify({ ...body, requestId: attempt.current.id })
      });
      setObserving(result.id);
      setCoverage('');
      setEvidence('');
      setIds([]);
      setReleasedAt(localMinute());
      setReload((n) => n + 1);
      await onRefresh();
    } catch (err) {
      setError(errorText(err, '发布批次保存失败'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={version.code + ' 实际发布'} className="space-y-2 border-t border-line pt-2 text-xs">
      <button type="button" className="font-semibold text-brand" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '收起实际发布' : '实际发布记录'}
      </button>
      {open && (
        <>
          {data?.unverifiedDate && <p>历史手填上线日期 · {data.unverifiedDate}（无批次凭据）</p>}
          {data?.rollouts.map((r) => (
            <div key={r.id} className="space-y-1 rounded-lg bg-canvas p-2">
              <p>
                {formatTimestamp(r.releasedAt)} · {r.recordedBy} · {r.coverage}
              </p>
              <p>{r.requirements.map((item) => item.code + ' ' + item.title).join('、')}</p>
              <p className="whitespace-pre-wrap break-words">验证凭据 · {r.evidence}</p>
              {r.requirements.length > 0 && (
                <button
                  type="button"
                  className="text-brand"
                  aria-expanded={observing === r.id}
                  onClick={() => setObserving(observing === r.id ? '' : r.id)}
                >
                  {observing === r.id ? '收起观察安排' : '查看与安排回看'}
                </button>
              )}
              {observing === r.id &&
                r.requirements.map((requirement) => (
                  <RolloutObservation
                    key={requirement.id}
                    projectId={projectId}
                    requirement={requirement}
                    rolloutId={r.id}
                    canEdit={canEdit}
                  />
                ))}
            </div>
          ))}
          {data && !data.rollouts.length && <p>暂无可查看的实际发布批次。</p>}
          {data && canEdit && (data.canRecordUnbound || data.choices.length > 0) && (
            <form className="space-y-2" onSubmit={save}>
              <label className="block">
                实际上线时间（本机时区）
                <input
                  type="datetime-local"
                  required
                  value={releasedAt}
                  max={localMinute()}
                  className="block rounded border p-1"
                  onChange={(e) => setReleasedAt(e.target.value)}
                />
              </label>
              <label className="block">
                实际覆盖范围
                <input
                  required
                  maxLength={500}
                  value={coverage}
                  onChange={(e) => setCoverage(e.target.value)}
                  placeholder="例如，杭州三家试点门店"
                  className="block w-full rounded border p-1"
                />
              </label>
              {data.choices.length > 0 && (
                <fieldset>
                  <legend>本批上线需求</legend>
                  {data.choices.map((r) => (
                    <label key={r.id} className="mr-3 inline-flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={ids.includes(r.id)}
                        onChange={(e) => setIds(e.target.checked ? [...ids, r.id] : ids.filter((id) => id !== r.id))}
                      />
                      {r.code} · {r.title}
                    </label>
                  ))}
                </fieldset>
              )}
              <label className="block">
                验证凭据
                <input
                  required
                  maxLength={2000}
                  value={evidence}
                  onChange={(e) => setEvidence(e.target.value)}
                  placeholder="验证记录链接、发布单号或现场核验记录"
                  className="block w-full rounded border p-1"
                />
              </label>
              <Button
                size="xs"
                type="submit"
                disabled={busy || !coverage.trim() || !evidence.trim() || (!ids.length && !data.canRecordUnbound)}
              >
                确认实际发布
              </Button>
            </form>
          )}
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" className="underline" onClick={() => setReload((n) => n + 1)}>
                重试加载
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}
