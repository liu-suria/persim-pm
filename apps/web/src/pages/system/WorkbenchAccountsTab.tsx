import { workbenchScopeEditor } from '../../lib/api-normalizers';
import { confirmMessage, promptAction } from '../../components/ui/feedback';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { FolderLock, KeyRound, Plus, RefreshCw, ShieldOff, Trash2, UserCheck, UserX } from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { ApiError, api, type WorkbenchUser, type WorkbenchUserRole } from '../../lib/api';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { errorText } from '../../lib/error-text';

const ROLE_LABELS: Record<WorkbenchUserRole, string> = {
  admin: '管理员',
  pm: '产品经理',
  designer: '设计',
  dev: '研发',
  reviewer: '评审',
};

const ROLE_HINTS: Record<WorkbenchUserRole, string> = {
  admin: '全部权限，可管理工作台账号',
  pm: '可修改项目配置、字典、成员',
  designer: '日常编辑，不可改项目配置',
  dev: '日常编辑，不可改项目配置',
  reviewer: '日常查看与编辑，不可改项目配置',
};

const inputCls =
  'w-full rounded-lg border border-line bg-white px-3 py-2 text-[13px] text-stone-900 placeholder:text-stone-400 focus:border-brand focus:outline-none';

/**
 * v2.7.6: workbench account management (admin only). Before this, only the initial setup
 * could create a workbench user, so every account was an admin.
 */
export function WorkbenchAccountsTab({
  projects,
  onNotify,
}: {
  projects: ProjectSummary[];
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [scopeEditId, setScopeEditId] = useState<string | null>(null);
  const [scopeDraft, setScopeDraft] = useState<string[]>([]);
  const [scopeModeDraft, setScopeModeDraft] = useState<'all' | 'selected'>('all');
  const projectName = (id: string) => projects.find(p => p.id === id)?.name ?? id;
  const [users, setUsers] = useState<WorkbenchUser[]>([]);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const [readError, setReadError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [form, setForm] = useState({ username: '', displayName: '', role: 'pm' as WorkbenchUserRole, password: '' });
  const [createMode, setCreateMode] = useState<'all' | 'selected'>('all');
  const [createIds, setCreateIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const attempt = ++generation.current;
    setLoading(true);
    try {
      const res = await api.listWorkbenchUsers();
      if (attempt !== generation.current) return;
      setReadError('');
      setUsers(res.users);
      setForbidden(false);
    } catch (err) {
      if (attempt !== generation.current) return;
      if (err instanceof ApiError && [401, 403].includes(err.status)) {
        setForbidden(true);
        setUsers([]);
      }
      setReadError(errorText(err, '加载工作台账号失败'));
    } finally {
      if (attempt === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function writeFailed(err: unknown) {
    const message = errorText(err, '请求失败');
    if (err instanceof ApiError && [401, 403].includes(err.status)) {
      setForbidden(true);
      setUsers([]);
    }
    if (!(err instanceof ApiError) || err.status >= 500 || [401, 403, 404].includes(err.status)) {
      setReadError('请重新读取账号列表，核对操作结果。' + message);
      return;
    }
    onNotify(message, 'error');
  }

  const run = async (id: string, action: () => Promise<{user: WorkbenchUser} | {ok: boolean}>, okMsg: string) => {
    setBusyId(id);
    try {
      const result = await action();
      setUsers(rows => 'user' in result
        ? rows.map(row => row.id === id ? result.user : row)
        : rows.filter(row => row.id !== id));
      onNotify(okMsg, 'success');
    } catch (err) {
      writeFailed(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (locked) return;
    setCreating(true);
    try {
      const { user } = await api.createWorkbenchUser({
        username: form.username.trim(),
        displayName: form.displayName.trim() || undefined,
        role: form.role,
        password: form.password,
        projectScopeMode: form.role === 'admin' ? 'all' : createMode,
        projectIds: form.role !== 'admin' && createMode === 'selected' ? createIds : [],
      });
      onNotify(`已创建账号「${form.username.trim()}」`, 'success');
      setCreateMode('all');
      setCreateIds([]);
      setForm({ username: '', displayName: '', role: 'pm', password: '' });
      setUsers(rows => [...rows.filter(row => row.id !== user.id), user]);
    } catch (err) {
      writeFailed(err);
    } finally {
      setCreating(false);
    }
  };

  const locked = loading || Boolean(readError) || creating || busyId !== null;

  if (forbidden) {
    return (
      <Card title="工作台账号">
        <p className="text-[13px] text-stone-500">请以管理员身份登录后读取工作台账号。</p>
        <Button onClick={() => void load()} loading={loading}>重新读取账号列表</Button>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card
        title="新增工作台账号"
        description="工作台账号用于登录本工作台（与评审站成员账号相互独立）。非管理员 / 产品经理角色无法修改项目配置、字典与成员。"
      >
        <form onSubmit={handleCreate}>
          <fieldset disabled={creating} aria-label="新增工作台账号" className="grid grid-cols-1 gap-3 md:grid-cols-5 md:items-end">
            <label className="space-y-1 md:col-span-1">
              <span className="text-xs font-medium text-stone-600">用户名</span>
              <input
                className={inputCls}
                value={form.username}
                onChange={e => setForm(f => ({ ...f, username: e.target.value }))}
                placeholder="字母 / 数字，2-40 位"
                autoComplete="off"
                required
              />
            </label>
            <label className="space-y-1 md:col-span-1">
              <span className="text-xs font-medium text-stone-600">显示名称</span>
              <input
                className={inputCls}
                value={form.displayName}
                onChange={e => setForm(f => ({ ...f, displayName: e.target.value }))}
                placeholder="可选"
              />
            </label>
            <label className="space-y-1 md:col-span-1">
              <span className="text-xs font-medium text-stone-600">角色</span>
              <select
                className={inputCls}
                value={form.role}
                onChange={e => setForm(f => ({ ...f, role: e.target.value as WorkbenchUserRole }))}
              >
                {(Object.keys(ROLE_LABELS) as WorkbenchUserRole[]).map(r => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 md:col-span-1">
              <span className="text-xs font-medium text-stone-600">初始密码</span>
              <input
                className={inputCls}
                type="password"
                value={form.password}
                onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                placeholder="至少 8 位，避免常见密码"
                autoComplete="new-password"
                required
                minLength={8}
              />
            </label>
            {form.role !== 'admin' && (
              <fieldset className="md:col-span-4 flex flex-wrap items-center gap-3 text-xs">
                <legend className="mb-1 font-medium text-stone-600">可访问的项目</legend>
                {(['all', 'selected'] as const).map(mode => (
                  <label key={mode}><input type="radio" name="new-account-scope" checked={mode === createMode}
                    onChange={() => setCreateMode(mode)} /> {mode === 'all' ? '全部项目（自动包含以后新建的项目）' : '仅指定项目'}</label>
                ))}
                {createMode === 'selected' && projects.map(p => (
                  <label key={p.id}><input type="checkbox" checked={createIds.includes(p.id)}
                    onChange={e => setCreateIds(e.target.checked ? [...createIds, p.id] : createIds.filter(id => id !== p.id))} /> {p.name}</label>
                ))}
                {createMode === 'selected' && !createIds.length && <span>该账号将看不到任何项目。</span>}
              </fieldset>
            )}
            <Button type="submit" variant="primary" icon={Plus} loading={creating} disabled={locked} className="md:col-span-1">
              创建账号
            </Button>
          </fieldset>
        </form>
        <p className="mt-3 text-[11px] text-stone-400">{ROLE_HINTS[form.role]}</p>
      </Card>

      <Card
        title={`工作台账号（${users.length}）`}
        actions={
          <Button variant="ghost" icon={RefreshCw} loading={loading} disabled={busyId !== null || creating} onClick={() => void load()}>
            {readError ? '重新读取账号列表' : '刷新'}
          </Button>
        }
        padded={false}
      >
        {readError && <p role="alert" className="px-5 py-3 text-sm text-red-700">{readError}</p>}
        <ul className="divide-y divide-line/70">
          {users.map(u => {
            const busy = locked;
            const editor = workbenchScopeEditor(u);
            const scopePatch = editor.patch(scopeModeDraft, scopeDraft);
            const selectingNone = scopeModeDraft === 'selected' && scopeDraft.length === 0;
            return (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[13px] font-semibold ${u.disabled ? 'text-stone-400 line-through' : 'text-stone-900'}`}>
                      {u.displayName}
                    </span>
                    <span className="font-mono text-[11px] text-stone-400">@{u.username}</span>
                    <Badge tone={u.role === 'admin' ? 'brand' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge>
                    {u.disabled && <Badge tone="danger">已停用</Badge>}
                    {u.createdWhileAuthOff && (
                      <span title="这个账号是在工作台关闭登录校验期间创建的，当时任何能访问工作台的人都能建账号。请确认是你们自己建的；不认识就停用。">
                        <Badge tone="warning">关闭登录期间创建 · 请核对</Badge>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-stone-400">
                    创建于 {u.createdAt.slice(0, 10)} ·{' '}
                    {u.role === 'admin' || editor.mode === 'all'
                      ? '全部项目（含以后新建的）'
                      : u.projectIds.length === 0
                        ? <span className="text-amber-700">无项目权限</span>
                        : u.projectIds.length <= 2
                          ? `仅 ${u.projectIds.length} 个项目：${u.projectIds.map(projectName).join('、')}`
                          : <span title={u.projectIds.map(projectName).join('、')}>{`仅 ${u.projectIds.length} 个项目：${u.projectIds.slice(0, 2).map(projectName).join('、')} 等`}</span>}
                  </div>
                  {scopeEditId === u.id && (
                    <div className="mt-2 space-y-2 rounded-lg border border-line bg-canvas/60 p-3">
                      <div className="text-[11px] font-semibold text-stone-600">可访问的项目</div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5" role="radiogroup" aria-label="项目访问方式">
                        {([
                          ['all', '全部项目（自动包含以后新建的项目）'],
                          ['selected', '仅指定项目'],
                        ] as const).map(([mode, label]) => (
                          <label key={mode} className="inline-flex items-center gap-1.5 text-[12px] text-stone-700">
                            <input
                              type="radio"
                              name={`scope-mode-${u.id}`}
                              checked={scopeModeDraft === mode}
                              onChange={() => setScopeModeDraft(mode)}
                              className="border-stone-300 text-brand focus:ring-brand"
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                      {scopeModeDraft === 'selected' && (
                      <div className="flex items-center justify-between gap-2 border-t border-line pt-2 text-[11px] text-stone-500">
                        <span>已选 {scopeDraft.length} / 共 {projects.length} 个项目</span>
                        <span className="flex gap-2">
                          <button type="button" className="font-medium text-brand-ink hover:underline" onClick={() => setScopeDraft(projects.map(p => p.id))}>全选</button>
                          <button type="button" className="font-medium text-stone-500 hover:underline" onClick={() => setScopeDraft([])}>清空</button>
                        </span>
                      </div>
                      )}
                      {scopeModeDraft === 'selected' && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                        {projects.map(p => (
                          <label key={p.id} className="inline-flex items-center gap-1.5 text-[12px] text-stone-700">
                            <input
                              type="checkbox"
                              checked={scopeDraft.includes(p.id)}
                              onChange={e =>
                                setScopeDraft(prev =>
                                  e.target.checked ? [...prev, p.id] : prev.filter(id => id !== p.id)
                                )
                              }
                              className="rounded border-stone-300 text-brand focus:ring-brand"
                            />
                            {p.name}
                          </label>
                        ))}
                      </div>
                      )}
                      {selectingNone && (
                        <p className="text-[11px] text-amber-700">{editor.explicit ? '保存后该账号将看不到任何项目。' : '当前服务端不支持零项目授权，请至少选择一个项目。'}</p>
                      )}
                      <div className="flex gap-2">
                        <Button
                          variant={selectingNone && editor.explicit ? 'dangerSolid' : 'primary'}
                          disabled={busy || scopePatch === null}
                          onClick={() => {
                            if (!scopePatch) return;
                            void run(u.id, async () => {
                              const result = await api.updateWorkbenchUser(u.id, scopePatch);
                              setScopeEditId(null);
                              return result;
                            }, '项目访问范围已更新');
                          }}
                        >
                          {selectingNone && editor.explicit ? '确认清空权限' : '保存'}
                        </Button>
                        <Button variant="ghost" onClick={() => setScopeEditId(null)}>
                          取消
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`修改 ${u.username} 的角色`}
                    className="rounded-lg border border-line bg-white px-2 py-1.5 text-xs text-stone-700 focus:border-brand focus:outline-none"
                    value={u.role}
                    disabled={busy}
                    onChange={e =>
                      void run(
                        u.id,
                        () => api.updateWorkbenchUser(u.id, { role: e.target.value as WorkbenchUserRole }),
                        '角色已更新'
                      )
                    }
                  >
                    {(Object.keys(ROLE_LABELS) as WorkbenchUserRole[]).map(r => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                  {u.role !== 'admin' && (
                    <Button
                      icon={FolderLock}
                      disabled={busy}
                      onClick={() => {
                        setScopeDraft(u.projectIds);
                        setScopeModeDraft(editor.mode);
                        setScopeEditId(scopeEditId === u.id ? null : u.id);
                      }}
                    >
                      项目范围
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    iconOnly
                    icon={ShieldOff}
                    title={`重置 ${u.username} 的两步验证（手机丢失时使用）`}
                    disabled={busy}
                    onClick={async () => {
                      if (!(await confirmMessage(`确认重置「${u.username}」的两步验证？该账号下次登录只需密码，可重新设置。`))) return;
                      void run(u.id, () => api.updateWorkbenchUser(u.id, { resetTwoFactor: true }), '两步验证已重置');
                    }}
                  />
                  <Button
                    icon={KeyRound}
                    disabled={busy}
                    onClick={async () => {
                      // v2.13: in-app masked input instead of the blocking, plain-text window.prompt.
                      const pwd = await promptAction({
                        title: `为「${u.username}」设置新密码`,
                        body: '保存后该账号的其他登录会话将失效。',
                        inputType: 'password',
                        minLength: 8,
                        confirmLabel: '重置密码',
                      });
                      if (!pwd) return;
                      void run(u.id, () => api.updateWorkbenchUser(u.id, { password: pwd }), '密码已重置');
                    }}
                  >
                    重置密码
                  </Button>
                  <Button
                    icon={u.disabled ? UserCheck : UserX}
                    disabled={busy}
                    onClick={async () => {
                      if (!u.disabled && !(await confirmMessage(`停用「${u.username}」？该账号将无法访问工作台。`, { confirmLabel: '停用账号', danger: true }))) return;
                      void run(
                        u.id,
                        () => api.updateWorkbenchUser(u.id, { disabled: !u.disabled }),
                        u.disabled ? '账号已启用' : '账号已停用'
                      );
                    }}
                  >
                    {u.disabled ? '启用' : '停用'}
                  </Button>
                  <Button
                    variant="ghost"
                    iconOnly
                    icon={Trash2}
                    title={`删除账号 ${u.username}`}
                    className="text-stone-400 hover:text-rose-600 hover:bg-rose-50"
                    disabled={busy}
                    onClick={async () => {
                      if (!(await confirmMessage(`确认删除工作台账号「${u.username}」？此操作不可恢复。`))) return;
                      void run(u.id, () => api.deleteWorkbenchUser(u.id), '账号已删除');
                    }}
                  />
                </div>
              </li>
            );
          })}
          {!loading && !readError && users.length === 0 && (
            <li className="px-5 py-8 text-center text-[13px] text-stone-400">暂无工作台账号</li>
          )}
        </ul>
      </Card>
    </div>
  );
}
