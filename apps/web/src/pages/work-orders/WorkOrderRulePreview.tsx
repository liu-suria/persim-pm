import { useEffect, useState } from 'react';
import { TASK_RULE_SCENES, type TaskRulePreview, type TaskRuleScene } from '@persim/shared';
import { api } from '../../lib/api';

export function WorkOrderRulePreview({ projectId, scene }: { projectId: string; scene: TaskRuleScene | null }) {
  const [result, setResult] = useState<TaskRulePreview>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setResult(undefined);
    setError('');
    api.previewTaskRules(projectId, scene).then(data => { if (active) setResult(data); })
      .catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [projectId, scene]);
  return <details className="text-xs text-stone-700">
    <summary className="cursor-pointer">本次生效规则{result && '（' + result.rules.length + '）'}</summary>
    {error ? <p role="alert">{error}</p> : !result ? <p>正在读取规则…</p> : <ul className="mt-2 space-y-2">
      {result.rules.map(r => <li key={r.id}>
        <strong>{r.title}</strong> · {r.overridden ? '项目覆盖' : r.builtin ? '内置' : '自定义'} · {r.scope === 'project' ? '当前项目' : '全局'} · {r.scene ? TASK_RULE_SCENES[r.scene] : '全部任务'}
        <p>{r.content}</p>
      </li>)}
    </ul>}
  </details>;
}
