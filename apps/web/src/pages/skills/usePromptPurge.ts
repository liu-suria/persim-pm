import { useRef, useState } from 'react';
import { confirmMessage } from '../../components/ui/feedback';
import { api, type PromptTemplateItem } from '../../lib/api';
import { errorText } from '../../lib/error-text';

type Result = { message: string; failed: boolean };

export function usePromptPurge(replacePrompts: (items: PromptTemplateItem[]) => void) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);

  async function run(count: number) {
    if (busy.current) return;
    busy.current = true;
    try {
      if (!needsRefresh) {
        if (
          !count ||
          !(await confirmMessage('确定清理已停用的自定义提示词模板吗？内置模板将保留。此操作不可撤销。', {
            danger: true,
            confirmLabel: '确认清理',
          }))
        )
          return;
        setPending(true);
        try {
          const { deletedCount } = await api.purgeDisabledPrompts();
          setResult({ message: `已清理 ${deletedCount} 条提示词模板`, failed: false });
        } catch (err) {
          // A lost response can follow a committed bulk delete. Reconcile before offering another write.
          setResult({
            message: `清理未确认完成：${errorText(err, '请求失败')}`,
            failed: true,
          });
        }
      }
      setPending(true);
      try {
        replacePrompts(await api.listPrompts());
        setNeedsRefresh(false);
      } catch {
        setNeedsRefresh(true);
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return { run, result, pending, needsRefresh };
}
