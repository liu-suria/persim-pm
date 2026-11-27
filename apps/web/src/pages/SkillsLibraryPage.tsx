import { getPrdScoreMeta } from '../lib/prd-score';
import { takeSkillsPromptHint } from './skills-hint';
import { confirmMessage } from '../components/ui/feedback';
import { PageContainer, PageHeader, SectionNav, type SectionNavGroup } from '../components/ui/PageLayout';
import { PrdDecisionSummary } from '../components/PrdDecisionSummary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, BookOpen, Check, CheckCircle2, ChevronDown, Copy, Edit3, FileCode2, History, LayoutTemplate, Lightbulb, Loader2, MessageSquareText, Plus, RotateCcw, Save, Search, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { gradePrdMarkdown } from '@persim/shared';
import {
  api,
  type KnowledgeRuleItem,
  type PromptTemplateItem,
  type RuleVersionItem,
} from '../lib/api';
import { LintGuardsAndDialectTab } from '../components/ai-governance/LintGuardsAndDialectTab';
import { LessonsLearningTab } from '../components/LessonsLearningTab';
import { PrototypeTemplatesTab } from '../components/PrototypeTemplatesTab';
import { SkillsCatalogPanel } from '../components/skills/SkillsCatalogPanel';
import { useViewport } from '../hooks/useViewport';
import { Button } from '../components/ui/Button';
import { SAMPLE_PRD, PROMPT_ROLES, resolvePromptRole, categoryBadge, formatShortTime } from './skills-library/constants';
interface SkillsLibraryPageProps {
  target?: import('../types/nav').SearchTarget;
  onOpenIdeaWizard: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function SkillsLibraryPage({ onOpenIdeaWizard, onNotify, target }: SkillsLibraryPageProps) {
  const { isMobile } = useViewport();
  // v2.14.1: a search hit / deep link can ask for a specific prompt (consumed once).
  const [promptHint] = useState(() => takeSkillsPromptHint());
  const [activeView, setActiveView] = useState<'rules' | 'catalog' | 'prompts' | 'templates' | 'lessons' | 'governance' | 'sandbox'>(
    promptHint ? 'prompts' : 'rules'
  );
  const [sandboxText, setSandboxText] = useState(SAMPLE_PRD);
  const grade = useMemo(() => gradePrdMarkdown(sandboxText), [sandboxText]);

  // Real Central Knowledge Rules state
  const [rules, setRules] = useState<KnowledgeRuleItem[]>([]);
  const [loadingRules, setLoadingRules] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [showArchivedRules, setShowArchivedRules] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [purgingRules, setPurgingRules] = useState(false);
  const [purgingPrompts, setPurgingPrompts] = useState(false);

  // Add Rule Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<'rule' | 'skill' | 'template'>('rule');
  const [newContent, setNewContent] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit Rule Modal
  const [editingRule, setEditingRule] = useState<KnowledgeRuleItem | null>(null);
  const [editRuleTitle, setEditRuleTitle] = useState('');
  const [editRuleCategory, setEditRuleCategory] = useState<'rule' | 'skill' | 'template'>('rule');
  const [editRuleContent, setEditRuleContent] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  // Rule Version History Modal
  const [historyRule, setHistoryRule] = useState<KnowledgeRuleItem | null>(null);
  const [ruleVersions, setRuleVersions] = useState<RuleVersionItem[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(null);

  // Prompt Templates Library state
  const [prompts, setPrompts] = useState<PromptTemplateItem[]>([]);
  const [loadingPrompts, setLoadingPrompts] = useState(true);
  const [promptSearch, setPromptSearch] = useState('');
  const [selectedRole, setSelectedRole] = useState<string>('all');
  const [showArchivedPrompts, setShowArchivedPrompts] = useState(false);
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(promptHint || null);
  const [mobilePromptDetailOpen, setMobilePromptDetailOpen] = useState(false);

  // Prompt Editor state
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('prd');
  const [editCode, setEditCode] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editContent, setEditContent] = useState('');
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [togglingPromptId, setTogglingPromptId] = useState<string | null>(null);
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);

  // Create Prompt Modal
  const [createPromptOpen, setCreatePromptOpen] = useState(false);
  const [newPromptName, setNewPromptName] = useState('');
  const [newPromptRole, setNewPromptRole] = useState('prd');
  const [newPromptCode, setNewPromptCode] = useState('');
  const [newPromptDesc, setNewPromptDesc] = useState('');
  const [newPromptContent, setNewPromptContent] = useState('');
  const [creatingPrompt, setCreatingPrompt] = useState(false);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const list = await api.listKnowledgeRules();
      setRules(list);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载中枢执行规则失败', 'error');
    } finally {
      setLoadingRules(false);
    }
  }, [onNotify]);

  const loadPrompts = useCallback(async () => {
    setLoadingPrompts(true);
    try {
      const list = await api.listPrompts();
      setPrompts(list);
      const firstEnabled = list.find((p) => p.enabled) ?? list[0] ?? null;
      setSelectedPromptId((prev) => {
        if (prev && list.some((p) => p.id === prev && p.enabled)) return prev;
        return firstEnabled?.id ?? null;
      });
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载提示词库失败', 'error');
    } finally {
      setLoadingPrompts(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadRules();
    void loadPrompts();
  }, [loadRules, loadPrompts]);

  useEffect(() => {
    if (!addOpen && !editingRule && !historyRule && !createPromptOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (createPromptOpen) setCreatePromptOpen(false);
        else if (historyRule) setHistoryRule(null);
        else if (editingRule) setEditingRule(null);
        else if (addOpen) setAddOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [addOpen, editingRule, historyRule, createPromptOpen]);

  const enabledCount = useMemo(() => rules.filter((r) => r.enabled).length, [rules]);
  const archivedRulesCount = rules.length - enabledCount;
  const enabledPromptsCount = useMemo(() => prompts.filter((p) => p.enabled).length, [prompts]);
  const archivedPromptsCount = prompts.length - enabledPromptsCount;

  const rulesPool = useMemo(
    () => (showArchivedRules ? rules : rules.filter((r) => r.enabled)),
    [rules, showArchivedRules]
  );

  const promptsPool = useMemo(
    () => (showArchivedPrompts ? prompts : prompts.filter((p) => p.enabled)),
    [prompts, showArchivedPrompts]
  );

  const categories = useMemo(() => {
    const base = ['rule', 'skill', 'template'];
    const dynamic = Array.from(new Set(rulesPool.map((r) => r.category).filter(Boolean)));
    return Array.from(new Set([...base, ...dynamic]));
  }, [rulesPool]);

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rulesPool
      .filter((r) => {
        if (selectedCategory !== 'all' && r.category !== selectedCategory) return false;
        if (!q) return true;
        return (
          r.title.toLowerCase().includes(q) ||
          r.content.toLowerCase().includes(q) ||
          r.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.enabled) - Number(a.enabled));
  }, [rulesPool, searchQuery, selectedCategory]);

  const filteredPrompts = useMemo(() => {
    const q = promptSearch.trim().toLowerCase();
    return promptsPool
      .filter((p) => {
        const roleMeta = resolvePromptRole(p.role);
        if (selectedRole !== 'all' && roleMeta.id !== selectedRole) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.code.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.content.toLowerCase().includes(q) ||
          roleMeta.label.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(b.enabled) - Number(a.enabled));
  }, [promptsPool, promptSearch, selectedRole]);

  // Unsaved edits pin the current prompt: filtering the list never swaps it out from under the editor.
  const promptDirtyRef = useRef(false);
  useEffect(() => {
    if (promptDirtyRef.current) return;
    if (filteredPrompts.length === 0) {
      if (selectedPromptId !== null) setSelectedPromptId(null);
      return;
    }
    if (!selectedPromptId || !filteredPrompts.some((p) => p.id === selectedPromptId)) {
      setSelectedPromptId(filteredPrompts[0].id);
    }
  }, [filteredPrompts, selectedPromptId]);

  const selectedPrompt = useMemo(
    () => prompts.find((p) => p.id === selectedPromptId) ?? null,
    [prompts, selectedPromptId]
  );

  // Sync editor fields when selectedPrompt changes
  useEffect(() => {
    if (!selectedPrompt) {
      setEditName('');
      setEditRole('prd');
      setEditCode('');
      setEditDesc('');
      setEditContent('');
      return;
    }
    setEditName(selectedPrompt.name);
    setEditRole(resolvePromptRole(selectedPrompt.role).id);
    setEditCode(selectedPrompt.code);
    setEditDesc(selectedPrompt.description);
    setEditContent(selectedPrompt.content);
  }, [selectedPrompt]);

  const isPromptDirty = useMemo(() => {
    if (!selectedPrompt) return false;
    return (
      editName !== selectedPrompt.name ||
      editRole !== resolvePromptRole(selectedPrompt.role).id ||
      editCode !== selectedPrompt.code ||
      editDesc !== selectedPrompt.description ||
      editContent !== selectedPrompt.content
    );
  }, [selectedPrompt, editName, editRole, editCode, editDesc, editContent]);
  promptDirtyRef.current = isPromptDirty;

  // v2.14.1: switching to another prompt with unsaved edits asks first (the editor used to be overwritten).
  const openPrompt = async (id: string) => {
    if (id === selectedPromptId) {
      if (isMobile) setMobilePromptDetailOpen(true);
      return;
    }
    if (isPromptDirty) {
      const ok = await confirmMessage('当前提示词还没保存，切换会丢失修改？', {
        confirmLabel: '放弃修改并切换',
        cancelLabel: '留下继续编辑',
        danger: true,
      });
      if (!ok) return;
    }
    setSelectedPromptId(id);
    if (isMobile) setMobilePromptDetailOpen(true);
  };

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

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleToggleEnabled = async (rule: KnowledgeRuleItem) => {
    setTogglingId(rule.id);
    try {
      const updated = await api.updateKnowledgeRule(rule.id, { enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
      onNotify?.(updated.enabled ? `已启用规则「${updated.title}」` : `已停用规则「${updated.title}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '切换状态失败', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim()) return;
    setCreating(true);
    try {
      const created = await api.createKnowledgeRule({
        scope: 'global',
        category: newCategory,
        title: newTitle.trim(),
        content: newContent.trim(),
        enabled: true,
      });
      setRules((prev) => [created, ...prev]);
      setAddOpen(false);
      setNewTitle('');
      setNewContent('');
      setNewCategory('rule');
      onNotify?.(`已新增中枢规则「${created.title}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '新增规则失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const openEditRule = (rule: KnowledgeRuleItem) => {
    setEditingRule(rule);
    setEditRuleTitle(rule.title);
    const cat = rule.category === 'skill' || rule.category === 'template' ? rule.category : 'rule';
    setEditRuleCategory(cat);
    setEditRuleContent(rule.content);
  };

  const handleUpdateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule || !editRuleTitle.trim() || !editRuleContent.trim()) return;
    setSavingRule(true);
    try {
      const updated = await api.updateKnowledgeRule(editingRule.id, {
        title: editRuleTitle.trim(),
        category: editRuleCategory,
        content: editRuleContent.trim(),
      });
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setEditingRule(null);
      onNotify?.(`已更新规则「${updated.title}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '更新规则失败', 'error');
    } finally {
      setSavingRule(false);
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

  const handlePurgeDisabledPrompts = async () => {
    if (archivedPromptsCount <= 0 || purgingPrompts) return;
    if (
      !(await confirmMessage(
        `确定彻底清理当前全部 ${archivedPromptsCount} 条已停用的旧提示词模板吗？此操作不可撤销。`
      ))
    ) {
      return;
    }
    setPurgingPrompts(true);
    try {
      const res = await api.purgeDisabledPrompts();
      await loadPrompts();
      setShowArchivedPrompts(false);
      onNotify?.(`已清理 ${res.deletedCount} 条已停用旧提示词模板`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '清理已停用提示词失败', 'error');
    } finally {
      setPurgingPrompts(false);
    }
  };

  const openRuleVersions = async (rule: KnowledgeRuleItem) => {
    setHistoryRule(rule);
    setRuleVersions([]);
    setLoadingVersions(true);
    try {
      const list = await api.listRuleVersions(rule.id);
      setRuleVersions(list);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载规则版本历史失败', 'error');
    } finally {
      setLoadingVersions(false);
    }
  };

  const handleRollbackRuleVersion = async (version: number) => {
    if (!historyRule) return;
    if (!(await confirmMessage(`确定将规则「${historyRule.title}」回滚至 v${version} 吗？`))) return;
    setRollingBackVersion(version);
    try {
      const updated = await api.rollbackRuleVersion(historyRule.id, version, `回滚至 v${version}`);
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setHistoryRule(updated);
      const list = await api.listRuleVersions(updated.id).catch(() => ruleVersions);
      setRuleVersions(list);
      onNotify?.(`已将规则「${updated.title}」回滚至 v${version}`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '回滚规则版本失败', 'error');
    } finally {
      setRollingBackVersion(null);
    }
  };

  // Prompt handlers
  const handleSavePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPrompt) return;
    if (!editName.trim() || !editContent.trim()) {
      onNotify?.('提示词名称与正文不能为空', 'error');
      return;
    }
    setSavingPrompt(true);
    try {
      const updated = await api.updatePrompt(selectedPrompt.id, {
        title: editName.trim(),
        role: editRole,
        slug: editCode.trim() || undefined,
        description: editDesc.trim(),
        content: editContent,
      });
      setPrompts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onNotify?.(`已保存提示词「${updated.name}」（版本 v${updated.version}）`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '保存提示词失败', 'error');
    } finally {
      setSavingPrompt(false);
    }
  };

  const handleTogglePromptEnabled = async (prompt: PromptTemplateItem) => {
    setTogglingPromptId(prompt.id);
    try {
      const updated = await api.updatePrompt(prompt.id, { enabled: !prompt.enabled });
      setPrompts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onNotify?.(
        updated.enabled ? `已启用提示词「${updated.name}」` : `已停用提示词「${updated.name}」`,
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '切换提示词状态失败', 'error');
    } finally {
      setTogglingPromptId(null);
    }
  };

  const handleCreatePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPromptName.trim() || !newPromptContent.trim()) return;
    setCreatingPrompt(true);
    try {
      const created = await api.createPrompt({
        title: newPromptName.trim(),
        role: newPromptRole,
        slug: newPromptCode.trim() || undefined,
        description: newPromptDesc.trim(),
        content: newPromptContent.trim(),
        enabled: true,
        scope: 'global',
      });
      setPrompts((prev) => [created, ...prev]);
      setSelectedPromptId(created.id);
      if (isMobile) setMobilePromptDetailOpen(true);
      setCreatePromptOpen(false);
      setNewPromptName('');
      setNewPromptRole('prd');
      setNewPromptCode('');
      setNewPromptDesc('');
      setNewPromptContent('');
      onNotify?.(`已新建提示词模板「${created.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '新建提示词失败', 'error');
    } finally {
      setCreatingPrompt(false);
    }
  };

  const handleDeletePrompt = async (prompt: PromptTemplateItem) => {
    if (!(await confirmMessage(`确定删除提示词模板「${prompt.name}」吗？`))) return;
    try {
      await api.deletePrompt(prompt.id);
      setPrompts((prev) => {
        const next = prev.filter((p) => p.id !== prompt.id);
        if (selectedPromptId === prompt.id) {
          setSelectedPromptId(next[0]?.id ?? null);
          if (isMobile) setMobilePromptDetailOpen(false);
        }
        return next;
      });
      onNotify?.(`已删除提示词「${prompt.name}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '删除提示词失败', 'error');
    }
  };

  const handleOpenCreatePrompt = () => {
    setNewPromptName('');
    setNewPromptRole('prd');
    setNewPromptCode('');
    setNewPromptDesc('');
    setNewPromptContent('');
    setCreatePromptOpen(true);
  };

  const handleClonePrompt = (prompt: PromptTemplateItem) => {
    const baseSlug = (prompt.slug || prompt.code || 'prompt').replace(/[^a-zA-Z0-9_-]/g, '_');
    const uniqueSuffix = Date.now().toString(36).slice(-4);
    setNewPromptName(`${prompt.name} (副本)`);
    setNewPromptRole(resolvePromptRole(prompt.role).id);
    setNewPromptCode(`${baseSlug}_copy_${uniqueSuffix}`);
    setNewPromptDesc(prompt.description || '');
    setNewPromptContent(prompt.content || '');
    setCreatePromptOpen(true);
  };

  const handleCopyPromptContent = async (prompt: PromptTemplateItem) => {
    try {
      await navigator.clipboard.writeText(editContent || prompt.content);
      setCopiedPromptId(prompt.id);
      onNotify?.(`已复制提示词「${prompt.name}」正文`, 'success');
      window.setTimeout(() => setCopiedPromptId((curr) => (curr === prompt.id ? null : curr)), 1800);
    } catch {
      onNotify?.('复制失败，请手动选中复制', 'error');
    }
  };

  const renderPromptMasterList = () => (
    <div className="flex flex-col rounded-2xl border border-line bg-white overflow-hidden">
      <div className="px-4 py-3 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-stone-800">
          提示词模板列表 ({filteredPrompts.length})
        </span>
        <Button variant="primary" size="xs" icon={Plus} onClick={handleOpenCreatePrompt}>
          <span>新建模板</span>
        </Button>
      </div>

      {loadingPrompts ? (
        <div className="p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载提示词库...
        </div>
      ) : filteredPrompts.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <MessageSquareText className="w-7 h-7 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">暂无匹配的提示词模板</div>
          <p className="text-[11px] text-stone-400">切换角色筛选或点击「新建模板」沉淀团队提示词。</p>
        </div>
      ) : (
        <div className="divide-y divide-line/70 max-h-[640px] overflow-y-auto">
          {filteredPrompts.map((p) => {
            const roleMeta = resolvePromptRole(p.role);
            const active = p.id === selectedPromptId;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => void openPrompt(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void openPrompt(p.id);
                  }
                }}
                className={`w-full text-left p-3.5 transition space-y-1.5 cursor-pointer ${
                  active
                    ? 'bg-brand-soft/75 border-l-2 border-l-brand'
                    : 'hover:bg-canvas/80'
                } ${!p.enabled ? 'opacity-65' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-stone-900 line-clamp-1">{p.name}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="xs"
                      icon={Copy}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleClonePrompt(p);
                      }}
                      title="复制为新模板"
                    >
                      <span>复制模板</span>
                    </Button>
                    <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-canvas border border-line text-stone-600">
                      v{p.version}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleMeta.cls}`}>
                    {roleMeta.label}
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                      p.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                    }`}
                  >
                    {p.enabled ? '生效中' : '已停用'}
                  </span>
                  {p.code && (
                    <span className="font-mono text-[10px] text-stone-400 truncate max-w-[130px]">
                      {p.code}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-stone-500 line-clamp-2 leading-relaxed">
                  {p.description || p.content.slice(0, 90)}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderPromptDetailEditor = () => {
    if (!selectedPrompt) {
      return (
        <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center space-y-3">
          <MessageSquareText className="w-9 h-9 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">请选择左侧一条提示词模板进行查看或编辑</div>
          <p className="text-[11px] text-stone-400 max-w-sm mx-auto">
            所有已启用的提示词将自动参与协作工单的动态指令组装，修改保存后自动递增版本号。
          </p>
          <Button variant="primary" icon={Plus} onClick={handleOpenCreatePrompt}>
            <span>新建提示词模板</span>
          </Button>
        </div>
      );
    }

    const roleMeta = resolvePromptRole(selectedPrompt.role);

    return (
      <form
        onSubmit={handleSavePrompt}
        className="rounded-2xl border border-line bg-white overflow-hidden shadow-2xs"
      >
        {/* Editor Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-line/80 bg-canvas flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {isMobile && (
              <Button
                icon={ArrowLeft}
                iconOnly
                className="shrink-0"
                onClick={() => setMobilePromptDetailOpen(false)}
                aria-label="返回列表"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-stone-900 truncate">{selectedPrompt.name}</span>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleMeta.cls}`}>
                  {roleMeta.label}
                </span>
                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-line text-brand-ink">
                  v{selectedPrompt.version}
                </span>
              </div>
              <div className="text-[11px] text-stone-400 mt-0.5">
                最近更新：{formatShortTime(selectedPrompt.updatedAt)}
                {isPromptDirty && <span className="ml-2 text-brand font-semibold">· 有未保存修改</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={togglingPromptId === selectedPrompt.id}
              onClick={() => void handleTogglePromptEnabled(selectedPrompt)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition ${
                selectedPrompt.enabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-stone-100 text-stone-500 border-stone-200 hover:bg-stone-200'
              }`}
            >
              {selectedPrompt.enabled ? '已启用' : '已停用'}
            </button>
            <Button
              size="xs"
              icon={Copy}
              onClick={() => handleClonePrompt(selectedPrompt)}
              title="基于当前模板复制新建"
            >
              <span>复制模板</span>
            </Button>
            <Button size="xs" onClick={() => void handleCopyPromptContent(selectedPrompt)}>
              {copiedPromptId === selectedPrompt.id ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedPromptId === selectedPrompt.id ? '已复制' : '复制正文'}</span>
            </Button>
            <Button
              variant="danger"
              icon={Trash2}
              iconOnly
              onClick={() => void handleDeletePrompt(selectedPrompt)}
              title="删除提示词模板"
            />
          </div>
        </div>

        {/* Editor Body */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">模板名称 *</label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-xl border border-line bg-canvas/40 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              />
            </div>

            <div className="sm:col-span-4 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">适用角色</label>
              <select
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              >
                {PROMPT_ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label} ({r.id})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">模板标识（Code）</label>
              <input
                type="text"
                value={editCode}
                onChange={(e) => setEditCode(e.target.value)}
                placeholder="e.g. prd_cpo_9state"
                className="w-full rounded-xl border border-line bg-canvas/40 focus:bg-white px-3 py-2 text-xs font-mono text-stone-800 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">用途与触发说明</label>
            <input
              type="text"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="简述该提示词的适用场景、输入上下文与期望产出..."
              className="w-full rounded-xl border border-line bg-canvas/40 focus:bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-semibold text-stone-700">
                提示词正文（Markdown / System Prompt）*
              </label>
              <span className="text-[10px] text-stone-400 font-mono">
                {editContent.length} 字符 · 保存自动升至 v{selectedPrompt.version + 1}
              </span>
            </div>
            <textarea
              rows={15}
              required
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              placeholder="编写结构化提示词指令..."
              className="w-full rounded-xl border border-line bg-canvas/30 focus:bg-white p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-brand focus:outline-none"
            />
          </div>

          {/* Footer Save Bar */}
          <div className="pt-3 border-t border-line/80 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-stone-500">
              {selectedPrompt.enabled
                ? '此提示词已启用，协作工单复制接力指令与 MCP 拉取时会自动注入。'
                : '此提示词已停用，不会自动注入到协作工单指令中。'}
            </div>
            <div className="flex items-center gap-2">
              <Button
                icon={RotateCcw}
                disabled={!isPromptDirty || savingPrompt}
                onClick={() => {
                  setEditName(selectedPrompt.name);
                  setEditRole(resolvePromptRole(selectedPrompt.role).id);
                  setEditCode(selectedPrompt.code);
                  setEditDesc(selectedPrompt.description);
                  setEditContent(selectedPrompt.content);
                }}
              >
                <span>还原</span>
              </Button>
              <Button
                variant="primary"
                icon={Save}
                loading={savingPrompt}
                type="submit"
                disabled={!isPromptDirty || savingPrompt}
              >
                <span>保存并升至 v{selectedPrompt.version + 1}</span>
              </Button>
            </div>
          </div>
        </div>
      </form>
    );
  };

  const navGroups: Array<SectionNavGroup<'rules' | 'catalog' | 'prompts' | 'templates' | 'lessons' | 'governance' | 'sandbox'>> = [
    {
      label: 'AI 能力资产',
      items: [
        {
          id: 'rules',
          label: '中枢执行规则',
          icon: FileCode2,
          badge: (
            <span className="rounded-full bg-stone-100 px-1.5 py-px text-[10.5px] font-semibold text-stone-600 tabular-nums">
              {rulesPool.length}
            </span>
          ),
        },
        {
          id: 'catalog',
          label: 'Skills 生态与导入',
          icon: Sparkles,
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
        { id: 'governance', label: 'AI 治理守卫与方言', icon: ShieldCheck },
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
        description={`执行规则（${enabledCount}/${rules.length} 生效）、提示词模板（${enabledPromptsCount}/${prompts.length} 生效）、AI 治理守卫、PRD 质检沙盒与行业原型沉淀。`}
        actions={<>
          {activeView === 'prompts' ? (
            <Button onClick={handleOpenCreatePrompt}>
              <Plus className="w-4 h-4 text-brand" />
              <span>新建提示词</span>
            </Button>
          ) : (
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
      {activeView === 'catalog' && (
        <SkillsCatalogPanel onInstalled={() => void loadRules()} onNotify={onNotify} />
      )}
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
                  仅看启用中 (默认) ({enabledCount})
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
              {archivedRulesCount > 0 && (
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
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                  selectedCategory === 'all'
                    ? 'bg-brand-soft text-brand-ink border-brand-border'
                    : 'bg-white text-stone-600 border-line hover:bg-canvas'
                }`}
              >
                全部 ({rulesPool.length})
              </button>
              {categories.map((cat) => {
                const count = rulesPool.filter((r) => r.category === cat).length;
                const badge = categoryBadge(cat);
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                      active
                        ? 'bg-brand-soft text-brand-ink border-brand-border'
                        : 'bg-white text-stone-600 border-line hover:bg-canvas'
                    }`}
                  >
                    {badge.label} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rules List */}
          {loadingRules ? (
            <div className="rounded-2xl border border-line bg-white p-12 text-center text-xs text-stone-400">
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
              正在加载中枢执行规则...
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
                const previewText =
                  rule.content.length > 160 && !expanded
                    ? `${rule.content.slice(0, 160)}...`
                    : rule.content;

                return (
                  <div
                    key={rule.id}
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
                          <span className="text-xs font-bold text-stone-900">{rule.title}</span>
                          {rule.scope === 'project' && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-500">
                              项目级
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
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                        <button
                          type="button"
                          disabled={togglingId === rule.id}
                          onClick={() => void handleToggleEnabled(rule)}
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition ${
                            rule.enabled
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-stone-100 text-stone-500 border-stone-200 hover:bg-stone-200'
                          }`}
                        >
                          {rule.enabled ? '已启用' : '已停用'}
                        </button>
                        <Button
                          size="xs"
                          icon={History}
                          onClick={() => void openRuleVersions(rule)}
                          title="查看规则版本历史与回滚"
                        >
                          <span className="hidden sm:inline">版本历史</span>
                        </Button>
                        <Button icon={Edit3} iconOnly onClick={() => openEditRule(rule)} title="编辑规则" />
                        <Button aria-label={expanded ? '收起正文' : '展开全文'} onClick={() => toggleExpand(rule.id)} title={expanded ? '收起正文' : '展开全文'}>
                          <ChevronDown data-open={expanded} className="ui-chevron ui-chevron-down w-3.5 h-3.5" />
                        </Button>
                        <Button
                          variant="danger"
                          icon={Trash2}
                          iconOnly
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

      {/* View 2: Prompt Templates Library (Master-Detail on Desktop / Drill-Down on Mobile) */}
      {activeView === 'prompts' && (
        <div className="space-y-4">
          {/* Search + Role Filter Chips */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={promptSearch}
                  onChange={(e) => setPromptSearch(e.target.value)}
                  placeholder="搜索提示词名称、角色、编码或正文..."
                  className="w-full rounded-xl border border-line bg-white pl-9 pr-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="提示词启用状态筛选"
                  className="inline-flex shrink-0 items-center rounded-full border border-line bg-canvas p-0.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setShowArchivedPrompts(false)}
                    className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                      !showArchivedPrompts
                        ? 'bg-stone-900 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    仅看启用中 (默认) ({enabledPromptsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowArchivedPrompts(true)}
                    className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                      showArchivedPrompts
                        ? 'bg-stone-900 text-white shadow-2xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    全部 ({prompts.length})
                  </button>
                </div>
                {archivedPromptsCount > 0 && (
                  <Button
                    variant="danger"
                    icon={Trash2}
                    loading={purgingPrompts}
                    className="shrink-0"
                    disabled={purgingPrompts}
                    onClick={() => void handlePurgeDisabledPrompts()}
                    title="一键永久删除所有已停用的旧提示词模板"
                  >
                    <span>清理已停用旧项 ({archivedPromptsCount})</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedRole('all')}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                  selectedRole === 'all'
                    ? 'bg-brand-soft text-brand-ink border-brand-border'
                    : 'bg-white text-stone-600 border-line hover:bg-canvas'
                }`}
              >
                全部 ({promptsPool.length})
              </button>
              {PROMPT_ROLES.map((role) => {
                const count = promptsPool.filter((p) => resolvePromptRole(p.role).id === role.id).length;
                const active = selectedRole === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRole(role.id)}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition ${
                      active
                        ? 'bg-brand-soft text-brand-ink border-brand-border'
                        : 'bg-white text-stone-600 border-line hover:bg-canvas'
                    }`}
                  >
                    {role.label} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          {/* Master-Detail / Drill-Down (Mobile) */}
          {isMobile ? (
            mobilePromptDetailOpen ? renderPromptDetailEditor() : renderPromptMasterList()
          ) : (
            <div className="grid grid-cols-12 gap-4 items-start">
              <div className="col-span-4">{renderPromptMasterList()}</div>
              <div className="col-span-8">{renderPromptDetailEditor()}</div>
            </div>
          )}
        </div>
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

      {/* Create Rule Modal */}
      {addOpen && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-stone-900/40" onClick={() => setAddOpen(false)} />
          <div className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900">新增中枢执行规则</h3>
              <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={() => setAddOpen(false)} />
            </div>
            <form onSubmit={handleCreateRule} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">规则标题 *</label>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="例如：移动端表单必须包含防重复提交与弱网兜底"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">分类</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as 'rule' | 'skill' | 'template')}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    <option value="rule">执行规则 (rule)</option>
                    <option value="skill">产品技能 (skill)</option>
                    <option value="template">标准模板 (template)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">规则正文（支持 Markdown）*</label>
                <textarea
                  rows={8}
                  required
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="详细描述规则适用场景、执行要求与反例..."
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setAddOpen(false)}>
                  取消
                </Button>
                <Button variant="primary" loading={creating} type="submit" disabled={creating}>
                  <span>保存规则</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Rule Modal */}
      {editingRule && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-stone-900/40" onClick={() => setEditingRule(null)} />
          <div className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900">编辑中枢执行规则</h3>
              <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={() => setEditingRule(null)} />
            </div>
            <form onSubmit={handleUpdateRule} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">规则标题 *</label>
                  <input
                    type="text"
                    required
                    value={editRuleTitle}
                    onChange={(e) => setEditRuleTitle(e.target.value)}
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">分类</label>
                  <select
                    value={editRuleCategory}
                    onChange={(e) => setEditRuleCategory(e.target.value as 'rule' | 'skill' | 'template')}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    <option value="rule">执行规则 (rule)</option>
                    <option value="skill">产品技能 (skill)</option>
                    <option value="template">标准模板 (template)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">规则正文（支持 Markdown）*</label>
                <textarea
                  rows={8}
                  required
                  value={editRuleContent}
                  onChange={(e) => setEditRuleContent(e.target.value)}
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setEditingRule(null)}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  icon={Save}
                  loading={savingRule}
                  type="submit"
                  disabled={savingRule}
                >
                  <span>保存修改</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rule Version History Modal */}
      {historyRule && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-stone-900/40"
            onClick={() => setHistoryRule(null)}
          />
          <div className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-4 h-4 text-brand shrink-0" />
                <h3 className="text-sm font-bold text-stone-900 truncate">
                  规则版本历史 · {historyRule.title}
                </h3>
              </div>
              <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={() => setHistoryRule(null)} />
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {loadingVersions ? (
                <div className="py-10 text-center text-xs text-stone-400">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
                  正在加载版本历史...
                </div>
              ) : ruleVersions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line py-10 text-center space-y-1.5">
                  <History className="w-7 h-7 text-stone-300 mx-auto" />
                  <div className="text-xs font-semibold text-stone-600">暂无历史版本快照</div>
                  <p className="text-[11px] text-stone-400">
                    每次编辑保存该规则时，系统都会自动留存一份不可变历史版本供随时回滚。
                  </p>
                </div>
              ) : (
                ruleVersions.map((ver, idx) => (
                  <div
                    key={ver.id || ver.version}
                    className="rounded-xl border border-line bg-canvas/40 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-white border border-line text-brand-ink">
                          v{ver.version}
                        </span>
                        {idx === 0 && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                            最新快照
                          </span>
                        )}
                        <span className="text-xs font-semibold text-stone-900">{ver.title}</span>
                      </div>
                      <Button
                        variant="soft"
                        size="xs"
                        icon={RotateCcw}
                        loading={rollingBackVersion === ver.version}
                        disabled={rollingBackVersion !== null}
                        onClick={() => void handleRollbackRuleVersion(ver.version)}
                      >
                        <span>回滚到此版本</span>
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
                      <span>操作人：{ver.changedBy || 'pm'}</span>
                      <span>时间：{formatShortTime(ver.createdAt)}</span>
                      {ver.reason && <span>说明：{ver.reason}</span>}
                    </div>
                    <pre className="rounded-lg border border-line/80 bg-white p-3 text-[11px] font-mono text-stone-700 whitespace-pre-wrap break-words max-h-40 overflow-y-auto leading-relaxed">
                      {ver.content}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Prompt Modal */}
      {createPromptOpen && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-stone-900/40"
            onClick={() => setCreatePromptOpen(false)}
          />
          <div className="relative w-full max-w-xl rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
                <MessageSquareText className="w-4 h-4 text-brand" />
                <span>新建提示词模板</span>
              </h3>
              <Button
                variant="ghost"
                size="xs"
                icon={X}
                iconOnly
                aria-label="关闭"
                onClick={() => setCreatePromptOpen(false)}
              />
            </div>
            <form onSubmit={handleCreatePrompt} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">模板名称 *</label>
                  <input
                    type="text"
                    required
                    value={newPromptName}
                    onChange={(e) => setNewPromptName(e.target.value)}
                    placeholder="例如：移动端高频页面原型生成标准提示词"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">适用角色</label>
                  <select
                    value={newPromptRole}
                    onChange={(e) => setNewPromptRole(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    {PROMPT_ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">模板标识 Code（可选）</label>
                  <input
                    type="text"
                    value={newPromptCode}
                    onChange={(e) => setNewPromptCode(e.target.value)}
                    placeholder="例如：mobile_proto_v1"
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">用途说明（可选）</label>
                  <input
                    type="text"
                    value={newPromptDesc}
                    onChange={(e) => setNewPromptDesc(e.target.value)}
                    placeholder="简述该提示词的适用场景..."
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">提示词正文 *</label>
                <textarea
                  rows={10}
                  required
                  value={newPromptContent}
                  onChange={(e) => setNewPromptContent(e.target.value)}
                  placeholder="编写角色设定、输出规范、约束清单与验收标准..."
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono leading-relaxed focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setCreatePromptOpen(false)}>
                  取消
                </Button>
                <Button variant="primary" loading={creatingPrompt} type="submit" disabled={creatingPrompt}>
                  <span>创建模板</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
