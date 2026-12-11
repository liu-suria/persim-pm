import { useEffect, useMemo, useState } from 'react';
import { Check, ClipboardPaste, Code2, Library, Loader2, Play } from 'lucide-react';
import {
  LINT_GUARD_PRESETS,
  buildPatternFromExample,
  type LintGuardDryRunResponse,
  type LintGuardPreset,
} from '@persim/shared';
import type { KnowledgeRuleItem } from '../../lib/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { governanceApi } from './governanceApi';
import { errorText } from '@persim/shared';
import { ENDPOINT_KINDS } from '@persim/shared';
import { endpointKindLabel } from '../../lib/labels';

type BuilderMode = 'preset' | 'example' | 'advanced';

/** Same nested-quantifier check as the server's validateSafeLintRegex, for instant feedback. */
const NESTED_QUANTIFIER_RE = /\([^()]*[+*][^()]*\)\s*[+*?{]/;

function compileLocal(pattern: string): { regex: RegExp | null; error: string } {
  const p = pattern.trim();
  if (!p) return { regex: null, error: '' };
  if (p.length > 300) return { regex: null, error: '规则太长（最多 300 个字符）' };
  if (NESTED_QUANTIFIER_RE.test(p)) return { regex: null, error: '这条规则可能让检查卡死，请换一种写法' };
  try {
    return { regex: new RegExp(p, 'gim'), error: '' };
  } catch {
    return { regex: null, error: '规则写法有误' };
  }
}

/** Splits sample text into plain / matched segments for highlighting (bounded). */
function highlight(sample: string, regex: RegExp | null): Array<{ text: string; hit: boolean }> {
  const text = sample.slice(0, 2000);
  if (!regex || !text) return [{ text, hit: false }];
  const out: Array<{ text: string; hit: boolean }> = [];
  let last = 0;
  regex.lastIndex = 0;
  for (let i = 0; i < 50; i++) {
    const m = regex.exec(text);
    if (!m) break;
    if (m[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    if (m.index > last) out.push({ text: text.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}

export interface LintGuardDraft {
  scope: 'global' | 'project';
  title: string;
  code?: string;
  targetType: 'page_html' | 'requirement_prd';
  endpointKind: string;
  matchMode: 'forbidden_regex' | 'required_regex';
  pattern: string;
  severity: 'error' | 'warning';
  fixHint: string;
  linkedRuleId: string | null;
}

export function LintGuardBuilder({
  projectId,
  projectName,
  rules,
  saving,
  onCancel,
  onSubmit,
}: {
  projectId: string;
  projectName?: string;
  rules: KnowledgeRuleItem[];
  saving: boolean;
  onCancel: () => void;
  onSubmit: (draft: LintGuardDraft) => void;
}) {
  const [mode, setMode] = useState<BuilderMode>('preset');
  const [presetId, setPresetId] = useState<string>('');
  const [example, setExample] = useState('');
  const [looseDigits, setLooseDigits] = useState(true);
  const [loosePunctuation, setLoosePunctuation] = useState(true);
  const [rawPattern, setRawPattern] = useState('');

  const [title, setTitle] = useState('');
  const [fixHint, setFixHint] = useState('');
  const [targetType, setTargetType] = useState<'page_html' | 'requirement_prd'>('page_html');
  const [endpointKind, setEndpointKind] = useState('all');
  const [matchMode, setMatchMode] = useState<'forbidden_regex' | 'required_regex'>('forbidden_regex');
  const [severity, setSeverity] = useState<'error' | 'warning'>('warning');
  const [allProjects, setAllProjects] = useState(false);
  const [linkedRuleId, setLinkedRuleId] = useState('');
  const [sample, setSample] = useState('');

  const [dryRun, setDryRun] = useState<LintGuardDryRunResponse | null>(null);
  const [dryRunError, setDryRunError] = useState('');
  const [dryRunning, setDryRunning] = useState(false);

  const pattern = useMemo(() => {
    if (mode === 'example') return buildPatternFromExample(example, { looseDigits, loosePunctuation });
    if (mode === 'advanced') return rawPattern;
    return LINT_GUARD_PRESETS.find(p => p.id === presetId)?.pattern ?? '';
  }, [mode, example, looseDigits, loosePunctuation, rawPattern, presetId]);

  const local = useMemo(() => compileLocal(pattern), [pattern]);
  const segments = useMemo(() => highlight(sample, local.regex), [sample, local.regex]);
  const sampleHits = segments.filter(s => s.hit).length;

  const applyPreset = (p: LintGuardPreset) => {
    setPresetId(p.id);
    setTitle(p.title);
    setFixHint(p.fixHint);
    setTargetType(p.targetType);
    setEndpointKind(p.endpointKind);
    setMatchMode(p.matchMode);
    setSeverity(p.severity);
    setSample(p.example);
  };

  // Example mode: the example itself is the first thing to test against.
  useEffect(() => {
    if (mode === 'example') {
      setSample(prev => (prev && prev !== example ? prev : example));
      if (!title && example.trim()) setTitle(`不要出现「${example.trim().slice(0, 16)}」`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the mode or example changes; a typed title must not be replaced
  }, [mode, example]);

  // Debounced test run against the project's current drafts.
  useEffect(() => {
    setDryRun(null);
    setDryRunError('');
    setDryRunning(false);
    if (!projectId || !pattern.trim() || local.error) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      setDryRunning(true);
      try {
        const res = await governanceApi.dryRunLintGuard({ projectId, pattern, matchMode, targetType, endpointKind });
        if (!cancelled) setDryRun(res);
      } catch (err) {
        if (!cancelled) setDryRunError(errorText(err, '试跑失败'));
      } finally {
        if (!cancelled) setDryRunning(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [projectId, pattern, matchMode, targetType, endpointKind, local.error]);

  const canSave = Boolean(title.trim() && fixHint.trim() && pattern.trim() && !local.error);
  const groups = Array.from(new Set(LINT_GUARD_PRESETS.map(p => p.group)));
  const tabCls = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold ${
      active ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
    }`;
  const inputCls = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs focus:border-brand focus:outline-none';

  return (
    <div className="rounded-xl border border-brand-border bg-canvas/70 p-4 space-y-3.5" data-testid="lint-guard-builder">
      <div className="inline-flex rounded-xl border border-line bg-canvas p-0.5">
        <button type="button" className={tabCls(mode === 'preset')} onClick={() => setMode('preset')}>
          <Library className="w-3.5 h-3.5" />
          从常见问题选
        </button>
        <button type="button" className={tabCls(mode === 'example')} onClick={() => setMode('example')}>
          <ClipboardPaste className="w-3.5 h-3.5" />
          贴一段错误示例
        </button>
        <button type="button" className={tabCls(mode === 'advanced')} onClick={() => setMode('advanced')}>
          <Code2 className="w-3.5 h-3.5" />
          高级（正则）
        </button>
      </div>

      {mode === 'preset' && (
        <div className="space-y-2">
          {groups.map(group => (
            <div key={group}>
              <div className="mb-1 text-[11px] font-semibold text-stone-500">{group}</div>
              <div className="flex flex-wrap gap-1.5">
                {LINT_GUARD_PRESETS.filter(p => p.group === group).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                      presetId === p.id
                        ? 'border-brand bg-brand-soft text-brand-ink'
                        : 'border-line bg-white text-stone-700 hover:bg-canvas'
                    }`}
                  >
                    {presetId === p.id && <Check className="w-3 h-3" />}
                    {p.title}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {mode === 'example' && (
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-stone-700">
            把你不想再看到的那段文字原样贴进来
          </label>
          <input
            type="text"
            value={example}
            onChange={e => setExample(e.target.value)}
            placeholder="例如：暂无数据，请点击右上角按钮进行创建"
            className={inputCls}
            aria-label="错误示例"
          />
          <div className="flex flex-wrap gap-3 text-[11px] text-stone-600">
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" checked={looseDigits} onChange={e => setLooseDigits(e.target.checked)} />
              数字换成别的也算（「3 条」也能拦「12 条」）
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" checked={loosePunctuation} onChange={e => setLoosePunctuation(e.target.checked)} />
              中英文逗号、冒号视为相同
            </label>
          </div>
        </div>
      )}

      {mode === 'advanced' && (
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-stone-700">正则表达式（不区分大小写）</label>
          <input
            type="text"
            value={rawPattern}
            onChange={e => setRawPattern(e.target.value)}
            placeholder="例如：9:41.*100%|status-bar-fake"
            className={`${inputCls} font-mono`}
          />
        </div>
      )}

      {pattern && (
        <div className="text-[11px] text-stone-500">
          生成的规则：<code className="rounded bg-white px-1.5 py-0.5 font-mono text-stone-700">{pattern}</code>
          {local.error && <span className="ml-2 font-semibold text-rose-600">{local.error}</span>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-stone-700">拦下来时显示的标题 *</label>
          <input type="text" value={title} onChange={e => setTitle(e.target.value)} className={inputCls} aria-label="守卫标题" />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-stone-700">告诉 AI 应该怎么改 *</label>
          <input
            type="text"
            value={fixHint}
            onChange={e => setFixHint(e.target.value)}
            placeholder="例如：空状态只写现状 + 一个主按钮"
            className={inputCls}
            aria-label="改法提示"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select
          value={targetType}
          onChange={e => setTargetType(e.target.value as 'page_html' | 'requirement_prd')}
          className="rounded-lg border border-line bg-white px-2 py-1.5"
        >
          <option value="page_html">检查原型页面</option>
          <option value="requirement_prd">检查需求 PRD</option>
        </select>
        <select value={endpointKind} onChange={e => setEndpointKind(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-1.5">
          <option value="all">全部产品端</option>
          {ENDPOINT_KINDS.map(kind => <option key={kind} value={kind}>{endpointKindLabel(kind)}</option>)}
        </select>
        <select
          value={matchMode}
          onChange={e => setMatchMode(e.target.value as 'forbidden_regex' | 'required_regex')}
          className="rounded-lg border border-line bg-white px-2 py-1.5"
        >
          <option value="forbidden_regex">出现就拦</option>
          <option value="required_regex">缺少就拦</option>
        </select>
        <select
          value={severity}
          onChange={e => setSeverity(e.target.value as 'error' | 'warning')}
          className="rounded-lg border border-line bg-white px-2 py-1.5"
        >
          <option value="warning">只提醒</option>
          <option value="error">不改不能保存</option>
        </select>
        <label className="inline-flex items-center gap-1 text-stone-600">
          <input type="checkbox" checked={allProjects} onChange={e => setAllProjects(e.target.checked)} />
          所有项目都生效（否则只对「{projectName || '当前项目'}」）
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-stone-700">
            试一试：输入一段文字，命中的部分会标出来
            {local.regex && sample && (
              <span className="ml-1.5 font-normal text-stone-500">
                {matchMode === 'required_regex'
                  ? sampleHits > 0
                    ? '（包含了，不会拦）'
                    : '（缺少，会被拦）'
                  : sampleHits > 0
                    ? `（命中 ${sampleHits} 处，会被拦）`
                    : '（没有命中）'}
              </span>
            )}
          </label>
          <textarea
            rows={2}
            value={sample}
            onChange={e => setSample(e.target.value)}
            className={`${inputCls} font-mono`}
            aria-label="试一试文本"
          />
          <div className="min-h-[2rem] whitespace-pre-wrap break-words rounded-lg border border-dashed border-line bg-white px-2.5 py-1.5 font-mono text-[11px] text-stone-700" data-testid="lint-guard-sample-preview">
            {segments.map((s, i) =>
              s.hit ? (
                <mark key={i} className="rounded bg-amber-200 px-0.5 text-stone-900">
                  {s.text}
                </mark>
              ) : (
                <span key={i}>{s.text}</span>
              )
            )}
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-700">
            <Play className="w-3 h-3 text-brand" />
            在「{projectName || '当前项目'}」现有草稿里试跑（不保存）
            {dryRunning && <Loader2 className="w-3 h-3 animate-spin text-stone-400" />}
          </div>
          <div className="rounded-lg border border-line bg-white px-2.5 py-2 text-[11px]" data-testid="lint-guard-dry-run">
            {!pattern.trim() ? (
              <span className="text-stone-400">选好或填好规则后自动试跑</span>
            ) : dryRunError ? (
              <span className="text-rose-600">{dryRunError}</span>
            ) : dryRun ? (
              <div className="space-y-1">
                <div>
                  检查了 {dryRun.scannedCount} 份草稿，
                  {dryRun.violationCount > 0 ? (
                    <strong className="text-amber-700">{dryRun.violationCount} 份会被拦</strong>
                  ) : (
                    <span className="text-emerald-700">没有会被拦的</span>
                  )}
                  {dryRun.violationCount > 0 && <span className="text-stone-500">（保存时会记为存量欠账，不会挡住老页面）</span>}
                </div>
                {dryRun.hits.slice(0, 5).map(h => (
                  <div key={h.entityId} className="flex items-start gap-1.5">
                    <Badge tone="warning">{h.code}</Badge>
                    <span className="truncate text-stone-600" title={h.snippet}>
                      {h.title}：{h.snippet}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <span className="text-stone-400">试跑中…</span>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          value={linkedRuleId}
          onChange={e => setLinkedRuleId(e.target.value)}
          className="max-w-xs rounded-lg border border-line bg-white px-2 py-1.5 text-xs"
          title="选中后，这条文字规则在发给 AI 时会自动折叠，避免规则越写越长"
        >
          <option value="">不替代已有文字规则</option>
          {rules
            .filter(r => r.enabled)
            .map(r => (
              <option key={r.id} value={r.id}>
                替代文字规则：{r.title}
              </option>
            ))}
        </select>
        <div className="flex gap-2">
          <Button onClick={onCancel}>取消</Button>
          <Button
            variant="primary"
            disabled={!canSave || saving}
            loading={saving}
            onClick={() =>
              onSubmit({
                scope: allProjects ? 'global' : 'project',
                title: title.trim(),
                targetType,
                endpointKind,
                matchMode,
                pattern: pattern.trim(),
                severity,
                fixHint: fixHint.trim(),
                linkedRuleId: linkedRuleId || null,
              })
            }
          >
            启用这条检查
          </Button>
        </div>
      </div>
    </div>
  );
}
