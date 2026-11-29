import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ProjectSummary, TaskRuleScene } from '@persim/shared';
import { api, type KnowledgeRuleItem } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { RuleAnalysisPanel } from './RuleAnalysisPanel';
import { RuleProjectSelect, RuleSceneSelect } from './RuleScopeControls';

const field = 'w-full rounded-xl border border-line px-3 py-2 text-sm';

export function RuleDraftEditor({ initial, projects, ruleNames, onSaved, onConfirmed, onClose }: {
  initial: KnowledgeRuleItem | null;
  projects: ProjectSummary[];
  ruleNames: Map<string, string>;
  onSaved: (rule: KnowledgeRuleItem) => void;
  onConfirmed: () => Promise<void>;
  onClose: () => void;
}) {
  const [rule, setRule] = useState(initial);
  const review = rule?.review;
  const [title, setTitle] = useState(review?.title ?? initial?.title ?? '');
  const [content, setContent] = useState(review?.content ?? initial?.content ?? '');
  const [scene, setScene] = useState<TaskRuleScene | ''>((review ? review.scene : initial?.scene) ?? '');
  const [project, setProject] = useState(initial?.projectId ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const saved = review ?? (rule?.enabled ? rule : null);
  const dirty = !saved || title.trim() !== saved.title || content.trim() !== saved.content || (scene || null) !== (saved.scene ?? null);

  function update(next: KnowledgeRuleItem) {
    setRule(next);
    onSaved(next);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const input = { title: title.trim(), content: content.trim(), scene: scene || null };
      const next = rule
        ? await api.updateKnowledgeRule(rule.id, { ...input, enabled: !rule.enabled && !review ? true : undefined })
        : await api.createKnowledgeRule({
          ...input, scope: project ? 'project' : 'global', projectId: project || null, category: 'rule',
        });
      update(next);
      if (!next.review) throw new Error('服务器没有返回已保存的草稿，请刷新后核对。');
      setTitle(next.review.title);
      setContent(next.review.content);
      setMessage('草稿已保存');
    } catch (err) { setMessage(err instanceof Error ? err.message : '保存失败'); }
    finally { setBusy(false); }
  }

  return <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
    <div className="absolute inset-0 bg-stone-900/40" />
    <div role="dialog" aria-modal="true" aria-labelledby="rule-draft-title" className="relative w-full max-w-xl max-h-[90dvh] overflow-auto rounded-2xl border border-line bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-line p-4">
        <h3 id="rule-draft-title" className="text-sm font-bold">{rule ? '编辑规则草稿' : '新增规则草稿'}</h3>
        <Button icon={X} iconOnly aria-label="关闭" disabled={busy} onClick={onClose} />
      </div>
      <form onSubmit={save} className="p-5">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-3">
            {!rule ? <RuleProjectSelect value={project} onChange={setProject} projects={projects} placeholder="所有项目" />
              : <span className="text-xs">适用项目：{projects.find(p => p.id === project)?.name ?? (project || '所有项目')}</span>}
            <RuleSceneSelect value={scene} onChange={setScene} />
          </div>
          <label className="block text-xs">规则标题（选填）<input className={field} value={title} onChange={e => setTitle(e.target.value)} /></label>
          {rule?.enabled && <details className="text-xs"><summary>当前生效正文</summary><p className="whitespace-pre-wrap">{rule.content}</p></details>}
          <label className="block text-xs">草稿正文<textarea className={field} rows={5} required value={content} onChange={e => setContent(e.target.value)} /></label>
          <Button type="submit" disabled={busy || !content.trim() || !dirty} loading={busy}>保存草稿</Button>
          {message && <p role="status" className="text-xs">{message}</p>}
          {rule && review && <RuleAnalysisPanel projects={projects} review={review} dirty={dirty} busy={busy} onBusy={setBusy} ruleNames={ruleNames}
            onReview={next => update({ ...rule, review: next })} onSuggestion={setContent} onConfirm={onConfirmed} />}
        </fieldset>
      </form>
    </div>
  </div>;
}
