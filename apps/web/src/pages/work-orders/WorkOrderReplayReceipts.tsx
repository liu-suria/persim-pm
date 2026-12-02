import { useEffect, useState } from 'react';

import { requestJson } from '../../lib/api/client';

import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';
import { errorText } from '../../lib/error-text';


type Receipt = { submissionId:string|null; id:string; kind:'submit'|'return'|'accept'; actor:string; at:string; note:string; sampleId:string|null;
  versionNumber:number|null; hasDelivery:number|null };
export const receiptLabels = { submit:'提交验收', return:'打回返工', accept:'验收通过' };

export function WorkOrderReplayReceipts({projectId,orderId,updatedAt}:{projectId:string;orderId:string;updatedAt:string}) {
  const [opened,setOpened] = useState(false);
  const [history,setHistory] = useState<{receipts:Receipt[];canManage:boolean}>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [checks,setChecks] = useState<Record<string,import('@persim/shared').CriterionReview|null>>({});
  async function showCriteria(receiptId:string) {
    try {
      const {review}=await requestJson<{review:import('@persim/shared').CriterionReview|null}>('/api/work-orders/'+encodeURIComponent(orderId)+'/criterion-review?'+new URLSearchParams({receiptId}));
      setChecks(old=>({...old,[receiptId]:review}));
    } catch(err) {setError(errorText(err, '读取回执失败'));}
  }
  const path = '/api/projects/' + encodeURIComponent(projectId) + '/method-replays';
  const link = (sample?:string) => '/?tab=skills#' + new URLSearchParams({replayProject:projectId,...sample ? {sample} : {order:orderId}});
  useEffect(() => {
    let active = true;
    setHistory(undefined); setError('');
    if (opened) requestJson<typeof history>(path + '/receipts?' + new URLSearchParams({workOrderId:orderId}))
      .then(result => { if (active) setHistory(result); }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  },[path,orderId,updatedAt,opened]);
  async function freeze(receiptId:string) {
    setBusy(true); setError('');
    try {
      const {id} = await requestJson<{id:string}>(path,{method:'POST',body:JSON.stringify({receiptId,workOrderId:orderId})});
      setHistory(h => h && ({...h,receipts:h.receipts.map(r => r.id === receiptId ? {...r,sampleId:id} : r)}));
    } catch(err) { setError(errorText(err, '创建样例失败')); }
    finally { setBusy(false); }
  }
  return <details className="space-y-2 rounded-xl border border-line p-3 text-sm" onToggle={e => setOpened(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">历史回执与模型回放</summary>
    {history?.receipts.map(r => <section key={r.id} className="space-y-1 border-t border-line pt-2">
      <strong>{receiptLabels[r.kind]}</strong> · {formatTimestamp(r.at)} · {r.actor}
      {r.note && <p className="whitespace-pre-wrap">{r.note}</p>}
      {r.kind==='submit' && r.submissionId && <details onToggle={e=>{if(e.currentTarget.open) void showCriteria(r.id);}}>
        <summary className="cursor-pointer">查看逐项验收记录</summary>
        {checks[r.id]===null ? <p>没有可查看的逐项记录。</p> : checks[r.id]?.items.map((item,i)=><p key={i} className="whitespace-pre-wrap">
          {i+1}. {item.criterion} · {{pass:'已通过',revise:'需补充',pending:'待核对'}[item.verdict]} {item.reviewer} {item.reason}
          {item.evidence && <><br/>{item.evidence.location} · {item.evidence.artifactVersion} · {item.evidence.explanation}</>}</p>)}</details>}
      {r.versionNumber && <p>提交声明使用简报 v{r.versionNumber}</p>}
      {r.sampleId ? <a className="text-brand underline" href={link(r.sampleId)}>查看此回执的回放</a> :
        r.hasDelivery && r.versionNumber ? history.canManage && <Button disabled={busy} onClick={() => void freeze(r.id)}>从此回执创建回放</Button> :
        <p>缺少该次提交的交付正文或简报版本。</p>}
    </section>)}
    {history && <p>{!history.receipts.length && '尚无可核验的历史回执。'} {history.canManage && <a className="text-brand underline" href={link()}>以当前工单另建样例</a>}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
