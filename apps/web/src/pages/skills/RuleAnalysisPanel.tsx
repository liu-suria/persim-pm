import { useEffect, useRef, useState } from 'react';
import { deliveryRuleScene, resolveTaskRuleScene, type RuleCaseEvidence, type RuleReviewDraft } from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { api, type KnowledgeRuleItem, type WorkOrderItem } from '../../lib/api';
import { errorText } from '../../lib/error-text';

const verdictLabels = { supplement: '可补充', duplicate: '内容重复', conflict: '规则冲突', revise: '需要修改' };

export function RuleAnalysisPanel({ review, dirty, busy, overrideProject, onReview, onConfirm, onSuggestion, ruleNames, onBusy, projects = [], confirmationLabel = '确认原文生效' }: {
  review: RuleReviewDraft;
  dirty: boolean;
  busy: boolean;
  overrideProject?: string;
  confirmationLabel?: string;
  projects?: Array<{ id: string; name: string; slug?: string }>;
  onBusy: (busy: boolean) => void;
  onReview: (next: RuleReviewDraft) => void;
  onConfirm: (rule?: KnowledgeRuleItem) => Promise<void>;
  onSuggestion: (content: string) => void;
  ruleNames: Map<string, string>;
}) {
  const [error, setError] = useState('');
  const [selectedProject, setSelectedProject] = useState('');
  const project = review.projectId ?? selectedProject;
  const [orders, setOrders] = useState<WorkOrderItem[]>([]);
  const [order, setOrder] = useState('');
  const [proof, setProof] = useState<RuleCaseEvidence | null>(null);
  const [proofState, setProofState] = useState<'current' | 'confirmed' | 'stale'>('current');
  const [sourceError, setSourceError] = useState('');
  const orderSelection = useRef(0);
  const inFlight = useRef(false);
  useEffect(() => {
    let current = true;
    setOrders([]); setOrder(''); setProof(null); setProofState('current'); setSourceError('');
    if (project) api.listWorkOrders(project).then(rows => {
      if (current) setOrders(rows.filter(w => !review.scene || review.scene === (w.ruleScene ?? deliveryRuleScene(w.pipeline.deliveryKind)
        ?? resolveTaskRuleScene(w.workflowType,w.pipeline.phase,w.progress.currentTask?.id,w.goal || w.title))));
    }).catch(err => { if (current) setSourceError(err.message); });
    return () => { current = false; };
  }, [project, review.draftId, review.scene]);
  useEffect(() => {
    let current = true;
    setProof(null); setProofState('current');
    const selection = orderSelection.current;
    if (project && review.analysisId && review.analysis?.caseStatus && review.analysis.caseStatus !== 'missing') {
      api.ruleCaseEvidence(project,review.analysisId).then(result => {
        if (current && result.evidence) {
          setProof(result.evidence);
          if (selection === orderSelection.current) setOrder(result.evidence.workOrderId);
          setProofState(result.state ?? (result.stale ? 'stale' : 'current'));
        }
      }).catch(err => { if (current) setSourceError(err.message); });
    }
    return () => { current = false; };
  }, [project, review.analysisId, review.draftId, review.analysis?.caseStatus]);
  const analysis = review.analysis;
  async function run(confirm: boolean) {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    onBusy(true);
    setError('');
    try {
      if (confirm && review.analysisId) {
        const result = await api.confirmRule(review.ruleId, review.analysisId, overrideProject);
        await onConfirm(result.rule);
      } else {
        onReview({ ...review, analysis: null, analysisId: null });
        const result = await api.analyzeRule(review.ruleId, review.draftId, overrideProject,
          project && order ? { projectId: project, workOrderId: order, draftId: review.draftId } : undefined);
        onReview(result.review);
        setProof(result.evidence);
      }
    } catch (err) {
      setError((errorText(err, '操作失败')) + '。草稿已保留，可继续编辑。');
    } finally { inFlight.current = false; onBusy(false); }
  }
  return <section className="space-y-2 rounded-xl border border-line bg-canvas p-3 text-xs">
    <strong>草稿审核</strong>
    <div className="space-y-2">
      {!review.projectId && <label className="block">案例项目<select className="ml-2 rounded border p-1" disabled={busy} value={selectedProject}
        onChange={e => { setSelectedProject(e.target.value); setOrder(''); setProof(null); }}>
        <option value="">选择项目</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {project && <label className="block">举证工单<select disabled={busy} className="ml-2 max-w-full rounded border p-1" value={order}
        onChange={e => { orderSelection.current++; setOrder(e.target.value); }}><option value="">选择适用工单</option>
        {orders.map(w => <option value={w.id} key={w.id}>{w.title} · {w.id}</option>)}</select></label>}
      {!order && <p>可先保存草稿或分析规则。确认生效前请选择有权查看的同阶段真实工单。</p>}
      {sourceError && <p role="status">{sourceError}</p>}
    </div>
    {dirty ? <p>请先保存修改，再分析当前正文。</p> : analysis && <div className="space-y-2">
      <p><strong>{verdictLabels[analysis.verdict]}</strong> · {analysis.reason}</p>
      {analysis.relatedRuleIds.length > 0 && <p>命中规则：{analysis.relatedRuleIds.map(id => ruleNames.get(id) ?? id).join('、')}</p>}
      {analysis.suggestedContent && <div><p className="whitespace-pre-wrap">精简建议：{analysis.suggestedContent}</p>
        <Button size="xs" disabled={busy} onClick={() => onSuggestion(analysis.suggestedContent)}>采用建议并编辑</Button></div>}
      {analysis.acceptance && <p className="whitespace-pre-wrap">验收方式：{analysis.acceptance}</p>}
    </div>}
    {proof && !dirty && order === proof.workOrderId && project === proof.projectId && <div className="space-y-1 border-t border-line pt-2">
      <strong>工单举证 · {proof.applicable ? '适用' : '依据不足'}</strong>
      <p><a className="text-brand underline" target="_blank" rel="noreferrer"
        href={'/?' + new URLSearchParams({ tab: 'work-orders', project: projects.find(p => p.id === project)?.slug ?? project, wo: proof.workOrderId })}>{proof.workOrderTitle}</a> · {proof.workOrderId}</p>
      <p>{({title:'标题',goal:'目标',brief:'简报',description:'描述'})[proof.sourceField]}原文：“{proof.quote}”</p>
      <p>现行做法推演：{proof.before}</p><p>应用后推演：{proof.after}</p><p>代价与取舍：{proof.cost}</p>
      {proofState === 'confirmed' && <p>此举证记录已用于确认当时的规则版本。</p>}
      {proofState === 'stale' && <p role="alert">工单、草稿或规则审查上下文已变化，请重新分析。</p>}
    </div>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || dirty} onClick={() => void run(false)}>AI 分析</Button>
      {analysis?.canConfirm && proof?.applicable && proofState === 'current' && order === proof.workOrderId && project === proof.projectId && review.analysisId && !dirty && <Button variant="primary" disabled={busy} onClick={() => void run(true)}>{confirmationLabel}</Button>}
    </div>
  </section>;
}
