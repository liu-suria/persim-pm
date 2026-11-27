import { IsolatedPrototypeFrame } from '../../components/IsolatedPrototypeFrame';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns2,
  GitCompare,
  Loader2,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { DraftPair, MilestoneItem } from '@persim/shared';
import type { RequirementConsistencyResult } from '../../lib/api';
import { Button } from '../../components/ui/Button';

export {
  EditRequirementModal,
  RequirementFormModal,
  STATUS_META,
} from './RequirementFormModal';
export { CreatePageModal, EditPageModal, PageLineageModal } from './EditPageModal';

type MilestoneWithContent = MilestoneItem & { content?: string };

export function FilterPill({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
        active ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200/80'
      }`}
    >
      {label}
    </button>
  );
}

export function WorkspaceTabButton({
  active,
  icon,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition ${
        active
          ? 'border-brand text-brand-ink'
          : 'border-transparent text-stone-500 hover:text-stone-800'
      }`}
    >
      {icon}
      <span>{label}</span>
      {badge && (
        <span
          className={`text-[10px] px-1.5 py-0.5 rounded-full ${
            active ? 'bg-brand-soft text-brand-ink' : 'bg-stone-100 text-stone-500'
          }`}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

// ============================================================================
// Version Diff Modal (Split-Slider Visual Diff for HTML + Line Diff for PRD)
// ============================================================================

interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

function computeLineDiff(oldText: string, newText: string): {
  approximate: boolean;
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
} {
  const a = oldText === '' ? [] : oldText.split(/\r?\n/);
  const b = newText === '' ? [] : newText.split(/\r?\n/);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(a.length, b.length) - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const m = a.length - prefix - suffix;
  const n = b.length - prefix - suffix;
  const approximate = m * n > 600_000;
  const dp: Uint32Array[] = approximate || !m || !n ? [] : Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = dp.length ? m - 1 : -1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[prefix + i] === b[prefix + j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const lines: DiffLine[] = [];
  for (let k = 0; k < prefix; k++) {
    lines.push({ type: 'same', text: a[k], oldLineNo: k + 1, newLineNo: k + 1 });
  }
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = prefix + suffix;

  while (i < m && j < n) {
    if (a[prefix + i] === b[prefix + j]) {
      lines.push({ type: 'same', text: a[prefix + i], oldLineNo: prefix + i + 1, newLineNo: prefix + j + 1 });
      unchangedCount += 1;
      i += 1;
      j += 1;
    } else if (approximate || dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'removed', text: a[prefix + i], oldLineNo: prefix + i + 1, newLineNo: null });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ type: 'added', text: b[prefix + j], oldLineNo: null, newLineNo: prefix + j + 1 });
      addedCount += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ type: 'removed', text: a[prefix + i], oldLineNo: prefix + i + 1, newLineNo: null });
    removedCount += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ type: 'added', text: b[prefix + j], oldLineNo: null, newLineNo: prefix + j + 1 });
    addedCount += 1;
    j += 1;
  }

  for (let k = suffix; k > 0; k--) {
    lines.push({ type: 'same', text: a[a.length - k], oldLineNo: a.length - k + 1, newLineNo: b.length - k + 1 });
  }
  return { approximate, lines, addedCount, removedCount, unchangedCount };
}

interface HtmlStructureMetrics {
  buttons: number;
  inputsAndSelects: number;
  tableColumns: number;
}

function countHtmlStructure(html: string): HtmlStructureMetrics {
  if (!html.trim()) {
    return { buttons: 0, inputsAndSelects: 0, tableColumns: 0 };
  }
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const isHiddenEl = (el: Element): boolean => {
        if (el.hasAttribute('hidden')) return true;
        const style = (el.getAttribute('style') ?? '').replace(/\s+/g, '').toLowerCase();
        if (style.includes('display:none') || style.includes('visibility:hidden')) return true;
        if (
          el.tagName.toLowerCase() === 'input' &&
          (el.getAttribute('type') ?? '').toLowerCase() === 'hidden'
        ) {
          return true;
        }
        return false;
      };
      const buttons = Array.from(doc.querySelectorAll('button')).filter(el => !isHiddenEl(el)).length;
      const inputsAndSelects = Array.from(doc.querySelectorAll('input, select')).filter(
        el => !isHiddenEl(el)
      ).length;
      const tableColumns = Array.from(doc.querySelectorAll('th')).filter(el => !isHiddenEl(el)).length;
      return { buttons, inputsAndSelects, tableColumns };
    } catch {
      // Fallback below
    }
  }
  const buttons = (html.match(/<button\b/gi) ?? []).length;
  const inputsAndSelects = (html.match(/<(?:input|select)\b/gi) ?? []).length;
  const tableColumns = (html.match(/<th\b/gi) ?? []).length;
  return { buttons, inputsAndSelects, tableColumns };
}

function formatStructureDelta(delta: number): { text: string; cls: string } {
  if (delta > 0) return { text: `+${delta}`, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  if (delta < 0) return { text: `${delta}`, cls: 'bg-rose-50 text-rose-700 border-rose-200' };
  return { text: '0', cls: 'bg-stone-100 text-stone-600 border-stone-200' };
}

export function VersionDiffModal({
  open,
  kind,
  title,
  currentContent,
  previousDraft,
  milestones,
  onClose,
}: {
  open: boolean;
  kind: 'prd' | 'page';
  title: string;
  currentContent: string;
  previousDraft: DraftPair['previous'];
  milestones: MilestoneWithContent[];
  onClose: () => void;
}) {
  const baselineOptions = useMemo(() => {
    const opts: Array<{ id: string; label: string; content: string; meta: string }> = [];
    if (previousDraft) {
      opts.push({
        id: 'previous',
        label: '改前上一版',
        content: previousDraft.content ?? '',
        meta: previousDraft.updatedAt
          ? new Date(previousDraft.updatedAt).toLocaleString('zh-CN')
          : '上一版记录',
      });
    }
    for (const m of milestones) {
      opts.push({
        id: `milestone:${m.id}`,
        label: `里程碑 v${m.version}${m.label ? ` · ${m.label}` : ''}`,
        content: m.content ?? '',
        meta: m.confirmedAt ? new Date(m.confirmedAt).toLocaleString('zh-CN') : `v${m.version}`,
      });
    }
    opts.push({
      id: 'current',
      label: '当前版本',
      content: currentContent,
      meta: '当前正文',
    });
    return opts;
  }, [previousDraft, milestones, currentContent]);

  const targetOptions = useMemo(() => {
    const opts: Array<{ id: string; label: string; content: string; meta: string }> = [
      {
        id: 'current',
        label: '当前版本',
        content: currentContent,
        meta: '当前正文',
      },
    ];
    if (previousDraft) {
      opts.push({
        id: 'previous',
        label: '改前上一版',
        content: previousDraft.content ?? '',
        meta: previousDraft.updatedAt
          ? new Date(previousDraft.updatedAt).toLocaleString('zh-CN')
          : '上一版记录',
      });
    }
    for (const m of milestones) {
      opts.push({
        id: `milestone:${m.id}`,
        label: `里程碑 v${m.version}${m.label ? ` · ${m.label}` : ''}`,
        content: m.content ?? '',
        meta: m.confirmedAt ? new Date(m.confirmedAt).toLocaleString('zh-CN') : `v${m.version}`,
      });
    }
    return opts;
  }, [currentContent, previousDraft, milestones]);

  const [selectedBaselineId, setSelectedBaselineId] = useState<string>(
    () => baselineOptions[0]?.id ?? ''
  );
  const [selectedTargetId, setSelectedTargetId] = useState<string>('current');
  const [pageCompareMode, setPageCompareMode] = useState<'slider' | 'side-by-side'>('slider');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [dragging, setDragging] = useState(false);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const sliderStageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!baselineOptions.some(o => o.id === selectedBaselineId)) {
      setSelectedBaselineId(baselineOptions[0]?.id ?? '');
    }
  }, [baselineOptions, selectedBaselineId]);

  useEffect(() => {
    if (!targetOptions.some(o => o.id === selectedTargetId)) {
      setSelectedTargetId(targetOptions[0]?.id ?? 'current');
    }
  }, [targetOptions, selectedTargetId]);

  const selectedBaseline =
    baselineOptions.find(o => o.id === selectedBaselineId) ?? baselineOptions[0] ?? null;
  const selectedTarget =
    targetOptions.find(o => o.id === selectedTargetId) ?? targetOptions[0] ?? null;

  const lineDiff = useMemo(() => {
    if (kind !== 'prd' || !selectedBaseline || !selectedTarget) return null;
    return computeLineDiff(selectedBaseline.content, selectedTarget.content);
  }, [kind, selectedBaseline, selectedTarget]);

  const htmlStructureDiff = useMemo(() => {
    if (kind !== 'page' || !selectedBaseline || !selectedTarget) return null;
    const base = countHtmlStructure(selectedBaseline.content);
    const target = countHtmlStructure(selectedTarget.content);
    return {
      base,
      target,
      buttonsDelta: target.buttons - base.buttons,
      inputsDelta: target.inputsAndSelects - base.inputsAndSelects,
      columnsDelta: target.tableColumns - base.tableColumns,
    };
  }, [kind, selectedBaseline, selectedTarget]);

  const updateSliderFromClientX = useCallback((clientX: number) => {
    const el = sliderStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setSplitPct(Math.max(0, Math.min(100, Math.round(pct))));
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: PointerEvent) => updateSliderFromClientX(e.clientX);
    const handleUp = () => setDragging(false);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragging, updateSliderFromClientX]);

  if (!open) return null;

  const displayedDiffLines =
    lineDiff && onlyChanges
      ? lineDiff.lines.filter(l => l.type !== 'same')
      : lineDiff?.lines ?? [];

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div className="absolute inset-0 bg-stone-900/50" onClick={onClose} />
      <div className="relative w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-stone-200 bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-stone-200/80 bg-canvas flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompare className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">{title}</h3>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-stone-500">左侧对比版本：</span>
              <select
                value={selectedBaselineId}
                onChange={e => setSelectedBaselineId(e.target.value)}
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-brand focus:outline-none"
              >
                {baselineOptions.map(opt => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <span className="text-[11px] font-semibold text-stone-400">vs</span>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-stone-500">右侧对比版本：</span>
              <select
                value={selectedTargetId}
                onChange={e => setSelectedTargetId(e.target.value)}
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-800 focus:border-brand focus:outline-none"
              >
                {targetOptions.map(opt => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {kind === 'page' && (
              <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setPageCompareMode('slider')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                    pageCompareMode === 'slider'
                      ? 'bg-brand-ink text-white'
                      : 'text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>滑块对比</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPageCompareMode('side-by-side')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                    pageCompareMode === 'side-by-side'
                      ? 'bg-brand-ink text-white'
                      : 'text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  <Columns2 className="w-3 h-3" />
                  <span>左右并排</span>
                </button>
              </div>
            )}

            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
          </div>
        </div>

        {!selectedBaseline || !selectedTarget ? (
          <div className="p-12 text-center text-xs text-stone-500">暂无可对比的历史版本</div>
        ) : kind === 'page' ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-stone-100/70 space-y-3">
            {htmlStructureDiff && (
              <div className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-stone-700 text-[11px]">结构化变更摘要</span>
                <div className="flex items-center gap-2 flex-wrap text-[11px]">
                  {(() => {
                    const btnDelta = formatStructureDelta(htmlStructureDiff.buttonsDelta);
                    const inputDelta = formatStructureDelta(htmlStructureDiff.inputsDelta);
                    const colDelta = formatStructureDelta(htmlStructureDiff.columnsDelta);
                    return (
                      <>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-stone-700">
                          <span>可见按钮</span>
                          <span className="font-mono text-stone-500">
                            {htmlStructureDiff.base.buttons}→{htmlStructureDiff.target.buttons}
                          </span>
                          <span
                            className={`font-mono font-semibold px-1.5 py-0.2 rounded-full border text-[10px] ${btnDelta.cls}`}
                          >
                            {btnDelta.text}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-stone-700">
                          <span>输入框/下拉</span>
                          <span className="font-mono text-stone-500">
                            {htmlStructureDiff.base.inputsAndSelects}→
                            {htmlStructureDiff.target.inputsAndSelects}
                          </span>
                          <span
                            className={`font-mono font-semibold px-1.5 py-0.2 rounded-full border text-[10px] ${inputDelta.cls}`}
                          >
                            {inputDelta.text}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-stone-700">
                          <span>表格列</span>
                          <span className="font-mono text-stone-500">
                            {htmlStructureDiff.base.tableColumns}→
                            {htmlStructureDiff.target.tableColumns}
                          </span>
                          <span
                            className={`font-mono font-semibold px-1.5 py-0.2 rounded-full border text-[10px] ${colDelta.cls}`}
                          >
                            {colDelta.text}
                          </span>
                        </span>
                      </>
                    );
                  })()}
                </div>
              </div>
            )}

            {pageCompareMode === 'slider' ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 text-[11px] font-semibold">
                      左侧：{selectedBaseline.label}
                    </span>
                    <span className="text-stone-400">vs</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 text-[11px] font-semibold">
                      右侧：{selectedTarget.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-stone-500 font-mono">
                      滑块位置：{splitPct}%
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={splitPct}
                      onChange={e => setSplitPct(Number(e.target.value))}
                      className="w-32 accent-brand"
                      aria-label="对比滑块百分比"
                    />
                  </div>
                </div>

                <div
                  ref={sliderStageRef}
                  className="relative w-full h-[540px] rounded-2xl border border-stone-300 bg-white overflow-hidden shadow-sm select-none"
                >
                  <IsolatedPrototypeFrame
                    title="Target Version"
                    srcDoc={selectedTarget.content}
                    className="absolute inset-0 w-full h-full border-0 bg-white pointer-events-none"
                  />

                  <div
                    className="absolute inset-0 overflow-hidden pointer-events-none"
                    style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                  >
                    <IsolatedPrototypeFrame
                      title="Baseline Version"
                      srcDoc={selectedBaseline.content}
                      className="w-full h-full border-0 bg-white"
                    />
                  </div>

                  <div className="absolute top-3 left-3 z-20 rounded-full bg-stone-900/80 text-white px-2.5 py-1 text-[11px] font-semibold backdrop-blur-xs pointer-events-none">
                    {selectedBaseline.label}
                  </div>
                  <div className="absolute top-3 right-3 z-20 rounded-full bg-emerald-700/90 text-white px-2.5 py-1 text-[11px] font-semibold backdrop-blur-xs pointer-events-none">
                    {selectedTarget.label}
                  </div>

                  <div
                    role="slider"
                    aria-label="拖动对比分界线"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={splitPct}
                    tabIndex={0}
                    onPointerDown={e => {
                      e.preventDefault();
                      setDragging(true);
                      updateSliderFromClientX(e.clientX);
                    }}
                    style={{ left: `${splitPct}%` }}
                    className="absolute top-0 bottom-0 z-30 -translate-x-1/2 w-6 cursor-ew-resize flex items-center justify-center group"
                  >
                    <div className="w-0.5 h-full bg-brand shadow-[0_0_0_1px_rgba(255,255,255,0.8)]" />
                    <div className="absolute w-8 h-8 rounded-full bg-brand-ink text-white shadow-lg border-2 border-white flex items-center justify-center group-hover:scale-110 transition">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2 border-b border-stone-100 bg-amber-50/70 flex items-center justify-between text-xs">
                    <span className="font-semibold text-amber-900">{selectedBaseline.label}</span>
                    <span className="text-[11px] text-amber-700">{selectedBaseline.meta}</span>
                  </div>
                  <IsolatedPrototypeFrame
                    title="Baseline Side-by-Side"
                    srcDoc={selectedBaseline.content}
                    className="w-full h-[520px] border-0 bg-white"
                  />
                </div>
                <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden flex flex-col">
                  <div className="px-3.5 py-2 border-b border-stone-100 bg-emerald-50/70 flex items-center justify-between text-xs">
                    <span className="font-semibold text-emerald-900">{selectedTarget.label}</span>
                    <span className="text-[11px] text-emerald-700">{selectedTarget.meta}</span>
                  </div>
                  <IsolatedPrototypeFrame
                    title="Target Side-by-Side"
                    srcDoc={selectedTarget.content}
                    className="w-full h-[520px] border-0 bg-white"
                  />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            {lineDiff && (
              <div className="px-5 py-2.5 border-b border-stone-100 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
                {lineDiff.approximate ? <span>正文较长，以下为近似比较。</span> : <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-mono font-semibold">
                    +{lineDiff.addedCount} 新增
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-mono font-semibold">
                    -{lineDiff.removedCount} 删除
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 font-mono">
                    {lineDiff.unchangedCount} 行未变更
                  </span>
                </div>}
                <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyChanges}
                    onChange={e => setOnlyChanges(e.target.checked)}
                    className="rounded border-stone-300 text-brand focus:ring-brand"
                  />
                  <span>仅显示变更行</span>
                </label>
              </div>
            )}

            <div className="flex-1 overflow-y-auto bg-canvas/40 font-mono text-xs">
              {displayedDiffLines.length === 0 ? (
                <div className="p-12 text-center text-stone-500 font-sans">
                  「{selectedTarget.label}」与「{selectedBaseline.label}」内容完全一致，无行级差异。
                </div>
              ) : (
                <div className="divide-y divide-stone-100/70">
                  {displayedDiffLines.map((line, idx) => (
                    <div
                      key={idx}
                      className={`flex items-start px-3 py-1 leading-relaxed ${
                        line.type === 'added'
                          ? 'bg-emerald-50/90 text-emerald-950'
                          : line.type === 'removed'
                            ? 'bg-rose-50/90 text-rose-950'
                            : 'bg-white text-stone-700'
                      }`}
                    >
                      <span className="w-10 shrink-0 text-right pr-2 text-[10px] text-stone-400 select-none">
                        {line.oldLineNo ?? ''}
                      </span>
                      <span className="w-10 shrink-0 text-right pr-2 text-[10px] text-stone-400 select-none">
                        {line.newLineNo ?? ''}
                      </span>
                      <span
                        className={`w-5 shrink-0 text-center font-bold select-none ${
                          line.type === 'added'
                            ? 'text-emerald-600'
                            : line.type === 'removed'
                              ? 'text-rose-600'
                              : 'text-stone-300'
                        }`}
                      >
                        {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                      </span>
                      <span className="flex-1 whitespace-pre-wrap break-words">
                        {line.text || ' '}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Requirement Consistency Check Modal
// ============================================================================

export function ConsistencyCheckModal({
  open,
  loading,
  result,
  error,
  requirementCode,
  requirementTitle,
  onRefresh,
  onClose,
}: {
  open: boolean;
  loading: boolean;
  result: RequirementConsistencyResult | null;
  error: string | null;
  requirementCode?: string;
  requirementTitle?: string;
  onRefresh: () => void;
  onClose: () => void;
}) {
  if (!open) return null;

  const prdIssues = result?.prdLint?.issues ?? [];
  const pageLints = result?.pageLints ?? [];
  const matchedTerms = result?.matchedTerms ?? [];
  const missingInPrd = result?.missingInPrd ?? [];

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div className="relative w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">
              一致性体检 · {result?.requirementCode || requirementCode}{' '}
              {result?.requirementTitle || requirementTitle}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button icon={RotateCcw} loading={loading} disabled={loading} onClick={onRefresh}>
              <span>重新体检</span>
            </Button>
            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && !result ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-stone-500">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在对比 PRD 与原型页术语及结构规范...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : result ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-stone-200 bg-canvas/60 px-3 py-2.5">
                  <div className="text-[11px] text-stone-500">体检结论</div>
                  <div
                    className={`text-sm font-bold mt-0.5 ${
                      result.ok ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {result.ok ? '通过 ✓' : '待完善'}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200 bg-canvas/60 px-3 py-2.5">
                  <div className="text-[11px] text-stone-500">检查页面数</div>
                  <div className="text-sm font-bold font-mono text-stone-900 mt-0.5">
                    {result.pageCount ?? pageLints.length}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 px-3 py-2.5">
                  <div className="text-[11px] text-emerald-700">已对齐术语</div>
                  <div className="text-sm font-bold font-mono text-emerald-800 mt-0.5">
                    {matchedTerms.length}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 px-3 py-2.5">
                  <div className="text-[11px] text-amber-700">PRD 缺失术语</div>
                  <div className="text-sm font-bold font-mono text-amber-800 mt-0.5">
                    {missingInPrd.length}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/30 p-3.5 space-y-2">
                  <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    <span>原型有但 PRD 未提及 ({missingInPrd.length})</span>
                  </div>
                  {missingInPrd.length === 0 ? (
                    <p className="text-[11px] text-stone-500">
                      原型中提取的字段与文案均已在 PRD 中覆盖。
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {missingInPrd.map(term => (
                        <span
                          key={term}
                          className="rounded-lg border border-amber-200 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900"
                        >
                          {term}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3.5 space-y-2">
                  <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>PRD 与原型已对齐术语 ({matchedTerms.length})</span>
                  </div>
                  {matchedTerms.length === 0 ? (
                    <p className="text-[11px] text-stone-500">暂未提取到共享字段术语。</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {matchedTerms.map(term => (
                        <span
                          key={term}
                          className="rounded-lg border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                        >
                          {term}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-stone-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-canvas border-b border-stone-100 flex items-center justify-between">
                  <span className="text-xs font-bold text-stone-800">PRD 结构自检</span>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                      prdIssues.length === 0
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {prdIssues.length === 0 ? '无异常' : `${prdIssues.length} 条建议`}
                  </span>
                </div>
                {prdIssues.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-stone-500">PRD 文档规范检查全部通过。</div>
                ) : (
                  <div className="divide-y divide-stone-100">
                    {prdIssues.map((it, idx) => (
                      <div
                        key={`${it.code}-${idx}`}
                        className="px-4 py-2.5 flex items-start gap-2 text-xs"
                      >
                        <span
                          className={`mt-0.5 shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                            it.severity === 'error'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {it.severity === 'error' ? 'ERROR' : 'WARN'}
                        </span>
                        <div className="min-w-0">
                          <div className="text-stone-800 font-medium">{it.message}</div>
                          {it.suggestion && (
                            <div className="text-[11px] text-stone-500 mt-0.5">{it.suggestion}</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-bold text-stone-800">
                  原型页规范体检（{pageLints.length} 页）
                </div>
                {pageLints.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-stone-200 py-6 text-center text-xs text-stone-400">
                    该需求暂无关联原型页面。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pageLints.map(pl => (
                      <div
                        key={pl.pageId}
                        className="rounded-xl border border-stone-200 overflow-hidden"
                      >
                        <div className="px-3.5 py-2 bg-canvas/70 border-b border-stone-100 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-[11px] font-semibold text-brand">
                              {pl.code}
                            </span>
                            <span className="text-xs font-semibold text-stone-900 truncate">
                              {pl.title}
                            </span>
                          </div>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                              pl.lint.issues.length === 0
                                ? 'bg-emerald-50 text-emerald-700'
                                : pl.lint.errorCount > 0
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {pl.lint.issues.length === 0
                              ? '全部通过'
                              : `${pl.lint.errorCount} 错误 · ${pl.lint.warningCount} 警告`}
                          </span>
                        </div>
                        {pl.lint.issues.length > 0 && (
                          <div className="divide-y divide-stone-100">
                            {pl.lint.issues.map((it, idx) => (
                              <div
                                key={`${it.code}-${idx}`}
                                className="px-3.5 py-2 flex items-start gap-2 text-xs"
                              >
                                <span
                                  className={`mt-0.5 shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    it.severity === 'error'
                                      ? 'bg-rose-100 text-rose-700'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {it.severity === 'error' ? 'ERROR' : 'WARN'}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-stone-800">{it.message}</div>
                                  {it.suggestion && (
                                    <div className="text-[11px] text-stone-500 mt-0.5">
                                      {it.suggestion}
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
