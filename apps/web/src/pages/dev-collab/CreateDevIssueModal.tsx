import { useState, type FormEvent } from 'react';
import { Bug, X } from 'lucide-react';
import { api, type DevIssueCategory, type DevIssueItem, type DevIssueTrack } from '../../lib/api';
import { TRACK_LABELS, CATEGORY_META } from './issue-labels';
import { Button } from '../../components/ui/Button';
import { errorText } from '../../lib/error-text';

export function CreateDevIssueModal({
  open,
  projectId,
  onClose,
  onCreated,
}: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onCreated: (issue: DevIssueItem) => void;
}) {
  const [fromTrack, setFromTrack] = useState<DevIssueTrack>('frontend');
  const [toTrack, setToTrack] = useState<DevIssueTrack>('product');
  const [category, setCategory] = useState<DevIssueCategory>('api_gap');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('请输入问题标题');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createDevIssue(projectId, {
        fromTrack,
        toTrack,
        category,
        title: title.trim(),
        description: description.trim(),
        body: description.trim(),
      });
      setTitle('');
      setDescription('');
      onCreated(created);
      onClose();
    } catch (err) {
      setError(errorText(err, '登记联调问题失败'));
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
            <Bug className="w-4 h-4 text-sky-600" />
            <h2 className="text-sm font-semibold text-stone-900">新建联调问题</h2>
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
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">发起方</label>
              <select
                value={fromTrack}
                onChange={(e) => setFromTrack(e.target.value as DevIssueTrack)}
                className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs focus:border-brand focus:outline-none"
              >
                {(Object.keys(TRACK_LABELS) as DevIssueTrack[]).map((k) => (
                  <option key={k} value={k}>
                    {TRACK_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">协同目标方</label>
              <select
                value={toTrack}
                onChange={(e) => setToTrack(e.target.value as DevIssueTrack)}
                className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs focus:border-brand focus:outline-none"
              >
                {(Object.keys(TRACK_LABELS) as DevIssueTrack[]).map((k) => (
                  <option key={k} value={k}>
                    {TRACK_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">问题类型</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DevIssueCategory)}
                className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-2 text-xs focus:border-brand focus:outline-none"
              >
                {(Object.keys(CATEGORY_META) as DevIssueCategory[]).map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_META[k].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">问题标题 *</label>
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：订单详情接口缺少优惠券抵扣明细字段"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">详细说明与复现上下文</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="补充涉及的接口路径、原型页面或建议处理方案..."
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-stone-100 bg-canvas/70 flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} type="submit" disabled={busy}>
            <span>提交联调问题</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
