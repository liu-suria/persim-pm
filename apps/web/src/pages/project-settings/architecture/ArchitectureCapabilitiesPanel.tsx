import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  Plus,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {
  errorText,
  type ActorRestriction,
  type EndpointItem,
  type ProjectActorCapability,
} from '@persim/shared';
import { architectureApi } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { confirmMessage } from '../../../components/ui/feedback';
import { useFlash } from '../../../hooks/useFlash';

const DATA_SCOPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'own', label: 'own · 仅本人数据' },
  { value: 'team', label: 'team · 团队/部门数据' },
  { value: 'project', label: 'project · 项目内数据' },
  { value: 'global', label: 'global · 全局数据' },
];

function splitCsv(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface CapabilitiesPanelProps {
  projectId: string;
  endpoints: EndpointItem[];
  canEdit: boolean;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

interface CapabilityFormState {
  isNew: boolean;
  expectedRevision: number;
  endpointId: string;
  actorKey: string;
  actorName: string;
  dataScope: string;
  allowedActionsText: string;
  restrictions: Array<{ kind: 'forbid_action' | 'max_scope' | 'note'; value: string; note?: string }>;
}

function normalizeRestrictionList(raw: ActorRestriction[]): CapabilityFormState['restrictions'] {
  return raw.map((r) =>
    typeof r === 'string' ? { kind: 'note', value: r } : { kind: r.kind, value: r.value, note: r.note }
  );
}

export function ArchitectureCapabilitiesPanel({
  projectId,
  endpoints,
  canEdit,
  onNotify,
  onChanged,
}: CapabilitiesPanelProps) {
  const [items, setItems] = useState<ProjectActorCapability[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<CapabilityFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savedId, flashSavedId] = useFlash<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await architectureApi.getArchitecture(projectId, { section: 'capabilities', limit: 50 });
      setItems(res.items);
    } catch (err) {
      onNotify(errorText(err, '加载角色能力矩阵失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  useEffect(() => {
    setForm(null);
    void load();
  }, [load]);

  const endpointNameById = new Map(endpoints.map((ep) => [ep.id, ep.name]));

  const openNewForm = () => {
    setForm({
      isNew: true,
      expectedRevision: 0,
      endpointId: endpoints[0]?.id ?? '',
      actorKey: '',
      actorName: '',
      dataScope: 'own',
      allowedActionsText: '',
      restrictions: [],
    });
  };

  const openEditForm = (cap: ProjectActorCapability) => {
    setForm({
      isNew: false,
      expectedRevision: cap.revision,
      endpointId: cap.endpointId,
      actorKey: cap.actorKey,
      actorName: cap.actorName,
      dataScope: cap.dataScope,
      allowedActionsText: cap.allowedActions.join(', '),
      restrictions: normalizeRestrictionList(cap.restrictions),
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    if (!form.endpointId.trim() || !form.actorKey.trim() || !form.actorName.trim()) {
      onNotify('请选择产品端并填写角色标识与角色名称', 'error');
      return;
    }
    setSaving(true);
    try {
      await architectureApi.upsertCapability(projectId, form.endpointId.trim(), form.actorKey.trim(), {
        actorName: form.actorName.trim(),
        allowedActions: splitCsv(form.allowedActionsText),
        dataScope: form.dataScope,
        restrictions: form.restrictions.filter((r) => r.value.trim()),
        expectedRevision: form.expectedRevision,
      });
      const cellId = `${form.endpointId}:${form.actorKey.trim()}`;
      flashSavedId(cellId);
      setForm(null);
      await load();
      onChanged?.();
      onNotify(`已保存角色能力「${form.actorName.trim()}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '保存角色能力失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (cap: ProjectActorCapability) => {
    const cellId = `${cap.endpointId}:${cap.actorKey}`;
    if (deletingId) return;
    const ok = await confirmMessage(`确认删除角色能力「${cap.actorName} (${cap.actorKey})」？`, {
      confirmLabel: '确认删除',
    });
    if (!ok) return;
    setDeletingId(cellId);
    try {
      await architectureApi.deleteCapability(projectId, cap.endpointId, cap.actorKey, cap.revision);
      await load();
      onChanged?.();
      onNotify(`已删除角色能力「${cap.actorName}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '删除角色能力失败'), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-stone-500">
          按产品端定义角色允许动作、数据边界（own / team / project / global）与禁止越权约束。
        </p>
        {canEdit && !form && (
          <Button variant="primary" size="xs" icon={Plus} onClick={openNewForm} disabled={endpoints.length === 0}>
            <span>新增角色能力</span>
          </Button>
        )}
      </div>

      {endpoints.length === 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-800">
          请先在「产品端」设置中至少创建一个产品端，再配置角色 × 能力矩阵。
        </div>
      )}

      {form && (
        <form onSubmit={handleSave} className="rounded-xl border border-brand-border bg-canvas/50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-stone-900">
              {form.isNew ? '新增角色能力单元' : `编辑角色能力：${form.actorKey}`}
            </span>
            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="取消" onClick={() => setForm(null)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">产品端 *</label>
              <select
                disabled={!form.isNew}
                value={form.endpointId}
                onChange={(e) => setForm((f) => (f ? { ...f, endpointId: e.target.value } : f))}
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 disabled:bg-stone-100"
              >
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">角色标识 (actorKey) *</label>
              <input
                type="text"
                disabled={!form.isNew}
                value={form.actorKey}
                onChange={(e) => setForm((f) => (f ? { ...f, actorKey: e.target.value } : f))}
                placeholder="如 merchant_admin"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 font-mono disabled:bg-stone-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">角色名称 *</label>
              <input
                type="text"
                value={form.actorName}
                onChange={(e) => setForm((f) => (f ? { ...f, actorName: e.target.value } : f))}
                placeholder="如 商家管理员"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">数据边界 (dataScope) *</label>
              <select
                value={form.dataScope}
                onChange={(e) => setForm((f) => (f ? { ...f, dataScope: e.target.value } : f))}
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5"
              >
                {DATA_SCOPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-stone-600 mb-1">允许动作（逗号分隔）</label>
            <input
              type="text"
              value={form.allowedActionsText}
              onChange={(e) => setForm((f) => (f ? { ...f, allowedActionsText: e.target.value } : f))}
              placeholder="如 create_order, view_order, export_csv"
              className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 font-mono"
            />
          </div>

          <div className="rounded-lg border border-line bg-white p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700">安全与越权约束 ({form.restrictions.length})</span>
              <button
                type="button"
                onClick={() =>
                  setForm((f) =>
                    f ? { ...f, restrictions: [...f.restrictions, { kind: 'forbid_action', value: '' }] } : f
                  )
                }
                className="text-[11px] font-medium text-brand-ink hover:underline cursor-pointer"
              >
                + 添加约束
              </button>
            </div>
            {form.restrictions.map((r, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <select
                  value={r.kind}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            restrictions: f.restrictions.map((x, i) =>
                              i === idx ? { ...x, kind: e.target.value as 'forbid_action' | 'max_scope' | 'note' } : x
                            ),
                          }
                        : f
                    )
                  }
                  className="col-span-3 rounded border border-line bg-canvas/50 px-2 py-1"
                >
                  <option value="forbid_action">禁止动作</option>
                  <option value="max_scope">最大范围</option>
                  <option value="note">文本说明</option>
                </select>
                <input
                  type="text"
                  value={r.value}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            restrictions: f.restrictions.map((x, i) => (i === idx ? { ...x, value: e.target.value } : x)),
                          }
                        : f
                    )
                  }
                  placeholder={r.kind === 'max_scope' ? 'own / team / project' : '动作或约束说明'}
                  className="col-span-8 rounded border border-line bg-canvas/50 px-2 py-1 font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) => (f ? { ...f, restrictions: f.restrictions.filter((_, i) => i !== idx) } : f))
                  }
                  className="col-span-1 p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                  aria-label="移除约束"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button size="xs" onClick={() => setForm(null)} disabled={saving}>取消</Button>
            <Button variant="primary" size="xs" type="submit" loading={saving}>
              <span>保存角色能力</span>
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-stone-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>加载角色能力矩阵…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas/40 py-8 text-center text-stone-400">
          尚未配置任何角色 × 能力单元。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {items.map((cap) => {
            const cellId = `${cap.endpointId}:${cap.actorKey}`;
            return (
              <div key={cellId} className="rounded-xl border border-line bg-white p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-brand shrink-0" />
                      <span className="font-bold text-stone-900">{cap.actorName}</span>
                      <span className="font-mono text-[11px] px-1.5 py-0.2 rounded bg-canvas border border-line text-stone-600">
                        {cap.actorKey}
                      </span>
                      <span className="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.2 font-mono text-[10px] font-semibold text-sky-700">
                        scope:{cap.dataScope}
                      </span>
                      {savedId === cellId && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-emerald-700 font-medium">
                          <Check className="w-3 h-3" />
                          已保存
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-stone-500">
                      产品端：{endpointNameById.get(cap.endpointId) ?? cap.endpointId}
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="xs" icon={Edit3} onClick={() => openEditForm(cap)} aria-label="编辑" />
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={Trash2}
                        loading={deletingId === cellId}
                        onClick={() => void handleDelete(cap)}
                        aria-label="删除"
                      />
                    </div>
                  )}
                </div>

                {cap.allowedActions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10.5px] font-semibold text-stone-500">允许：</span>
                    {cap.allowedActions.map((act) => (
                      <span
                        key={act}
                        className="rounded bg-emerald-50 border border-emerald-200/70 px-1.5 py-0.2 font-mono text-[10.5px] text-emerald-700"
                      >
                        {act}
                      </span>
                    ))}
                  </div>
                )}

                {cap.restrictions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10.5px] font-semibold text-stone-500">限制：</span>
                    {cap.restrictions.map((r, idx) => (
                      <span
                        key={idx}
                        className="rounded bg-rose-50 border border-rose-200/70 px-1.5 py-0.2 text-[10.5px] text-rose-700"
                      >
                        {typeof r === 'string' ? r : `${r.kind}:${r.value}`}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
