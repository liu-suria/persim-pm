import { useEffect, useState } from 'react';
import { KeyRound, Loader2, X } from 'lucide-react';
import { requestJson } from '../lib/api/client';
import { errorText } from '../lib/error-text';

interface ReviewPasswordModalProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  brandColor: string;
  onSuccess: (msg: string) => void;
}

export function ReviewPasswordModal({
  open,
  onClose,
  projectId,
  brandColor,
  onSuccess,
}: ReviewPasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The modal stays mounted after its first open; typed passwords must not survive a close.
  useEffect(() => {
    if (open) return;
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError('请输入当前密码');
      return;
    }
    if (newPassword.trim().length < 4) {
      setError('新密码长度不能少于 4 位');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    setSubmitting(true);
    try {
      await requestJson(`/api/projects/${encodeURIComponent(projectId)}/review-password`, {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onClose();
      onSuccess('密码已修改，下次登录请使用新密码');
    } catch (err) {
      setError(errorText(err, '修改密码失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ui-overlay ui-overlay-solo fixed inset-0 z-[1500] flex items-center justify-center bg-[#0f172a]/40 p-4"
      onClick={(e) => {
        // v2.13: clicking the backdrop (and Esc, via overlay-behavior) closes like every other dialog.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#e2e8f0] bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#f1f5f9]">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-review-700" />
            <h3 className="text-sm font-bold text-[#0f172a]">修改登录密码</h3>
          </div>
          <button aria-label="关闭" title="关闭"
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#475569]">当前密码</label>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="请输入当前密码"
              className="w-full rounded-lg border border-[#cbd5e1] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:outline-none"
              autoFocus
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#475569]">新密码（至少 4 位）</label>
            <input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="请输入新密码"
              className="w-full rounded-lg border border-[#cbd5e1] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#475569]">确认新密码</label>
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="请再次输入新密码"
              className="w-full rounded-lg border border-[#cbd5e1] px-3 py-2 text-xs text-[#0f172a] focus:border-[#0f172a] focus:outline-none"
            />
          </div>
          {error && <div className="text-xs font-medium text-rose-600">{error}</div>}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#e2e8f0] px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#f8fafc]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--review-solid, #ab4429)' }}
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认修改
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
