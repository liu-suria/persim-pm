import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import type { ModelPersonaDialect } from '@persim/shared';
import { governanceApi } from '../../components/ai-governance/governanceApi';
import type { WorkOrderBriefResult } from '../../lib/api';
import { Button } from '../../components/ui/Button';

export interface WorkOrderBriefModalProps {
  open: boolean;
  workOrderId?: string;
  orderTitle: string;
  briefData: WorkOrderBriefResult | null;
  briefBusy: boolean;
  briefCopied: boolean;
  briefPreviewMode: 'relay' | 'full';
  onChangeMode: (mode: 'relay' | 'full') => void;
  onRefresh: () => void;
  onCopied: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

export function WorkOrderBriefModal({
  open,
  workOrderId,
  orderTitle,
  briefData: incomingBrief,
  briefBusy,
  briefCopied,
  briefPreviewMode,
  onChangeMode,
  onRefresh,
  onCopied,
  onNotify,
  onClose,
}: WorkOrderBriefModalProps) {
  const briefData = incomingBrief?.workOrderId === workOrderId ? incomingBrief : null;
  const generation = useRef(0);
  const [dialect, setDialect] = useState<ModelPersonaDialect>('auto');
  const [overrideBrief, setOverrideBrief] = useState<{
    relayPrompt: string;
    fullBrief: string;
    guardSlimmedCount?: number;
  } | null>(null);
  const [dialectBusy, setDialectBusy] = useState(false);

  useEffect(() => {
    return () => { generation.current++; };
  }, [open, workOrderId]);

  const handleSelectDialect = async (next: ModelPersonaDialect) => {
    const request = ++generation.current;
    setOverrideBrief(null);
    setDialectBusy(false);
    setDialect(next);
    if (next === 'auto' || !workOrderId) return;
    setDialectBusy(true);
    try {
      const res = await governanceApi.getWorkOrderBriefByDialect(workOrderId, next);
      if (request !== generation.current) return;
      if (res.workOrderId !== workOrderId || (res.metadata.dialect && res.metadata.dialect !== next)) {
        throw new Error('指令与当前工单或方言不符');
      }
      setOverrideBrief({
        relayPrompt: res.relayPrompt,
        fullBrief: res.fullBrief,
        guardSlimmedCount: res.metadata.guardSlimmedRuleCount,
      });
    } catch {
      if (request !== generation.current) return;
      onNotify('读取方言指令失败，请重新选择。', 'error');
      setOverrideBrief(null);
    } finally {
      if (request === generation.current) setDialectBusy(false);
    }
  };

  if (!open) return null;

  const activeRelay = (dialect === 'auto' ? briefData : overrideBrief)?.relayPrompt ?? '';
  const activeFull = (dialect === 'auto' ? briefData : overrideBrief)?.fullBrief ?? '';

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-stone-900/45"
        onClick={onClose}
      />
      <div className="relative w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-line/80 bg-canvas flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Sparkles className="w-4 h-4 text-brand shrink-0" />
              <h3 className="text-sm font-bold text-stone-900 truncate">
                AI 接力指令预览 · {orderTitle}
              </h3>
            </div>
            <p className="text-[11px] text-stone-500">
              复制接力指令后，Agent 会通过 MCP 获取当前阶段的提示词、规则、PRD 和原型评论。
            </p>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" className="shrink-0" onClick={onClose} />
        </div>

        {briefData && (
          <div className="px-5 py-2.5 border-b border-line/60 bg-white flex flex-wrap items-center justify-between gap-2 text-[11px]">
            {/* Mode Toggle Tabs */}
            <div className="inline-flex rounded-xl border border-stone-200 bg-canvas p-0.5">
              <button
                type="button"
                onClick={() => onChangeMode('relay')}
                className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                  briefPreviewMode === 'relay'
                    ? 'bg-brand-ink text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                轻量 MCP 接力指令（默认推荐 · {activeRelay.length} 字符）
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('full')}
                className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                  briefPreviewMode === 'full'
                    ? 'bg-stone-900 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                完整离线指令包（无 MCP 环境备用 · {activeFull.length} 字符）
              </button>
            </div>

            {workOrderId && (
              <div className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-canvas p-0.5">
                {(
                  [
                    ['auto', '⚡ 自动方言'],
                    ['claude', '🎨 Claude'],
                    ['gemini', '💡 Gemini'],
                    ['codex', '🛡️ Codex'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    disabled={dialectBusy}
                    onClick={() => void handleSelectDialect(key)}
                    className={`px-2 py-0.5 rounded-lg text-[10.5px] font-semibold transition cursor-pointer ${
                      dialect === key
                        ? 'bg-stone-900 text-white'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink border border-brand-border font-semibold">
                已匹配 {briefData.promptCount} 条阶段提示词
              </span>
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                {briefData.annotationCount} 条 原型画布评论
              </span>
              <button
                type="button"
                disabled={briefBusy || dialectBusy}
                onClick={() => {
                  onRefresh();
                  if (dialect !== 'auto') {
                    void handleSelectDialect(dialect);
                  }
                }}
                className="inline-flex items-center gap-1 text-brand-ink hover:underline font-medium disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${briefBusy ? 'animate-spin' : ''}`} />
                <span>刷新</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 bg-canvas/40">
          {briefBusy && !briefData ? (
            <div className="py-16 text-center text-xs text-stone-500 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在生成 MCP 接力授权指令...</span>
            </div>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-stone-800 bg-white rounded-xl border border-line p-4 select-all">
              {(briefPreviewMode === 'relay' ? activeRelay : activeFull) || '暂无可展示的接力指令内容'}
            </pre>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-line/80 bg-canvas flex items-center justify-between gap-3">
          <span className="text-[11px] text-stone-500">
            支持直接粘贴至 Claude Code / Cursor / Codex / Antigravity（通过 MCP 自动拉取全流程上下文）
          </span>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>
              关闭
            </Button>
            <Button
              variant="primary"
              disabled={briefBusy || dialectBusy || !(briefPreviewMode === 'relay' ? activeRelay : activeFull)}
              onClick={async () => {
                if (!briefData) return;
                const textToCopy = briefPreviewMode === 'relay' ? activeRelay : activeFull;
                try {
                  await navigator.clipboard.writeText(textToCopy);
                  onCopied();
                  onNotify(
                    briefPreviewMode === 'relay'
                      ? '已复制轻量 MCP 接力指令到剪贴板'
                      : '已复制完整离线指令包到剪贴板',
                    'success'
                  );
                } catch {
                  onNotify('复制失败，请手动全选文本框复制', 'error');
                }
              }}
            >
              {briefCopied ? <Check className="ui-check w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>
                {briefCopied
                  ? '已复制'
                  : briefPreviewMode === 'relay'
                    ? '复制轻量 MCP 接力指令'
                    : '复制完整离线指令包'}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
