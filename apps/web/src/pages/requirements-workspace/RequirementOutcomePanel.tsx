import { RequirementReleaseFacts } from './RequirementReleaseFacts';
import { MeasurementFacts, MeasurementFields, measurementDraft, serializeMeasurement } from './OutcomeMeasurementFields';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { RequirementOutcome, OutcomeDecision, RequirementOutcomeChange, RequirementOutcomeResponse } from '@persim/shared';
import { OutcomeFollowUps } from './OutcomeFollowUps';
import { confirmMessage } from '../../components/ui/feedback';
import { Button } from '../../components/ui/Button';
import { useConfigAccess } from '../../components/workbench-access';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { requestJson } from '../../lib/api/client';
import { errorText } from '../../lib/error-text';

const field = 'block mt-1 w-full rounded-lg border border-line bg-white px-3 py-2';
const decisions = { continue: '继续', adjust: '调整', stop: '停止' };

type Plan = { expectation: string; observeOn: string };
function recordFields(record?: RequirementOutcome | null) {
  return {
    expectation: record?.expectation ?? '', observeOn: record?.observeOn ?? '',
    actual: record?.actual ?? '', evidenceUrl: record?.evidenceUrl ?? '',
    decision: record?.decision ?? ('' as const), ...measurementDraft(record?.measurement),
  };
}
type Fields = ReturnType<typeof recordFields>;
type Draft = Partial<Fields> & { next?: Plan };

/** A response acknowledges only the submitted values. Edits made during the
 * request overlay the new server revision until they are saved themselves. */
function afterSave(current: Draft, submitted: Partial<Fields>): Draft {
  const remaining = { ...current };
  for (const key of Object.keys(submitted) as (keyof Fields)[]) {
    if (remaining[key] === submitted[key]) delete remaining[key];
  }
  return remaining;
}

export function RequirementOutcomePanel({ projectId, requirementId }: { projectId: string; requirementId: string }) {
  const { config: canEdit } = useConfigAccess();
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/requirements/' + encodeURIComponent(requirementId) + '/outcome';
  const [data, setData] = useState<RequirementOutcomeResponse | null>(null);
  const [edits, setEdits] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const record = data?.outcome;
  const baseline = recordFields(record);
  const { expectation, observeOn, actual, evidenceUrl, decision, next, ...measurement } = { ...baseline, ...edits };
  function edit(changes: Partial<Fields>) {
    setEdits(current => ({ ...current, ...changes }));
  }
  useEffect(() => {
    let current = true;
    setBusy(true);
    requestJson<RequirementOutcomeResponse>(url).then(next => {
      if (current) { setData(next); setMessage(''); }
    }).catch(err => { if (current) setMessage(String(err.message)); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [url, reload]);
  useEffect(() => {
    if (!data?.nextDayAt) return;
    let live = true;
    const nextDay = Date.parse(data.nextDayAt);
    // Recheck the server's calendar if this tab stays open across the observation date.
    const timer = window.setTimeout(() => {
      requestJson<RequirementOutcomeResponse>(url).then(next => {
        if (live) setData(previous => {
          if (!previous || previous.round !== next.round || (previous.outcome && previous.timeZone !== next.timeZone)) return previous;
          return { ...previous, today: next.today, timeZone: next.timeZone, projectToday: next.projectToday,
            projectTimeZone: next.projectTimeZone, nextDayAt: next.nextDayAt };
        });
      }).catch(() => { if (live) setMessage('日期刷新失败，请重新加载已保存记录'); });
    }, Math.max(1000, nextDay - Date.now()));
    return () => { live = false; window.clearTimeout(timer); };
  }, [data?.nextDayAt, url]);
  const due = Boolean(record && data && data.today >= record.observeOn);
  const done = Boolean(record?.decision);
  const savedMeasurement = measurementDraft(record?.measurement);
  const measurementDirty = (Object.keys(measurement) as (keyof typeof measurement)[])
    .some(key => measurement[key] !== savedMeasurement[key]);
  const planDirty = expectation !== baseline.expectation || observeOn !== baseline.observeOn;
  const reviewDirty = measurementDirty || actual !== baseline.actual || evidenceUrl !== baseline.evidenceUrl || decision !== baseline.decision;
  const dirty = due ? reviewDirty : planDirty;
  useUnsavedChangesGuard('requirement-outcome:' + requirementId, planDirty || reviewDirty || Boolean(next?.expectation || next?.observeOn), '上线结果回看');

  async function save(event: FormEvent, nextRound = false) {
    event.preventDefault();
    if (!data || busy || pending.current || (nextRound && !next) || (!nextRound && due && !decision)) return;
    const revision = record?.revision ?? 0;
    const plan = nextRound && next ? next : { expectation, observeOn };
    const change: RequirementOutcomeChange = !nextRound && due && decision
      ? { action: 'review', revision, actual, evidenceUrl, decision, ...(measurementDirty ? {measurement:serializeMeasurement(measurement)} : {}) }
      : { action: nextRound ? 'next' : 'plan', revision, ...plan, expectedTimeZone: nextRound ? data.projectTimeZone : data.timeZone };
    const submitted = change.action === 'review' ? { actual, evidenceUrl, decision, ...measurement } : plan;
    pending.current = true;
    setBusy(true);
    try {
      const saved = await requestJson<RequirementOutcomeResponse>(url, { method: 'PUT', body: JSON.stringify(change) });
      setData(previous => {
        // A delayed write may have been committed before the midnight refresh.
        if (!previous || previous.timeZone !== saved.timeZone || previous.today <= saved.today) return saved;
        return { ...saved, today: previous.today, projectToday: previous.projectToday, nextDayAt: previous.nextDayAt };
      });
      setEdits(current => change.action === 'next'
        ? afterSave(current.next ?? {}, plan)
        : afterSave(current, submitted));
      setMessage('');
    } catch (err) { setMessage(errorText(err, '保存失败')); }
    finally { pending.current = false; setBusy(false); }
  }
  async function discardLockedPlan() {
    if (await confirmMessage('放弃这份尚未保存的观察计划？', { confirmLabel: '放弃草稿', cancelLabel: '保留草稿', danger: true })) {
      setEdits(current => { const { expectation, observeOn, ...other } = current; return other; });
    }
  }
  return <>
    {data && <RequirementReleaseFacts data={data} />}
    <section aria-label="上线结果回看" className="rounded-2xl border border-line bg-white p-5 space-y-3 text-sm">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-bold">上线结果回看</h3>
      {data && <span className="text-xs text-stone-600">{done ? '已回看' : due ? '已到期，待回看' : record ? '等待观察日' : '待登记'}</span>}
    </div>
    {data && <form onSubmit={save} className="space-y-3">
      {canEdit && !due ? <>
        <label className="block">可检验的预期<input className={field} required maxLength={500} value={expectation}
          placeholder="例如，上线后首周的退款工单均附有签收凭证" onChange={e => edit({ expectation: e.target.value })} /></label>
        <label className="block">观察日期（{data.timeZone}）<input type="date" className={field} required min={data.today} value={observeOn} onChange={e => edit({ observeOn: e.target.value })} /></label>
      </> : record ? <p className="whitespace-pre-wrap">{record.expectation}<br /><span className="text-xs text-stone-600">观察日期（{data.timeZone}） {record.observeOn}</span></p> : null}
      {due && canEdit && !next && <>
        <MeasurementFields draft={measurement} update={edit} choices={data.rolloutChoices} prior={record?.measurement}/>
        <label className="block">实际结果<textarea className={field} required maxLength={3000} value={actual} onChange={e => edit({ actual: e.target.value })} /></label>
        <label className="block">来源证据链接<input className={field} type="url" required maxLength={2048} value={evidenceUrl} onChange={e => edit({ evidenceUrl: e.target.value })} /></label>
        <label className="block">决定<select className={field} required value={decision} onChange={e => edit({ decision: e.target.value as OutcomeDecision | '' })}>
          <option value="">请选择</option>{Object.entries(decisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </>}
      {record?.measurement && <MeasurementFacts value={record.measurement}/>}
      {done && !canEdit && <p>{record?.actual} · {decisions[record!.decision!]}</p>}
      {record?.evidenceUrl && <a className="text-brand underline" href={record.evidenceUrl} target="_blank" rel="noreferrer">查看来源证据</a>}
      {canEdit && !next && <Button type="submit" disabled={!dirty || busy}>{due ? '保存回看结果' : '保存观察计划'}</Button>}
    </form>}
    {due && planDirty && !next && <div className="space-y-2 rounded-xl border border-line p-3" aria-label="到期前未保存的计划">
      <p>本轮观察计划已到期锁定。你刚修改的草稿仍在这里，可复制或留到下一轮。</p>
      <label className="block">未保存的预期<textarea className={field} readOnly value={expectation} /></label>
      <p>草稿观察日期：{observeOn || '未填写'}</p>
      <Button size="xs" onClick={() => void discardLockedPlan()}>放弃这份计划草稿</Button>
    </div>}
    {data && <OutcomeFollowUps projectId={projectId} requirementId={requirementId} data={data} canCreate={canEdit && !dirty && !busy}
      onCreated={(order, revision) => setData(current => current && { ...current, followUps: [
        { revision, workOrderId: order.id, title: order.title }, ...current.followUps.filter(item => item.workOrderId !== order.id)
      ] })} />}
    {data && <p>当前为第 {data.round} 轮观察</p>}
    {data?.canStartNext && canEdit && !dirty && (!next ?
      <Button disabled={busy} onClick={() => setEdits(current => ({ ...current, next: planDirty ? { expectation, observeOn } : { expectation: '', observeOn: '' } }))}>
        {planDirty ? '用保留的草稿开启下一轮观察' : '开启下一轮观察'}
      </Button> :
      <form className="space-y-2" onSubmit={event => void save(event, true)}>
        <label className="block">下一轮可检验的预期<input required maxLength={500} className={field} value={next.expectation}
          onChange={e => setEdits({ ...edits, next: { ...next, expectation: e.target.value } })} /></label>
        <label className="block">下一轮观察日期（{data.projectTimeZone}）<input type="date" required min={data.projectToday} className={field} value={next.observeOn}
          onChange={e => setEdits({ ...edits, next: { ...next, observeOn: e.target.value } })} /></label>
        <Button type="submit" disabled={busy}>保存下一轮计划</Button>
        <Button type="button" disabled={busy} onClick={async () => {
          if ((next.expectation || next.observeOn) && !await confirmMessage('放弃这份下一轮观察计划？', { confirmLabel: '放弃草稿', cancelLabel: '继续编辑', danger: true })) return;
          setEdits(current => { const {next, ...other} = current; return other; });
        }}>取消</Button>
      </form>)}
    {data?.history.map(item => <details key={item.revision}><summary>第 {item.round} 轮回看 · 第 {item.revision} 版</summary>
      <p>{item.expectation} · {item.observeOn}（{item.timeZone}）</p><p>{item.actual} · {decisions[item.decision!]}</p>
      {item.measurement && <MeasurementFacts value={item.measurement}/>}
      <a href={item.evidenceUrl!} target="_blank" rel="noreferrer">历史来源证据</a><p>{item.recordedBy} · {item.recordedAt}</p></details>)}
    {data?.importedSources.map(item => <p key={item.revision + item.sourceId}>回看第 {item.revision} 版 · 迁移来源工单 {item.title}（{item.sourceId} · {item.status}）</p>)}
    {message && <div role="alert">{message} <Button size="xs" disabled={busy} onClick={() => setReload(n => n + 1)}>重新加载已保存记录</Button></div>}
    {!data && busy && <p>加载中…</p>}
  </section></>;
}
