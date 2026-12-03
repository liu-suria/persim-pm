import { copyText } from '../../lib/clipboard';
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Package, Terminal } from 'lucide-react';
import type { RequirementItem } from '@persim/shared';
import { api } from '../../lib/api';
import { useFlash } from '../../hooks/useFlash';
import { errorText } from '@persim/shared';
import { requestFile } from '../../lib/api/client';
import { ApiError } from '../../lib/api-types';

interface SpecPackTabProps {
  projectId: string;
  requirements?: Pick<RequirementItem, 'id' | 'code' | 'title' | 'confirmedVersion'>[];
  snapshotId: string;
  versionLabel: string | null;
  onRefresh: () => Promise<void>;
}

export function SpecPackTab({ projectId, requirements = [], snapshotId, versionLabel, onRefresh }: SpecPackTabProps) {
  const [selectedReqId, setSelectedReqId] = useState<string>('');
  const [copiedCmd, flashCopiedCmd] = useFlash(false);
  const command = useRef<HTMLElement>(null);
  const [copyError, setCopyError] = useState(false);
  const [pack, setPack] = useState<{ id: string; href: string; filename: string } | null>(null);
  const [packError, setPackError] = useState('');
  const selected = requirements.find(r => r.id === selectedReqId);
  useEffect(() => {
    setPack(null);
    setPackError('');
    if (!selected) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function prepare(id: string) {
      try {
        const res = await requestFile(api.specPackUrl(projectId, true, id, snapshotId), { signal: controller.signal })
          .catch((err: unknown) => {
            throw err instanceof ApiError && err.status === 409 ? new Error('正式快照已切换，请刷新后重新选择。') : err;
          });
        const html = await res.text();
        if (controller.signal.aborted) return;
        // Validate the bytes that will actually be delivered, even if the active release changed.
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const entries = doc.querySelectorAll('[data-requirement-id]');
        if (entries.length !== 1 || entries[0].getAttribute('data-requirement-id') !== id)
          throw new Error('当前交付包未包含所选需求，请刷新后重新选择。');
        objectUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        const filename = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/i)?.[1] || 'spec-pack.html';
        setPack({ id, href: objectUrl, filename });
      } catch (err) {
        if (!controller.signal.aborted) setPackError(errorText(err, '交付包读取失败'));
      }
    }
    void prepare(selected.id);
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [projectId, selected, snapshotId]);
  const scopedPack = pack?.id === selectedReqId ? pack : null;
  const confirmedCount = requirements.filter((r) => r.confirmedVersion > 0).length;
  const syncCmd = 'node proto-sync.mjs --token <DEV_TOKEN>';

  const handleCopyCmd = async () => {
    setCopyError(false);
    if (await copyText(syncCmd)) {
      flashCopiedCmd(true);
    } else if (command.current) {
      const range = document.createRange();
      range.selectNodeContents(command.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setCopyError(true);
    }
  };

  return (
    <div className="space-y-5">
      {/* Spec Pack Export Card */}
      <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Package className="w-5 h-5 text-brand" />
              <h2 className="text-base font-bold text-stone-900">单文件评审交付包</h2>
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums">
                {versionLabel && `快照 ${versionLabel} · `}{confirmedCount} / {requirements.length} 条需求已定稿
              </span>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed max-w-2xl">
              下载定稿 PRD、随正式快照冻结的结构化验收清单、原型页面清单和导出时已发布的接口契约。需要运行原型时，可使用下方同步脚本。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              aria-disabled={Boolean(selectedReqId && !scopedPack)}
              href={selectedReqId ? scopedPack?.href : api.specPackUrl(projectId, false, undefined, snapshotId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-ink hover:bg-brand-deep text-white px-4 py-2.5 text-xs font-semibold shadow-xs transition"
            >
              <span>预览评审交付包</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              aria-disabled={Boolean(selectedReqId && !scopedPack)}
              href={selectedReqId ? scopedPack?.href : api.specPackUrl(projectId, true, undefined, snapshotId)}
              download={scopedPack?.filename || true}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white hover:bg-canvas text-stone-800 px-4 py-2.5 text-xs font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>下载交付包</span>
            </a>
          </div>
        </div>

        {packError && <div role="alert" className="text-xs">{packError} <button type="button" onClick={() => void onRefresh()}>刷新</button></div>}
        {selectedReqId && !scopedPack && !packError && <span role="status" className="text-xs">正在读取所选需求的交付包…</span>}
        {/* Scoped Export Selector */}
        <div className="pt-3 border-t border-line/70 flex flex-col sm:flex-row sm:items-center gap-2.5">
          <label className="text-xs font-semibold text-stone-700 shrink-0">导出范围：</label>
          <select
            value={selectedReqId}
            onChange={(e) => setSelectedReqId(e.target.value)}
            className="w-full sm:max-w-md rounded-xl border border-line bg-canvas/60 focus:bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
          >
            <option value="">全项目规格包（授权范围内的需求与页面清单）</option>
            {requirements.map((req) => (
              <option key={req.id} value={req.id}>
                [{req.code}] {req.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Zero-Dependency Local Sync CLI Card (proto-sync.mjs) */}
      <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Terminal className="w-5 h-5 text-brand" />
              <h2 className="text-base font-bold text-stone-900">本地规格与原型同步脚本（proto-sync.mjs）</h2>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed max-w-2xl">
              零依赖 Node.js 脚本，研发可在代码仓库中一键将已确认的 PRD、原型 HTML、OpenAPI 契约与端样式同步至本地 <code className="font-mono">.proto-spec/</code> 目录。
            </p>
          </div>
          <a
            href={api.protoSyncScriptUrl(projectId)}
            download="proto-sync.mjs"
            className="inline-flex items-center gap-1.5 rounded-xl border border-brand-border bg-brand-soft hover:bg-brand-soft-hover text-brand-ink px-4 py-2.5 text-xs font-semibold shrink-0 transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>下载 proto-sync.mjs</span>
          </a>
        </div>

        <div className="rounded-xl border border-line bg-canvas/80 px-3.5 py-2.5 flex items-center justify-between gap-3">
          {copyError && <span role="alert" className="text-xs">请手动复制所选命令。</span>}
          <code ref={command} className="font-mono text-xs text-brand-ink truncate">{syncCmd}</code>
          <button
            type="button"
            onClick={() => void handleCopyCmd()}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-white hover:border-brand-border hover:text-brand-ink px-2.5 py-1 text-[11px] font-semibold text-stone-600 shrink-0 transition"
          >
            {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCmd ? '已复制' : '复制命令'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
