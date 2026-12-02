import { useEffect, useState, type FormEvent } from 'react';
import { Globe, X } from 'lucide-react';
import { api, type ProjectSpecItem } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

export function ApiDocModal({
  open,
  projectId,
  initialDoc,
  onClose,
  onSaved,
}: {
  open: boolean;
  projectId: string;
  initialDoc: ProjectSpecItem | null;
  onClose: () => void;
  onSaved: (doc: ProjectSpecItem, isEdit: boolean) => void;
}) {
  const isEdit = Boolean(initialDoc);
  const [typeLabel, setTypeLabel] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialDoc) {
      setTypeLabel(String(initialDoc.value?.type ?? initialDoc.label ?? ''));
      setUrl(String(initialDoc.value?.url ?? ''));
      setNote(typeof initialDoc.value?.note === 'string' ? initialDoc.value.note : '');
    } else {
      setTypeLabel('');
      setUrl('');
      setNote('');
    }
    setError(null);
  }, [open, initialDoc]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedType = typeLabel.trim();
    const cleanedUrl = url.trim();
    if (!cleanedType) {
      setError('请输入文档或产品端名称（例如：运营后台、小程序）');
      return;
    }
    if (!cleanedUrl || !/^https?:\/\//i.test(cleanedUrl)) {
      setError('请输入以 http:// 或 https:// 开头的完整接口文档地址');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const valuePayload = {
        type: cleanedType,
        url: cleanedUrl,
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      if (initialDoc) {
        const updated = await api.updateProjectSpec(projectId, initialDoc.id, {
          label: cleanedType,
          value: valuePayload,
        });
        onSaved(updated, true);
      } else {
        const created = await api.createProjectSpec(projectId, {
          kind: 'api_doc',
          key: `api-doc-${Date.now()}`,
          label: cleanedType,
          value: valuePayload,
        });
        onSaved(created, false);
      }
      onClose();
    } catch (err) {
      setError(errorText(err, '保存接口文档链接失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-lg rounded-2xl border border-stone-200 bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-semibold text-stone-900">
              {isEdit ? '编辑外部接口文档链接' : '添加外部接口文档链接'}
            </h2>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="关闭" onClick={onClose} />
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              产品端 / 文档名称 *
            </label>
            <input
              type="text"
              autoFocus
              value={typeLabel}
              onChange={e => setTypeLabel(e.target.value)}
              placeholder="例如：运营后台、小程序、服务商后台 Swagger"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              接口文档 URL（支持局域网 IP / Knife4j doc.html / Apifox）*
            </label>
            <input
              type="url"
              value={url}
              onChange={e => setUrl(e.target.value)}
              placeholder="例如：https://api-docs.example.com/doc.html"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              环境说明 / 备注（可选）
            </label>
            <input
              type="text"
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="例如：办公室内网或连接公司 VPN 后访问"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-stone-100 bg-canvas/70 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} type="submit" disabled={busy}>
            <span>{isEdit ? '保存修改' : '添加文档链接'}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
