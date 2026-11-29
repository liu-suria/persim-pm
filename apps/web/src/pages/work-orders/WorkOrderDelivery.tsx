import { useEffect, useRef, useState } from 'react';
import { reportEvidenceFields, RESEARCH_DECISION_LABELS, WORK_ORDER_DELIVERY_LABELS, type WorkOrderDeliveryKind, type WorkOrderDeliveryReport, type WorkOrderScopeRecord } from '@persim/shared';
import { Button } from '../../components/ui/Button';

const field = 'block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-stone-900';

export function WorkOrderScopeDialog({ kind, fixed, scope, busy, onConfirm, onClose, onProposals }: {
  kind: WorkOrderDeliveryKind;
  fixed: boolean;
  onProposals?: () => void;
  scope: WorkOrderScopeRecord;
  busy: boolean;
  onConfirm: (scope: Partial<WorkOrderScopeRecord>) => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState(kind);
  const [acceptance, setAcceptance] = useState(scope.acceptance?.join('\n') ?? '');
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onCancel={event => { if (busy) event.preventDefault(); else onClose(); }}
    aria-labelledby="scope-delivery-title" className="m-auto w-[min(94vw,28rem)] rounded-2xl border border-line bg-white p-5 shadow-xl backdrop:bg-stone-900/40">
    <form className="space-y-4" onSubmit={async event => {
      event.preventDefault();
      const criteria = acceptance.split('\n').map(item => item.trim()).filter(Boolean);
      if (await onConfirm({ ...(fixed ? {} : { deliveryKind: choice }), acceptance: criteria })) onClose();
    }}>
      <h2 id="scope-delivery-title" className="text-base font-bold">确认本单交付范围</h2>
      {scope.goal && <p className="max-h-24 overflow-auto whitespace-pre-wrap text-sm">{scope.goal}</p>}
      {!fixed && <label className="block text-xs">交付物
        <select aria-label="交付物" className={field} value={choice} disabled={busy} onChange={e => setChoice(e.target.value as WorkOrderDeliveryKind)}>
          {Object.entries(WORK_ORDER_DELIVERY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>}
      {scope.deliverables?.length ? <ul className="list-inside list-disc text-xs">{scope.deliverables.map((item, i) => <li key={i}>{item}</li>)}</ul> : null}
      <label className="block text-xs">验收条件（每行一条）
        <textarea className={field} rows={3} value={acceptance} disabled={busy} onChange={e => setAcceptance(e.target.value)}
          placeholder="例如：每项判断能追溯到访谈原话或订单记录" />
      </label>
      {onProposals && choice==='product' && <Button variant="soft" disabled={busy} onClick={onProposals}>多人独立竞稿</Button>}
      <div className="flex justify-end gap-2"><Button disabled={busy} onClick={onClose}>取消</Button>
        <Button variant="primary" type="submit" loading={busy}>确认并开始执行</Button></div>
    </form>
  </dialog>;
}

export function WorkOrderReport({ kind, report, editable, busy, onSubmit, onEvidenceFields }: {
  kind: WorkOrderDeliveryKind;
  report?: WorkOrderDeliveryReport | null;
  editable: boolean;
  busy: boolean;
  onEvidenceFields: (fields:Array<{id:string;label:string}>)=>void;
  onSubmit: (report: WorkOrderDeliveryReport) => Promise<boolean>;
}) {
  const [content, setContent] = useState(report?.content ?? '');
  const [evidence, setEvidence] = useState(report?.evidence ?? '');
  const [counterEvidence, setCounterEvidence] = useState(report?.counterEvidence ?? '');
  const [decision, setDecision] = useState<NonNullable<WorkOrderDeliveryReport['decision']> | ''>(report?.decision ?? '');
  const [reopenCondition, setReopenCondition] = useState(report?.reopenCondition ?? '');
  const research = kind === 'research';
  useEffect(()=>{
    onEvidenceFields(reportEvidenceFields(kind,{content,evidence,counterEvidence,decision:decision || undefined,reopenCondition}));
  },[kind,content,evidence,counterEvidence,decision,reopenCondition,onEvidenceFields]);
  return <section className="lg:col-span-8 rounded-2xl border border-line bg-white p-4 sm:p-5 space-y-3">
    <h3 className="text-sm font-bold">{WORK_ORDER_DELIVERY_LABELS[kind]}</h3>
    {editable ? <form id="work-order-delivery-report" className="space-y-3" onSubmit={event => {
      event.preventDefault();
      void onSubmit({ content: content.trim(), evidence: evidence.trim(), ...(research && decision ? { decision, counterEvidence: counterEvidence.trim() } : {}),
        ...(research && decision === 'pause' && reopenCondition.trim() ? { reopenCondition: reopenCondition.trim() } : {}) });
    }}>
      <label className="block text-xs font-semibold">交付正文<textarea required className={field} rows={5} value={content}
        placeholder={research ? '观察到了什么？哪些证据支持这个判断？' : '粘贴或填写本次交付内容'} onChange={e => setContent(e.target.value)} /></label>
      <label className="block text-xs font-semibold">证据来源<textarea required className={field} rows={2}
        value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="记录编号、原话出处或可复查的链接" /></label>
      {research && <>
        <label className="block text-xs font-semibold">反例或局限<textarea required className={field} rows={2}
          value={counterEvidence} onChange={e => setCounterEvidence(e.target.value)} /></label>
        <label className="block text-xs font-semibold">建议决定<select aria-label="建议决定" required className={field} value={decision}
          onChange={e => setDecision(e.target.value as typeof decision)}><option value="">选择决定</option>
          {Object.entries(RESEARCH_DECISION_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {decision === 'pause' && <label className="block text-xs font-semibold">重开条件（选填）<textarea className={field} rows={2} maxLength={500}
          value={reopenCondition} onChange={e => setReopenCondition(e.target.value)} placeholder="出现什么新证据时，值得再调查？" /></label>}
      </>}
      <Button variant="primary" type="submit" loading={busy}>提交交付物</Button>
    </form> : report ? <dl className="space-y-2 whitespace-pre-wrap break-words text-sm">
      <dt className="font-semibold">交付正文</dt><dd>{report.content}</dd>
      <dt className="font-semibold">证据来源</dt><dd>{report.evidence}</dd>
      {report.counterEvidence && <><dt className="font-semibold">反例或局限</dt><dd>{report.counterEvidence}</dd></>}
      {report.decision && <><dt className="font-semibold">建议决定</dt><dd>{RESEARCH_DECISION_LABELS[report.decision]}</dd></>}
      {report.reopenCondition && <><dt className="font-semibold">重开条件</dt><dd>{report.reopenCondition}</dd></>}
    </dl> : <p className="text-sm text-stone-600">确认交付范围后，可在这里提交正文和证据。</p>}
  </section>;
}
