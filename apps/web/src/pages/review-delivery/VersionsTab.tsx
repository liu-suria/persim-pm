import { useConfigAccess, useProjectReadonly } from '../../components/workbench-access';
import { VersionRollouts } from './VersionRollouts';
import { confirmMessage } from '../../components/ui/feedback';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { RequirementItem, StatusItemConfig } from '@persim/shared';
import { api, type ProjectVersionItem } from '../../lib/api';
import { VERSION_STATUS_OPTIONS, type NotifyFn } from './types';
import { Button } from '../../components/ui/Button';

import { computeVersionProgress } from '../../review-site/page-directory';

interface VersionsTabProps {
  projectId: string;
  versions: ProjectVersionItem[];
  versionStatuses?: StatusItemConfig[];
  requirements: RequirementItem[];
  onRefresh: () => Promise<void>;
  onShareVersion: (version: ProjectVersionItem) => void;
  onNotify: NotifyFn;
}

export function VersionsTab({
  projectId,
  versions,
  versionStatuses,
  requirements,
  onRefresh,
  onShareVersion,
  onNotify,
}: VersionsTabProps) {
  const { config } = useConfigAccess();
  const archived = useProjectReadonly();
  const canEdit = config && !archived;
  const [loadedStatuses, setLoadedStatuses] = useState<StatusItemConfig[]>([]);

  useEffect(() => {
    if (versionStatuses && versionStatuses.length > 0) return;
    let cancelled = false;
    api
      .getProjectStatusConfigs(projectId)
      .then(res => {
        if (!cancelled && res.statusConfigs?.version) {
          setLoadedStatuses(res.statusConfigs.version);
        }
      })
      .catch(() => {
        // fallback to static options
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, versionStatuses]);

  const activeStatusConfigs = useMemo(() => {
    const src =
      versionStatuses && versionStatuses.length > 0
        ? versionStatuses
        : loadedStatuses;
    return src;
  }, [loadedStatuses, versionStatuses]);

  const enabledStatusOptions = useMemo(() => {
    const enabled = activeStatusConfigs.filter(s => s.enabled !== false);
    if (enabled.length > 0) {
      return enabled.map(s => ({
        value: s.key,
        label: s.label,
        mark: s.mark,
        bgColor: s.bgColor,
        textColor: s.textColor,
        borderColor: s.borderColor,
        isStrikethrough: s.isStrikethrough,
        isDefault: s.isDefault,
        cls: '',
      }));
    }
    return VERSION_STATUS_OPTIONS.map(o => ({
      ...o,
      mark: undefined as string | undefined,
      bgColor: undefined as string | undefined,
      textColor: undefined as string | undefined,
      borderColor: undefined as string | undefined,
      isStrikethrough: false,
      isDefault: o.value === 'planning',
    }));
  }, [activeStatusConfigs]);

  const defaultStatusKey = useMemo(
    () =>
      enabledStatusOptions.find(o => o.isDefault)?.value ??
      enabledStatusOptions[0]?.value ??
      'planning',
    [enabledStatusOptions]
  );

  const [editingVersionId, setEditingVersionId] = useState<string | null>(null);
  const [verCode, setVerCode] = useState('');
  const [verTitle, setVerTitle] = useState('');
  const [verStatus, setVerStatus] = useState('planning');
  const [verPlannedDate, setVerPlannedDate] = useState('');
  const [verNotes, setVerNotes] = useState('');
  const [verReqIds, setVerReqIds] = useState<string[]>([]);
  const [savingVersion, setSavingVersion] = useState(false);

  useEffect(() => {
    if (!editingVersionId) {
      setVerStatus(defaultStatusKey);
    }
  }, [defaultStatusKey, editingVersionId]);

  const resetVersionForm = () => {
    setEditingVersionId(null);
    setVerCode('');
    setVerTitle('');
    setVerStatus(defaultStatusKey);
    setVerPlannedDate('');
    setVerNotes('');
    setVerReqIds([]);
  };

  const handleEditVersion = (v: ProjectVersionItem) => {
    setEditingVersionId(v.id);
    setVerCode(v.code);
    setVerTitle(v.title);
    setVerStatus(v.status);
    setVerPlannedDate(v.plannedDate ?? '');
    setVerNotes(v.notes ?? '');
    setVerReqIds(v.requirementIds ?? []);
  };

  const handleSaveVersion = async (e: FormEvent) => {
    e.preventDefault();
    if (savingVersion) return;
    if (!verCode.trim() || !verTitle.trim()) {
      onNotify('请填写版本号与版本名称', 'error');
      return;
    }
    setSavingVersion(true);
    try {
      if (editingVersionId) {
        await api.updateProjectVersion(projectId, editingVersionId, {
          code: verCode.trim(),
          title: verTitle.trim(),
          status: verStatus,
          plannedDate: verPlannedDate.trim() || null,
          notes: verNotes.trim(),
          requirementIds: verReqIds,
        });
        onNotify(`已更新上线版本 ${verCode.trim()}`, 'success');
      } else {
        await api.createProjectVersion(projectId, {
          code: verCode.trim(),
          title: verTitle.trim(),
          status: verStatus,
          plannedDate: verPlannedDate.trim() || null,
          notes: verNotes.trim(),
          requirementIds: verReqIds,
        });
        onNotify(`已创建上线版本 ${verCode.trim()}`, 'success');
      }
      resetVersionForm();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存版本失败', 'error');
    } finally {
      setSavingVersion(false);
    }
  };

  const handleDeleteVersion = async (v: ProjectVersionItem) => {
    if (!(await confirmMessage(`确认删除上线版本 ${v.code}（${v.title}）？关联的需求会保留。`))) return;
    try {
      await api.deleteProjectVersion(projectId, v.id);
      if (editingVersionId === v.id) resetVersionForm();
      onNotify(`已删除版本 ${v.code}`, 'success');
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除版本失败', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Version Form */}
      {canEdit && <form
        onSubmit={handleSaveVersion}
        className="lg:col-span-5 rounded-2xl border border-stone-200 bg-white p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-stone-900">
              {editingVersionId ? '编辑上线版本' : '新建上线版本'}
            </h2>
            <p className="text-[11px] text-stone-500 mt-0.5">
              配置项目上线版本并勾选绑定的需求，评审站的「按版本」与免登录分享会实时同步。
            </p>
          </div>
          {editingVersionId && (
            <button
              type="button"
              onClick={resetVersionForm}
              className="text-xs font-medium text-stone-500 hover:text-stone-900"
            >
              取消编辑
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">版本号 *</label>
            <input
              type="text"
              value={verCode}
              onChange={(e) => setVerCode(e.target.value)}
              placeholder="例如：V1.0.3"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs font-mono text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">版本状态</label>
            <select
                aria-label="版本状态"
              value={verStatus}
              onChange={(e) => setVerStatus(e.target.value)}
              className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
            >
              {enabledStatusOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.mark ? `${opt.mark} ` : ''}
                  {opt.label}
                </option>
              ))}
              {!enabledStatusOptions.some((o) => o.value === verStatus) && verStatus && (
                <option value={verStatus}>{verStatus}</option>
              )}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">版本名称 *</label>
            <input
              type="text"
              value={verTitle}
              onChange={(e) => setVerTitle(e.target.value)}
              placeholder="例如：支持优惠券与推手分佣"
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">计划上线日期</label>
            <input
              type="date"
              aria-label="计划上线日期"
              value={verPlannedDate}
              onChange={(e) => setVerPlannedDate(e.target.value)}
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-stone-700 mb-1">版本说明（可选）</label>
          <textarea
            rows={2}
            value={verNotes}
            onChange={(e) => setVerNotes(e.target.value)}
            placeholder="补充本次发版目标、依赖或上线注意事项"
            className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-stone-700">
              绑定需求（已选 {verReqIds.length} / {requirements.length}）
            </label>
            {verReqIds.length > 0 && (
              <button
                type="button"
                onClick={() => setVerReqIds([])}
                className="text-[11px] text-stone-400 hover:text-stone-700"
              >
                清空选择
              </button>
            )}
          </div>
          <div className="max-h-56 overflow-y-auto rounded-xl border border-stone-200 bg-canvas/60 p-2 space-y-1">
            {requirements.length === 0 ? (
              <div className="py-4 text-center text-xs text-stone-400">暂无可选需求</div>
            ) : (
              requirements.map((req) => {
                const checked = verReqIds.includes(req.id);
                return (
                  <label
                    key={req.id}
                    className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs cursor-pointer transition ${
                      checked ? 'bg-brand-soft text-stone-900 font-medium' : 'hover:bg-white text-stone-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setVerReqIds((prev) => [...prev, req.id]);
                        } else {
                          setVerReqIds((prev) => prev.filter((id) => id !== req.id));
                        }
                      }}
                      className="rounded border-stone-300 text-brand focus:ring-brand"
                    />
                    <span className="font-mono text-[11px] font-semibold text-brand shrink-0">
                      {req.code}
                    </span>
                    <span className="truncate">{req.title}</span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        <Button
          variant="primary"
          size="md"
          icon={Plus}
          loading={savingVersion}
          className="w-full"
          type="submit"
          disabled={savingVersion}
        >
          <span>{editingVersionId ? '保存版本修改' : '创建上线版本'}</span>
        </Button>
      </form>}

      {/* Versions List */}
      <div className={`${canEdit ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-stone-900">
            已配置的上线版本（{versions.length}）
          </h2>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1 text-xs text-stone-500 hover:text-stone-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新
          </button>
        </div>

        {versions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center text-xs text-stone-500">
            暂无上线版本，请在左侧新建版本并勾选关联的需求。
          </div>
        ) : (
          versions.map((v) => {
            const customMeta = activeStatusConfigs.find(
              (s) => s.key === v.status || s.key.toLowerCase() === v.status.toLowerCase()
            );
            const fallbackMeta =
              VERSION_STATUS_OPTIONS.find((o) => o.value === v.status) ?? {
                value: v.status,
                label: v.status,
                cls: 'bg-stone-100 text-stone-700 border-stone-200',
              };
            const boundReqs = v.requirementIds
              .map((rid) => requirements.find((r) => r.id === rid))
              .filter((r): r is RequirementItem => Boolean(r));
            const progress = computeVersionProgress(boundReqs);
            const doneWidthPct = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
            const inProgressWidthPct =
              progress.total > 0 ? (progress.inProgress / progress.total) * 100 : 0;
            return (
              <div
                key={v.id}
                className={`rounded-2xl border bg-white p-4 space-y-3 transition ${
                  editingVersionId === v.id ? 'border-brand ring-2 ring-brand/15' : 'border-stone-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-stone-900 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                        {v.code}
                      </span>
                      {customMeta ? (
                        <span
                          style={{
                            backgroundColor: customMeta.bgColor,
                            color: customMeta.textColor,
                            borderColor: customMeta.borderColor,
                          }}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                            customMeta.isStrikethrough ? 'border-dashed line-through' : ''
                          }`}
                        >
                          {customMeta.mark && <span>{customMeta.mark}</span>}
                          <span>{customMeta.label}</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${fallbackMeta.cls}`}
                        >
                          {fallbackMeta.label}
                        </span>
                      )}
                      {v.plannedDate && (
                        <span className="text-[11px] text-stone-500">计划 {v.plannedDate}</span>
                      )}
                    </div>
                    <div className="mt-1.5 text-sm font-bold text-stone-900">{v.title}</div>
                    {v.notes && <p className="mt-1 text-xs text-stone-500">{v.notes}</p>}
                  </div>
                  {canEdit && <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="xs" onClick={() => onShareVersion(v)} title="为此版本生成客户分享链接">
                      <Link2 className="w-3 h-3 text-brand" />
                      分享此版
                    </Button>
                    <Button size="xs" icon={Pencil} onClick={() => handleEditVersion(v)}>
                      编辑
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      icon={Trash2}
                      iconOnly
                      onClick={() => void handleDeleteVersion(v)}
                      aria-label={`删除版本 ${v.code}`}
                      title="删除版本"
                    />
                  </div>}
                </div>

                <VersionRollouts projectId={projectId} version={v} onRefresh={onRefresh} />
                {progress.total > 0 && (
                  <div
                    data-testid="version-live-progress"
                    className="rounded-xl border border-stone-100 bg-canvas/70 px-3 py-2.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-[11px] font-medium text-stone-500">实时进度</span>
                        <span
                          className={`font-mono text-xs font-bold ${
                            progress.donePct === 100 ? 'text-emerald-700' : 'text-stone-900'
                          }`}
                        >
                          {progress.donePct}%
                        </span>
                        <span className="font-mono text-[11px] text-stone-400">
                          ({progress.done}/{progress.total})
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-medium">
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          已完成 {progress.done}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-md border border-sky-200/80 bg-sky-50 px-1.5 py-0.5 text-sky-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                          开发中 {progress.inProgress}
                        </span>
                        <span
                          title={progress.ready > 0 ? `其中可开发 ${progress.ready} 项` : undefined}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-200/80 bg-stone-100 px-1.5 py-0.5 text-stone-600"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-stone-400" />
                          待开发 {progress.todo}
                        </span>
                      </div>
                    </div>
                    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-stone-200/80">
                      {doneWidthPct > 0 && (
                        <div
                          style={{ width: `${doneWidthPct}%` }}
                          className="h-full bg-emerald-500 ui-meter"
                        />
                      )}
                      {inProgressWidthPct > 0 && (
                        <div
                          style={{ width: `${inProgressWidthPct}%` }}
                          className="h-full bg-sky-400 ui-meter"
                        />
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-stone-100">
                  {boundReqs.length === 0 ? (
                    <span className="text-[11px] text-stone-400">暂未绑定需求</span>
                  ) : (
                    boundReqs.map((r) => (
                      <span
                        key={r.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-canvas border border-stone-200 px-2 py-0.5 text-[11px] text-stone-700"
                      >
                        <span className="font-mono font-semibold text-brand">{r.code}</span>
                        <span className="truncate max-w-[180px]">{r.title}</span>
                      </span>
                    ))
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
