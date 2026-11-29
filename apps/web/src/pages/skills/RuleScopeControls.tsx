import { useEffect, useState } from 'react';
import { TASK_RULE_SCENES, type TaskRuleScene, type RuleReviewDraft, type ProjectRuleOverride } from '@persim/shared';
import { api, type KnowledgeRuleItem } from '../../lib/api';
import { RuleAnalysisPanel } from './RuleAnalysisPanel';
import { Button } from '../../components/ui/Button';

type ProjectChoice = { id: string; name: string };
const field = 'rounded-lg border border-line bg-white px-2 py-1.5 text-xs';

export function RuleSceneSelect({ value, onChange, defaultLabel = '全部任务' }: {
  value: TaskRuleScene | ''; onChange: (value: TaskRuleScene | '') => void; defaultLabel?: string;
}) {
  return <label className="flex items-center gap-2 text-xs">适用场景
    <select className={field} value={value} onChange={e => onChange(e.target.value as TaskRuleScene | '')}>
      <option value="">{defaultLabel}</option>
      {Object.entries(TASK_RULE_SCENES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </label>;
}

export function RuleProjectSelect({ projects, value, onChange, placeholder }: {
  projects: ProjectChoice[]; value: string; onChange: (id: string) => void; placeholder: string;
}) {
  return <label className="flex items-center gap-2 text-xs">适用项目
    <select className={field} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  </label>;
}

function OverrideFields({ projectId, rule, ruleNames }: {
  projectId: string; rule: KnowledgeRuleItem; ruleNames: Map<string, string>;
}) {
  const inherited = { ruleId: rule.id, enabled: true, content: null };
  const [active, setActive] = useState<ProjectRuleOverride | null>(null);
  const [review, setReview] = useState<RuleReviewDraft | null>(null);
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let current = true;
    api.projectRuleOverrides(projectId).then(result => {
      if (!current) return;
      const override = result.overrides.find(o => o.ruleId === rule.id) ?? inherited;
      const draft = result.reviews.find(o => o.ruleId === rule.id) ?? null;
      setActive(override);
      setReview(draft);
      setContent(draft?.content ?? override.content ?? '');
    }).catch(error => { if (current) setMessage(String(error)); });
    return () => { current = false; };
  }, [projectId, rule.id]);
  async function save(value: ProjectRuleOverride) {
    setSaving(true);
    setMessage('');
    try {
      const result = await api.saveProjectRuleOverride(projectId, value);
      if (result.review) {
        setReview(result.review);
        setContent(result.review.content);
        setMessage('项目草稿已保存');
      } else {
        setActive(value);
        setContent(value.content ?? '');
        setReview(null);
        setMessage(value.enabled ? '已恢复继承' : '此项目已停用');
      }
    } catch (error) { setMessage(String(error)); }
    finally { setSaving(false); }
  }
  return <div role="group" aria-label="项目规则覆盖" className="space-y-2 text-xs">
    {active && <>
      <p>项目当前状态：{!rule.enabled ? '全局已停用' : active.enabled ? active.content ? '使用项目正文' : '继承全局规则' : '此项目已停用'}</p>
      {rule.enabled && active.enabled && <details><summary>当前生效正文</summary><p className="whitespace-pre-wrap">{active.content ?? rule.content}</p></details>}
      <label className="block">项目专用草稿
        <textarea className={field + ' block w-full'} value={content} placeholder={rule.content}
          disabled={saving} onChange={e => setContent(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="xs" disabled={saving || !content.trim() || content.trim() === review?.content}
          onClick={() => void save({ ruleId: rule.id, enabled: true, content: content.trim() })}>保存项目草稿</Button>
        {rule.enabled && active.enabled && <Button size="xs" disabled={saving} onClick={() => void save({ ruleId: rule.id, enabled: false, content: null })}>在此项目停用</Button>}
        <Button size="xs" disabled={saving || (active.enabled && !active.content && !review)} onClick={() => void save(inherited)}>恢复继承</Button>
      </div>
      {review && <RuleAnalysisPanel review={review} busy={saving} onBusy={setSaving} dirty={content.trim() !== review.content}
        confirmationLabel={rule.enabled ? '确认原文生效' : '确认项目设置'} ruleNames={ruleNames} overrideProject={projectId} onSuggestion={setContent} onReview={setReview}
        onConfirm={async () => {
          const result = await api.projectRuleOverrides(projectId);
          const current = result.overrides.find(o => o.ruleId === rule.id) ?? inherited;
          setActive(current);
          setReview(null);
          setContent(current.content ?? '');
          setMessage(!rule.enabled ? '项目设置已确认，全局规则仍处于停用状态' : current.content ? '项目正文已确认生效' : '已恢复继承');
        }} />}
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function RuleProjectOverrideEditor({ rule, projects, ruleNames }: {
  rule: KnowledgeRuleItem; projects: ProjectChoice[]; ruleNames: Map<string, string>;
}) {
  const [projectId, setProjectId] = useState('');
  return <div className="mt-2 space-y-2">
    <RuleProjectSelect projects={projects} value={projectId} onChange={setProjectId} placeholder="选择项目以调整此规则" />
    {projectId && <OverrideFields key={projectId} projectId={projectId} rule={rule} ruleNames={ruleNames} />}
  </div>;
}
