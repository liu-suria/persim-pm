import { useUnsavedChangesGuard } from '../components/UnsavedChangesProvider';

import { useConfigAccess } from '../components/workbench-access';

import { getPrdScoreMeta } from '../lib/prd-score';

import { takeSkillsPromptHint } from './skills-hint';

import { confirmMessage } from '../components/ui/feedback';

import { PageContainer, PageHeader, SectionNav, type SectionNavGroup } from '../components/ui/PageLayout';

import { PrdDecisionSummary } from '../components/PrdDecisionSummary';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AlertTriangle, BookOpen, CheckCircle2, ChevronDown, Edit3, FileCode2, History, LayoutTemplate, Lightbulb, Loader2, MessageSquareText, Plus, Search, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';

import { RuleProjectOverrideEditor, type OverrideDraft } from './skills/RuleScopeControls';

import { TASK_RULE_SCENES, type ProjectSummary, gradePrdMarkdown } from '@persim/shared';

import {
  api,
  type KnowledgeRuleItem,
} from '../lib/api';

import { usePromptLibrary } from './skills/usePromptLibrary';
import { CreatePromptDialog, PromptLibraryView } from './skills/PromptLibraryView';

import { MethodReplays } from './skills/MethodReplays';

import { RuleDraftEditor } from './skills/RuleDraftEditor';

import { RuleVersionHistoryModal } from './skills/RuleVersionHistoryModal';

import { LintGuardsAndDialectTab } from '../components/ai-governance/LintGuardsAndDialectTab';

import { LessonsLearningTab } from '../components/LessonsLearningTab';

import { PrototypeTemplatesTab } from '../components/PrototypeTemplatesTab';

import { useViewport } from '../hooks/useViewport';

import { Button } from '../components/ui/Button';

import { SAMPLE_PRD, categoryBadge } from './skills-library/constants';

interface SkillsLibraryPageProps {
  projects?: ProjectSummary[];
  projectOnly: boolean;
  target?: import('../types/nav').SearchTarget;
  onOpenIdeaWizard: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function SkillsLibraryPage({ projects = [], projectOnly, onOpenIdeaWizard, onNotify, target }: SkillsLibraryPageProps) {
  const [overrideProjects, setOverrideProjects] = useState<Record<string, string>>({});
  const [overrideDrafts, setOverrideDrafts] = useState<Record<string, OverrideDraft>>({});
  function updateOverrideDraft(ruleId: string, projectId: string, text: string | null, expected?: string) {
    const key = JSON.stringify([ruleId, projectId]);
    setOverrideDrafts(previous => {
      if (expected !== undefined && previous[key]?.text !== expected) return previous;
      if (text !== null) return { ...previous, [key]: { projectId, text } };
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }
  const { isMobile } = useViewport();
  const { config: canEditRules } = useConfigAccess();
  const writableProjects = projects.filter(project => project.status !== 'archived');
  useUnsavedChangesGuard('skills-project-rule-overrides',
    canEditRules && Object.values(overrideDrafts).some(draft => writableProjects.some(p => p.id === draft.projectId)),
    '项目规则覆盖');
  const canWriteRule = (rule: KnowledgeRuleItem) => canEditRules && (rule.projectId
    ? writableProjects.some(p => p.id === rule.projectId) : !projectOnly);
  // v2.14.1: a search hit / deep link can ask for a specific prompt (consumed once).
  const [promptHint] = useState(() => takeSkillsPromptHint());
  const [activeView, setActiveView] = useState<'rules' | 'prompts' | 'templates' | 'lessons' | 'governance' | 'sandbox' | 'replays'>(
    new URLSearchParams(window.location.hash.slice(1)).has('replayProject') ? 'replays' : promptHint ? 'prompts' : 'rules'
  );
  const [sandboxText, setSandboxText] = useState(SAMPLE_PRD);
  const promptModel = usePromptLibrary({ onNotify, isMobile, promptHint });
  const {
    prompts, loadingPrompts, promptsPool, createPromptOpen, setCreatePromptOpen, setPromptSearch, setSelectedRole,
    setShowArchivedPrompts, openPrompt, handleOpenCreatePrompt,
  } = promptModel;
  const grade = useMemo(() => gradePrdMarkdown(sandboxText), [sandboxText]);

  // Real Central Knowledge Rules state
  const [rules, setRules] = useState<KnowledgeRuleItem[]>([]);
  const [loadingRules, setLoadingRules] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [showArchivedRules, setShowArchivedRules] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [purgingRules, setPurgingRules] = useState(false);

  // Add Rule Modal
  const [addOpen, setAddOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<KnowledgeRuleItem | null>(null);

  // Rule Version History Modal (extracted to RuleVersionHistoryModal with ruleId-keyed race guard)
  const [historyRule, setHistoryRule] = useState<KnowledgeRuleItem | null>(null);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const list = await api.listKnowledgeRules({ methodsOnly: true });
      setRules(list.filter(rule => rule.category === 'rule'));
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载产品流程规则失败', 'error');
    } finally {
      setLoadingRules(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  useEffect(() => {
    if (!historyRule && !createPromptOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (createPromptOpen) setCreatePromptOpen(false);
        else if (historyRule) setHistoryRule(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyRule, createPromptOpen]);

  const archivedRulesCount = rules.filter(r => !r.enabled && !r.review && !r.builtin && r.category === 'rule').length;
  const ruleNames = useMemo(() => new Map(rules.map(r => [r.id, r.title])), [rules]);

  const rulesPool = useMemo(
    () => (showArchivedRules ? rules : rules.filter((r) => r.enabled || r.review)),
    [rules, showArchivedRules]
  );

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rulesPool
      .filter((r) => {
        if (stageFilter !== 'all' && (r.scene ?? 'general') !== stageFilter && (!r.review || (r.review.scene ?? 'general') !== stageFilter)) return false;
        if (!q) return true;
        return (
          r.title.toLowerCase().includes(q) ||
          r.content.toLowerCase().includes(q) || r.review?.content.toLowerCase().includes(q) || r.review?.title.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.enabled) - Number(a.enabled));
  }, [rulesPool, searchQuery, stageFilter]);

  const appliedTarget = useRef<typeof target>(undefined);
  useEffect(() => {
    if (appliedTarget.current === target || target?.kind !== 'prompt' || loadingPrompts) return;
    const hit = prompts.find(p => p.id === target.id);
    if (!hit) return;
    appliedTarget.current = target;
    setActiveView('prompts');
    setPromptSearch('');
    setSelectedRole('all');
    if (!hit.enabled) setShowArchivedPrompts(true);
    void openPrompt(hit.id);
  }, [target, loadingPrompts]);

  useEffect(() => {
    if (target?.kind !== 'rule' || loadingRules || appliedTarget.current === target) return;
    const hit = rules.find(rule => rule.id === target.id);
    if (!hit) return;
    appliedTarget.current = target;
    setActiveView('rules');
    setStageFilter('all');
    setSearchQuery(hit.title);
    setExpandedIds(previous => ({ ...previous, [hit.id]: true }));
  }, [target, loadingRules, rules]);

  useEffect(() => {
    if (target?.kind === 'rule' && expandedIds[target.id]) {
      document.getElementById('method-rule-' + target.id)?.scrollIntoView({block:'nearest'});
    }
  }, [target, expandedIds]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleToggleEnabled = async (rule: KnowledgeRuleItem) => {
    if (!rule.enabled) { setEditingRule(rule); return; }
    setTogglingId(rule.id);
    try {
      const updated = await api.updateKnowledgeRule(rule.id, { enabled: false });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
      onNotify?.(updated.enabled ? `已启用规则「${updated.title}」` : `已停用规则「${updated.title}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '切换状态失败', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteRule = async (rule: KnowledgeRuleItem) => {
    if (!(await confirmMessage(`删除中枢规则「${rule.title}」？后续任务将不再使用这条规则。`))) return;
    try {
      await api.deleteKnowledgeRule(rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      onNotify?.(`已删除规则「${rule.title}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const handlePurgeDisabledRules = async () => {
    if (archivedRulesCount <= 0 || purgingRules) return;
    if (
      !(await confirmMessage(
        `确定彻底清理当前全部 ${archivedRulesCount} 条已停用的旧规则吗？此操作不可撤销。`
      ))
    ) {
      return;
    }
    setPurgingRules(true);
    try {
      const res = await api.purgeDisabledKnowledgeRules();
      await loadRules();
      setShowArchivedRules(false);
      onNotify?.(`已清理 ${res.deletedCount} 条已停用旧规则`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '清理已停用规则失败', 'error');
    } finally {
      setPurgingRules(false);
    }
  };

  const openRuleVersions = (rule: KnowledgeRuleItem) => {
    setHistoryRule(rule);
  };


  const navGroups: Array<SectionNavGroup<'rules' | 'prompts' | 'templates' | 'lessons' | 'governance' | 'sandbox' | 'replays'>> = [
    {
      label: '产品方法',
      items: [
        {
          id: 'rules',
          label: '产品流程规则',
          icon: FileCode2,
          badge: (
            <span className="rounded-full bg-stone-100 px-1.5 py-px text-[10.5px] font-semibold text-stone-600 tabular-nums">
              {rulesPool.length}
            </span>
          ),
        },
        {
          id: 'prompts',
          label: '提示词模板库',
          icon: MessageSquareText,
          badge: (
            <span className="rounded-full bg-stone-100 px-1.5 py-px text-[10.5px] font-semibold text-stone-600 tabular-nums">
              {promptsPool.length}
            </span>
          ),
        },
      ],
    },
    {
      label: '质量与治理',
      items: [
        { id: 'replays', label: '跨模型工单回放', icon: BookOpen },
        { id: 'governance', label: '工单执行规则与检查', icon: ShieldCheck },
        {
          id: 'sandbox',
          label: 'PRD 质检沙箱',
          icon: CheckCircle2,
          badge: (
            <span className={`rounded-full border px-1.5 py-px text-[10px] font-semibold tabular-nums ${getPrdScoreMeta(grade.score).badge}`}>
              {grade.score} 分
            </span>
          ),
        },
      ],
    },
    {
      label: '团队沉淀',
      items: [
        { id: 'templates', label: '行业原型 SOP 模板', icon: LayoutTemplate },
        { id: 'lessons', label: '复盘与采纳', icon: Lightbulb },
      ],
    },
  ];

  return (
    <PageContainer width="wide">
      <PageHeader
        icon={BookOpen}
        title="产品方法库"
        description={`工单按目标与进度匹配流程规则。可为所有项目新增规则，也可在指定项目覆盖内置规则。`}
        actions={<>
          {activeView === 'prompts' ? (
            <Button onClick={handleOpenCreatePrompt}>
              <Plus className="w-4 h-4 text-brand" />
              <span>新建提示词</span>
            </Button>
          ) : canEditRules && (!projectOnly || writableProjects.length > 0) && (
            <Button onClick={() => setAddOpen(true)}>
              <Plus className="w-4 h-4 text-brand" />
              <span>新增规则</span>
            </Button>
          )}
          <Button variant="primary" icon={Sparkles} onClick={onOpenIdeaWizard}>
            <span>发起协作工单</span>
          </Button>
</>}
      />

      <div className="flex flex-col lg:flex-row gap-6 lg:gap-7 items-start">
        <SectionNav groups={navGroups} active={activeView} onChange={setActiveView} />
        <div key={activeView} className="ui-fade flex-1 min-w-0 w-full space-y-4">

      {/* View 1: Real Central Rules Library */}
      {activeView === 'rules' && (
        <div className="space-y-4">
          {/* Search + Category Filter Chips */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="实时搜索规则标题、正文或分类..."
                className="w-full rounded-xl border border-line bg-white pl-9 pr-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <div
                role="group"
                aria-label="规则启用状态筛选"
                className="inline-flex shrink-0 items-center rounded-full border border-line bg-canvas p-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setShowArchivedRules(false)}
                  className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                    !showArchivedRules
                      ? 'bg-stone-900 text-white shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  生效与草稿 ({rules.filter(r => r.enabled || r.review).length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowArchivedRules(true)}
                  className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                    showArchivedRules
                      ? 'bg-stone-900 text-white shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  全部 ({rules.length})
                </button>
              </div>
              {canEditRules && !projectOnly && archivedRulesCount > 0 && (
                <Button
                  variant="danger"
                  icon={Trash2}
                  loading={purgingRules}
                  className="shrink-0"
                  disabled={purgingRules}
                  onClick={() => void handlePurgeDisabledRules()}
                  title="一键永久删除所有已停用的旧规则条目"
                >
                  <span>清理已停用旧项 ({archivedRulesCount})</span>
                </Button>
              )}
              <label className="flex items-center gap-2 whitespace-nowrap text-xs">
                产品阶段
                <select value={stageFilter} onChange={e => setStageFilter(e.target.value)}
                  className="rounded-lg border border-line bg-white px-2 py-1.5">
                  <option value="all">全部阶段</option>
                  <option value="general">通用规则</option>
                  {Object.entries(TASK_RULE_SCENES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            </div>
          </div>

          {/* Rules List */}
          {loadingRules ? (
            <div className="rounded-2xl border border-line bg-white p-12 text-center text-xs text-stone-400">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在加载产品流程规则...
            </div>
          ) : filteredRules.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-stone-300 mx-auto" />
              <div className="text-xs font-semibold text-stone-700">未找到匹配的规则条目</div>
              <p className="text-[11px] text-stone-400">尝试调整搜索关键词，或点击右上角「新增规则」。</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRules.map((rule) => {
                const expanded = Boolean(expandedIds[rule.id]);
                const badge = categoryBadge(rule.category);
                const display = !rule.enabled && rule.review ? rule.review : rule;
                const previewText =
                  display.content.length > 160 && !expanded
                    ? `${display.content.slice(0, 160)}...`
                    : display.content;

                return (
                  <div
                    key={rule.id}
                    id={'method-rule-' + rule.id}
                    className={`rounded-2xl border bg-white transition ${
                      rule.enabled ? 'border-line' : 'border-line/60 opacity-75'
                    }`}
                  >
                    <div className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div
                        className="flex-1 min-w-0 cursor-pointer space-y-1.5"
                        onClick={() => toggleExpand(rule.id)}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="text-xs font-bold text-stone-900">{display.title}</span>
                          {rule.review && <span className="rounded bg-amber-50 px-2 text-xs text-amber-800">{rule.enabled ? '有待审修改' : '待审草稿'}</span>}
                          {rule.category === 'rule' && <span className="text-[11px] text-stone-500">{rule.builtin ? '内置' : '自定义'} · {display.scene ? TASK_RULE_SCENES[display.scene] : '通用'}</span>}
                          {rule.scope === 'project' && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500">
                              {projects.find(p => p.id === rule.projectId)?.name ?? '项目级'}
                            </span>
                          )}
                          {rule.enforcedGuardCode && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                              🛡️ 已由机械体检 [{rule.enforcedGuardCode}] 接管（上下文自动瘦身）
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-stone-600 leading-relaxed whitespace-pre-wrap break-words">
                          {previewText}
                        </p>
                        {expanded && rule.builtin && projects.length > 0 && <div onClick={e => e.stopPropagation()}>
                          <RuleProjectOverrideEditor rule={rule} canEdit={canEditRules} projects={projects} ruleNames={ruleNames}
                            projectId={overrideProjects[rule.id] ?? ''}
                            onProjectChange={id => setOverrideProjects(prev => ({...prev, [rule.id]:id}))}
                            drafts={overrideDrafts} onDraftChange={updateOverrideDraft} />
                        </div>}
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                        <button
                          type="button"
                          disabled={!canWriteRule(rule) || togglingId === rule.id}
                          onClick={() => void handleToggleEnabled(rule)}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition ${
                            rule.enabled
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-stone-100 text-stone-500 border-stone-200 hover:bg-stone-200'
                          }`}
                        >
                          {rule.enabled ? '已启用' : rule.review ? '草稿' : '已停用'}
                        </button>
                        <Button
                          size="xs"
                          icon={History}
                          onClick={() => void openRuleVersions(rule)}
                          title="查看规则版本历史与回滚"
                        >
                          <span className="hidden sm:inline">版本历史</span>
                        </Button>
                        {canWriteRule(rule) && <Button icon={Edit3} iconOnly onClick={() => setEditingRule(rule)} title={rule.review ? "编辑草稿" : "编辑规则"} />}
                        <Button aria-label={expanded ? '收起正文' : '展开全文'} onClick={() => toggleExpand(rule.id)} title={expanded ? '收起正文' : '展开全文'}>
                          <ChevronDown data-open={expanded} className="ui-chevron ui-chevron-down w-3.5 h-3.5" />
                        </Button>
                        <Button
                          variant="danger"
                          icon={Trash2}
                          iconOnly
                          disabled={!canWriteRule(rule)}
                          onClick={() => void handleDeleteRule(rule)}
                          title="删除规则"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeView === 'prompts' && (
        <PromptLibraryView model={promptModel} canEditRules={Boolean(canEditRules)} projectOnly={projectOnly} isMobile={isMobile} />
      )}

      {/* View 3: Prototype Templates & Lessons Learning */}
      {activeView === 'templates' && <PrototypeTemplatesTab onNotify={onNotify} />}

      {activeView === 'lessons' && (
        <LessonsLearningTab onNotify={onNotify} onRuleAdopted={() => void loadRules()} />
      )}

      {activeView === 'governance' && (
        <LintGuardsAndDialectTab
          rules={rules}
          onRulesChanged={() => void loadRules()}
          onNotify={onNotify}
        />
      )}

      {activeView === 'replays' && <MethodReplays projects={projects} />}

      {activeView === 'sandbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 rounded-2xl border border-line bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-line/80 bg-canvas flex items-center justify-between">
              <span className="text-xs font-semibold text-stone-800">需求完整度体检（粘贴任意 PRD 实时检查）</span>
              <button
                type="button"
                onClick={() => setSandboxText(SAMPLE_PRD)}
                className="text-[11px] font-medium text-brand hover:underline"
              >
                重置高分范例
              </button>
            </div>
            <textarea
              value={sandboxText}
              onChange={(e) => setSandboxText(e.target.value)}
              rows={20}
              className="w-full p-4 font-mono text-xs leading-relaxed text-stone-800 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-line bg-white overflow-hidden">
            <div className="px-4 py-3.5 border-b border-line/80 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-stone-900">实时体检结果</div>
                <div className="text-[11px] text-stone-500">
                  通过 {grade.passedCount} / {grade.totalCount} 项
                </div>
              </div>
              <span
                className={`text-xl font-bold px-3 py-1 rounded-xl ${
                  getPrdScoreMeta(grade.score).badge
                }`}
              >
                {grade.score} 分
              </span>
            </div>

            <PrdDecisionSummary grade={grade} />
            <div className="divide-y divide-line/60">
              {grade.checks.map((c) => (
                <div key={c.id} className="px-4 py-2.5 flex items-start gap-2.5">
                  {c.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-stone-800">{c.label}</div>
                    {!c.passed && <div className="text-[11px] text-amber-700 mt-0.5">{c.suggestion}</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
        </div>
      </div>

      {canEditRules && (addOpen || (editingRule && canWriteRule(editingRule))) && <RuleDraftEditor projectOnly={projectOnly} initial={editingRule} projects={writableProjects} ruleNames={ruleNames}
        onSaved={next => setRules(prev => [next, ...prev.filter(r => r.id !== next.id)])}
        onClose={() => { setEditingRule(null); setAddOpen(false); }}
        onConfirmed={async next => {
          if (next) setRules(prev => prev.map(rule => rule.id === next.id ? next : rule));
          else await loadRules();
          setAddOpen(false);
          setEditingRule(null);
          onNotify?.('规则已确认生效', 'success');
        }} />}

      {/* Rule Version History Modal */}
      <RuleVersionHistoryModal
        rule={historyRule}
        canWrite={Boolean(historyRule && canWriteRule(historyRule))}
        onClose={() => setHistoryRule(null)}
        onRuleUpdated={(updated) => {
          setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
          if (updated.review) { setHistoryRule(null); setEditingRule(updated); }
          else setHistoryRule(updated);
        }}
        onNotify={onNotify}
      />

      <CreatePromptDialog model={promptModel} />
    </PageContainer>
  );
}
