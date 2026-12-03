import { useEffect, useState } from 'react';
import { Archive, Download } from 'lucide-react';
import { errorText, type UiLibraryArchiveSummary } from '@persim/shared';
import { api } from '../../lib/api';
import { requestFile } from '../../lib/api/client';
import { ApiError } from '../../lib/api-types';
import { saveBlob } from '../../lib/download';
import { formatBytes, formatTimestamp } from '../../lib/format';
import { Button } from '../../components/ui/Button';

/**
 * ADR-025: UI libraries of deleted endpoints, kept on the server for 90 days. Only admins and PMs
 * may read them; for anyone else the server answers 403 and the panel stays hidden.
 */
export function UiLibraryArchivesPanel({ projectId, refreshKey, onNotify }: {
  projectId: string;
  /** Changes after an endpoint is deleted, so a new archive shows up. */
  refreshKey: number;
  onNotify: (message: string, tone: 'success' | 'error') => void;
}) {
  const [archives, setArchives] = useState<UiLibraryArchiveSummary[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setArchives([]);
    api.listUiLibraryArchives(projectId)
      .then(res => { if (current) setArchives(res.archives); })
      .catch((err: unknown) => {
        if (current && !(err instanceof ApiError && err.status === 403)) onNotify(errorText(err, '读取界面库归档失败'), 'error');
      });
    return () => { current = false; };
    // onNotify is a page-level callback; re-reading on its identity would repeat the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read only when the project or a delete changes
  }, [projectId, refreshKey]);

  if (archives.length === 0) return null;

  const download = async (archive: UiLibraryArchiveSummary) => {
    setBusyId(archive.id);
    try {
      const res = await requestFile(api.uiLibraryArchiveUrl(projectId, archive.id));
      saveBlob(await res.blob(), `ui-library-${archive.endpointCode}-archive.json`);
    } catch (err) {
      onNotify(errorText(err, '下载界面库归档失败'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-label="已删除产品端的界面库归档" className="space-y-2 rounded-xl border border-line bg-white p-4">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <Archive className="h-4 w-4" /> 已删除产品端的界面库归档
      </h3>
      <p className="text-xs text-stone-500">删除产品端时，服务器会保存一份完整的界面库（草稿、全部版本和待补记录），保留 90 天，管理员和产品经理可下载。</p>
      <ul className="divide-y divide-line">
        {archives.map(archive => (
          <li key={archive.id} className="flex items-center justify-between gap-3 py-2 text-xs">
            <span className="min-w-0">
              <span className="font-medium">{archive.endpointName}</span>
              <span className="ml-1.5 text-stone-500">
                {archive.endpointCode} · {archive.publishedVersion ? `已发布到 v${archive.publishedVersion}` : '未发布'} · {archive.itemCount} 个条目
                {archive.gapCount ? ` · ${archive.gapCount} 条待补` : ''} · {formatBytes(archive.sizeBytes)}
              </span>
              <span className="block text-stone-400">
                {formatTimestamp(archive.createdAt)} 由 {archive.deletedBy || '未知'} 删除 · 保留到 {formatTimestamp(archive.expiresAt)}
              </span>
            </span>
            <Button icon={Download} loading={busyId === archive.id} onClick={() => void download(archive)}>
              下载
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
