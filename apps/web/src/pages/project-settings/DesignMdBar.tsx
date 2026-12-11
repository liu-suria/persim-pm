import { useMemo, useState } from 'react';
import { Check, Copy, Download, Eye, FileCode2, X } from 'lucide-react';
import {
  compileEndpointDesignMd,
  type ResolvedTokenSet,
} from '@persim/shared';
import { Overlay } from '../../components/ui/Overlay';
import { Button } from '../../components/ui/Button';
import { copyText } from '../../lib/clipboard';
import { saveTextFile } from '../../lib/download';
import { useFlash } from '../../hooks/useFlash';

interface DesignMdBarProps {
  projectName: string;
  endpointName: string;
  endpointCode?: string;
  endpointKind: string;
  resolved: ResolvedTokenSet;
  presetName?: string;
  extraNotes?: string;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function DesignMdBar({
  projectName,
  endpointName,
  endpointCode,
  endpointKind,
  resolved,
  presetName,
  extraNotes,
  onNotify,
}: DesignMdBarProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [copied, flashCopied] = useFlash(false);

  const designMd = useMemo(
    () =>
      compileEndpointDesignMd({
        projectName,
        endpointName,
        endpointKind,
        resolved,
        presetName,
        extraNotes: extraNotes?.trim() || undefined,
      }),
    [projectName, endpointName, endpointKind, resolved, presetName, extraNotes]
  );

  const handleCopy = async () => {
    const ok = await copyText(designMd);
    if (ok) {
      flashCopied(true);
      onNotify('已复制当前端 DESIGN.md 视觉规范', 'success');
    } else {
      onNotify('复制失败，请点击预览后手动复制', 'error');
    }
  };

  const handleDownload = () => {
    const slug = (endpointCode || endpointName || 'endpoint')
      .trim()
      .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    saveTextFile(designMd, `${slug || 'endpoint'}-DESIGN.md`, 'text/markdown;charset=utf-8');
    onNotify(`已下载 ${slug || 'endpoint'}-DESIGN.md`, 'success');
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-wash/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-brand" />
          <span className="truncate text-[11px] font-semibold text-ink">
            导出 / 复制 DESIGN.md
          </span>
          <span className="hidden text-[10px] text-ink-muted sm:inline">
            · 实时反映未保存调整
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-lg border border-line-control bg-white px-2 py-1 text-[11px] font-medium text-ink transition hover:border-line-strong hover:bg-canvas"
          >
            {copied ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3 text-ink-muted" />
            )}
            <span>{copied ? '已复制' : '复制 DESIGN.md'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 rounded-lg border border-line-control bg-white px-2 py-1 text-[11px] font-medium text-ink transition hover:border-line-strong hover:bg-canvas"
          >
            <Download className="h-3 w-3 text-ink-muted" />
            <span>下载 DESIGN.md</span>
          </button>
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-brand/30 bg-brand-soft/70 px-2 py-1 text-[11px] font-semibold text-brand-ink transition hover:bg-brand-soft"
          >
            <Eye className="h-3 w-3" />
            <span>预览</span>
          </button>
        </div>
      </div>

      {previewOpen && (
        <Overlay
          kind="dialog"
          tone="workbench"
          onDismiss={() => setPreviewOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${endpointName} DESIGN.md 预览`}
            className="relative z-10 flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <FileCode2 className="h-4 w-4 shrink-0 text-brand" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-ink">
                    DESIGN.md 实时预览 · {endpointName}
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    包含当前配色变量、WCAG 对比度、排版与动效契约，可直接提供给 AI 编程工具
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button onClick={() => void handleCopy()}>
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? '已复制' : '复制'}
                </Button>
                <Button onClick={handleDownload}>
                  <Download className="h-3.5 w-3.5" />
                  下载
                </Button>
                <button
                  type="button"
                  aria-label="关闭预览"
                  onClick={() => setPreviewOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-wash hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-wash/40 p-4">
              <pre className="whitespace-pre-wrap break-words rounded-xl border border-line bg-white p-4 font-mono text-[11.5px] leading-relaxed text-ink">
                {designMd}
              </pre>
            </div>
          </div>
        </Overlay>
      )}
    </>
  );
}
