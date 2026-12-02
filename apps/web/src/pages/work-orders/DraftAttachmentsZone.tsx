import { FileText, Image as ImageIcon, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import { formatAttachmentSize } from '../../lib/format';
import type { useDraftAttachments } from './useDraftAttachments';

/** Drop zone, picker and list for a draft work order's reference files (state lives in useDraftAttachments). */
export function DraftAttachmentsZone({ files }: { files: ReturnType<typeof useDraftAttachments> }) {
  return (
    <div onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={e => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void files.handleUploadFiles(e.dataTransfer.files);
      }} className="rounded-xl border border-dashed border-stone-300 bg-stone-50/60 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-stone-700">
          <Paperclip className="w-3.5 h-3.5 text-brand" />
          <span>参考图片与文档（可选 · 自动解析并随工单持久化留存）</span>
        </div>
        <input
          ref={files.fileInputRef}
          type="file"
          multiple
          accept="image/*,.md,.txt,.json,.csv,.html,.xml,.pdf,.doc,.docx"
          onChange={files.handleFileInputChange}
          className="hidden"
        />
        <button
          type="button"
          disabled={files.filesBusy}
          onClick={() => files.fileInputRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 hover:border-brand/50 hover:text-stone-950 disabled:opacity-50 cursor-pointer"
        >
          {files.filesBusy ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Upload className="w-3 h-3" />
          )}
          <span>{files.filesBusy ? '正在处理附件…' : '上传图片 / 文件'}</span>
        </button>
      </div>

      {files.attachments.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {files.attachments.map((att) => (
            <div
              key={att.id}
              className="group flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-[11px] shadow-2xs"
            >
              {att.isImage ? (
                <img
                  src={att.url}
                  alt={att.fileName}
                  className="h-7 w-7 rounded object-cover border border-stone-100"
                />
              ) : (
                <span className="flex h-7 w-7 items-center justify-center rounded bg-amber-50 text-amber-700">
                  <FileText className="h-3.5 w-3.5" />
                </span>
              )}
              <div className="min-w-0 max-w-[160px]">
                <div className="truncate font-medium text-stone-800" title={att.fileName}>
                  {att.fileName}
                </div>
                <div className="text-[10px] text-stone-400">
                  {formatAttachmentSize(att.sizeBytes)}
                  {att.extractedText ? ' · 已解析文本' : att.isImage ? ' · 图片' : ''}
                </div>
              </div>
              <button aria-label="移除附件"
                type="button" disabled={files.isRemoving(att.id)}
                onClick={() => void files.handleRemoveAttachment(att.id)}
                className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                title="移除附件"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-[11px] text-stone-400">
          <ImageIcon className="w-3.5 h-3.5" />
          <span>支持拖入或上传竞品截图、手绘草图、Markdown/TXT/PDF 需求素材（≤ 8MB），也可在上方输入框直接粘贴截图</span>
        </div>
      )}
    </div>
  );
}
