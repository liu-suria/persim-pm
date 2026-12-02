import { useEffect, useState, type FormEvent } from 'react';
import { FileCode2, X } from 'lucide-react';
import { api, type ApiContractItem } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

const SAMPLE_OPENAPI_SPEC = `{
  "openapi": "3.1.0",
  "info": {
    "title": "Core Business API",
    "version": "1.0.0"
  },
  "paths": {
    "/api/v1/orders": {
      "get": { "summary": "查询订单列表" },
      "post": { "summary": "创建新订单" }
    },
    "/api/v1/orders/{id}/status": {
      "patch": { "summary": "更新订单履约状态" }
    }
  }
}`;

export function PublishContractModal({
  open,
  projectId,
  initialContract,
  onClose,
  onSaved,
}: {
  open: boolean;
  projectId: string;
  initialContract: ApiContractItem | null;
  onClose: () => void;
  onSaved: (contract: ApiContractItem, isEdit: boolean) => void;
}) {
  const isEdit = Boolean(initialContract);
  const [title, setTitle] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [format, setFormat] = useState<'json' | 'yaml'>('json');
  const [specText, setSpecText] = useState(SAMPLE_OPENAPI_SPEC);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialContract) {
      setTitle(initialContract.title || initialContract.name || '');
      setVersion(initialContract.version || '1.0.0');
      setFormat(initialContract.format === 'yaml' ? 'yaml' : 'json');
      setSpecText(initialContract.specText || initialContract.specContent || '');
    } else {
      setTitle('');
      setVersion('1.0.0');
      setFormat('json');
      setSpecText(SAMPLE_OPENAPI_SPEC);
    }
    setError(null);
  }, [open, initialContract]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('请输入契约名称');
      return;
    }
    if (!specText.trim()) {
      setError('请粘贴 OpenAPI JSON 或 YAML 规范内容');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (initialContract) {
        const updated = await api.updateContract(initialContract.id, {
          title: title.trim(),
          version: version.trim() || '1.0.0',
          format,
          specText: specText.trim(),
        });
        onSaved(updated, true);
      } else {
        const created = await api.createContract(projectId, {
          title: title.trim(),
          version: version.trim() || '1.0.0',
          format,
          specText: specText.trim(),
          status: 'published',
        });
        onSaved(created, false);
      }
      onClose();
    } catch (err) {
      setError(errorText(err, isEdit ? '更新契约失败' : '发布契约失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-xl rounded-2xl border border-stone-200 bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-stone-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-semibold text-stone-900">
              {isEdit ? '编辑 OpenAPI 接口契约' : '发布 OpenAPI 接口契约'}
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-stone-700 mb-1">契约名称 *</label>
              <input
                type="text"
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：门店订单与履约服务 API"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">版本号</label>
              <input
                type="text"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0.0"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-stone-700">OpenAPI 规范内容 *</label>
            <div className="inline-flex rounded-lg border border-stone-200 bg-canvas p-0.5">
              {(['json', 'yaml'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase transition ${
                    format === fmt ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-500'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={10}
            value={specText}
            onChange={(e) => setSpecText(e.target.value)}
            className="w-full rounded-xl border border-stone-200 bg-canvas px-3 py-2 text-xs font-mono text-stone-800 focus:bg-white focus:border-brand focus:outline-none"
          />
        </div>

        <div className="px-5 py-3.5 border-t border-stone-100 bg-canvas/70 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} type="submit" disabled={busy}>
            <span>{isEdit ? '保存修改' : '发布契约'}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
