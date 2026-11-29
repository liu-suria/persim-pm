import { ApiError } from '../lib/api-types';
import { useConfigAccess } from '../components/workbench-access';
import { confirmMessage, toast } from '../components/ui/feedback';
import { useEffect, useState } from 'react';
import {
  BookMarked,
  BookOpenText,
  CheckCircle2,
  Columns2,
  Eye,
  Loader2,
  PenLine,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  SwatchBook,
} from 'lucide-react';
import { PageContainer, PageHeader } from '../components/ui/PageLayout';
import { Button } from '../components/ui/Button';
import { SegmentedToggle } from '../components/ui/SegmentedToggle';
import { MarkdownRenderer } from '../review-site/MarkdownRenderer';

type EditorMode = 'edit' | 'split' | 'preview';

export type WorkbenchStandardDimension =
  | 'language_fields'
  | 'interaction_rules'
  | 'visual_components'
  | 'workflow_ai';

export interface WorkbenchStandardItem {
  dimension: WorkbenchStandardDimension;
  title: string;
  summary: string;
  markdown: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

const DIMENSION_META: Record<
  WorkbenchStandardDimension,
  {
    shortLabel: string;
    scopeHint: string;
    icon: typeof BookOpenText;
    accentClass: string;
  }
> = {
  language_fields: {
    shortLabel: '1. 业务语言与字段',
    scopeHint: '统一名词、字段格式、手机号脱敏、金额小数、枚举字典',
    icon: BookOpenText,
    accentClass: 'text-brand-ink bg-brand-soft border-brand-border',
  },
  interaction_rules: {
    shortLabel: '2. 交互与通用规则',
    scopeHint: '3s Toast、防重复提交、弱网兜底、二次确认弹窗、通用通知规则',
    icon: BookMarked,
    accentClass: 'text-emerald-600 bg-emerald-50 border-emerald-200',
  },
  visual_components: {
    shortLabel: '3. 视觉与样式组件',
    scopeHint: '主题色/语义色、安全区适配、按钮/弹窗/列表组件规范',
    icon: SwatchBook,
    accentClass: 'text-amber-600 bg-amber-50 border-amber-200',
  },
  workflow_ai: {
    shortLabel: '4. 流程与状态守卫',
    scopeHint: '严格同端跳转红线、改版要点标注规范、AI 出稿约束',
    icon: ShieldCheck,
    accentClass: 'text-rose-600 bg-rose-50 border-rose-200',
  },
};

type StandardFields = Pick<WorkbenchStandardItem, 'title' | 'summary' | 'markdown' | 'enabled'>;

export async function writeWorkbenchStandard(
  current: Pick<WorkbenchStandardItem, 'dimension' | 'updatedAt'>, changes: StandardFields | 'reset'
) {
  const reset = changes === 'reset';
  const path = `/api/workbench/standards/${encodeURIComponent(current.dimension)}`;
  const res = await fetch(reset ? path + '/reset' : path, {
    method: reset ? 'POST' : 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(reset ? {} : changes), expectedUpdatedAt: current.updatedAt }),
  });
  if (res.status === 428) throw new ApiError('缺少规范更新时间，请刷新页面后再保存。', res.status);
  if (res.status === 409) throw new ApiError('该规范已被他人修改，请刷新后重试。', res.status);
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(err.error || `${reset ? '重置' : '保存'}失败 (${res.status})`, res.status);
  }
  return ((await res.json()) as { standard: WorkbenchStandardItem }).standard;
}

export function WorkbenchStandardsPage({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const { config } = useConfigAccess();
  const [standards, setStandards] = useState<WorkbenchStandardItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeDim, setActiveDim] = useState<WorkbenchStandardDimension>('language_fields');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [draftMarkdown, setDraftMarkdown] = useState('');
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [editorMode, setEditorMode] = useState<EditorMode>('split');
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadStandards = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/workbench/standards', { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { standards: WorkbenchStandardItem[] };
      setStandards(data.standards ?? []);
    } catch {
      onNotify('加载工作台通用规范失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStandards();
  }, []);

  const current = standards.find(s => s.dimension === activeDim) ?? standards[0] ?? null;

  useEffect(() => {
    if (!current) return;
    setDraftTitle(current.title);
    setDraftSummary(current.summary);
    setDraftMarkdown(current.markdown);
    setDraftEnabled(current.enabled);
  }, [current?.dimension, current?.updatedAt]);

  const isDirty =
    !!current &&
    (draftTitle !== current.title ||
      draftSummary !== current.summary ||
      draftMarkdown !== current.markdown ||
      draftEnabled !== current.enabled);

  // v2.13: switching dimension with unsaved edits asks first instead of silently dropping them.
  const switchDimension = async (dim: typeof activeDim) => {
    if (dim === current?.dimension) return;
    if (isDirty) {
      const ok = await confirmMessage('当前规范还没保存，切换会丢失修改？', {
        confirmLabel: '放弃修改并切换',
        cancelLabel: '留下继续编辑',
        danger: true,
      });
      if (!ok) return;
    }
    setActiveDim(dim);
  };

  const handleSave = async () => {
    if (!current) return;
    setSaving(true);
    try {
      const standard = await writeWorkbenchStandard(current, {
        title: draftTitle, summary: draftSummary, markdown: draftMarkdown, enabled: draftEnabled,
      });
      setStandards(prev => prev.map(s => (s.dimension === standard.dimension ? standard : s)));
      onNotify(`已保存「${standard.title}」，所有项目将自动继承生效`, 'success');
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!current) return;
    // It changes every project that inherits this dimension, so always ask (the undo below only lives
    // until the page is left).
    const ok = await confirmMessage(
      `把「${current.title}」恢复为系统默认？\n所有继承该规范的项目会立即改用默认内容${isDirty ? '，还没保存的修改也会丢失' : ''}。`,
      { confirmLabel: '恢复默认', danger: true }
    );
    if (!ok) return;
    // Keep what was there so the reset can be taken back from the notice.
    const previous = {
      title: current.title,
      summary: current.summary,
      markdown: current.markdown,
      enabled: current.enabled,
    };
    setResetting(true);
    try {
      const resetStandard = await writeWorkbenchStandard(current, 'reset');
      setStandards(prev => prev.map(s => (s.dimension === resetStandard.dimension ? resetStandard : s)));
      toast(`已恢复「${resetStandard.title}」为系统默认，所有继承的项目同步生效`, {
        action: {
          label: '撤销',
          onClick: async () => {
            try {
              const restored = await writeWorkbenchStandard(resetStandard, previous);
              setStandards(prev => prev.map(x => (x.dimension === restored.dimension ? restored : x)));
              toast('已撤销恢复默认', { tone: 'success' });
            } catch (err) {
              if (err instanceof ApiError && (err.status === 409 || err.status === 428)) {
                const reason = err.status === 409 ? '该规范已有新版本' : '缺少原规范的版本信息';
                toast(reason + '，此次撤销已过期。请刷新查看最新版本。', { tone: 'error' });
                return;
              }
              throw err;
            }
          },
        },
      });
    } catch (e) {
      onNotify(e instanceof Error ? e.message : '重置失败', 'error');
    } finally {
      setResetting(false);
    }
  };

  return (
    <PageContainer width="wide">
      <PageHeader
        icon={Sparkles}
        title="通用规范中心"
        badge={
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 className="h-3 w-3" />
            全项目默认继承生效
          </span>
        }
        description="全工作台所有项目默认继承的 4 大通用规范母版；单个项目只需在「项目配置 → 项目规范」中补充差异特例。"
      />

      {!config && <p className="text-xs text-stone-500">仅管理员或产品经理可修改通用规范。</p>}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-xs text-stone-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          正在加载工作台通用规范母版…
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row gap-5 items-start">
          {/* Plan A: Left 240px Dimension Rail */}
          <aside className="w-full lg:w-60 shrink-0 lg:sticky lg:top-[68px]">
            <div className="rounded-2xl border border-line bg-white p-2 space-y-1">
              <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-stone-400">
                4 大通用规范母版
              </div>
              {standards.map(item => {
                const meta = DIMENSION_META[item.dimension];
                const Icon = meta.icon;
                const active = current?.dimension === item.dimension;
                return (
                  <button
                    key={item.dimension}
                    type="button"
                    onClick={() => void switchDimension(item.dimension)}
                    className={`w-full flex items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition cursor-pointer border ${
                      active
                        ? 'border-brand-border bg-brand-soft/75 text-brand-ink'
                        : 'border-transparent hover:bg-canvas text-stone-700'
                    }`}
                  >
                    <span
                      className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${meta.accentClass}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className={`text-xs font-bold truncate ${active ? 'text-brand-ink' : 'text-stone-900'}`}>
                          {meta.shortLabel}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            item.enabled ? 'bg-emerald-500' : 'bg-stone-300'
                          }`}
                          title={item.enabled ? '全项目生效中' : '已停用'}
                        />
                      </div>
                      <div className="text-[11px] text-stone-500 truncate mt-0.5 tabular-nums">
                        {item.markdown.length} 字 · {item.enabled ? '生效中' : '已停用'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right: Focused Editor with Live Split-Pane Preview */}
          {current && (
            <div className="flex-1 min-w-0 w-full rounded-2xl border border-line bg-white overflow-hidden shadow-2xs">
              <div className="px-5 py-3.5 border-b border-line/80 bg-canvas/70 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-stone-900">
                      {DIMENSION_META[current.dimension].shortLabel}
                    </h2>
                    {isDirty && (
                      <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700">
                        有未保存修改
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-stone-500">
                    最近更新：{current.updatedBy} · {new Date(current.updatedAt).toLocaleString('zh-CN')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 cursor-pointer">
                    <input disabled={!config}
                      type="checkbox"
                      checked={draftEnabled}
                      onChange={e => setDraftEnabled(e.target.checked)}
                      className="rounded border-stone-300 text-brand-ink focus:ring-brand/40"
                    />
                    <span>全项目启用</span>
                  </label>
                  <SegmentedToggle<EditorMode>
                    ariaLabel="切换编辑或预览模式"
                    value={editorMode}
                    onChange={setEditorMode}
                    options={[
                      { id: 'edit', label: '编辑', icon: PenLine },
                      { id: 'split', label: '分屏预览', icon: Columns2 },
                      { id: 'preview', label: '预览', icon: Eye },
                    ]}
                  />
                  <Button size="sm" icon={RotateCcw} disabled={!config || resetting} onClick={() => void handleReset()}>
                    <span>恢复默认</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    icon={Save}
                    loading={saving}
                    disabled={!config || saving}
                    onClick={() => void handleSave()}
                  >
                    <span>保存母版</span>
                  </Button>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-600">规范标题</label>
                    <input disabled={!config}
                      type="text"
                      value={draftTitle}
                      onChange={e => setDraftTitle(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-600">一句话适用范围</label>
                    <input disabled={!config}
                      type="text"
                      value={draftSummary}
                      onChange={e => setDraftSummary(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
                    />
                  </div>
                </div>

                {editorMode === 'preview' ? (
                  <div className="min-h-[420px] rounded-xl border border-line bg-canvas/50 p-5 max-w-none text-stone-800">
                    <MarkdownRenderer content={draftMarkdown} />
                  </div>
                ) : editorMode === 'split' ? (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-stretch">
                    <div className="flex flex-col">
                      <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-stone-500">
                        <span>Markdown 原文</span>
                        <span className="font-mono font-normal text-stone-400">{draftMarkdown.length} 字</span>
                      </div>
                      <textarea readOnly={!config}
                        rows={18}
                        value={draftMarkdown}
                        onChange={e => setDraftMarkdown(e.target.value)}
                        className="w-full flex-1 rounded-xl border border-line bg-white p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div className="flex flex-col">
                      <div className="mb-1 text-[11px] font-semibold text-stone-500">实时渲染预览</div>
                      <div className="flex-1 min-h-[380px] max-h-[520px] overflow-y-auto rounded-xl border border-line bg-canvas/50 p-4 text-stone-800">
                        <MarkdownRenderer content={draftMarkdown} />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs font-semibold text-stone-600">
                      <span>规范正文（Markdown，全项目自动继承）</span>
                      <span className="font-mono text-[11px] font-normal text-stone-400">{draftMarkdown.length} 字</span>
                    </div>
                    <textarea readOnly={!config}
                      rows={18}
                      value={draftMarkdown}
                      onChange={e => setDraftMarkdown(e.target.value)}
                      className="w-full rounded-xl border border-line bg-white p-3.5 font-mono text-xs leading-relaxed text-stone-800 focus:border-brand focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </PageContainer>
  );
}
