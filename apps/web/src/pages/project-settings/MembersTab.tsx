import { useConfigAccess } from '../../components/workbench-access';

import { confirmMessage } from '../../components/ui/feedback';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { Check, Edit3, Loader2, Trash2, UserPlus, Users } from 'lucide-react';

import { type MemberRoleDictItem, type ProjectSummary } from '@persim/shared';

import {
  api,
  type MemberScopeType,
  type ProjectMemberItem,
  type ProjectMemberRole,
} from '../../lib/api';

import { ROLE_LABELS, ROLE_SELECT_OPTIONS, ModalFrame } from "./shared";

import { Button } from '../../components/ui/Button';
import { formatTimestamp } from '../../lib/format';


function useScopeOptions<T>(projectId: string, read: (id: string) => Promise<T[]>) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setItems(null);
    setError('');
    read(projectId).then(rows => { if (current) setItems(rows); })
      .catch(err => { if (current) setError(err instanceof Error ? err.message : '读取失败'); });
    return () => { current = false; };
  }, [projectId, read, attempt]);
  return { items, error, retry: () => setAttempt(n => n + 1) };
}

export function MembersTab({
  project, onCountChange,
  onNotify,
}: {
  project: ProjectSummary;
  onCountChange: (count: number) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const { config } = useConfigAccess();
  const [members, setMembers] = useState<ProjectMemberItem[]>([]);
  const [customRoles, setCustomRoles] = useState<MemberRoleDictItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { if (loaded) onCountChange(members.length); }, [loaded, members, onCountChange]);
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<ProjectMemberItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline edit state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<ProjectMemberRole>('customer');
  const [editScopeType, setEditScopeType] = useState<MemberScopeType>('project');
  const [editScopeIds, setEditScopeIds] = useState<string[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  // Scope options (versions & requirements)
  const versions = useScopeOptions(project.id, api.listProjectVersions);
  const requirements = useScopeOptions(project.id, api.listRequirements);
  const scopeReady = (scope: MemberScopeType) => scope === 'project' ||
    (scope === 'version' ? versions : requirements).items !== null;
  function optionsStatus(kind: '版本' | '需求', options: typeof versions | typeof requirements) {
    return options.error ? <div role="alert">
      {kind}列表读取失败：{options.error}
      <Button size="xs" type="button" onClick={options.retry}>重新读取{kind}列表</Button>
    </div> : <span role="status">正在读取{kind}列表…</span>;
  }

  // Create form state
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<ProjectMemberRole>('customer');
  const [password, setPassword] = useState('');
  const [canViewPrd, setCanViewPrd] = useState(true);
  const [canDownloadPrd, setCanDownloadPrd] = useState(false);
  const [scopeType, setScopeType] = useState<MemberScopeType>('project');
  const [scopeIds, setScopeIds] = useState<string[]>([]);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listProjectMembers(project.id);
      setMembers(list);
      setLoaded(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载成员列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [project.id, onNotify]);

  useEffect(() => {
    void loadMembers();
    void api
      .getProjectDictionaries(project.id)
      .then(res => setCustomRoles(res.dictionaries.memberRoles.filter(r => r.enabled !== false)))
      .catch(() => {});
  }, [loadMembers, project.id]);

  const roleSelectOptions = useMemo(() => {
    if (customRoles.length === 0) return ROLE_SELECT_OPTIONS;
    return customRoles.map(r => ({ value: r.key as ProjectMemberRole, label: `${r.label} (${r.key})` }));
  }, [customRoles]);

  const handleSelectCreateRole = (nextRole: ProjectMemberRole) => {
    setRole(nextRole);
    const matched = customRoles.find(r => r.key === nextRole);
    if (matched) {
      setCanViewPrd(Boolean(matched.canViewPrd));
      setCanDownloadPrd(Boolean(matched.canDownloadPrd));
      return;
    }
    const shouldDownload =
      nextRole === 'admin' ||
      nextRole === 'pm' ||
      nextRole === 'fullstack' ||
      nextRole === 'frontend' ||
      nextRole === 'backend' ||
      nextRole === 'qa';
    setCanViewPrd(true);
    setCanDownloadPrd(shouldDownload);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      onNotify('请填写账号名与初始密码', 'error');
      return;
    }
    if (!scopeReady(scopeType)) return;
    if (scopeType !== 'project' && scopeIds.length === 0) {
      onNotify(scopeType === 'version' ? '请至少选择 1 个授权版本' : '请至少选择 1 个授权需求', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const created = await api.createProjectMember(project.id, {
        username: username.trim(),
        displayName: displayName.trim() || username.trim(),
        role,
        password,
        canViewPrd,
        canDownloadPrd,
        scopeType,
        scopeIds: scopeType === 'project' ? [] : scopeIds,
      });
      setMembers((prev) => [created, ...prev]);
      setCreateOpen(false);
      setUsername('');
      setDisplayName('');
      setRole('customer');
      setPassword('');
      setCanViewPrd(true);
      setCanDownloadPrd(false);
      setScopeType('project');
      setScopeIds([]);
      onNotify(`已创建成员账号「${created.displayName}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建账号失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (m: ProjectMemberItem) => {
    const nextEnabled = !m.enabled;
    if (!nextEnabled && !(await confirmMessage(`停用「${m.displayName}」？该账号将无法登录此项目的评审站。`, { confirmLabel: '停用账号', danger: true }))) return;
    try {
      const updated = await api.updateProjectMember(project.id, m.id, { enabled: nextEnabled });
      setMembers((prev) => prev.map((x) => (x.id === m.id ? updated : x)));
      onNotify(nextEnabled ? `已启用「${m.displayName}」` : `已停用「${m.displayName}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '状态更新失败', 'error');
    }
  };

  const handleTogglePerm = async (m: ProjectMemberItem, field: 'canViewPrd' | 'canDownloadPrd') => {
    try {
      // v2.13: download needs view — turning view off turns download off too.
      const next = !m[field];
      const patch =
        field === 'canViewPrd' && !next ? { canViewPrd: false, canDownloadPrd: false } : { [field]: next };
      const updated = await api.updateProjectMember(project.id, m.id, patch);
      setMembers((prev) => prev.map((x) => (x.id === m.id ? updated : x)));
      onNotify('权限已更新', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '权限更新失败', 'error');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || !newPassword.trim()) return;
    setSubmitting(true);
    try {
      await api.updateProjectMember(project.id, resetTarget.id, { password: newPassword.trim() });
      onNotify(`已重置「${resetTarget.displayName}」的登录密码`, 'success');
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重置密码失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const startEditMember = (m: ProjectMemberItem) => {
    setEditingMemberId(m.id);
    setEditDisplayName(m.displayName || m.username);
    setEditRole(m.role === 'dev' ? 'fullstack' : m.role);
    setEditScopeType(m.scopeType || 'project');
    setEditScopeIds(Array.isArray(m.scopeIds) ? m.scopeIds : []);
  };

  const cancelEditMember = () => {
    setEditingMemberId(null);
    setEditDisplayName('');
  };

  const handleSaveEditMember = async (m: ProjectMemberItem) => {
    const nextName = editDisplayName.trim();
    if (!nextName) {
      onNotify('显示姓名不能为空', 'error');
      return;
    }
    if (!scopeReady(editScopeType)) return;
    if (editScopeType !== 'project' && editScopeIds.length === 0) {
      onNotify(
        editScopeType === 'version' ? '请至少选择 1 个授权版本' : '请至少选择 1 个授权需求',
        'error'
      );
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await api.updateProjectMember(project.id, m.id, {
        displayName: nextName,
        role: editRole,
        scopeType: editScopeType,
        scopeIds: editScopeType === 'project' ? [] : editScopeIds,
      });
      setMembers((prev) => prev.map((x) => (x.id === m.id ? updated : x)));
      setEditingMemberId(null);
      onNotify(`已更新成员「${updated.displayName}」信息与范围权限`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新成员失败', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (m: ProjectMemberItem) => {
    if (!(await confirmMessage(`确定永久删除账号「${m.displayName} (@${m.username})」吗？`))) return;
    try {
      await api.deleteProjectMember(project.id, m.id);
      setMembers((prev) => prev.filter((x) => x.id !== m.id));
      onNotify(`已删除账号「${m.displayName}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <fieldset disabled={!config} className="min-w-0 space-y-4">
      {!config && <p className="text-xs text-stone-500">仅管理员或产品经理可修改成员。</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">评审站与项目成员账号</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            管理可登录本项目的评审站的客户访客、研发与产品成员，精细控制 PRD 查看与下载权限。
          </p>
        </div>
        <Button variant="primary" icon={UserPlus} onClick={() => setCreateOpen(true)}>
          <span>新增成员账号</span>
        </Button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-white p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载成员账号...
        </div>
      ) : members.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center space-y-2">
          <Users className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">暂无项目成员账号</div>
          <p className="text-[11px] text-stone-400">点击右上角「新增成员账号」为客户或协作成员分配评审站登录凭证。</p>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-white overflow-hidden">
          <div className="divide-y divide-line/70">
            {members.map((m) => {
              const customRole = customRoles.find(r => r.key === m.role);
              const roleMeta = ROLE_LABELS[m.role] ?? {
                label: customRole?.label || m.role,
                cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
                hint: '自定义项目成员角色',
              };
              const isActive = m.enabled;
              const isEditing = editingMemberId === m.id;
              return (
                <div
                  key={m.id}
                  className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-canvas/60 transition"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <span className="w-9 h-9 rounded-xl bg-brand-soft border border-brand-border text-brand-ink flex items-center justify-center text-xs font-bold shrink-0">
                      {[...(m.displayName || m.username)][0]?.toUpperCase() || 'U'}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={editDisplayName}
                              onChange={(e) => setEditDisplayName(e.target.value)}
                              placeholder="显示姓名"
                              className="rounded-lg border border-brand bg-white px-2.5 py-1 text-xs text-stone-900 focus:outline-none w-40"
                            />
                            <select
                              value={editRole}
                              onChange={(e) => setEditRole(e.target.value as ProjectMemberRole)}
                              className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs text-stone-800 focus:border-brand focus:outline-none"
                            >
                              {roleSelectOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <select
                              value={editScopeType}
                              onChange={(e) => {
                                const nextType = e.target.value as MemberScopeType;
                                setEditScopeType(nextType);
                                setEditScopeIds([]);
                              }}
                              className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs text-stone-800 focus:border-brand focus:outline-none"
                            >
                              <option value="project">范围：全项目</option>
                              <option value="version">范围：按版本</option>
                              <option value="requirement">范围：按需求</option>
                            </select>
                            <Button
                              variant="primary"
                              size="xs"
                              icon={Check}
                              loading={savingEdit}
                              disabled={savingEdit || !scopeReady(editScopeType)}
                              onClick={() => void handleSaveEditMember(m)}
                            >
                              <span>保存</span>
                            </Button>
                            <Button size="xs" onClick={cancelEditMember}>
                              取消
                            </Button>
                          </div>
                          {editScopeType === 'version' && (
                            <div className="rounded-xl border border-line bg-canvas p-2.5 space-y-1.5 max-h-36 overflow-y-auto">
                              <div className="text-[11px] font-semibold text-stone-600">勾选可见版本：</div>
                              {versions.items === null ? optionsStatus('版本', versions) : versions.items.length === 0 ? (
                                <div className="text-[11px] text-stone-400">暂无上线版本</div>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {versions.items.map((v) => {
                                    const checked = editScopeIds.includes(v.id);
                                    return (
                                      <label
                                        key={v.id}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-line px-2 py-1 text-[11px] text-stone-700 cursor-pointer"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() =>
                                            setEditScopeIds((prev) =>
                                              checked ? prev.filter((id) => id !== v.id) : [...prev, v.id]
                                            )
                                          }
                                          className="rounded border-stone-300 text-brand focus:ring-brand"
                                        />
                                        <span className="font-mono">{v.code}</span>
                                        <span>{v.title}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                          {editScopeType === 'requirement' && (
                            <div className="rounded-xl border border-line bg-canvas p-2.5 space-y-1.5 max-h-40 overflow-y-auto">
                              <div className="text-[11px] font-semibold text-stone-600">勾选可见需求：</div>
                              {requirements.items === null ? optionsStatus('需求', requirements) : requirements.items.length === 0 ? (
                                <div className="text-[11px] text-stone-400">暂无需求</div>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  {requirements.items.map((r) => {
                                    const checked = editScopeIds.includes(r.id);
                                    return (
                                      <label
                                        key={r.id}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-line px-2 py-1 text-[11px] text-stone-700 cursor-pointer truncate"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() =>
                                            setEditScopeIds((prev) =>
                                              checked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                                            )
                                          }
                                          className="rounded border-stone-300 text-brand focus:ring-brand"
                                        />
                                        <span className="font-mono text-stone-500">{r.code}</span>
                                        <span className="truncate">{r.title}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-stone-900">{m.displayName}</span>
                          <span className="font-mono text-[11px] text-stone-400">@{m.username}</span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleMeta.cls}`}
                            title={roleMeta.hint}
                          >
                            {roleMeta.label}
                          </span>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 border border-stone-200">
                            {m.scopeType === 'version'
                              ? `按版本 (${m.scopeIds?.length ?? 0})`
                              : m.scopeType === 'requirement'
                                ? `按需求 (${m.scopeIds?.length ?? 0})`
                                : '全项目'}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                            }`}
                          >
                            {isActive ? '启用中' : '已停用'}
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-stone-500">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={m.canViewPrd}
                            onChange={() => void handleTogglePerm(m, 'canViewPrd')}
                            className="rounded border-stone-300 text-brand focus:ring-brand"
                          />
                          <span>可查看 PRD</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={m.canDownloadPrd && m.canViewPrd}
                            disabled={!m.canViewPrd}
                            title={m.canViewPrd ? undefined : '需先开启「可查看 PRD」'}
                            onChange={() => void handleTogglePerm(m, 'canDownloadPrd')}
                            className="rounded border-stone-300 text-brand focus:ring-brand"
                          />
                          <span>可下载 PRD</span>
                        </label>
                        <span className="text-stone-400">创建于 {formatTimestamp(m.createdAt, '—')}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!isEditing && (
                      <Button size="xs" onClick={() => startEditMember(m)} title="编辑姓名与角色">
                        <Edit3 className="w-3 h-3 text-stone-500" />
                        <span>编辑</span>
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(m)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        isActive
                          ? 'border-line bg-white text-stone-600 hover:bg-stone-50'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {isActive ? '停用' : '启用'}
                    </button>
                    <Button
                      size="xs"
                      onClick={() => {
                        setResetTarget(m);
                        setNewPassword('');
                      }}
                    >
                      重置密码
                    </Button>
                    <Button
                      variant="danger"
                      icon={Trash2}
                      iconOnly
                      onClick={() => void handleDelete(m)}
                      title="删除账号"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Create Account Modal */}
      {createOpen && (
        <ModalFrame title="新增评审站 / 项目成员账号" onClose={() => setCreateOpen(false)}>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">登录账号（Username）*</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="例如：client_wang"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">显示姓名</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="例如：王总（客户验收）"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">账号角色</label>
                <select
                  value={role}
                  onChange={(e) => handleSelectCreateRole(e.target.value as ProjectMemberRole)}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                >
                  {roleSelectOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-stone-500">
                  {(ROLE_LABELS[role] ?? { hint: '按「项目规范」中配置的默认权限矩阵生效' }).hint}
                </p>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-stone-700">初始密码 *</label>
                <input
                  type="password"
                  required
                  minLength={4}
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="至少 4 位"
                  className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2 rounded-xl bg-canvas border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-stone-700">可见数据范围（按需开通）</span>
                <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-[11px]">
                  {(
                    [
                      { id: 'project', label: '全项目' },
                      { id: 'version', label: '按版本' },
                      { id: 'requirement', label: '按需求' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setScopeType(opt.id);
                        setScopeIds([]);
                      }}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        scopeType === opt.id
                          ? 'bg-brand-ink text-white'
                          : 'text-stone-600 hover:bg-stone-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {scopeType === 'version' && (
                <div className="max-h-36 overflow-y-auto space-y-1 pt-1">
                  {versions.items === null ? optionsStatus('版本', versions) : versions.items.length === 0 ? (
                    <div className="text-[11px] text-stone-400">当前项目暂无上线版本，请先在「版本与日志」创建版本</div>
                  ) : (
                    versions.items.map((v) => {
                      const checked = scopeIds.includes(v.id);
                      return (
                        <label
                          key={v.id}
                          className="flex items-center gap-2 rounded-lg bg-white border border-line/80 px-2.5 py-1.5 text-xs text-stone-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setScopeIds((prev) =>
                                checked ? prev.filter((id) => id !== v.id) : [...prev, v.id]
                              )
                            }
                            className="rounded border-stone-300 text-brand focus:ring-brand"
                          />
                          <span className="font-mono text-[11px] text-stone-500">{v.code}</span>
                          <span className="truncate">{v.title}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}

              {scopeType === 'requirement' && (
                <div className="max-h-40 overflow-y-auto space-y-1 pt-1">
                  {requirements.items === null ? optionsStatus('需求', requirements) : requirements.items.length === 0 ? (
                    <div className="text-[11px] text-stone-400">当前项目暂无需求</div>
                  ) : (
                    requirements.items.map((r) => {
                      const checked = scopeIds.includes(r.id);
                      return (
                        <label
                          key={r.id}
                          className="flex items-center gap-2 rounded-lg bg-white border border-line/80 px-2.5 py-1.5 text-xs text-stone-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setScopeIds((prev) =>
                                checked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                              )
                            }
                            className="rounded border-stone-300 text-brand focus:ring-brand"
                          />
                          <span className="font-mono text-[11px] text-stone-500">{r.code}</span>
                          <span className="truncate">{r.title}</span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-canvas border border-line p-3 flex flex-wrap gap-5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={canViewPrd}
                  onChange={(e) => {
                    // v2.14.1: download needs view, same rule as the member list and the server.
                    setCanViewPrd(e.target.checked);
                    if (!e.target.checked) setCanDownloadPrd(false);
                  }}
                  className="rounded border-stone-300 text-brand focus:ring-brand"
                />
                <span>可查看 PRD 文档</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={canDownloadPrd && canViewPrd}
                  disabled={!canViewPrd}
                  onChange={(e) => setCanDownloadPrd(e.target.checked)}
                  className="rounded border-stone-300 text-brand focus:ring-brand"
                />
                <span>可下载 PRD / 交付包</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button variant="primary" loading={submitting} type="submit" disabled={submitting || !scopeReady(scopeType)}>
                <span>确认创建</span>
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <ModalFrame title={`重置密码 · ${resetTarget.displayName}`} onClose={() => setResetTarget(null)}>
          <form onSubmit={handleResetPassword} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-stone-700">新密码 *</label>
              <input
                type="password"
                required
                minLength={4}
                maxLength={128}
                autoFocus
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="输入至少 4 位新密码"
                className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button onClick={() => setResetTarget(null)}>
                取消
              </Button>
              <Button variant="primary" loading={submitting} type="submit" disabled={submitting}>
                <span>保存新密码</span>
              </Button>
            </div>
          </form>
        </ModalFrame>
      )}
    </fieldset>
  );
}

// ============================================================================
// Tab 3: 产品端配置 (endpoints)
// ============================================================================
