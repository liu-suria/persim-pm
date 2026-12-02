import { useRef } from 'react';
import { Check, Copy, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import type { WorkOrderBriefResult } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { copyText } from '../../lib/clipboard';

export interface WorkOrderBriefModalProps {
  open: boolean;
  workOrderId?: string;
  orderTitle: string;
  briefData: WorkOrderBriefResult | null;
  briefBusy: boolean;
  briefCopied: boolean;
  briefPreviewMode: 'relay' | 'full';
  onChangeMode: (mode: 'relay' | 'full') => void;
  onRefresh: (versionId?: string) => Promise<WorkOrderBriefResult | null>;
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
  const selectedVersion = useRef<string | undefined>(undefined);
  const briefData = incomingBrief?.workOrderId === workOrderId ? incomingBrief : null;
  if (!open) return null;

  const activeRelay = briefData?.relayPrompt ?? '';
  const activeFull = briefData?.fullBrief ?? '';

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
              完整简报包含当前任务、适用规则和验收依据，可直接交给任意模型。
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
                轻量 MCP 接力指令（{activeRelay.length} 字符）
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
                完整工单简报（{activeFull.length} 字符）
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {briefData.version && <label>已确认简报 <select aria-label="查看简报版本" value={briefData.version.id}
                onChange={event => { selectedVersion.current = event.target.value; void onRefresh(selectedVersion.current); }}>
                {briefData.versions?.map(version => <option key={version.id} value={version.id}>v{version.number}</option>)}
              </select></label>}
              <span className="px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink border border-brand-border font-semibold">
                已匹配 {briefData.promptCount} 条阶段提示词
              </span>
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                {briefData.annotationCount} 条 原型画布评论
              </span>
              <button
                type="button"
                disabled={briefBusy}
                onClick={() => void onRefresh(selectedVersion.current)}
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
            接入 MCP 后，Agent 可同步读取工单进度并回写结果。
          </span>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>
              关闭
            </Button>
            <Button
              variant="primary"
              disabled={briefBusy || !(briefPreviewMode === 'relay' ? activeRelay : activeFull)}
              onClick={async () => {
                if (!briefData) return;
                const fresh = await onRefresh(selectedVersion.current);
                if (!fresh) return;
                if (fresh.version?.id !== briefData.version?.id) {
                  onNotify('简报已重新签发，请核对新版本后复制', 'info');
                  return;
                }
                const textToCopy = briefPreviewMode === 'relay' ? fresh.relayPrompt : fresh.fullBrief;
                try {
                  if (!(await copyText(textToCopy))) throw new Error('复制失败');
                  onCopied();
                  onNotify(
                    briefPreviewMode === 'relay'
                      ? '已复制轻量 MCP 接力指令到剪贴板'
                      : '已复制完整工单简报到剪贴板',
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
                    : '复制完整工单简报'}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
