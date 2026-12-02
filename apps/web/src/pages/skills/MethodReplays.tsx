import { createRequestId } from '../../lib/request-id';

import { useEffect, useRef, useState } from 'react';

import type { ProjectSummary, ReplayAssessmentItem, ReplayIndex, ReplayRun, ReplaySample } from '@persim/shared';
import { api, type WorkOrderItem } from '../../lib/api';

import { requestJson } from '../../lib/api/client';

import { copyText } from '../../lib/clipboard';

import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';
import { errorText } from '../../lib/error-text';


const field = 'block w-full rounded-lg border border-line bg-white p-2 text-sm';
const card = 'space-y-3 rounded-xl border border-line bg-white p-4';
const failure = (error: unknown) => errorText(error, '操作失败');

export function MethodReplays({ projects }: { projects: ProjectSummary[] }) {
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('replayProject') ?? '');
  const project = projects.find(p => p.id === selected) ?? projects[0];
  return <section className="space-y-4">
    <label className="block text-sm font-medium">回放项目
      <select className={field} value={project?.id ?? ''} onChange={e => setSelected(e.target.value)}>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
    {project ? <ProjectReplays key={project.id} projectId={project.id} /> : <p>暂无可访问项目。</p>}
  </section>;
}

function ProjectReplays({ projectId }: { projectId: string }) {
  const path = '/api/projects/' + encodeURIComponent(projectId) + '/method-replays';
  const [index, setIndex] = useState<ReplayIndex>();
  const [orders, setOrders] = useState<WorkOrderItem[]>([]);
  const [order, setOrder] = useState('');
  const [criteria, setCriteria] = useState('');
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    Promise.all([api.listWorkOrders(projectId), requestJson<ReplayIndex>(path)]).then(([orders, index]) => {
      if (!current) return;
      const hint = new URLSearchParams(window.location.hash.slice(1));
      const linked = hint.get('replayProject') === projectId;
      const requested = linked && orders.find(o => o.id === hint.get('order'));
      if (requested) {
        setOrder(requested.id);
        setCriteria(requested.pipeline.scope.acceptance?.join('\n') ?? '');
      }
      setOrders(orders); setIndex(index);
      setSelected((linked && index.samples.find(s => s.id === hint.get('sample'))?.id) || index.samples[0]?.id || '');
    }).catch(err => { if (current) setError(failure(err)); });
    return () => { current = false; };
  }, [projectId, path]);

  async function freeze() {
    setBusy(true); setError('');
    try {
      const { id } = await requestJson<{ id: string }>(path, { method: 'POST',
        body: JSON.stringify({ workOrderId: order, criteria: criteria.split('\n').map(s => s.trim()).filter(Boolean) }) });
      setIndex(await requestJson<ReplayIndex>(path)); setSelected(id); setCriteria('');
    } catch (err) { setError(failure(err)); }
    finally { setBusy(false); }
  }
  return <>
    {index?.canManage && <details className={card} open={!!order || !index.samples.length || undefined}>
      <summary className="cursor-pointer font-semibold">冻结工单样例</summary>
      <label className="block text-sm">来源工单<select className={field} value={order} onChange={e => {
        const id = e.target.value;
        setOrder(id);
        setCriteria(orders.find(o => o.id === id)?.pipeline.scope.acceptance?.join('\n') ?? '');
      }}>
        <option value="">选择工单</option>
        {orders.map(o => <option key={o.id} value={o.id}>{o.title}</option>)}
      </select></label>
      <label className="block text-sm">负责人认可的验收条件（每行一项）
        <textarea rows={3} className={field} value={criteria} onChange={e => setCriteria(e.target.value)} />
      </label>
      <Button disabled={busy || !order || !criteria.trim()} onClick={() => void freeze()}>确认条件并冻结简报</Button>
    </details>}
    {index && !index.samples.length && !index.canManage && <p>此项目还没有已冻结样例。</p>}
    {error && <p role="alert">{error}</p>}
    {index && index.samples.length > 0 && <label className="block text-sm">已冻结样例<select className={field} value={selected} onChange={e => setSelected(e.target.value)}>
      {index.samples.map(s => <option key={s.id} value={s.id}>{s.title} · v{s.version} · {formatTimestamp(s.createdAt)}</option>)}
    </select></label>}
    {selected && index && <SampleView key={selected} path={path + '/' + encodeURIComponent(selected)} models={index.models} canManage={index.canManage}
      onDerived={async id => { setIndex(await requestJson<ReplayIndex>(path)); setSelected(id); }} />}
  </>;
}

function SampleView({ path, models, onDerived, canManage }: { canManage: boolean; path: string; models: ReplayIndex['models']; onDerived: (id: string) => Promise<void> }) {
  const [sample, setSample] = useState<ReplaySample>();
  const [model, setModel] = useState('');
  const [integration, setIntegration] = useState(models[0]?.integrationId ?? '');
  const [delivery, setDelivery] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const requestKey = useRef<{ integration: string; id: string } | null>(null);
  useEffect(() => {
    let current = true;
    requestJson<{ sample: ReplaySample }>(path).then(r => { if (current) setSample(r.sample); })
      .catch(err => { if (current) setMessage(failure(err)); });
    return () => { current = false; };
  }, [path]);
  async function refresh() { setSample((await requestJson<{ sample: ReplaySample }>(path)).sample); }
  async function record(configured: boolean) {
    setBusy(true); setMessage('');
    try {
      if (configured && requestKey.current?.integration !== integration) {
        const id = createRequestId();
        requestKey.current = { integration, id };
      }
      const body = configured ? { integrationId: integration, requestId: requestKey.current!.id } : { model, delivery };
      await requestJson(path + (configured ? '/run' : '/runs'), { method: 'POST', body: JSON.stringify(body) });
      if (!configured) setDelivery('');
      await refresh();
      if (configured) requestKey.current = null;
    } catch (err) { setMessage(failure(err)); }
    finally { setBusy(false); }
  }
  if (!sample) return <p role="status">{message || '读取样例中…'}</p>;
  const finished = [{ version: sample.version, runs: sample.runs }, ...sample.comparisons]
    .flatMap(group => group.runs.filter(run => run.status === 'complete').map(run => ({ ...run, version: group.version })));
  async function derive() {
    setBusy(true); setMessage('');
    try {
      const next = await requestJson<{ id: string }>(path + '/refresh-rules', { method: 'POST', body: '{}' });
      await onDerived(next.id);
    } catch (err) { setMessage(failure(err)); }
    finally { setBusy(false); }
  }
  return <div className="space-y-4 text-sm">
    <div className={card}>
      <h3 className="font-semibold">{sample.title} · v{sample.version}</h3>
      <p>{sample.createdBy} 冻结于 {formatTimestamp(sample.createdAt)}</p>
      {sample.receipt && <div className="rounded border border-line p-2"><strong>来源回执 · {{submit:'提交验收',return:'打回返工',accept:'验收通过'}[sample.receipt.kind]}</strong>
        <p>{sample.receipt.actor} · {formatTimestamp(sample.receipt.at)} · 简报 v{sample.receipt.versionNumber}</p>
        {!!sample.receipt.decisionCriteria?.length && <p>负责人处理时的条件：{sample.receipt.decisionCriteria.join('；')}</p>}
        <p>提交编号 {sample.receipt.submissionId}</p>
        {sample.receipt.note && <p className="whitespace-pre-wrap">{sample.receipt.note}</p>}</div>}
      <ol className="list-decimal space-y-1 pl-5">{sample.criteria.map(c => <li key={c}>{c}</li>)}</ol>
      <details><summary className="cursor-pointer">查看冻结的模型输入</summary>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-2">{sample.input}</pre></details>
      {canManage && <Button disabled={busy} onClick={() => void derive()}>用当前规则再评</Button>}
      <p>再评会生成新版本，沿用冻结的工单事实和验收条件，仅更新原阶段的规则与检查。</p>
      <Button onClick={async () => setMessage(await copyText(sample.input) ? '已复制冻结输入' : '请展开冻结输入后手动复制')}>复制给外部模型</Button>
    </div>
    {canManage && <div className="grid gap-4 lg:grid-cols-2">
      <div className={card}><h3 className="font-semibold">登记外部模型交付</h3>
        <label className="block">模型与版本<input className={field} value={model} onChange={e => setModel(e.target.value)} /></label>
        <label className="block">实际交付<textarea rows={3} className={field} value={delivery} onChange={e => setDelivery(e.target.value)} /></label>
        <Button disabled={busy || !model.trim() || !delivery.trim()} onClick={() => void record(false)}>保存外部交付</Button>
      </div>
      <div className={card}><h3 className="font-semibold">运行项目可用模型</h3>
        {models.length ? <><label className="block">已配置模型<select className={field} value={integration} onChange={e => setIntegration(e.target.value)}>
          {models.map(m => <option key={m.integrationId} value={m.integrationId}>{m.model}</option>)}
        </select></label>
          <p>运行一次会以温度 0 将冻结输入发送给所选模型并使用其额度。</p>
          <Button disabled={busy} onClick={() => void record(true)}>运行一次</Button></> : <p>此项目暂无可用模型，可复制输入并登记外部交付。</p>}
      </div>
    </div>}
    {message && <p role="status">{message}</p>}
    {finished.length > 0 && <div className={card}><h3 className="font-semibold">交付对比</h3>
      <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs">
        <thead><tr><th className="p-2">验收条件</th>{finished.map(run => <th className="p-2" key={run.id}>v{run.version} · {run.model}<br/>{formatTimestamp(run.createdAt)}</th>)}</tr></thead>
        <tbody><tr className="border-t border-line"><th className="p-2">实际交付</th>{finished.map(run =>
          <td key={run.id} className="p-2 align-top"><details><summary>查看交付</summary>
            <pre className="max-h-80 min-w-56 overflow-auto whitespace-pre-wrap break-words">{run.delivery}</pre></details></td>)}</tr>{sample.criteria.map((c, i) => <tr className="border-t border-line" key={c}><th className="p-2">{c}</th>{finished.map(run => {
          const item = run.assessments[0]?.items[i];
          return <td className="min-w-36 p-2" key={run.id}>{item ? (item.verdict === 'pass' ? '通过' : '需修正') + ' · ' + item.reason : '待人工评估'}</td>;
        })}</tr>)}</tbody>
      </table></div>
    </div>}
    {sample.runs.map(run => <RunReview key={run.id} run={run} canManage={canManage} criteria={sample.criteria} path={path} refresh={refresh} />)}
  </div>;
}

function RunReview({ run, criteria, path, refresh, canManage }: { canManage: boolean; run: ReplayRun; criteria: string[]; path: string; refresh: () => Promise<void> }) {
  const [items, setItems] = useState<Array<{ verdict: ReplayAssessmentItem['verdict'] | ''; reason: string }>>(
    () => criteria.map(() => ({ verdict: '', reason: '' })));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function change(i: number, patch: Partial<typeof items[number]>) {
    setItems(prev => prev.map((v, j) => j === i ? { ...v, ...patch } : v));
  }
  async function save() {
    setBusy(true); setError('');
    try {
      await requestJson(path + '/runs/' + encodeURIComponent(run.id) + '/assessment', { method: 'PUT', body: JSON.stringify({ items }) });
      await refresh(); setEditing(false);
    } catch (err) { setError(failure(err)); }
    finally { setBusy(false); }
  }
  return <article className={card}>
    <h3 className="font-semibold">{run.model} · {run.source === 'receipt' ? '历史交付' : run.source === 'external' ? '外部录入' : '配置模型'}</h3>
    <p>{formatTimestamp(run.createdAt)} · {run.createdBy} · {run.source === 'receipt' ? '提交人及交付按回执记录' : run.source === 'external' ? '生成参数由外部设置' : run.temperature == null ? '历史运行未记录温度' : '温度 ' + run.temperature}</p>
    {run.status === 'complete' ? <>
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-canvas p-3">{run.delivery}</pre>
      {canManage && <Button onClick={() => setEditing(!editing)}>{editing ? '收起评估' : '逐项评估'}</Button>}
      {editing && <div className="space-y-3">{criteria.map((c, i) => <fieldset key={c} className="space-y-1">
        <legend className="font-medium">{c}</legend>
        <label>判断<select className={field} value={items[i]!.verdict} onChange={e => change(i, { verdict: e.target.value as typeof items[number]['verdict'] })}>
          <option value="">选择判断</option><option value="pass">通过</option><option value="revise">需修正</option>
        </select></label>
        <label>原因<input className={field} value={items[i]!.reason} onChange={e => change(i, { reason: e.target.value })} /></label>
      </fieldset>)}
        <Button disabled={busy || items.some(i => !i.verdict || !i.reason.trim())} onClick={() => void save()}>保存人工评估</Button>
      </div>}
      {run.assessments.length > 0 && <details><summary>历次人工评估（{run.assessments.length}）</summary>{run.assessments.map((a, i) =>
        <div key={i} className="my-2"><p>{a.reviewer} · {formatTimestamp(a.reviewedAt)}</p>
          {a.items.map((item, j) => <p key={j}>{criteria[j]} · {item.verdict === 'pass' ? '通过' : '需修正'} · {item.reason}</p>)}</div>)}</details>}
    </> : <p>{run.status === 'failed' ? '运行失败：' + run.error : '已发起运行，等待交付'}</p>}
    {error && <p role="alert">{error}</p>}
  </article>;
}
