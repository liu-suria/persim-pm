import { useEffect, useState } from 'react';
import { requestJson } from '../lib/api/client';
import { errorText } from '../lib/error-text';

type Cluster = {key:string; targetLabel:string; category:string; items:{id:string; content:string}[]};
type Props = {
  projectId:string;
  visibleIds:Set<string>;
  onConverted:(ids: string[], workOrderId: string)=>Promise<void>;
};

export function AnnotationClusterPanel({projectId, visibleIds, onConverted}:Props) {
  const [open,setOpen] = useState(false);
  const [clusters,setClusters] = useState<Cluster[]>([]);
  const [selected,setSelected] = useState<string[]>([]);
  const [error,setError] = useState('');
  const [receipt,setReceipt] = useState('');
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(false);
  const [reload,setReload] = useState(0);
  const base = '/api/projects/' + encodeURIComponent(projectId) + '/annotations/';
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    requestJson<{clusters:Cluster[]}>(base+'summarize-and-cluster', {
      method:'POST',body:JSON.stringify({status:'open'}),signal:controller.signal,
    }).then(result => {
      if (!controller.signal.aborted) setClusters(result.clusters);
    }).catch(err => {
      if (!controller.signal.aborted) { setClusters([]); setError(err.message); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  },[open,base,reload]);
  const groups = clusters.map(c => ({...c, items:c.items.filter(i=>visibleIds.has(i.id))})).filter(c=>c.items.length);
  const ids = groups.flatMap(c=>c.items.filter(i=>selected.includes(i.id)).map(i=>i.id));
  async function convert() {
    if (!ids.length || busy) return;
    setBusy(true); setError(''); setReceipt('');
    try {
      const result = await requestJson<{workOrderId:string;created:boolean}>(base+'batch-to-work-order',{
        method:'POST',body:JSON.stringify({annotationIds:ids}),
      });
      setReceipt((result.created ? '已创建工单 ' : '已关联工单 ')+result.workOrderId);
      setSelected([]);
      await onConverted(ids, result.workOrderId);
    } catch(err) { setError(errorText(err, '批注转工单失败')); }
    finally { setBusy(false); }
  }
  return <section className="rounded-xl border border-line bg-white p-3 text-sm">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>按议题整理批注</button>
    {open && <div className="mt-2 space-y-2">
      {loading && <p role="status">正在整理批注…</p>}
      {error && <p role="alert">{error} <button type="button" onClick={()=>setReload(v=>v+1)}>刷新议题</button></p>}
      {receipt && <p role="status">{receipt}</p>}
      {!loading && !error && !groups.length && <p>当前筛选范围没有待处理批注。</p>}
      {groups.map(group=><fieldset key={group.key} disabled={busy || loading}>
        <legend>{group.targetLabel} · {group.category}</legend>
        {group.items.map(item=><label key={item.id} className="flex items-start gap-2 py-1">
          <input type="checkbox" checked={selected.includes(item.id)} onChange={e=>{
            const checked=e.currentTarget.checked;
            setSelected(old=>checked?[...old,item.id]:old.filter(id=>id!==item.id));
          }}/>{item.content}
        </label>)}
      </fieldset>)}
      {groups.length>0 && <button type="button" disabled={!ids.length || busy || loading} onClick={convert}>
        合并转为工单（{ids.length}）
      </button>}
    </div>}
  </section>;
}
