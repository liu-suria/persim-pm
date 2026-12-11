import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Database,
  Edit3,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  errorText,
  type DomainEntityField,
  type DomainStateTransition,
  type EndpointItem,
  type ProjectDomainEntity,
} from '@persim/shared';
import { architectureApi } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { confirmMessage } from '../../../components/ui/feedback';
import { useFlash } from '../../../hooks/useFlash';

interface ArchitectureEntitiesPanelProps {
  projectId: string;
  endpoints: EndpointItem[];
  canEdit: boolean;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

interface EntityFormState {
  isNew: boolean;
  expectedRevision: number;
  entityKey: string;
  name: string;
  idPrefix: string;
  idPattern: string;
  idExample: string;
  deprecatedPrefixesText: string;
  endpointIds: string[];
  statesText: string;
  transitions: DomainStateTransition[];
  canonicalFields: DomainEntityField[];
}

function emptyForm(): EntityFormState {
  return {
    isNew: true,
    expectedRevision: 0,
    entityKey: '',
    name: '',
    idPrefix: '',
    idPattern: '^ORD-[0-9]{6}$',
    idExample: '',
    deprecatedPrefixesText: '',
    endpointIds: [],
    statesText: 'draft, active, archived',
    transitions: [
      { from: 'draft', to: 'active', label: '启用' },
      { from: 'active', to: 'archived', label: '归档' },
    ],
    canonicalFields: [],
  };
}

function formFromEntity(e: ProjectDomainEntity): EntityFormState {
  return {
    isNew: false,
    expectedRevision: e.revision,
    entityKey: e.entityKey,
    name: e.name,
    idPrefix: e.idPrefix,
    idPattern: e.idPattern,
    idExample: e.idExample,
    deprecatedPrefixesText: e.deprecatedPrefixes.join(', '),
    endpointIds: [...e.endpointIds],
    statesText: e.stateMachine.states.join(', '),
    transitions: e.stateMachine.transitions.map((t) => ({ ...t })),
    canonicalFields: e.canonicalFields.map((f) => ({ ...f })),
  };
}

function splitCsv(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ArchitectureEntitiesPanel({
  projectId,
  endpoints,
  canEdit,
  onNotify,
  onChanged,
}: ArchitectureEntitiesPanelProps) {
  const [entities, setEntities] = useState<ProjectDomainEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<EntityFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [savedKey, flashSavedKey] = useFlash<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await architectureApi.getArchitecture(projectId, { section: 'entities', limit: 50 });
      setEntities(res.items);
    } catch (err) {
      onNotify(errorText(err, '加载领域实体失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  useEffect(() => {
    setForm(null);
    void load();
  }, [load]);

  const endpointNameById = new Map(endpoints.map((ep) => [ep.id, ep.name]));

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    const key = form.entityKey.trim();
    if (!key) {
      onNotify('请填写实体标识（entityKey）', 'error');
      return;
    }
    const states = splitCsv(form.statesText);
    const validTransitions = form.transitions
      .map((t) => ({
        from: t.from.trim(),
        to: t.to.trim(),
        ...(t.label?.trim() ? { label: t.label.trim() } : {}),
      }))
      .filter((t) => t.from && t.to);

    setSaving(true);
    try {
      await architectureApi.upsertEntity(projectId, key, {
        name: form.name.trim(),
        idPrefix: form.idPrefix.trim(),
        idPattern: form.idPattern.trim(),
        idExample: form.idExample.trim(),
        deprecatedPrefixes: splitCsv(form.deprecatedPrefixesText),
        canonicalFields: form.canonicalFields.filter((f) => f.key.trim() && f.type.trim()),
        stateMachine: { states, transitions: validTransitions },
        endpointIds: form.endpointIds,
        expectedRevision: form.expectedRevision,
      });
      flashSavedKey(key);
      setForm(null);
      await load();
      onChanged?.();
      onNotify(`已保存领域实体「${key}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '保存领域实体失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (entity: ProjectDomainEntity) => {
    if (deletingKey) return;
    const ok = await confirmMessage(
      `确认删除领域实体「${entity.name} (${entity.entityKey})」？此操作不可撤销。`,
      { confirmLabel: '确认删除' }
    );
    if (!ok) return;
    setDeletingKey(entity.entityKey);
    try {
      await architectureApi.deleteEntity(projectId, entity.entityKey, entity.revision);
      await load();
      onChanged?.();
      onNotify(`已删除领域实体「${entity.entityKey}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '删除领域实体失败'), 'error');
    } finally {
      setDeletingKey(null);
    }
  };

  const parsedStates = form ? splitCsv(form.statesText) : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-500">
          定义项目核心领域实体的规范编码前缀、废弃前缀、核心字段与合法状态机流转，供定稿/发布合规预检使用。
        </p>
        {canEdit && !form && (
          <Button variant="primary" size="xs" icon={Plus} onClick={() => setForm(emptyForm())}>
            <span>新增领域实体</span>
          </Button>
        )}
      </div>

      {form && (
        <form onSubmit={handleSave} className="rounded-xl border border-brand-border bg-canvas/50 p-4 space-y-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-stone-900">
              {form.isNew ? '新增领域实体' : `编辑领域实体：${form.entityKey}`}
            </span>
            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="取消" onClick={() => setForm(null)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">实体标识 (entityKey) *</label>
              <input
                type="text"
                disabled={!form.isNew}
                value={form.entityKey}
                onChange={(e) => setForm((f) => (f ? { ...f, entityKey: e.target.value } : f))}
                placeholder="如 order / invoice"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono disabled:bg-stone-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">实体名称 *</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => (f ? { ...f, name: e.target.value } : f))}
                placeholder="如 销售订单"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">规范 ID 前缀 *</label>
              <input
                type="text"
                value={form.idPrefix}
                onChange={(e) => setForm((f) => (f ? { ...f, idPrefix: e.target.value } : f))}
                placeholder="如 ORD-"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">ID 锚定正则 *</label>
              <input
                type="text"
                value={form.idPattern}
                onChange={(e) => setForm((f) => (f ? { ...f, idPattern: e.target.value } : f))}
                placeholder="^ORD-[0-9]{6}$"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">规范 ID 示例 *</label>
              <input
                type="text"
                value={form.idExample}
                onChange={(e) => setForm((f) => (f ? { ...f, idExample: e.target.value } : f))}
                placeholder="如 ORD-000123"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">废弃前缀（逗号分隔）</label>
              <input
                type="text"
                value={form.deprecatedPrefixesText}
                onChange={(e) => setForm((f) => (f ? { ...f, deprecatedPrefixesText: e.target.value } : f))}
                placeholder="如 ORDER-, SO-"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
          </div>

          {endpoints.length > 0 && (
            <div>
              <span className="block text-[11px] font-semibold text-stone-600 mb-1">关联产品端</span>
              <div className="flex flex-wrap gap-2">
                {endpoints.map((ep) => {
                  const checked = form.endpointIds.includes(ep.id);
                  return (
                    <label
                      key={ep.id}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 cursor-pointer select-none ${
                        checked ? 'border-brand bg-brand-soft/60 text-brand-ink font-medium' : 'border-line bg-white text-stone-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setForm((f) =>
                            f
                              ? {
                                  ...f,
                                  endpointIds: checked
                                    ? f.endpointIds.filter((id) => id !== ep.id)
                                    : [...f.endpointIds, ep.id],
                                }
                              : f
                          )
                        }
                        className="rounded border-stone-300 text-brand"
                      />
                      <span>{ep.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* State Machine Editor */}
          <div className="rounded-lg border border-line bg-white p-3 space-y-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                状态机枚举（逗号分隔）
              </label>
              <input
                type="text"
                value={form.statesText}
                onChange={(e) => setForm((f) => (f ? { ...f, statesText: e.target.value } : f))}
                placeholder="draft, pending, paid, cancelled"
                className="w-full rounded-lg border border-line bg-canvas/50 px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-stone-700">允许的状态流转</span>
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            transitions: [
                              ...f.transitions,
                              { from: parsedStates[0] ?? '', to: parsedStates[1] ?? parsedStates[0] ?? '', label: '' },
                            ],
                          }
                        : f
                    )
                  }
                  className="text-[11px] font-medium text-brand-ink hover:underline cursor-pointer"
                >
                  + 添加流转
                </button>
              </div>
              {form.transitions.map((tr, idx) => (
                <div key={idx} className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={tr.from}
                    onChange={(e) =>
                      setForm((f) =>
                        f
                          ? {
                              ...f,
                              transitions: f.transitions.map((t, i) => (i === idx ? { ...t, from: e.target.value } : t)),
                            }
                          : f
                      )
                    }
                    className="rounded-lg border border-line bg-canvas/50 px-2 py-1 text-xs font-mono"
                  >
                    <option value="">起始状态</option>
                    {parsedStates.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <ArrowRight className="w-3 h-3 text-stone-400 shrink-0" />
                  <select
                    value={tr.to}
                    onChange={(e) =>
                      setForm((f) =>
                        f
                          ? {
                              ...f,
                              transitions: f.transitions.map((t, i) => (i === idx ? { ...t, to: e.target.value } : t)),
                            }
                          : f
                      )
                    }
                    className="rounded-lg border border-line bg-canvas/50 px-2 py-1 text-xs font-mono"
                  >
                    <option value="">目标状态</option>
                    {parsedStates.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={tr.label ?? ''}
                    onChange={(e) =>
                      setForm((f) =>
                        f
                          ? {
                              ...f,
                              transitions: f.transitions.map((t, i) => (i === idx ? { ...t, label: e.target.value } : t)),
                            }
                          : f
                      )
                    }
                    placeholder="动作说明（可选）"
                    className="flex-1 min-w-[120px] rounded-lg border border-line bg-canvas/50 px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setForm((f) => (f ? { ...f, transitions: f.transitions.filter((_, i) => i !== idx) } : f))
                    }
                    className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                    aria-label="移除流转"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Canonical Fields Editor */}
          <div className="rounded-lg border border-line bg-white p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700">规范核心字段 ({form.canonicalFields.length})</span>
              <button
                type="button"
                onClick={() =>
                  setForm((f) =>
                    f
                      ? {
                          ...f,
                          canonicalFields: [
                            ...f.canonicalFields,
                            { key: '', label: '', type: 'string', required: true },
                          ],
                        }
                      : f
                  )
                }
                className="text-[11px] font-medium text-brand-ink hover:underline cursor-pointer"
              >
                + 添加字段
              </button>
            </div>
            {form.canonicalFields.map((fld, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  value={fld.key}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            canonicalFields: f.canonicalFields.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x)),
                          }
                        : f
                    )
                  }
                  placeholder="field_key"
                  className="col-span-3 rounded border border-line bg-canvas/50 px-2 py-1 text-xs font-mono"
                />
                <input
                  type="text"
                  value={fld.label ?? ''}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            canonicalFields: f.canonicalFields.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                          }
                        : f
                    )
                  }
                  placeholder="中文名"
                  className="col-span-3 rounded border border-line bg-canvas/50 px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  value={fld.type}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            canonicalFields: f.canonicalFields.map((x, i) => (i === idx ? { ...x, type: e.target.value } : x)),
                          }
                        : f
                    )
                  }
                  placeholder="string/number/enum"
                  className="col-span-3 rounded border border-line bg-canvas/50 px-2 py-1 text-xs font-mono"
                />
                <label className="col-span-2 inline-flex items-center gap-1 text-[11px] text-stone-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fld.required}
                    onChange={(e) =>
                      setForm((f) =>
                        f
                          ? {
                              ...f,
                              canonicalFields: f.canonicalFields.map((x, i) =>
                                i === idx ? { ...x, required: e.target.checked } : x
                              ),
                            }
                          : f
                      )
                    }
                  />
                  <span>必填</span>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) => (f ? { ...f, canonicalFields: f.canonicalFields.filter((_, i) => i !== idx) } : f))
                  }
                  className="col-span-1 p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                  aria-label="移除字段"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button size="xs" onClick={() => setForm(null)} disabled={saving}>取消</Button>
            <Button variant="primary" size="xs" type="submit" loading={saving}>
              <span>保存实体</span>
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-stone-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>加载领域实体…</span>
        </div>
      ) : entities.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas/40 py-8 text-center text-xs text-stone-400">
          尚未定义核心领域实体。
        </div>
      ) : (
        <div className="space-y-2.5">
          {entities.map((ent) => (
            <div key={ent.entityKey} className="rounded-xl border border-line bg-white p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Database className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span className="font-bold text-stone-900">{ent.name}</span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-canvas border border-line text-stone-700">
                      {ent.entityKey}
                    </span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700">
                      {ent.idPrefix} · 例 {ent.idExample}
                    </span>
                    {savedKey === ent.entityKey && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-emerald-700 font-medium">
                        <Check className="w-3 h-3" />
                        已保存
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                    <span className="font-mono">正则: {ent.idPattern}</span>
                    {ent.deprecatedPrefixes.length > 0 && (
                      <span className="text-rose-600">
                        废弃前缀: <span className="font-mono">{ent.deprecatedPrefixes.join(', ')}</span>
                      </span>
                    )}
                    {ent.endpointIds.length > 0 && (
                      <span>
                        关联端: {ent.endpointIds.map((id) => endpointNameById.get(id) ?? id).join(' / ')}
                      </span>
                    )}
                  </div>
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="xs" icon={Edit3} onClick={() => setForm(formFromEntity(ent))}>
                      <span>编辑</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={Trash2}
                      loading={deletingKey === ent.entityKey}
                      onClick={() => void handleDelete(ent)}
                      aria-label={`删除 ${ent.entityKey}`}
                    />
                  </div>
                )}
              </div>

              {/* State-transition visual chips */}
              {(ent.stateMachine.states.length > 0 || ent.stateMachine.transitions.length > 0) && (
                <div className="rounded-lg bg-canvas/70 border border-line/70 px-3 py-2 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] font-semibold text-stone-500">状态枚举:</span>
                    {ent.stateMachine.states.map((st) => (
                      <span
                        key={st}
                        className="rounded-full bg-white border border-line px-2 py-0.2 font-mono text-[10.5px] text-stone-700"
                      >
                        {st}
                      </span>
                    ))}
                  </div>
                  {ent.stateMachine.transitions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10.5px] font-semibold text-stone-500">流转路径:</span>
                      {ent.stateMachine.transitions.map((tr, idx) => (
                        <span
                          key={`${tr.from}-${tr.to}-${idx}`}
                          className="inline-flex items-center gap-1 rounded-md bg-brand-soft/60 border border-brand-border/70 px-2 py-0.5 text-[10.5px] text-brand-ink"
                        >
                          <span className="font-mono">{tr.from}</span>
                          <ArrowRight className="w-2.5 h-2.5 shrink-0" />
                          <span className="font-mono">{tr.to}</span>
                          {tr.label && <span className="text-stone-500">({tr.label})</span>}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {ent.canonicalFields.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] font-semibold text-stone-500">核心字段:</span>
                  {ent.canonicalFields.map((f) => (
                    <span
                      key={f.key}
                      className="rounded bg-stone-100 px-1.5 py-0.5 text-[10.5px] text-stone-700 font-mono"
                    >
                      {f.key}
                      {f.label ? `(${f.label})` : ''}:{f.type}
                      {f.required ? '*' : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
