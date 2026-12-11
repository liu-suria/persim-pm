import { ArrowRight, Check, CheckCircle2, Copy, Terminal } from 'lucide-react';
import type { WorkOrderItem } from '../../../lib/api';

interface CreateWorkOrderSuccessStepProps {
  createdOrder: WorkOrderItem | null;
  relayPrompt: string;
  copied: boolean;
  busy: boolean;
  filesBusy: boolean;
  loadingBrief: boolean;
  error: string | null;
  onCopyRelay: () => Promise<void>;
  onRetryBrief: () => void;
  onClose: () => Promise<void>;
}

export function CreateWorkOrderSuccessStep({
  createdOrder,
  relayPrompt,
  copied,
  busy,
  filesBusy,
  loadingBrief,
  error,
  onCopyRelay,
  onRetryBrief,
  onClose,
}: CreateWorkOrderSuccessStepProps) {
  return (
    <div className="ui-fade flex-1 flex flex-col min-h-0">
      <div className="flex-1 p-5 space-y-4 overflow-y-auto">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-semibold">协作工单「{createdOrder?.title}」已创建</span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700">
              <Terminal className="w-3.5 h-3.5 text-brand" />
              <span>MCP 接力指令</span>
            </span>
            <button
              type="button"
              disabled={!createdOrder || busy || loadingBrief || !relayPrompt}
              onClick={() => void onCopyRelay()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-soft hover:bg-brand-soft-hover text-brand-ink px-3 py-1.5 text-xs font-semibold transition"
            >
              {copied ? <Check className="ui-check w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? '已复制接力指令' : '一键复制给 Agent'}</span>
            </button>
          </div>
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
          {loadingBrief && <p role="status" className="text-xs text-stone-600">正在读取工单简报…</p>}
          {!loadingBrief && !relayPrompt && (
            <button type="button" onClick={onRetryBrief} className="text-xs font-semibold text-brand">
              重新读取简报
            </button>
          )}
          <textarea
            aria-label="工单简报正文"
            readOnly
            rows={10}
            value={relayPrompt}
            className="w-full rounded-xl border border-line bg-canvas p-3 font-mono text-[11px] leading-relaxed text-stone-800 focus:outline-none"
          />
        </div>
      </div>

      <div className="px-5 py-3.5 border-t border-stone-100 bg-canvas/80 flex justify-end">
        <div>
          <button
            type="button"
            disabled={busy || filesBusy}
            onClick={() => void onClose()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand hover:bg-brand-hover text-white px-4 py-2 text-xs font-semibold shadow-xs transition"
          >
            <span>进入协作工单详情</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
