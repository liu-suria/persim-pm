import { useRef } from 'react';
import { Check, Copy, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import type { WorkOrderBriefResult } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { copyText } from '../../lib/clipboard';
import { Overlay } from '../../components/ui/Overlay';
import { BriefBudgetBar } from './detail/BriefBudgetBar';

interface WorkOrderBriefModalProps {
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

  const hasFullBrief = Boolean(briefData?.brief);
  const showFull = briefPreviewMode === 'full' && hasFullBrief;
  const activeText = showFull ? (briefData?.brief ?? '') : (briefData?.relayPrompt ?? '');

  return (
    <Overlay onDismiss={onClose}>
      <div className="relative w-full max-w-2xl max-h-[80vh] flex flex-col rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-brand shrink-0" />
            <h3 className="text-sm font-bold text-stone-900 truncate">
              {showFull ? '完整简报' : '接力指令'} · {orderTitle}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasFullBrief && (
              <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => onChangeMode('relay')}
                  className={`px-2 py-0.5 rounded-md font-medium transition ${
                    !showFull ? 'bg-stone-900 text-white' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  接力指令
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMode('full')}
                  className={`px-2 py-0.5 rounded-md font-medium transition ${
                    showFull ? 'bg-stone-900 text-white' : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  完整简报
                </button>
              </div>
            )}
            {briefData?.version && briefData.versions && briefData.versions.length > 1 && (
              <select
                aria-label="查看简报版本"
                value={briefData.version.id}
                onChange={event => {
                  selectedVersion.current = event.target.value;
                  void onRefresh(selectedVersion.current);
                }}
                className="rounded-lg border border-line bg-white px-2 py-1 text-[11px] font-medium text-stone-700"
              >
                {briefData.versions.map(version => (
                  <option key={version.id} value={version.id}>v{version.number}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={briefBusy}
              onClick={() => void onRefresh(selectedVersion.current)}
              className="inline-flex items-center gap-1 text-[11px] text-stone-500 hover:text-brand-ink font-medium disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${briefBusy ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 bg-canvas/40 space-y-3">
          {briefBusy && !briefData ? (
            <div className="py-12 text-center text-xs text-stone-500 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-brand" />
              <span>正在生成接力指令...</span>
            </div>
          ) : (
            <>
              <BriefBudgetBar displayedText={activeText} briefText={briefData?.brief} />
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-stone-800 bg-white rounded-xl border border-line p-4 select-all">
                {activeText || '暂无可展示的接力指令'}
              </pre>
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-line/80 bg-canvas flex items-center justify-between gap-3">
          <span className="text-[11px] text-stone-400 tabular-nums">
            {activeText ? `${activeText.length} 字符` : ''}
          </span>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>关闭</Button>
            <Button
              variant="primary"
              disabled={briefBusy || !activeText}
              onClick={async () => {
                if (!briefData) return;
                const fresh = await onRefresh(selectedVersion.current);
                if (!fresh) return;
                const payload = showFull ? fresh.brief : fresh.relayPrompt;
                try {
                  if (!(await copyText(payload))) throw new Error('复制失败');
                  onCopied();
                  onNotify(showFull ? '已复制完整简报' : '已复制接力指令', 'success');
                } catch {
                  onNotify('复制失败，请手动全选复制', 'error');
                }
              }}
            >
              {briefCopied ? <Check className="ui-check w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{briefCopied ? '已复制' : showFull ? '复制完整简报' : '复制接力指令'}</span>
            </Button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}
