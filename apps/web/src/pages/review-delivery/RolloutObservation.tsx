import { useEffect, useState } from 'react';
import type { RequirementOutcomeChange, RequirementOutcomeResponse } from '@persim/shared';
import { requestJson } from '../../lib/api/client';
import { errorText } from '../../lib/error-text';

export function RolloutObservation({
  projectId,
  requirement,
  rolloutId,
  canEdit
}: {
  projectId: string;
  requirement: { id: string; code: string; title: string };
  rolloutId: string;
  canEdit: boolean;
}) {
  const url =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/requirements/' +
    encodeURIComponent(requirement.id) +
    '/outcome';
  const [data, setData] = useState<RequirementOutcomeResponse>();
  const [expectation, setExpectation] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    requestJson<RequirementOutcomeResponse>(url)
      .then((result) => {
        if (live) {
          setData(result);
          setError('');
        }
      })
      .catch((err) => {
        if (live) setError(err.message);
      });
    return () => {
      live = false;
    };
  }, [url, reload]);
  async function save(change: RequirementOutcomeChange) {
    setBusy(true);
    try {
      setData(await requestJson<RequirementOutcomeResponse>(url, { method: 'PUT', body: JSON.stringify(change) }));
      setError('');
      window.dispatchEvent(new Event('persim:collaboration-changed'));
    } catch (err) {
      setError(errorText(err, '回看安排保存失败'));
    } finally {
      setBusy(false);
    }
  }
  const { outcome, round, canStartNext } = data ?? {};
  const batch = data?.rolloutChoices.find((r) => r.id === rolloutId);
  const linked = batch?.observationRound;
  const plan = typeof linked === 'number' && linked !== round ? data?.history.find((r) => r.round === linked) : outcome;
  const revision = outcome?.revision ?? 0;
  return (
    <fieldset aria-label={requirement.title + ' 回看安排'} className="space-y-2 border-t border-line pt-2">
      <legend>
        {requirement.code} · {requirement.title}
      </legend>
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={() => setReload((n) => n + 1)}>
            重新加载回看安排
          </button>
        </p>
      )}
      {data && !batch && <p>当前无法查看该批次。</p>}
      {batch &&
        (linked === null ? (
          <p>本次无需回看</p>
        ) : (
          <>
            {plan && (
              <p>
                {linked !== undefined ? '本批次' : '已有计划'} · 第 {linked ?? round} 轮 · {plan.observeOn} ·{' '}
                {plan.expectation}
                {plan.actual && ' · 已登记结果'}
              </p>
            )}
            {!canEdit && linked === undefined && <p>本批次待项目负责人确认回看安排。</p>}
            {canEdit && linked === undefined && (
              <fieldset disabled={busy} className="space-y-2">
                {outcome && !outcome.actual && (
                  <button
                    type="button"
                    className="text-brand"
                    onClick={() => void save({ action: 'reuse-rollout', revision, rolloutId })}
                  >
                    沿用第 {round} 轮回看
                  </button>
                )}
                {(!outcome || canStartNext) && (
                  <form
                    className="space-y-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save({
                        action: outcome ? 'next' : 'plan',
                        revision,
                        rolloutId,
                        expectation,
                        observeOn: date,
                        expectedTimeZone: data!.projectTimeZone
                      });
                    }}
                  >
                    <label className="block">
                      回看预期
                      <input
                        required
                        maxLength={500}
                        value={expectation}
                        className="block w-full rounded border p-1"
                        onChange={(e) => setExpectation(e.target.value)}
                      />
                    </label>
                    <label className="block">
                      观察日期（{data!.projectTimeZone}）
                      <input
                        required
                        type="date"
                        min={data!.projectToday}
                        value={date}
                        className="block rounded border p-1"
                        onChange={(e) => setDate(e.target.value)}
                      />
                    </label>
                    <button className="text-brand" type="submit" disabled={!date || !expectation.trim()}>
                      安排{outcome ? '下一轮' : ''}回看
                    </button>
                  </form>
                )}
                <button
                  type="button"
                  className="text-secondary"
                  onClick={() => void save({ action: 'skip-rollout', revision, rolloutId })}
                >
                  本次无需回看
                </button>
              </fieldset>
            )}
          </>
        ))}
    </fieldset>
  );
}
