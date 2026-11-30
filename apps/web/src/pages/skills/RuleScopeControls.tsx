import { useEffect, useRef, useState } from 'react';
import { TASK_RULE_SCENES, type TaskRuleScene, type RuleReviewDraft, type ProjectRuleOverride } from '@persim/shared';
import { api, type KnowledgeRuleItem } from '../../lib/api';
import { RuleAnalysisPanel } from './RuleAnalysisPanel';
import { Button } from '../../components/ui/Button';

type ProjectChoice = { id: string; name: string; status?: string };
export type OverrideDraft = { projectId: string; text: string };
type DraftChange = (ruleId: string, projectId: string, text: string | null, expected?: string) => void;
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

// A collapsed rule may reopen while its save, analysis or confirmation is still in flight.
// Read that project/rule only after its previous editor has finished writing.
const pendingOverrideWrites = new Map<string, Promise<void>>();

function OverrideFields({ projectId, rule, ruleNames, saving, setSaving, canWrite, draft, onDraftChange }: {
  projectId: string; rule: KnowledgeRuleItem; ruleNames: Map<string, string>; saving: boolean; setSaving: (value: boolean) => void; canWrite: boolean; draft?: OverrideDraft; onDraftChange: DraftChange;
}) {
  const inherited = { ruleId: rule.id, enabled: true, content: null };
  const [active, setActive] = useState<ProjectRuleOverride | null>(null);
  const [review, setReview] = useState<RuleReviewDraft | null>(null);
  const serverText = review?.content ?? active?.content ?? '';
  const content = draft?.text ?? serverText;
  const editContent = (text: string) => onDraftChange(rule.id, projectId, text === serverText ? null : text);
  const writing = useRef(false);
  const writeKey = JSON.stringify([projectId, rule.id]);
  const releaseWrite = useRef<(() => void) | undefined>(undefined);
  function changeBusy(busy: boolean) {
    if (busy) {
      pendingOverrideWrites.set(writeKey, new Promise<void>(resolve => { releaseWrite.current = resolve; }));
    } else {
      pendingOverrideWrites.delete(writeKey);
      releaseWrite.current?.();
      releaseWrite.current = undefined;
    }
    setSaving(busy);
  }
  const [reload, setReload] = useState(0);
  const [readFailed, setReadFailed] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let current = true;
    setReadFailed(false);
    Promise.resolve(pendingOverrideWrites.get(writeKey)).then(() => current ? api.projectRuleOverrides(projectId) : undefined).then(result => {
      if (!current || !result) return;
      const override = result.overrides.find(o => o.ruleId === rule.id) ?? inherited;
      const draft = result.reviews.find(o => o.ruleId === rule.id) ?? null;
      setActive(override);
      setReview(draft);
    }).catch(error => { if (current) { setMessage(String(error)); setReadFailed(true); } });
    return () => { current = false; };
  }, [projectId, rule.id, reload]);
  async function save(value: ProjectRuleOverride) {
    if (!canWrite || writing.current || saving) return;
    writing.current = true;
    changeBusy(true);
    setMessage('');
    try {
      const result = await api.saveProjectRuleOverride(projectId, value);
      if (result.review) {
        setReview(result.review);
        if (value.content !== null && draft) onDraftChange(rule.id, projectId, null, draft.text);
        setMessage('项目草稿已保存');
      } else {
        setActive(value);
        setReview(null);
        setMessage(value.enabled ? '已恢复继承' : '此项目已停用');
      }
    } catch (error) { setMessage(String(error)); }
    finally { writing.current = false; changeBusy(false); }
  }
  return <div role="group" aria-label="项目规则覆盖" className="space-y-2 text-xs">
    {active && <>
      <p>项目当前状态：{!rule.enabled ? '全局已停用' : active.enabled ? active.content ? '使用项目正文' : '继承全局规则' : '此项目已停用'}</p>
      {rule.enabled && active.enabled && <details><summary>当前生效正文</summary><p className="whitespace-pre-wrap">{active.content ?? rule.content}</p></details>}
      {canWrite && <>
      <label className="block">项目专用草稿
        <textarea className={field + ' block w-full'} value={content} placeholder={rule.content}
          disabled={saving} onChange={e => editContent(e.target.value)} />
      </label>
      {draft && review && <details><summary>已保存的项目草稿</summary><p className="whitespace-pre-wrap">{review.content}</p></details>}
      {draft && <div className="flex flex-wrap items-center gap-2">
        <span>当前为本页未保存的修改</span>
        <Button size="xs" disabled={saving} onClick={() => onDraftChange(rule.id, projectId, null)}>撤销本地修改</Button>
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button size="xs" disabled={saving || !content.trim() || !draft}
          onClick={() => void save({ ruleId: rule.id, enabled: true, content: content.trim() })}>保存项目草稿</Button>
        {rule.enabled && active.enabled && <Button size="xs" disabled={saving} onClick={() => void save({ ruleId: rule.id, enabled: false, content: null })}>在此项目停用</Button>}
        <Button size="xs" disabled={saving || (active.enabled && !active.content && !review)} onClick={() => void save(inherited)}>恢复继承</Button>
      </div>
      {review && <RuleAnalysisPanel review={review} busy={saving} onBusy={changeBusy} dirty={Boolean(draft)}
        confirmationLabel={rule.enabled ? '确认原文生效' : '确认项目设置'} ruleNames={ruleNames} overrideProject={projectId} onSuggestion={editContent} onReview={setReview}
        onConfirm={async () => {
          let result;
          try { result = await api.projectRuleOverrides(projectId); }
          catch {
            setReview(null);
            setActive(null);
            setMessage('项目设置已确认，但未能刷新当前状态。');
            setReadFailed(true);
            return;
          }
          const current = result.overrides.find(o => o.ruleId === rule.id) ?? inherited;
          setActive(current);
          setReview(null);
          setMessage(!rule.enabled ? '项目设置已确认，全局规则仍处于停用状态' : current.content ? '项目正文已确认生效' : '已恢复继承');
        }} />}
      </>}
    </>}
    {message && <p role="status">{message}</p>}
    {readFailed && <Button size="xs" onClick={() => { setMessage(''); setReload(n => n + 1); }}>重新读取项目设置</Button>}
  </div>;
}

export function RuleProjectOverrideEditor({ rule, projects, ruleNames, canEdit, projectId, onProjectChange, drafts, onDraftChange }: {
  rule: KnowledgeRuleItem; projects: ProjectChoice[]; ruleNames: Map<string, string>; canEdit: boolean;
  projectId: string; onProjectChange: (projectId:string) => void; drafts: Record<string, OverrideDraft>; onDraftChange: DraftChange;
}) {
  const [saving, setSaving] = useState(false);
  const available = projects.find(p => p.id === projectId);
  return <div className="mt-2 space-y-2">
    <fieldset disabled={saving}><RuleProjectSelect projects={projects} value={available ? projectId : ''} onChange={onProjectChange} placeholder="选择项目以调整此规则" /></fieldset>
    {available && <OverrideFields key={projectId} canWrite={canEdit && available.status !== 'archived'} draft={drafts[JSON.stringify([rule.id, projectId])]} onDraftChange={onDraftChange} saving={saving} setSaving={setSaving} projectId={projectId} rule={rule} ruleNames={ruleNames} />}
  </div>;
}
