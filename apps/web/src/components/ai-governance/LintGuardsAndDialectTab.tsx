import { confirmMessage } from '../ui/feedback';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { AskFirstPolicyConfig, CustomLintGuardItem, ProjectSummary } from '@persim/shared';
import { api, type KnowledgeRuleItem } from '../../lib/api';
import { governanceApi, type DialectRulebookItem } from './governanceApi';
import { LintGuardBuilder, type LintGuardDraft } from './LintGuardBuilder';
import { Button } from '../ui/Button';

export function LintGuardsAndDialectTab({
  rules,
  onRulesChanged,
  onNotify,
}: {
  rules: KnowledgeRuleItem[];
  onRulesChanged?: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [guards, setGuards] = useState<CustomLintGuardItem[]>([]);
  const [loading, setLoading] = useState(true);

  // New Guard Form
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);

  // Policy & Dialect Rulebooks
  const [policy, setPolicy] = useState<AskFirstPolicyConfig | null>(null);
  const [mustAskText, setMustAskText] = useState('');
  const [autoProceedText, setAutoProceedText] = useState('');
  const [reportingText, setReportingText] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [rulebooks, setRulebooks] = useState<DialectRulebookItem[]>([]);
  const [activeDialect, setActiveDialect] = useState<'claude' | 'codex' | 'gemini'>('claude');
  const [copiedDialect, setCopiedDialect] = useState(false);

  const generation = useRef(0);
  const loadProjectPolicyAndBooks = useCallback(
    async (pid: string) => {
      const request = ++generation.current;
      setPolicy(null);
      setRulebooks([]);
      setGuards([]);
      setShowCreate(false);
      setMustAskText('');
      setAutoProceedText('');
      setReportingText('');
      if (!pid) return;
      try {
        const [polRes, rbRes, guardRes] = await Promise.all([
          governanceApi.getProjectPolicy(pid),
          governanceApi.getDialectRulebooks(pid),
          governanceApi.listLintGuards(pid),
        ]);
        if (request !== generation.current) return;
        setGuards(guardRes.guards);
        setPolicy(polRes.policy);
        setMustAskText(polRes.policy.mustAskItems.join('\n'));
        setAutoProceedText(polRes.policy.autoProceedItems.join('\n'));
        setReportingText(polRes.policy.reportingRules.join('\n'));
        setRulebooks(rbRes.rulebooks);
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : '加载项目先问清单与方言失败', 'error');
      }
    },
    [onNotify]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api.listProjects().catch(() => [] as ProjectSummary[]),
      governanceApi.listLintGuards(),
    ])
      .then(async ([projList, guardRes]) => {
        if (cancelled) return;
        setProjects(projList);
        setGuards(guardRes.guards);
        const firstPid = projList[0]?.id || '';
        if (firstPid) {
          setSelectedProjectId(firstPid);
          await loadProjectPolicyAndBooks(firstPid);
        }
      })
      .catch(err => {
        if (!cancelled) {
          onNotify?.(err instanceof Error ? err.message : '加载机械守卫与方言配置失败', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadProjectPolicyAndBooks, onNotify]);

  const handleCreateGuard = async (draft: LintGuardDraft) => {
    const request = generation.current;
    setCreating(true);
    try {
      const res = await governanceApi.createLintGuard({
        ...draft,
        projectId: draft.scope === 'project' ? selectedProjectId || null : null,
        scanBaselineNow: true,
      });
      if (request !== generation.current) return;
      setGuards(prev => [res.guard, ...prev]);
      setShowCreate(false);
      onRulesChanged?.();
      if (selectedProjectId) {
        const rb = await governanceApi.getDialectRulebooks(selectedProjectId);
        if (request !== generation.current) return;
        setRulebooks(rb.rulebooks);
      }
      onNotify?.(
        res.baseline?.exemptCount
          ? `检查已启用。现有 ${res.baseline.exemptCount} 份草稿记为存量欠账（改到时再清），新内容立即生效`
          : '检查已启用，新保存的内容会自动检查',
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '创建检查失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRescanBaseline = async (guardId: string) => {
    try {
      const res = await governanceApi.scanGuardBaseline(guardId);
      setGuards(prev => prev.map(g => (g.id === guardId ? res.guard : g)));
      onNotify?.(
        `已重扫存量基线：共检测 ${res.scannedCount} 份草稿，当前剩余历史问题 ${res.exemptCount} 处`,
        'success'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '扫描失败', 'error');
    }
  };

  const handleToggleGuard = async (guard: CustomLintGuardItem) => {
    try {
      const res = await governanceApi.patchLintGuard(guard.id, { enabled: !guard.enabled });
      setGuards(prev => prev.map(g => (g.id === guard.id ? res.guard : g)));
      onRulesChanged?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  };

  const handleDeleteGuard = async (guardId: string) => {
    if (!(await confirmMessage('删除这条检查规则？后续检查将不再使用该规则。', { confirmLabel: '删除规则', danger: true }))) return;
    try {
      await governanceApi.deleteLintGuard(guardId);
      setGuards(prev => prev.filter(g => g.id !== guardId));
      onRulesChanged?.();
      onNotify?.('已移除该机械守卫', 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  };

  const handleSavePolicy = async () => {
    if (!selectedProjectId || !policy || savingPolicy) return;
    const request = generation.current;
    setSavingPolicy(true);
    try {
      const res = await governanceApi.saveProjectPolicy(selectedProjectId, {
        mustAskItems: mustAskText.split('\n').map(s => s.trim()).filter(Boolean),
        autoProceedItems: autoProceedText.split('\n').map(s => s.trim()).filter(Boolean),
        reportingRules: reportingText.split('\n').map(s => s.trim()).filter(Boolean),
      });
      if (request !== generation.current) return;
      setPolicy(res.policy);
      const rb = await governanceApi.getDialectRulebooks(selectedProjectId);
      if (request !== generation.current) return;
      setRulebooks(rb.rulebooks);
      onNotify?.('项目《先问清单与汇报护栏》已保存，所有 MCP 接力指令实时生效', 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const activeRulebook = rulebooks.find(r => r.dialect === activeDialect) ?? rulebooks[0];

  const handleDownloadRulebook = (rb: DialectRulebookItem) => {
    const blob = new Blob([rb.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = rb.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !policy && guards.length === 0) {
    return (
      <div className="py-16 text-center text-xs text-stone-400 flex flex-col items-center gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-brand" />
        <span>加载多模型治理与机械体检配置...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Section 1: Custom Mechanical Lint Guards + Debt Ratchet */}
      <section className="rounded-2xl border border-line bg-white p-5 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-brand" />
              <h3 className="text-sm font-bold text-stone-900">
                自动检查：踩过一次的坑，以后自动拦
              </h3>
            </div>
            <p className="text-xs text-stone-500 mt-0.5">
              每次保存原型或 PRD 时自动检查。从常见问题里选一条，或者贴一段不想再看到的文字就能生成，不需要写正则；已有页面先记为欠账，不会被挡住。
            </p>
          </div>
          <Button variant="primary" icon={Plus} onClick={() => setShowCreate(v => !v)}>
            <span>新增检查</span>
          </Button>
        </div>

        {showCreate && (
          <LintGuardBuilder
            projectId={selectedProjectId}
            projectName={projects.find(p => p.id === selectedProjectId)?.name}
            rules={rules}
            saving={creating}
            onCancel={() => setShowCreate(false)}
            onSubmit={draft => void handleCreateGuard(draft)}
          />
        )}

        {guards.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-200 bg-canvas/50 py-8 text-center text-xs text-stone-500">
            当前已内置「禁双层手机壳 / 禁 AI 占位符 / 说明书废话嗅探」等基础体检；点击右上角可随时把新踩的坑变成机械守卫。
          </div>
        ) : (
          <div className="space-y-2">
            {guards.map(g => (
              <div
                key={g.id}
                className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                  g.enabled ? 'border-line bg-white' : 'border-stone-200 bg-stone-50 opacity-65'
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="rounded bg-stone-900 text-white px-1.5 py-0.5 font-mono text-[10px] font-bold">
                      {g.code}
                    </span>
                    <span className="text-xs font-bold text-stone-900">{g.title}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        g.severity === 'error'
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {g.severity === 'error' ? '阻止提交' : '警告'}
                    </span>
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] text-stone-600">
                      已豁免的历史问题：{g.baselineExemptEntityIds.length} 处（只减不增）
                    </span>
                    {g.linkedRuleId && (
                      <span className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold">
                        🛡️ 已自动瘦身对应文字规则
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-stone-500 font-mono truncate">
                    {g.fixHint}
                    <details><summary>高级：检查表达式</summary><code>/{g.pattern}/im</code></details>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="xs"
                    icon={RefreshCw}
                    onClick={() => void handleRescanBaseline(g.id)}
                    title="重新扫描存量草稿更新豁免基线"
                  >
                    <span>重新检查历史问题</span>
                  </Button>
                  <Button size="xs" onClick={() => void handleToggleGuard(g)}>
                    {g.enabled ? '停用' : '启用'}
                  </Button>
                  <button aria-label={`删除规则「${g.title}」`} title={`删除规则「${g.title}」`}
                    type="button"
                    onClick={() => void handleDeleteGuard(g.id)}
                    className="p-1.5 text-stone-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Project Ask-First Guardrails & CLAUDE.md / CODEX.md / GEMINI.md Dialect Compiler */}
      <section className="rounded-2xl border border-line bg-white p-5 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-brand" />
              <h3 className="text-sm font-bold text-stone-900">
                负责人《先问清单》护栏 & 三模型方言规则导出（CLAUDE / CODEX / GEMINI）
              </h3>
            </div>
            <p className="text-xs text-stone-500 mt-0.5">
              统一维护项目自主边界与人话汇报纪律，一键编译出适配三个模型不同性格的本地规则文件
            </p>
          </div>

          {projects.length > 0 && (
            <select
              value={selectedProjectId}
              onChange={e => {
                const nextPid = e.target.value;
                setSelectedProjectId(nextPid);
                void loadProjectPolicyAndBooks(nextPid);
              }}
              className="rounded-xl border border-line bg-canvas px-3 py-1.5 text-xs font-semibold text-stone-800"
            >
              {projects.map(p => (
                <option key={p.id} value={p.id}>
                  项目：{p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-bold text-rose-800 mb-1">
              🛑 必须先请示你的事项（每行一条）
            </label>
            <textarea
              disabled={!policy}
              rows={5}
              value={mustAskText}
              onChange={e => setMustAskText(e.target.value)}
              className="w-full rounded-xl border border-stone-200 p-2.5 text-xs leading-relaxed text-stone-800"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-emerald-800 mb-1">
              ⚡ 直接做完禁问“要不要继续”（每行一条）
            </label>
            <textarea
              disabled={!policy}
              rows={5}
              value={autoProceedText}
              onChange={e => setAutoProceedText(e.target.value)}
              className="w-full rounded-xl border border-stone-200 p-2.5 text-xs leading-relaxed text-stone-800"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-indigo-900 mb-1">
              💬 汇报与沟通纪律（每行一条）
            </label>
            <textarea
              disabled={!policy}
              rows={5}
              value={reportingText}
              onChange={e => setReportingText(e.target.value)}
              className="w-full rounded-xl border border-stone-200 p-2.5 text-xs leading-relaxed text-stone-800"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            variant="primary"
            icon={Save}
            loading={savingPolicy}
            disabled={savingPolicy || !policy}
            onClick={() => void handleSavePolicy()}
          >
            <span>保存《先问清单》护栏</span>
          </Button>
        </div>

        {activeRulebook && (
          <div className="pt-3 border-t border-stone-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl border border-stone-200 bg-canvas p-0.5 text-xs">
                {rulebooks.map(rb => (
                  <button
                    key={rb.dialect}
                    type="button"
                    onClick={() => setActiveDialect(rb.dialect)}
                    className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                      activeDialect === rb.dialect
                        ? 'bg-brand-ink text-white'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {rb.filename}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-stone-500">
                  精炼规则 {activeRulebook.activeRuleCount} 条 · 已由机械守卫瘦身折叠{' '}
                  <strong className="text-emerald-700">{activeRulebook.guardSlimmedCount}</strong> 条
                </span>
                <Button
                  onClick={async () => {
                    await navigator.clipboard.writeText(activeRulebook.content);
                    setCopiedDialect(true);
                    onNotify?.(`已复制 ${activeRulebook.filename}`, 'success');
                    window.setTimeout(() => setCopiedDialect(false), 1600);
                  }}
                >
                  {copiedDialect ? <Check className="ui-check w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>复制 {activeRulebook.filename}</span>
                </Button>
                <Button
                  variant="primary"
                  icon={Download}
                  onClick={() => handleDownloadRulebook(activeRulebook)}
                >
                  <span>下载文件</span>
                </Button>
              </div>
            </div>

            <pre className="max-h-64 overflow-y-auto rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 font-mono text-[11px] leading-relaxed text-stone-800 whitespace-pre-wrap">
              {activeRulebook.content}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
