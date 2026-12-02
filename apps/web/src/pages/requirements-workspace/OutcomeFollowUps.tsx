import { useState, type FormEvent } from 'react';
import type { RequirementOutcomeResponse } from '@persim/shared';
import { Button } from '../../components/ui/Button';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { api } from '../../lib/api';
import { buildWorkbenchUrl } from '../../lib/workbench-router';
import { errorText } from '../../lib/error-text';

export function OutcomeFollowUps({ projectId, requirementId, data, canCreate, onCreated }: {
  projectId: string; requirementId: string; data: RequirementOutcomeResponse; canCreate: boolean;
  onCreated: (order: { id: string; title: string }, revision: number) => void;
}) {
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const outcome = data.outcome;
  const pending = outcome?.decision === 'adjust' && !data.importedSources.some(item => item.revision === outcome.revision && item.status === 'accepted') && !data.followUps.some(item => item.revision === outcome.revision);
  useUnsavedChangesGuard('outcome-action:' + requirementId, Boolean(pending && action.trim()), '后续动作');
  async function create(event: FormEvent) {
    event.preventDefault();
    if (!outcome || !canCreate || !pending || !action.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const order = await api.createWorkOrder(projectId, { title: '', goal: action.trim(), requirementId, outcomeRevision: outcome.revision });
      setAction('');
      onCreated(order, outcome.revision);
    } catch (err) { setError(errorText(err, '创建后续工单失败')); }
    finally { setBusy(false); }
  }
  return <>
    {pending && canCreate && <form onSubmit={create} className="space-y-2 border-t border-line pt-3">
      <label className="block">后续动作<input className="mt-1 block w-full rounded-lg border border-line px-3 py-2"
        maxLength={500} required value={action} placeholder="例如，查清剩下一单为什么缺签收凭证" onChange={e => setAction(e.target.value)} /></label>
      <Button type="submit" disabled={!action.trim() || busy}>创建后续工单</Button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {data.followUps.map(item => <p key={item.workOrderId}>回看第 {item.revision} 版 · <a className="text-brand underline"
      href={buildWorkbenchUrl({ scope: 'project', route: 'work-orders', projectId, workOrderId: item.workOrderId }, [])}>后续工单 · {item.title}</a></p>)}
  </>;
}
