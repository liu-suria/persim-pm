import { useEffect, useState } from 'react';
import type { ResearchRequirementDecision, ResearchRequirementSource } from '@persim/shared';
import { useConfigAccess } from '../../components/workbench-access';
import { Button } from '../../components/ui/Button';
import { requestJson } from '../../lib/api/client';
import { buildWorkbenchUrl } from '../../lib/workbench-router';
import { errorText } from '../../lib/error-text';

export function ResearchDecision({ projectId, orderId, title }: { projectId: string; orderId: string; title: string }) {
  const { config: canEdit } = useConfigAccess();
  const path =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/work-orders/' +
    encodeURIComponent(orderId) +
    '/research-decision';
  const [decision, setDecision] = useState<ResearchRequirementDecision | null>(null);
  const [name, setName] = useState(title);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setDecision(null);
    setError('');
    setTarget('');
    setName(title);
    requestJson<ResearchRequirementDecision>(path)
      .then((result) => {
        if (live) setDecision(result);
      })
      .catch((err) => {
        if (live) setError(err.message);
      });
    return () => {
      live = false;
    };
  }, [path, title]);
  async function save(requirementId?: string) {
    if (!decision?.receiptId || busy) return;
    setBusy(true);
    setError('');
    try {
      setDecision(
        await requestJson<ResearchRequirementDecision>(path, {
          method: 'POST',
          body: JSON.stringify({
            receiptId: decision.receiptId,
            ...(requirementId ? { requirementId } : { title: name })
          })
        })
      );
    } catch (err) {
      setError(errorText(err, '登记失败'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-2 rounded-2xl border border-line bg-white p-4 text-sm" aria-label="研究结论去向">
      <h3 className="font-semibold">研究结论去向</h3>
      {decision?.linked ? (
        decision.target ? (
          <a
            className="text-brand underline"
            href={buildWorkbenchUrl(
              { scope: 'project', projectId, route: 'requirements', requirementId: decision.target.id },
              []
            )}
          >
            查看关联需求 · {decision.target.code} {decision.target.title}
          </a>
        ) : (
          <p>该结论已关联需求，目标目前不可查看。</p>
        )
      ) : (
        canEdit &&
        decision?.receiptId && (
          <>
            {decision.choices.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <label>
                  已有需求{' '}
                  <select value={target} onChange={(e) => setTarget(e.target.value)} className="rounded border p-1">
                    <option value="">选择需求</option>
                    {decision.choices.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} · {r.title}
                      </option>
                    ))}
                  </select>
                </label>
                <Button size="xs" disabled={!target || busy} onClick={() => void save(target)}>
                  关联已有需求
                </Button>
              </div>
            )}
            {decision.canCreate && (
              <div className="flex flex-wrap items-center gap-2">
                <label>
                  候选需求标题{' '}
                  <input
                    className="rounded border p-1"
                    value={name}
                    maxLength={160}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <Button size="xs" disabled={!name.trim() || busy} onClick={() => void save()}>
                  转为候选需求
                </Button>
              </div>
            )}
          </>
        )
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function ResearchSources({ projectId, requirementId }: { projectId: string; requirementId: string }) {
  const [records, setRecords] = useState<ResearchRequirementSource[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setRecords([]);
    setError('');
    requestJson<{ sources: ResearchRequirementSource[] }>(
      '/api/projects/' +
        encodeURIComponent(projectId) +
        '/requirements/' +
        encodeURIComponent(requirementId) +
        '/research-sources'
    )
      .then((data) => {
        if (live) setRecords(data.sources);
      })
      .catch((err) => {
        if (live) setError(err.message);
      });
    return () => {
      live = false;
    };
  }, [projectId, requirementId]);
  if (error) return <p role="alert">研究来源加载失败 · {error}</p>;
  if (!records.length) return null;
  return (
    <section aria-label="研究来源" className="rounded-2xl border border-line bg-white p-4 text-sm">
      <h3 className="font-semibold">研究来源</h3>
      {records.map((r) => (
        <details key={r.receiptId} className="mt-2">
          <summary>{r.title}</summary>
          <dl className="space-y-1 whitespace-pre-wrap">
            <dt>研究结论</dt>
            <dd>{r.report.content}</dd>
            <dt>证据来源</dt>
            <dd>{r.report.evidence}</dd>
            <dt>反例或局限</dt>
            <dd>{r.report.counterEvidence}</dd>
          </dl>
          {r.workOrderAvailable && (
            <a
              className="text-brand underline"
              href={buildWorkbenchUrl(
                { scope: 'project', projectId, route: 'work-orders', workOrderId: r.workOrderId },
                []
              )}
            >
              查看来源工单
            </a>
          )}
        </details>
      ))}
    </section>
  );
}
