import { useRef, useState, type ChangeEvent, type ClipboardEvent, type MutableRefObject } from 'react';
import type { WorkOrderAttachmentItem } from '../../lib/api';
import { ApiError, api } from '../../lib/api';
import { confirmMessage } from '../../components/ui/feedback';
import { readFileAsDataUrl } from '../../lib/files';
import { errorText } from '../../lib/error-text';

/**
 * Reference files of a work-order draft, stored on the server as they are added. Each file
 * succeeds or fails on its own; a removal whose response was lost still counts as removed.
 * `isBusy()` and `current()` read the live state for submit paths that must not use a stale render.
 */
export function useDraftAttachments({ projectId, submitting, mounted, setError }: {
  projectId: string;
  submitting: MutableRefObject<boolean>;
  mounted: MutableRefObject<boolean>;
  setError: (update: string | null | ((previous: string | null) => string | null)) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<WorkOrderAttachmentItem[]>([]);
  const attachmentList = useRef<WorkOrderAttachmentItem[]>([]);
  const pendingFiles = useRef(0);
  const removing = useRef(new Set<string>());
  const [fileOperations, setFileOperations] = useState(0);
  const filesBusy = fileOperations > 0;

  function beginFileOperation() {
    if (!pendingFiles.current) setError(null);
    setFileOperations(++pendingFiles.current);
  }
  function finishFileOperation() {
    pendingFiles.current--;
    if (mounted.current) setFileOperations(pendingFiles.current);
  }
  function updateAttachments(next: WorkOrderAttachmentItem[]) {
    attachmentList.current = next;
    setAttachments(next);
  }

  const handleUploadFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (!arr.length || submitting.current || !mounted.current) return;
    beginFileOperation();
    // v2.14.x: each file stands on its own — a success shows up at once, a failure is named and the rest go on.
    const failed: string[] = [];
    try {
      for (const file of arr) {
        if (!mounted.current) return;
        if (file.size > 8 * 1024 * 1024) {
          failed.push(`「${file.name}」超过 8 MB`);
          continue;
        }
        try {
          const dataBase64 = await readFileAsDataUrl(file, `读取文件失败：${file.name}`);
          if (!mounted.current) return;
          const att = await api.uploadWorkOrderAttachment(projectId, {
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            dataBase64,
          });
          if (mounted.current) updateAttachments([...attachmentList.current, att]);
        } catch (err) {
          failed.push(`「${file.name}」${err instanceof Error ? `：${err.message}` : '上传失败'}`);
        }
      }
      if (mounted.current && failed.length > 0) {
        const message = `${failed.length} 个附件没有传上去：${failed.join('；')}。可重新选择这些文件再试。`;
        setError(previous => [previous, message].filter(Boolean).join('\n'));
      }
    } finally { finishFileOperation(); }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleUploadFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handlePasteInTextarea = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      void handleUploadFiles(pastedFiles);
    }
  };

  const handleRemoveAttachment = async (attId: string) => {
    if (submitting.current || removing.current.has(attId) || !mounted.current) return;
    removing.current.add(attId);
    beginFileOperation();
    try {
      if (!(await confirmMessage('删除附件？此文件将从本次工单中移除，需要时须重新上传。', { confirmLabel: '删除附件', danger: true })) || !mounted.current) return;
      try {
        await api.deleteWorkOrderAttachment(projectId, attId);
      } catch (error) {
        // A lost response may leave a successfully deleted attachment in the draft.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      if (mounted.current) updateAttachments(attachmentList.current.filter(a => a.id !== attId));
    } catch (err) {
      if (mounted.current) setError(errorText(err, '删除附件失败，请重试'));
    } finally {
      removing.current.delete(attId);
      finishFileOperation();
    }
  };

  return {
    attachments,
    filesBusy,
    fileInputRef,
    current: () => attachmentList.current,
    /** Starts a new draft without attachments. */
    reset: () => updateAttachments([]),
    isBusy: () => pendingFiles.current > 0,
    isRemoving: (id: string) => removing.current.has(id),
    handleUploadFiles,
    handleFileInputChange,
    handlePasteInTextarea,
    handleRemoveAttachment,
  };
}
