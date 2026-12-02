import { useEffect, useState } from 'react';
import type { CriterionEvidence, CriterionReview } from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { useConfigAccess } from '../../components/workbench-access';
import { requestJson } from '../../lib/api/client';
import { errorText } from '../../lib/error-text';

type View = {
  sources: Array<{ id: string; label: string }>;
  criteria: string[];
  review: CriterionReview | null;
  deliveryRevision: string | null;
};
type Choice = { index: number; verdict: 'pending' | 'pass' | 'revise'; reason: string };
type Props = {
  reportFields: Array<{ id: string; label: string }>;
  orderId: string;
  updatedAt: string;
  status: string;
  version: string;
  evidence: CriterionEvidence[];
  setEvidence: (value: CriterionEvidence[]) => void;
  refresh: () => Promise<unknown>;
};
export function CriterionReviewPanel({
  orderId,
  updatedAt,
  status,
  version,
  evidence,
  setEvidence,
  refresh,
  reportFields
}: Props) {
  const path = '/api/work-orders/' + encodeURIComponent(orderId) + '/criterion-review';
  const [view, setView] = useState<View>();
  const [choices, setChoices] = useState<Choice[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const { config: canReview } = useConfigAccess();
  useEffect(() => {
    let active = true;
    setView(undefined);
    setError('');
    requestJson<View>(path + (version ? '?' + new URLSearchParams({ briefVersionId: version }) : ''))
      .then((data) => {
        if (!active) return;
        setView(data);
        setChoices(
          data.review?.items.map((item, index) => ({ index, verdict: item.verdict, reason: item.reason })) ?? []
        );
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [path, version, status, updatedAt, epoch]);
  function editEvidence(
    index: number,
    field: 'location' | 'artifactVersion' | 'explanation' | 'source',
    value: string
  ) {
    const old = evidence.find((e) => e.index === index) ?? {
      index,
      location: '',
      artifactVersion: '',
      explanation: ''
    };
    setEvidence(
      [...evidence.filter((e) => e.index !== index), { ...old, [field]: value }]
        .filter((e) => e.source || e.location || e.artifactVersion || e.explanation)
        .sort((a, b) => a.index - b.index)
    );
  }
  async function decide() {
    if (!view?.review) return;
    setBusy(true);
    setError('');
    try {
      await requestJson(path, {
        method: 'POST',
        body: JSON.stringify({
          receiptId: view.review.receiptId,
          revision: view.review.revision,
          deliveryRevision: view.deliveryRevision,
          items: choices
        })
      });
      await refresh();
      setEpoch((e) => e + 1);
    } catch (err) {
      setError(errorText(err, '审核失败'));
    } finally {
      setBusy(false);
    }
  }
  if (!error && !view?.review && !view?.criteria.length) return null;
  const reviewing = status === 'awaiting_review' && canReview;
  return (
    <section className="space-y-3 rounded-xl border border-line bg-white p-4 text-sm" aria-label="逐项验收">
      <h3 className="font-semibold">逐项验收</h3>
      {view?.review && (
        <>
          <p>
            提交回执 {view.review.receiptId} · 简报 {view.review.versionId}
          </p>
          {view.review.items.map((item, i) => (
            <div key={i} className="space-y-1 rounded border border-line p-2">
              <strong>
                {i + 1}. {item.criterion}
              </strong>
              {item.evidence ? (
                <p className="whitespace-pre-wrap">
                  位置 · {item.evidence.location}　版本 · {item.evidence.artifactVersion}
                  <br />
                  {item.evidence.explanation}
                </p>
              ) : (
                <p>该项未提供证据</p>
              )}
              <p>
                {{ pending: '待核对', pass: '已通过', revise: '需补充' }[item.verdict]} {item.reviewer} {item.reason}
              </p>
              {reviewing && choices[i] && (
                <div>
                  <label>
                    判断{' '}
                    <select
                      aria-label={'第' + (i + 1) + '项判断'}
                      value={choices[i].verdict}
                      onChange={(e) =>
                        setChoices((rows) =>
                          rows.map((r, n) => (n === i ? { ...r, verdict: e.target.value as Choice['verdict'] } : r))
                        )
                      }
                    >
                      <option value="pending">待核对</option>
                      <option value="pass" disabled={!item.evidence}>
                        通过
                      </option>
                      <option value="revise">退回</option>
                    </select>
                  </label>
                  <label>
                    {' '}
                    理由{' '}
                    <input
                      aria-label={'第' + (i + 1) + '项审核理由'}
                      className="rounded border p-1"
                      value={choices[i].reason}
                      onChange={(e) =>
                        setChoices((rows) => rows.map((r, n) => (n === i ? { ...r, reason: e.target.value } : r)))
                      }
                    />
                  </label>
                </div>
              )}
            </div>
          ))}
          {reviewing && (
            <Button
              disabled={
                busy || choices.some((c) => c.verdict === 'pending' || (c.verdict === 'revise' && !c.reason.trim()))
              }
              onClick={() => void decide()}
            >
              {choices.some((c) => c.verdict === 'revise') ? '仅退回所选缺口' : '保存逐项通过判断'}
            </Button>
          )}
        </>
      )}
      {view?.criteria.map((criterion, index) => (
        <fieldset key={index} className="space-y-1">
          <legend>
            提交证据 · {index + 1}. {criterion}
          </legend>
          <label>
            对应产物{' '}
            <select
              value={evidence.find((e) => e.index === index)?.source ?? ''}
              onChange={(e) => editEvidence(index, 'source', e.target.value)}
            >
              <option value="">整个交付</option>
              {[...view.sources.filter((s) => !s.id.startsWith('report.')), ...reportFields].map((source) => (
                <option key={source.id} value={source.id}>
                  {source.label}
                </option>
              ))}
            </select>
          </label>
          {evidence.some(
            (e) => e.index === index && e.source?.startsWith('report.') && !reportFields.some((f) => f.id === e.source)
          ) && <p role="alert">所选报告字段已清空，请重新选择证据来源。</p>}
          {(['location', 'artifactVersion', 'explanation'] as const).map((k) => (
            <label key={k} className="block">
              {{ location: '证据位置', artifactVersion: '产物版本', explanation: '核验说明' }[k]}
              <input
                className="ml-2 rounded border p-1"
                value={evidence.find((e) => e.index === index)?.[k] ?? ''}
                onChange={(e) => editEvidence(index, k, e.target.value)}
              />
            </label>
          ))}
        </fieldset>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
