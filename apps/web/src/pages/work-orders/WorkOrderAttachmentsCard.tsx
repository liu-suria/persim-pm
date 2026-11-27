import { useEffect, useState } from 'react';
import { Download, FileText, Paperclip } from 'lucide-react';
import { api, type WorkOrderAttachmentItem } from '../../lib/api';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function WorkOrderAttachmentsCard({
  projectId,
  workOrderId,
  compact = false,
}: {
  projectId: string;
  workOrderId: string;
  compact?: boolean;
}) {
  const [attachments, setAttachments] = useState<WorkOrderAttachmentItem[]>([]);

  useEffect(() => {
    let alive = true;
    void api
      .listWorkOrderAttachments(projectId, workOrderId)
      .then((list) => {
        if (alive) setAttachments(list);
      })
      .catch(() => {
        if (alive) setAttachments([]);
      });
    return () => {
      alive = false;
    };
  }, [projectId, workOrderId]);

  if (attachments.length === 0) return null;

  if (compact) {
    return (
      <div className="pt-3 border-t border-stone-100 space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500">
          <Paperclip className="h-3 w-3 text-brand" />
          <span>参考附件</span>
          <span className="rounded-full bg-stone-100 px-1.5 py-0.2 font-mono text-[10px] text-stone-500">
            {attachments.length}
          </span>
        </div>
        <div className="space-y-1.5">
          {attachments.map((att) => (
            <a
              key={att.id}
              href={att.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-center gap-2 rounded-lg border border-stone-200/80 bg-canvas/60 px-2.5 py-1.5 text-xs transition hover:border-brand/50 hover:bg-white"
            >
              {att.isImage ? (
                <img
                  src={att.url}
                  alt={att.fileName}
                  className="h-7 w-7 rounded object-cover border border-stone-200 shrink-0"
                />
              ) : (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-amber-50 text-amber-700 border border-amber-200/70">
                  <FileText className="h-3.5 w-3.5" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11.5px] font-medium text-stone-800 group-hover:text-brand">
                  {att.fileName}
                </div>
                <div className="text-[10px] text-stone-400">
                  {formatBytes(att.sizeBytes)}
                  {att.extractedText ? ' · 已解析文本' : ''}
                </div>
              </div>
              <Download className="h-3.5 w-3.5 shrink-0 text-stone-400 group-hover:text-brand" />
            </a>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-stone-200/90 bg-white p-4 shadow-2xs space-y-2.5">
      <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
        <Paperclip className="h-3.5 w-3.5 text-brand" />
        <span>工单参考附件</span>
        <span className="rounded-full bg-stone-100 px-1.5 py-0.2 font-mono text-[10px] text-stone-500">
          {attachments.length}
        </span>
      </div>
      <div className="flex flex-wrap gap-2.5">
        {attachments.map((att) => (
          <a
            key={att.id}
            href={att.url}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-center gap-2.5 rounded-xl border border-stone-200 bg-canvas/60 px-2.5 py-2 text-xs transition hover:border-brand/50 hover:bg-white"
          >
            {att.isImage ? (
              <img
                src={att.url}
                alt={att.fileName}
                className="h-11 w-11 rounded-lg object-cover border border-stone-200 shrink-0"
              />
            ) : (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 border border-amber-200/70">
                <FileText className="h-4 w-4" />
              </span>
            )}
            <div className="min-w-0 max-w-[200px]">
              <div className="truncate font-semibold text-stone-800 group-hover:text-brand">
                {att.fileName}
              </div>
              <div className="text-[10.5px] text-stone-400">
                {formatBytes(att.sizeBytes)}
                {att.extractedText ? ' · 已解析文本' : ''}
              </div>
            </div>
            <Download className="h-3.5 w-3.5 shrink-0 text-stone-400 group-hover:text-brand" />
          </a>
        ))}
      </div>
    </div>
  );
}
