import { MeasurementFacts, MeasurementFields, measurementDraft, serializeMeasurement } from './OutcomeMeasurementFields';
import { useEffect, useState, type FormEvent } from 'react';
import type { OutcomeDecision, RequirementOutcomeChange, RequirementOutcomeResponse } from '@persim/shared';
import { OutcomeFollowUps } from './OutcomeFollowUps';
import { Button } from '../../components/ui/Button';
import { useConfigAccess } from '../../components/workbench-access';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { requestJson } from '../../lib/api/client';

const field = 'block mt-1 w-full rounded-lg border border-line bg-white px-3 py-2';
const decisions = { continue: '继续', adjust: '调整', stop: '停止' };

export function RequirementOutcomePanel({ projectId, requirementId }: { projectId: string; requirementId: string }) {
  const { config: canEdit } = useConfigAccess();
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/requirements/' + encodeURIComponent(requirementId) + '/outcome';
  const [data, setData] = useState<RequirementOutcomeResponse | null>(null);
  const [expectation, setExpectation] = useState('');
  const [observeOn, setObserveOn] = useState('');
  const [actual, setActual] = useState('');
  const [evidenceUrl, setEvidence] = useState('');
  const [decision, setDecision] = useState<OutcomeDecision | ''>('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [newPlan, setNewPlan] = useState(false);
  const [nextExpectation, setNextExpectation] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [measurement,setMeasurement]=useState(measurementDraft());
  const [reload, setReload] = useState(0);
  function apply(next: RequirementOutcomeResponse) {
    setData(next);
    setMeasurement(measurementDraft(next.outcome?.measurement));
    setNewPlan(false); setNextExpectation(''); setNextDate('');
    setExpectation(next.outcome?.expectation ?? '');
    setObserveOn(next.outcome?.observeOn ?? '');
    setActual(next.outcome?.actual ?? '');
    setEvidence(next.outcome?.evidenceUrl ?? '');
    setDecision(next.outcome?.decision ?? '');
  }
  useEffect(() => {
    let current = true;
    setBusy(true);
    requestJson<RequirementOutcomeResponse>(url).then(next => {
      if (current) { apply(next); setMessage(''); }
    }).catch(err => { if (current) setMessage(String(err.message)); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [url, reload]);
  useEffect(() => {
    if (!data?.nextDayAt) return;
    const nextDay = Date.parse(data.nextDayAt);
    // Recheck the server's calendar if this tab stays open across the observation date.
    const timer = window.setTimeout(() => {
      requestJson<RequirementOutcomeResponse>(url).then(next => {
        setData(previous => previous && { ...previous, today: next.today, timeZone: next.timeZone, nextDayAt: next.nextDayAt });
      }).catch(() => setMessage('日期刷新失败，请重新加载已保存记录'));
    }, Math.max(1000, nextDay - Date.now()));
    return () => window.clearTimeout(timer);
  }, [data?.nextDayAt, url]);
  const record = data?.outcome;
  const due = Boolean(record && data && data.today >= record.observeOn);
  const done = Boolean(record?.decision);
  const measurementDirty = JSON.stringify(measurement)!==JSON.stringify(measurementDraft(record?.measurement));
  const dirty = due ? measurementDirty || actual !== (record?.actual ?? '') || evidenceUrl !== (record?.evidenceUrl ?? '') || decision !== (record?.decision ?? '')
    : expectation !== (record?.expectation ?? '') || observeOn !== (record?.observeOn ?? '');
  useUnsavedChangesGuard('requirement-outcome:' + requirementId, dirty || (newPlan && Boolean(nextExpectation || nextDate)), '上线结果回看');
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!data || (due && !decision)) return;
    const revision = record?.revision ?? 0;
    const change: RequirementOutcomeChange = due && decision
      ? { action: 'review', revision, actual, evidenceUrl, decision, ...(measurementDirty ? {measurement:serializeMeasurement(measurement)} : {}) }
      : { action: 'plan', revision, expectation, observeOn, expectedTimeZone: data.timeZone };
    setBusy(true);
    try {
      apply(await requestJson<RequirementOutcomeResponse>(url, { method: 'PUT', body: JSON.stringify(change) }));
      setMessage('');
    } catch (err) { setMessage(err instanceof Error ? err.message : '保存失败'); }
    finally { setBusy(false); }
  }
  return <section aria-label="上线结果回看" className="rounded-2xl border border-line bg-white p-5 space-y-3 text-sm">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-bold">上线结果回看</h3>
      {data && <span className="text-xs text-stone-600">{done ? '已回看' : due ? '已到期，待回看' : record ? '等待观察日' : '待登记'}</span>}
    </div>
    {data && <form onSubmit={save} className="space-y-3">
      {canEdit && !due ? <>
        <label className="block">可检验的预期<input className={field} required maxLength={500} value={expectation}
          placeholder="例如，上线后首周的退款工单均附有签收凭证" onChange={e => setExpectation(e.target.value)} /></label>
        <label className="block">观察日期（{data.timeZone}）<input type="date" className={field} required min={data.today} value={observeOn} onChange={e => setObserveOn(e.target.value)} /></label>
      </> : record ? <p className="whitespace-pre-wrap">{record.expectation}<br /><span className="text-xs text-stone-600">观察日期（{data.timeZone}） {record.observeOn}</span></p> : null}
      {due && canEdit && <>
        <MeasurementFields draft={measurement} update={setMeasurement} choices={data.rolloutChoices} prior={record?.measurement}/>
        <label className="block">实际结果<textarea className={field} required maxLength={3000} value={actual} onChange={e => setActual(e.target.value)} /></label>
        <label className="block">来源证据链接<input className={field} type="url" required maxLength={2048} value={evidenceUrl} onChange={e => setEvidence(e.target.value)} /></label>
        <label className="block">决定<select className={field} required value={decision} onChange={e => setDecision(e.target.value as OutcomeDecision)}>
          <option value="">请选择</option>{Object.entries(decisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      </>}
      {record?.measurement && <MeasurementFacts value={record.measurement}/>}
      {done && !canEdit && <p>{record?.actual} · {decisions[record!.decision!]}</p>}
      {record?.evidenceUrl && <a className="text-brand underline" href={record.evidenceUrl} target="_blank" rel="noreferrer">查看来源证据</a>}
      {canEdit && <Button type="submit" disabled={!dirty || busy}>{due ? '保存回看结果' : '保存观察计划'}</Button>}
    </form>}
    {data && <OutcomeFollowUps projectId={projectId} requirementId={requirementId} data={data} canCreate={canEdit && !dirty && !busy}
      onCreated={(order, revision) => setData(current => current && { ...current, followUps: [
        { revision, workOrderId: order.id, title: order.title }, ...current.followUps.filter(item => item.workOrderId !== order.id)
      ] })} />}
    {data && <p>当前为第 {data.round} 轮观察</p>}
    {data?.canStartNext && canEdit && !dirty && (!newPlan ? <Button onClick={() => setNewPlan(true)}>开启下一轮观察</Button> :
      <form className="space-y-2" onSubmit={async event => {
        event.preventDefault();
        setBusy(true);
        try {
          apply(await requestJson<RequirementOutcomeResponse>(url, { method: 'PUT', body: JSON.stringify({
            action: 'next', revision: record!.revision, expectation: nextExpectation, observeOn: nextDate, expectedTimeZone: data.projectTimeZone
          }) }));
          setMessage('');
        } catch (err) { setMessage(err instanceof Error ? err.message : '保存失败'); }
        finally { setBusy(false); }
      }}>
        <label className="block">下一轮可检验的预期<input required maxLength={500} className={field} value={nextExpectation} onChange={e => setNextExpectation(e.target.value)} /></label>
        <label className="block">下一轮观察日期（{data.projectTimeZone}）<input type="date" required min={data.projectToday} className={field} value={nextDate} onChange={e => setNextDate(e.target.value)} /></label>
        <Button type="submit" disabled={busy}>保存下一轮计划</Button>
        <Button type="button" onClick={() => setNewPlan(false)}>取消</Button>
      </form>)}
    {data?.history.map(item => <details key={item.revision}><summary>第 {item.round} 轮回看 · 第 {item.revision} 版</summary>
      <p>{item.expectation} · {item.observeOn}（{item.timeZone}）</p><p>{item.actual} · {decisions[item.decision!]}</p>
      {item.measurement && <MeasurementFacts value={item.measurement}/>}
      <a href={item.evidenceUrl!} target="_blank" rel="noreferrer">历史来源证据</a><p>{item.recordedBy} · {item.recordedAt}</p></details>)}
    {data?.importedSources.map(item => <p key={item.revision + item.sourceId}>回看第 {item.revision} 版 · 迁移来源工单 {item.title}（{item.sourceId} · {item.status}）</p>)}
    {data?.versions.map(v => <details key={v.id} className="text-xs"><summary>关联版本 {v.code} · {v.title}</summary>
      <p className="mt-2 whitespace-pre-wrap">{v.retrospective || '该版本尚未填写复盘摘要。'}</p></details>)}
    {message && <div role="alert">{message} <Button size="xs" disabled={busy} onClick={() => setReload(n => n + 1)}>重新加载已保存记录</Button></div>}
    {!data && busy && <p>加载中…</p>}
  </section>;
}
