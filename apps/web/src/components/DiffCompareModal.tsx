import { useMemo, useState } from 'react';
import { Columns2, Copy, GitCompareArrows, Layers, X } from 'lucide-react';
import { computeLineDiff } from '@persim/shared';
import { Button } from './ui/Button';

export interface DiffVersionOption {
  id: string;
  label: string;
  content: string;
  previewUrl?: string;
}

interface DiffCompareModalProps {
  open: boolean;
  mode: 'text' | 'prototype';
  title: string;
  versions: DiffVersionOption[];
  initialLeftId?: string;
  initialRightId?: string;
  onClose: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function DiffCompareModal({
  open,
  mode,
  title,
  versions,
  initialLeftId,
  initialRightId,
  onClose,
  onNotify,
}: DiffCompareModalProps) {
  const [leftId, setLeftId] = useState<string>(() => initialLeftId || versions[1]?.id || versions[0]?.id || '');
  const [rightId, setRightId] = useState<string>(() => initialRightId || versions[0]?.id || '');
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [protoLayout, setProtoLayout] = useState<'side_by_side' | 'slider'>('side_by_side');
  const [sliderPct, setSliderPct] = useState(50);

  const leftVer = useMemo(() => versions.find((v) => v.id === leftId) ?? versions[1] ?? versions[0], [versions, leftId]);
  const rightVer = useMemo(() => versions.find((v) => v.id === rightId) ?? versions[0], [versions, rightId]);

  const diff = useMemo(() => {
    if (mode !== 'text' || !leftVer || !rightVer) return null;
    return computeLineDiff(leftVer.content, rightVer.content);
  }, [mode, leftVer, rightVer]);

  if (!open) return null;

  const visibleLines = diff
    ? onlyChanges
      ? diff.lines.filter((l) => l.type !== 'equal')
      : diff.lines
    : [];

  const handleCopyDiff = async () => {
    if (!diff || !leftVer || !rightVer) return;
    const text = [
      `# Diff: ${title} (${leftVer.label} → ${rightVer.label})`,
      `+${diff.added} / -${diff.removed} 行变更`,
      '',
      ...diff.lines
        .filter((l) => l.type !== 'equal')
        .map((l) => `${l.type === 'add' ? '+' : '-'} ${l.text}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.('已复制变更摘要到剪贴板', 'success');
    } catch {
      onNotify?.('复制失败，请手动选中复制', 'error');
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <div className="relative w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line bg-canvas flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompareArrows className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">版本对比 · {title}</h3>
            {diff && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono">
                <span className="rounded bg-emerald-50 text-emerald-700 px-1.5 py-0.5 font-semibold">+{diff.added}</span>
                <span className="rounded bg-rose-50 text-rose-700 px-1.5 py-0.5 font-semibold">-{diff.removed}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="基准版本"
              value={leftVer?.id ?? ''}
              onChange={(e) => setLeftId(e.target.value)}
              className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs text-stone-700"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  基准：{v.label}
                </option>
              ))}
            </select>
            <span className="text-xs text-stone-400">→</span>
            <select
              aria-label="对比版本"
              value={rightVer?.id ?? ''}
              onChange={(e) => setRightId(e.target.value)}
              className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs text-stone-700"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  当前：{v.label}
                </option>
              ))}
            </select>

            {mode === 'text' ? (
              <>
                <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 cursor-pointer select-none px-1">
                  <input
                    type="checkbox"
                    checked={onlyChanges}
                    onChange={(e) => setOnlyChanges(e.target.checked)}
                    className="rounded border-line text-brand"
                  />
                  <span>仅看变更行</span>
                </label>
                <Button variant="secondary" size="xs" icon={Copy} onClick={() => void handleCopyDiff()}>
                  <span>复制 Diff</span>
                </Button>
              </>
            ) : (
              <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setProtoLayout('side_by_side')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium ${
                    protoLayout === 'side_by_side' ? 'bg-brand-soft text-brand-ink' : 'text-stone-600'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  左右分屏
                </button>
                <button
                  type="button"
                  onClick={() => setProtoLayout('slider')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium ${
                    protoLayout === 'slider' ? 'bg-brand-soft text-brand-ink' : 'text-stone-600'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  卷帘对比
                </button>
              </div>
            )}

            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-white">
          {mode === 'text' && diff ? (
            visibleLines.length === 0 ? (
              <div className="py-16 text-center text-xs text-stone-400">两个版本内容完全一致，无行级差异。</div>
            ) : (
              <div className="font-mono text-xs divide-y divide-stone-100">
                {visibleLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={`flex items-start px-3 py-0.5 leading-relaxed ${
                      line.type === 'add'
                        ? 'bg-emerald-50/80 text-emerald-950'
                        : line.type === 'remove'
                          ? 'bg-rose-50/80 text-rose-950'
                          : 'text-stone-700'
                    }`}
                  >
                    <span className="w-10 shrink-0 text-right pr-2 text-[10px] text-stone-400 select-none">
                      {line.oldLineNo ?? ''}
                    </span>
                    <span className="w-10 shrink-0 text-right pr-2 text-[10px] text-stone-400 select-none">
                      {line.newLineNo ?? ''}
                    </span>
                    <span className="w-4 shrink-0 font-bold select-none">
                      {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                    </span>
                    <span className="whitespace-pre-wrap break-all flex-1">{line.text || ' '}</span>
                  </div>
                ))}
              </div>
            )
          ) : protoLayout === 'side_by_side' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-line h-[70vh]">
              <div className="flex flex-col h-full">
                <div className="px-3 py-1.5 text-[11px] font-semibold bg-canvas border-b border-line text-stone-600">
                  基准：{leftVer?.label}
                </div>
                <iframe
                  title={`基准：${leftVer?.label}`}
                  sandbox="allow-scripts"
                  srcDoc={leftVer?.content ?? ''}
                  className="flex-1 w-full bg-white"
                />
              </div>
              <div className="flex flex-col h-full">
                <div className="px-3 py-1.5 text-[11px] font-semibold bg-canvas border-b border-line text-stone-600">
                  当前：{rightVer?.label}
                </div>
                <iframe
                  title={`当前：${rightVer?.label}`}
                  sandbox="allow-scripts"
                  srcDoc={rightVer?.content ?? ''}
                  className="flex-1 w-full bg-white"
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col h-[70vh]">
              <div className="px-4 py-2 bg-canvas border-b border-line flex items-center gap-3 text-xs">
                <span className="text-stone-600">卷帘位置：{sliderPct}%</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPct}
                  onChange={(e) => setSliderPct(Number(e.target.value))}
                  className="flex-1 accent-brand"
                />
              </div>
              <div className="relative flex-1 overflow-hidden">
                <iframe
                  title={`当前：${rightVer?.label}`}
                  sandbox="allow-scripts"
                  srcDoc={rightVer?.content ?? ''}
                  className="absolute inset-0 w-full h-full bg-white"
                />
                <div
                  className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-brand shadow-md"
                  style={{ width: `${sliderPct}%` }}
                >
                  <iframe
                    title={`基准：${leftVer?.label}`}
                    sandbox="allow-scripts"
                    srcDoc={leftVer?.content ?? ''}
                    className="w-[100vw] max-w-6xl h-full bg-white"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
