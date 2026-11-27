import { buildPatternFromExample } from '@persim/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  Lightbulb,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { governanceApi } from './ai-governance/governanceApi';
import {
  api,
  type WorkOrderLessonItem,
  type WorkOrderLessonStatus,
} from '../lib/api';
import { Button } from './ui/Button';

interface LessonsLearningTabProps {
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onRuleAdopted?: () => void;
}

const LESSON_CATEGORIES: Array<{ id: string; label: string; cls: string }> = [
  { id: 'workflow', label: '协作流程', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  { id: 'prd', label: 'PRD 规范', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  { id: 'prototype', label: '原型设计', cls: 'bg-orange-50 text-orange-800 border-orange-200' },
  { id: 'review', label: '评审验收', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  { id: 'dev', label: '研发交付', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { id: 'general', label: '通用经验', cls: 'bg-stone-100 text-stone-700 border-stone-200' },
];

const STATUS_TABS: Array<{ id: WorkOrderLessonStatus | 'all'; label: string }> = [
  { id: 'candidate', label: '待采纳' },
  { id: 'adopted', label: '已采纳' },
  { id: 'dismissed', label: '已忽略' },
  { id: 'all', label: '全部' },
];

function getCategoryMeta(category: string) {
  return (
    LESSON_CATEGORIES.find((c) => c.id === category) ?? {
      id: category || 'general',
      label: category || '通用经验',
      cls: 'bg-stone-100 text-stone-700 border-stone-200',
    }
  );
}

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function LessonsLearningTab({ onNotify, onRuleAdopted }: LessonsLearningTabProps) {
  const [lessons, setLessons] = useState<WorkOrderLessonItem[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<WorkOrderLessonStatus | 'all'>('candidate');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create lesson form state
  const [formOpen, setFormOpen] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [category, setCategory] = useState('workflow');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Promote candidate lesson directly to Mechanical Lint Guard
  const [promotingLesson, setPromotingLesson] = useState<WorkOrderLessonItem | null>(null);
  const [guardExample, setGuardExample] = useState('');
  const [guardRegex, setGuardRegex] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const guardPattern = advanced ? guardRegex.trim() : buildPatternFromExample(guardExample, { looseDigits: false, loosePunctuation: false, looseWhitespace: false });
  const [guardFixHint, setGuardFixHint] = useState('');
  const [guardTargetType, setGuardTargetType] = useState<'page_html' | 'requirement_prd'>('page_html');
  const [savingGuard, setSavingGuard] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [lessonList, projectList] = await Promise.all([
        api.listLessons(),
        api.listProjects().catch(() => [] as ProjectSummary[]),
      ]);
      setLessons(lessonList);
      setProjects(projectList);
      setProjectId((prev) => prev || projectList[0]?.id || '');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '加载复盘经验列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const projectNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of projects) m.set(p.id, p.name);
    return m;
  }, [projects]);

  const counts = useMemo(() => {
    let candidate = 0;
    let adopted = 0;
    let dismissed = 0;
    for (const item of lessons) {
      if (item.status === 'adopted') adopted += 1;
      else if (item.status === 'dismissed') dismissed += 1;
      else candidate += 1;
    }
    return { candidate, adopted, dismissed, all: lessons.length };
  }, [lessons]);

  const visibleLessons = useMemo(() => {
    if (statusFilter === 'all') return lessons;
    return lessons.filter((item) => item.status === statusFilter);
  }, [lessons, statusFilter]);

  const handleCreateLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim()) {
      onNotify?.('请填写复盘经验标题与详细摘要', 'error');
      return;
    }
    if (!projectId) {
      onNotify?.('请先选择一个关联项目', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const created = await api.createLesson({
        projectId,
        category,
        title: title.trim(),
        summary: summary.trim(),
      });
      setLessons((prev) => [created, ...prev]);
      setTitle('');
      setSummary('');
      setCategory('workflow');
      setFormOpen(false);
      setStatusFilter('candidate');
      onNotify?.(`已记录新复盘经验「${created.title}」`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '记录复盘经验失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdopt = async (lesson: WorkOrderLessonItem) => {
    if (busyId) return;
    setBusyId(lesson.id);
    try {
      const { lesson: updated } = await api.adoptLesson(lesson.id);
      setLessons((prev) =>
        prev.map((item) =>
          item.id === lesson.id
            ? { ...item, ...updated, status: 'adopted' }
            : item
        )
      );
      onRuleAdopted?.();
      onNotify?.(`已采纳「${lesson.title}」并沉淀为全局执行规则`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '采纳为全局规则失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (lesson: WorkOrderLessonItem) => {
    if (busyId) return;
    setBusyId(lesson.id);
    try {
      const updated = await api.dismissLesson(lesson.id);
      setLessons((prev) =>
        prev.map((item) =>
          item.id === lesson.id
            ? { ...item, ...updated, status: 'dismissed' }
            : item
        )
      );
      onNotify?.(`已忽略复盘经验「${lesson.title}」`, 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '忽略失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="rounded-2xl border border-line bg-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
            <Lightbulb className="w-4 h-4 text-brand" />
            <span>经验学习 · 工单复盘与全局规则采纳闭环</span>
          </div>
          <p className="text-xs text-stone-500 leading-relaxed">
            将工单返工、客户评审中沉淀的经验一键采纳为全局执行规则，并随时下载最新团队专属{' '}
            <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-brand-ink">
              SKILL.md
            </code>{' '}
            供 Claude / Cursor / Codex 加载。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="/api/skills/shishi-workbench/SKILL.md"
            download="SKILL.md"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-canvas hover:bg-brand-soft hover:border-brand-border text-stone-800 hover:text-brand-ink px-3.5 py-2 text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5 text-brand" />
            <span>下载专属 SKILL.md</span>
          </a>
          <Button variant="primary" onClick={() => setFormOpen((prev) => !prev)}>
            {formOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{formOpen ? '收起表单' : '记录新复盘经验'}</span>
          </Button>
        </div>
      </div>

      {/* Inline Create Lesson Form */}
      {formOpen && (
        <form
          onSubmit={handleCreateLesson}
          className="rounded-2xl border border-brand-border bg-[#FFFDFB] p-4 sm:p-5 space-y-3.5 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-brand" />
              <span>记录新复盘经验</span>
            </h3>
            <Button
              variant="ghost"
              size="xs"
              icon={X}
              iconOnly
              onClick={() => setFormOpen(false)}
              aria-label="关闭表单"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-4 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">关联项目 *</label>
              <select
                required
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              >
                {projects.length === 0 ? (
                  <option value="">暂无可用项目</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="sm:col-span-3 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">经验分类</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
              >
                {LESSON_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-5 space-y-1">
              <label className="block text-xs font-semibold text-stone-700">经验标题 *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：移动端审批列表必须保留筛选态与空态引导"
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-stone-700">
              复盘摘要与避坑建议 *
            </label>
            <textarea
              rows={3}
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="简述触发返工的根因、下次执行时应遵循的具体规范与检查项..."
              className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs leading-relaxed text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button onClick={() => setFormOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submitting}
              type="submit"
              disabled={submitting || !projectId || !title.trim() || !summary.trim()}
            >
              <span>保存复盘经验</span>
            </Button>
          </div>
        </form>
      )}

      {/* Status Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {STATUS_TABS.map((tab) => {
          const active = statusFilter === tab.id;
          const count = counts[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold border transition ${
                active
                  ? 'bg-brand-soft text-brand-ink border-brand-border'
                  : 'bg-white text-stone-600 border-line hover:bg-canvas'
              }`}
            >
              {tab.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Lessons List */}
      {loading ? (
        <div className="rounded-2xl border border-line bg-white p-12 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载复盘经验列表...
        </div>
      ) : visibleLessons.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-12 text-center space-y-2">
          <Lightbulb className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">
            {statusFilter === 'candidate'
              ? '暂无待采纳的复盘经验'
              : statusFilter === 'adopted'
                ? '暂无已采纳的复盘经验'
                : statusFilter === 'dismissed'
                  ? '暂无已忽略的复盘经验'
                  : '暂无复盘经验记录'}
          </div>
          <p className="text-[11px] text-stone-400">
            点击右上角「记录新复盘经验」，将项目返工与评审洞察沉淀为全局可执行规则。
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleLessons.map((lesson) => {
            const catMeta = getCategoryMeta(lesson.category);
            const projName =
              lesson.projectName || projectNameMap.get(lesson.projectId) || lesson.projectId;
            const isBusy = busyId === lesson.id;

            return (
              <div
                key={lesson.id}
                className={`rounded-2xl border bg-white p-4 transition ${
                  lesson.status === 'dismissed'
                    ? 'border-line/70 opacity-75'
                    : 'border-line'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {lesson.status === 'adopted' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3 h-3" />
                          已采纳
                        </span>
                      ) : lesson.status === 'dismissed' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 border border-stone-200 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
                          <XCircle className="w-3 h-3" />
                          已忽略
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                          待采纳
                        </span>
                      )}

                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${catMeta.cls}`}
                      >
                        {catMeta.label}
                      </span>

                      {projName && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-canvas border border-line text-stone-600">
                          {projName}
                        </span>
                      )}

                      <span className="text-xs font-bold text-stone-900">{lesson.title}</span>
                    </div>

                    <p className="text-xs text-stone-600 leading-relaxed whitespace-pre-wrap break-words">
                      {lesson.summary}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-400 pt-0.5">
                      <span>记录人：{lesson.createdBy || '未记录'}</span>
                      <span>时间：{formatShortTime(lesson.createdAt)}</span>
                      {lesson.adoptedRuleId && (
                        <span className="text-emerald-700 font-medium">
                          已生成全局规则 ({lesson.adoptedRuleId})
                        </span>
                      )}
                    </div>
                  </div>

                  {lesson.status === 'candidate' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-start">
                      <Button
                        variant="primary"
                        disabled={isBusy}
                        onClick={() => {
                          setPromotingLesson(lesson);
                          setGuardFixHint(lesson.summary);
                          setGuardExample('');
                          setGuardRegex('');
                          setAdvanced(false);
                          setGuardTargetType(lesson.category === 'prd' ? 'requirement_prd' : 'page_html');
                        }}
                        title="推荐：能用正则判断的坑直接转成代码硬拦，不增加文字规则负担"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span>转为自动拦截规则</span>
                      </Button>
                      <Button
                        variant="soft"
                        icon={CheckCircle2}
                        loading={isBusy}
                        disabled={isBusy}
                        onClick={() => void handleAdopt(lesson)}
                      >
                        <span>存为文字规则</span>
                      </Button>
                      <Button disabled={isBusy} onClick={() => void handleDismiss(lesson)}>
                        <span>忽略</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {promotingLesson && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-stone-900/45"
            onClick={() => setPromotingLesson(null)}
          />
          <div className="relative w-full max-w-lg rounded-2xl border border-line bg-white p-5 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-stone-900">
                🛡️ 将复盘经验转成机械体检硬拦（错一次拦一类）
              </span>
              <button aria-label="关闭" title="关闭"
                type="button"
                onClick={() => setPromotingLesson(null)}
                className="p-1 text-stone-400 hover:text-stone-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-stone-600 bg-canvas rounded-xl p-2.5">
              经验标题：<strong>{promotingLesson.title}</strong>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">检查目标</label>
              <select
                value={guardTargetType}
                onChange={e => setGuardTargetType(e.target.value as 'page_html' | 'requirement_prd')}
                className="w-full rounded-xl border border-stone-200 px-3 py-1.5 text-xs"
              >
                <option value="page_html">原型页面 HTML（命中以下正则即拦截）</option>
                <option value="requirement_prd">需求 PRD Markdown（命中以下正则即拦截）</option>
              </select>
            </div>
            <div>
              <label className="mb-2 flex gap-2 text-xs"><input type="checkbox" checked={advanced} onChange={e => setAdvanced(e.target.checked)} />高级：使用正则表达式</label>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                {advanced ? '正则表达式' : '不希望再出现的文字示例'} *
              </label>
              <input
                type="text"
                aria-label={advanced ? '正则表达式' : '错误示例'}
                maxLength={advanced ? 300 : 120}
                value={advanced ? guardRegex : guardExample}
                onChange={e => advanced ? setGuardRegex(e.target.value) : setGuardExample(e.target.value)}
                placeholder={advanced ? '输入正则表达式' : '粘贴一段错误示例'}
                className="w-full rounded-xl border border-stone-200 px-3 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                报错直白改法提示*
              </label>
              <textarea
                rows={2}
                value={guardFixHint}
                onChange={e => setGuardFixHint(e.target.value)}
                className="w-full rounded-xl border border-stone-200 px-3 py-1.5 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button onClick={() => setPromotingLesson(null)}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={savingGuard || !guardPattern.trim()}
                onClick={async () => {
                  setSavingGuard(true);
                  try {
                    const res = await governanceApi.createLintGuard({
                      scope: 'project',
                      projectId: promotingLesson.projectId,
                      title: promotingLesson.title,
                      targetType: guardTargetType,
                      matchMode: 'forbidden_regex',
                      pattern: guardPattern.trim(),
                      severity: 'error',
                      fixHint: guardFixHint.trim() || promotingLesson.summary,
                      lessonId: promotingLesson.id,
                      scanBaselineNow: true,
                    });
                    setLessons(prev =>
                      prev.map(l => (l.id === promotingLesson.id ? { ...l, status: 'adopted' } : l))
                    );
                    setPromotingLesson(null);
                    onNotify?.(
                      `已升级为机械守卫 [${res.guard.code}]（已豁免的历史问题 ${res.baseline?.exemptCount ?? 0} 处，新页面零容忍）`,
                      'success'
                    );
                  } catch (err) {
                    onNotify?.(err instanceof Error ? err.message : '升级失败', 'error');
                  } finally {
                    setSavingGuard(false);
                  }
                }}
              >
                {savingGuard ? '生成守卫中...' : '确认启用自动拦截规则'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
