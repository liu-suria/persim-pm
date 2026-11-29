import { createContext, useContext, useEffect } from 'react';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { confirmMessage } from '../../components/ui/feedback';

export const DetailDrafts = createContext<Map<string, string> | null>(null);

export function useDetailDraft(label: string, dirty: boolean, key = label) {
  const drafts = useContext(DetailDrafts);
  useUnsavedChangesGuard('material-detail-' + key, dirty, label);
  useEffect(() => {
    if (dirty) drafts?.set(key, label);
    return () => { drafts?.delete(key); };
  }, [drafts, key, label, dirty]);
}

export function mayLeaveDetail(drafts: Map<string, string> | null, except?: string) {
  const labels = [...(drafts ?? [])].filter(([key]) => key !== except).map(([, label]) => label);
  if (!labels.length) return true;
  return confirmMessage('放弃当前资料的未保存修改？\n' + labels.join('、') + '尚未保存。', {
    confirmLabel: '放弃并继续', cancelLabel: '继续编辑', danger: true
  });
}
