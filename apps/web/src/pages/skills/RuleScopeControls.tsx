import { useEffect, useState } from 'react';
import { TASK_RULE_SCENES, type TaskRuleScene, type ProjectRuleOverride } from '@persim/shared';
import { api, type KnowledgeRuleItem } from '../../lib/api';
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

function OverrideFields({ projectId, rule }: { projectId: string; rule: KnowledgeRuleItem }) {
  const [settings, setSettings] = useState<ProjectRuleOverride | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    api.projectRuleOverrides(projectId).then(result => {
      if (active) setSettings(result.overrides.find(o => o.ruleId === rule.id) ?? { ruleId: rule.id, enabled: true, content: null });
    }).catch(error => { if (active) setMessage(String(error)); });
    return () => { active = false; };
  }, [projectId, rule.id]);
  async function save(value: ProjectRuleOverride) {
    setSaving(true);
    try {
      await api.saveProjectRuleOverride(projectId, value);
      setSettings(value);
      setMessage('已保存项目设置');
    } catch (error) { setMessage(String(error)); }
    finally { setSaving(false); }
  }
  return <div className="space-y-2 text-xs">
    {settings && <>
      <label className="flex items-center gap-2"><input type="checkbox" checked={settings.enabled}
        disabled={saving} onChange={e => setSettings({ ...settings, enabled: e.target.checked })} />在此项目启用</label>
      <label className="block">项目专用正文（留空继承内置规则）
        <textarea className={field + ' block w-full'} value={settings.content ?? ''} placeholder={rule.content}
          disabled={saving} onChange={e => setSettings({ ...settings, content: e.target.value || null })} />
      </label>
      <div className="flex gap-2">
        <Button size="xs" disabled={saving} onClick={() => void save(settings)}>保存项目设置</Button>
        <Button size="xs" disabled={saving} onClick={() => void save({ ruleId: rule.id, enabled: true, content: null })}>恢复继承</Button>
      </div>
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function RuleProjectOverrideEditor({ rule, projects }: { rule: KnowledgeRuleItem; projects: ProjectChoice[] }) {
  const [projectId, setProjectId] = useState('');
  return <div className="mt-2 space-y-2">
    <RuleProjectSelect projects={projects} value={projectId} onChange={setProjectId} placeholder="选择项目以调整此规则" />
    {projectId && <OverrideFields key={projectId} projectId={projectId} rule={rule} />}
  </div>;
}
