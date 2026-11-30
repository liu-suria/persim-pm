import { createRequestId } from '../lib/request-id';
import { useRef, useState } from 'react';
import { FolderPlus, X } from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { confirmMessage } from './ui/feedback';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/Button';

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (project: ProjectSummary) => void;
}

const PRESET_COLORS = ['#4F46E5', '#059669', '#D97706', '#E11D48', '#0284C7', '#7C3AED'];

export function NewProjectModal({ open, onClose, onCreated }: NewProjectModalProps) {
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [summary, setSummary] = useState('');
  const [brandColor, setBrandColor] = useState('#4F46E5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sending = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [requestId] = useState(createRequestId);
  const hasInput = Boolean(name || company || summary || brandColor !== PRESET_COLORS[0]);
  const dismiss = async () => {
    if (sending.current) return;
    if (hasInput && !await confirmMessage(uncertain
      ? '关闭后可以在项目列表核对创建结果。现在关闭吗？'
      : '放弃刚才填写的项目资料？', { confirmLabel: '关闭', cancelLabel: '继续填写' })) return;
    if (!sending.current) onClose();
  };
  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending.current) return;
    if (!name.trim()) {
      setError('请输入项目名称');
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const project = await api.createProject({
        requestId,
        name: name.trim(),
        company: company.trim() || '自有产品',
        summary: summary.trim(),
        brandColor,
      });
      setName('');
      setCompany('');
      setSummary('');
      onCreated(project);
      onClose();
    } catch (err) {
      const unknown = !(err instanceof ApiError) || err.status >= 500;
      setUncertain(unknown);
      setError(unknown ? '还未收到创建结果。可以核对本次提交，系统会找回已创建的项目。' : err.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <div data-no-dirty-guard className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-stone-900/45" onClick={() => void dismiss()} />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-md rounded-2xl border border-stone-200 bg-white shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderPlus className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-semibold text-stone-900">新建产品项目</h2>
          </div>
          <Button variant="ghost" size="xs" icon={X} iconOnly disabled={busy} aria-label="关闭" onClick={() => void dismiss()} />
        </div>

        <fieldset disabled={busy || uncertain} className="p-5 space-y-4">
          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="new-project-name" className="block text-xs font-semibold text-stone-700 mb-1">项目名称 *</label>
            <input
              id="new-project-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：柿柿 AI 门店运营系统"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="new-project-company" className="block text-xs font-semibold text-stone-700 mb-1">所属公司 / 业务线</label>
            <input
              id="new-project-company"
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="例如：零售数字化团队"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="new-project-summary" className="block text-xs font-semibold text-stone-700 mb-1">一句话简介</label>
            <textarea
              id="new-project-summary"
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="说明本项目的核心业务目标..."
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">评审站品牌色</label>
              <div className="flex items-center gap-1.5">
                {PRESET_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setBrandColor(hex)}
                    className={`w-6 h-6 rounded-full transition ${
                      brandColor === hex ? 'ring-2 ring-offset-2 ring-slate-900 scale-105' : ''
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={hex}
                    aria-pressed={brandColor === hex}
                  />
                ))}
              </div>
            </div>
          </div>
        </fieldset>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-canvas/70 flex items-center justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => void dismiss()}>
            取消
          </Button>
          <Button variant="primary" loading={busy} type="submit" disabled={busy}>
            <span>{uncertain ? '核对此次创建' : '创建项目'}</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
