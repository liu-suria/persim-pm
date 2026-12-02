import { useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ProjectSummary, TaskRuleScene } from '@persim/shared';
import { api, type KnowledgeRuleItem } from '../../lib/api';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { confirmMessage } from '../../components/ui/feedback';
import { Button } from '../../components/ui/Button';
import { RuleAnalysisPanel } from './RuleAnalysisPanel';
import { RuleProjectSelect, RuleSceneSelect } from './RuleScopeControls';
import { errorText } from '../../lib/error-text';

const field = 'w-full rounded-xl border border-line px-3 py-2 text-sm';

export function RuleDraftEditor({ initial, projects, projectOnly, ruleNames, onSaved, onConfirmed, onClose }: {
  initial: KnowledgeRuleItem | null;
  projects: ProjectSummary[];
  projectOnly: boolean;
  ruleNames: Map<string, string>;
  onSaved: (rule: KnowledgeRuleItem) => void;
  onConfirmed: (rule?: KnowledgeRuleItem) => Promise<void>;
  onClose: () => void;
}) {
  const [rule, setRule] = useState(initial);
  const review = rule?.review;
  const [title, setTitle] = useState(review?.title ?? initial?.title ?? '');
  const [content, setContent] = useState(review?.content ?? initial?.content ?? '');
  const [scene, setScene] = useState<TaskRuleScene | ''>((review ? review.scene : initial?.scene) ?? '');
  const [project, setProject] = useState(initial?.projectId ?? '');
  const [saving, setSaving] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const busy = saving || reviewBusy;
  const writing = useRef(false);
  const [message, setMessage] = useState('');
  const saved = review ?? (rule?.enabled ? rule : null);
  const baseline = review ?? rule;
  const unsaved = title.trim() !== (baseline?.title ?? '') || content.trim() !== (baseline?.content ?? '')
    || scene !== (baseline?.scene ?? '') || (!rule && Boolean(project));
  const dirty = !saved || unsaved;
  useUnsavedChangesGuard('rule-draft-editor', unsaved, '规则草稿');

  async function close() {
    if (busy) return;
    if (!unsaved || await confirmMessage('放弃这份规则草稿的未保存修改？', {
      cancelLabel: '继续编辑', confirmLabel: '放弃修改', danger: true,
    })) onClose();
  }

  function update(next: KnowledgeRuleItem) {
    setRule(next);
    onSaved(next);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (writing.current || busy || (!rule && projectOnly && !project)) return;
    writing.current = true;
    setSaving(true);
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
      const draft = next.review;
      setTitle(current => current === title ? draft.title : current);
      setContent(current => current === content ? draft.content : current);
      setScene(current => current === scene ? draft.scene ?? '' : current);
      setMessage('草稿已保存');
    } catch (err) { setMessage(errorText(err, '保存失败')); }
    finally { writing.current = false; setSaving(false); }
  }

  return <div data-no-dirty-guard className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
    <div className="absolute inset-0 bg-stone-900/40" onClick={() => void close()} />
    <div role="dialog" aria-modal="true" aria-labelledby="rule-draft-title" className="relative w-full max-w-xl max-h-[90dvh] overflow-auto rounded-2xl border border-line bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-line p-4">
        <h3 id="rule-draft-title" className="text-sm font-bold">{rule ? '编辑规则草稿' : '新增规则草稿'}</h3>
        <Button icon={X} iconOnly aria-label="关闭" disabled={busy} onClick={() => void close()} />
      </div>
      <form onSubmit={save} className="p-5">
        <fieldset disabled={reviewBusy} className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-3">
            {!rule ? <fieldset disabled={saving}><RuleProjectSelect value={project} onChange={setProject} projects={projects} placeholder={projectOnly ? '请选择授权项目' : '所有项目'} /></fieldset>
              : <span className="text-xs">适用项目：{projects.find(p => p.id === project)?.name ?? (project || '所有项目')}</span>}
            <RuleSceneSelect value={scene} onChange={setScene} />
          </div>
          <label className="block text-xs">规则标题（选填）<input className={field} value={title} onChange={e => setTitle(e.target.value)} /></label>
          {rule?.enabled && <details className="text-xs"><summary>当前生效正文</summary><p className="whitespace-pre-wrap">{rule.content}</p></details>}
          <label className="block text-xs">草稿正文<textarea className={field} rows={5} required value={content} onChange={e => setContent(e.target.value)} /></label>
          <Button type="submit" disabled={busy || !content.trim() || !dirty || (!rule && projectOnly && !project)} loading={busy}>保存草稿</Button>
          {message && <p role="status" className="text-xs">{message === '草稿已保存' && unsaved ? '上一版草稿已保存，当前修改尚未保存。' : message}</p>}
          {rule && review && <RuleAnalysisPanel projects={projects} review={review} dirty={dirty} busy={busy} onBusy={setReviewBusy} ruleNames={ruleNames}
            onReview={next => update({ ...rule, review: next })} onSuggestion={setContent} onConfirm={onConfirmed} />}
        </fieldset>
      </form>
    </div>
  </div>;
}
