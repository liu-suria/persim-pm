import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Loader2, LogOut, RefreshCw, ShieldCheck, Trash2, Users } from 'lucide-react';
import { api } from '../../lib/api';
import { confirmMessage } from '../../components/ui/feedback';

export function AdminSecurityCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof api.listSystemSessions>>['sessions']>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await api.listSystemSessions();
      setSessions(res.sessions);
    } catch {
      // non-admin or auth disabled
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRevokeOne = async (sid: string) => {
    setRevokingId(sid);
    try {
      await api.revokeSystemSession(sid);
      onNotify('已踢出该登录会话', 'success');
      await loadSessions();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '踢出会话失败', 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    const ok = await confirmMessage('确定强制其他所有在线设备重新登录吗？（会保留你当前的登录会话）', {
      confirmLabel: '强制其他设备下线',
      danger: true,
    });
    if (!ok) return;
    setRevokingId('all');
    try {
      const res = await api.revokeAllSystemSessions({ keepCurrent: true });
      onNotify(`已吊销 ${res.revokedCount} 个其他活跃会话`, 'success');
      await loadSessions();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '批量吊销会话失败', 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword) {
      onNotify('请填写当前密码与新密码', 'error');
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      onNotify('新密码长度需在 8～128 位之间', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      onNotify('两次输入的新密码不一致', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await api.changeAdminPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('管理员密码已更新', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '修改密码失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await api.authLogout();
      window.location.reload();
    } catch (err) {
      setLoggingOut(false);
      onNotify(err instanceof Error ? err.message : '退出登录失败', 'error');
    }
  };

  return (
    <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand" />
            <span>管理员账号与安全</span>
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            修改当前工作台管理员登录密码，或安全退出当前登录会话。
          </p>
        </div>
        <button
          type="button"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 disabled:opacity-60 text-rose-700 px-3.5 py-2 text-xs font-semibold transition shrink-0"
        >
          {loggingOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
          <span>退出登录</span>
        </button>
      </div>

      <form onSubmit={handleChangePassword} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">当前密码 *</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="输入当前管理员密码"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">新密码 *</label>
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="至少 8 位新密码"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-stone-700">确认新密码 *</label>
            <input
              type="password"
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="再次输入新密码"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-line/70">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-60 text-white px-4 py-2 text-xs font-semibold transition"
          >
            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
            <span>修改管理员密码</span>
          </button>
        </div>
      </form>

      {/* Active Sessions Management (v1.0.10) */}
      <div className="pt-4 border-t border-line/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-stone-800 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-brand" />
            <span>活跃登录会话（共 {sessions.length} 个）</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSessions()}
              disabled={loadingSessions}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] text-stone-600 hover:bg-canvas"
            >
              <RefreshCw className={`w-3 h-3 ${loadingSessions ? 'animate-spin' : ''}`} />
              <span>刷新</span>
            </button>
            <button
              type="button"
              disabled={revokingId !== null || sessions.length === 0}
              onClick={() => void handleRevokeOthers()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>强制其他设备下线</span>
            </button>
          </div>
        </div>
        {sessions.length > 0 && (
          <div className="divide-y divide-line/60 rounded-xl border border-line/80 bg-canvas/40 max-h-44 overflow-y-auto">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
                <div className="min-w-0">
                  <span className="font-semibold text-stone-800">{s.displayName || s.username}</span>
                  <span className="ml-1.5 font-mono text-stone-400">({s.role})</span>
                  {s.isCurrent && (
                    <span className="ml-2 rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                      当前会话
                    </span>
                  )}
                  <div className="text-[10px] text-stone-400 font-mono">
                    创建：{s.createdAt.slice(0, 19).replace('T', ' ')} · 过期：{s.expiresAt.slice(0, 10)}
                  </div>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    disabled={revokingId === s.id}
                    onClick={() => void handleRevokeOne(s.id)}
                    className="shrink-0 text-rose-600 hover:underline font-semibold disabled:opacity-40"
                  >
                    踢出
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
