import type { OutcomeMeasurement, OutcomeRollout } from '@persim/shared';

export type MeasurementDraft = {
  rolloutId: string;
  beforeTotal: string;
  beforeEvents: string;
  afterTotal: string;
  afterEvents: string;
};
export function measurementDraft(value?: OutcomeMeasurement): MeasurementDraft {
  return {
    rolloutId: value?.rollout?.id ?? '',
    beforeTotal: String(value?.before?.total ?? ''),
    beforeEvents: String(value?.before?.events ?? ''),
    afterTotal: String(value?.after?.total ?? ''),
    afterEvents: String(value?.after?.events ?? ''),
  };
}
export function serializeMeasurement(draft: MeasurementDraft) {
  const sample = (total: string, events: string) =>
    total || events ? { total: Number(total), events: Number(events) } : null;
  return {
    rolloutId: draft.rolloutId || null,
    before: sample(draft.beforeTotal, draft.beforeEvents),
    after: sample(draft.afterTotal, draft.afterEvents),
  };
}
export function MeasurementFacts({ value }: { value: OutcomeMeasurement }) {
  return (
    <div className="space-y-1">
      {value.rollout && (
        <p>
          发布批次 {value.rollout.id} · {value.rollout.releasedAt} · {value.rollout.coverage}
          <br />
          发布凭据 · {value.rollout.evidence}
        </p>
      )}
      {(['before', 'after'] as const).map((key) => {
        const sample = value[key];
        return (
          sample && (
            <p key={key}>
              {key === 'before' ? '发布前' : '发布后'}事件占比 · {sample.events}/{sample.total}（
              {((100 * sample.events) / sample.total).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%）
            </p>
          )
        );
      })}
      {(value.before || value.after) && (
        <p className="text-xs text-stone-600">事件占比描述所登记的样本，发布的因果影响仍需单独验证。</p>
      )}
    </div>
  );
}
export function MeasurementFields({
  draft,
  update,
  choices,
  prior,
}: {
  draft: MeasurementDraft;
  update: (v: MeasurementDraft) => void;
  choices: OutcomeRollout[];
  prior?: OutcomeMeasurement;
}) {
  const rows = [...choices];
  if (prior?.rollout && !rows.some((r) => r.id === prior.rollout!.id)) rows.push(prior.rollout);
  const selected = rows.find((r) => r.id === draft.rolloutId);
  const field = 'block mt-1 w-full rounded-lg border border-line bg-white px-3 py-2';
  return (
    <fieldset className="space-y-2">
      <legend>发布与样本（选填）</legend>
      <label>
        实际发布批次
        <select
          className={field}
          value={draft.rolloutId}
          onChange={(e) => update({ ...draft, rolloutId: e.target.value })}
        >
          <option value="">未关联批次</option>
          {rows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.releasedAt} · {r.coverage} · {r.id}
            </option>
          ))}
        </select>
      </label>
      {selected && <p>发布凭据 · {selected.evidence}</p>}
      {(['before', 'after'] as const).map((key) => {
        const total = `${key}Total` as const,
          events = `${key}Events` as const,
          label = key === 'before' ? '发布前' : '发布后';
        return (
          <div key={key} className="grid grid-cols-2 gap-2">
            <label>
              {label}样本数
              <input
                type="number"
                className={field}
                min={1}
                step={1}
                required={!!draft[events]}
                value={draft[total]}
                onChange={(e) => update({ ...draft, [total]: e.target.value })}
              />
            </label>
            <label>
              {label}事件数
              <input
                type="number"
                className={field}
                min={0}
                max={draft[total] || undefined}
                step={1}
                required={!!draft[total]}
                value={draft[events]}
                onChange={(e) => update({ ...draft, [events]: e.target.value })}
              />
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}
