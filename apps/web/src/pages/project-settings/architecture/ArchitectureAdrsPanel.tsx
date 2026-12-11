import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Edit3,
  Gavel,
  Loader2,
  Plus,
  X,
} from 'lucide-react';
import {
  errorText,
  type AdrRejectedAlternative,
  type AdrStatus,
  type EndpointItem,
  type ProjectAdr,
} from '@persim/shared';
import { architectureApi } from '../../../lib/api';
import { Button } from '../../../components/ui/Button';
import { useFlash } from '../../../hooks/useFlash';

const ADR_STATUS_META: Record<AdrStatus, { label: string; cls: string }> = {
  proposed: { label: '提议中', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  accepted: { label: '已生效', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  superseded: { label: '已替代', cls: 'bg-stone-100 text-stone-500 border-stone-200' },
};

function splitCsv(text: string): string[] {
  return text
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface AdrsPanelProps {
  projectId: string;
  endpoints: EndpointItem[];
  entityKeys: string[];
  canEdit: boolean;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

interface AdrFormState {
  isNew: boolean;
  expectedRevision: number;
  id: string;
  title: string;
  context: string;
  decision: string;
  rejectedAlternatives: AdrRejectedAlternative[];
  entityKeysText: string;
  endpointIds: string[];
}

function emptyAdrForm(): AdrFormState {
  return {
    isNew: true,
    expectedRevision: 0,
    id: '',
    title: '',
    context: '',
    decision: '',
    rejectedAlternatives: [],
    entityKeysText: '',
    endpointIds: [],
  };
}

function adrFormFrom(adr: ProjectAdr): AdrFormState {
  return {
    isNew: false,
    expectedRevision: adr.revision,
    id: adr.id,
    title: adr.title,
    context: adr.context,
    decision: adr.decision,
    rejectedAlternatives: adr.rejectedAlternatives.map((a) => ({ ...a })),
    entityKeysText: (adr.affectedScope.entityKeys ?? []).join(', '),
    endpointIds: [...(adr.affectedScope.endpointIds ?? [])],
  };
}

export function ArchitectureAdrsPanel({
  projectId,
  endpoints,
  entityKeys,
  canEdit,
  onNotify,
  onChanged,
}: AdrsPanelProps) {
  const [adrs, setAdrs] = useState<ProjectAdr[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<AdrFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [acceptTargetId, setAcceptTargetId] = useState<string | null>(null);
  const [supersedeId, setSupersedeId] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [savedId, flashSavedId] = useFlash<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await architectureApi.getArchitecture(projectId, { section: 'adrs', limit: 50 });
      setAdrs(res.items);
    } catch (err) {
      onNotify(errorText(err, '加载架构决策 (ADR) 失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  useEffect(() => {
    setForm(null);
    setAcceptTargetId(null);
    void load();
  }, [load]);

  const acceptedAdrs = adrs.filter((a) => a.status === 'accepted');
  const endpointNameById = new Map(endpoints.map((ep) => [ep.id, ep.name]));

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    const id = form.id.trim();
    if (!id) {
      onNotify('请填写 ADR 编号（如 ADR-001）', 'error');
      return;
    }
    setSaving(true);
    try {
      const scopeEntityKeys = splitCsv(form.entityKeysText);
      await architectureApi.upsertAdr(projectId, id, {
        title: form.title.trim(),
        context: form.context.trim(),
        decision: form.decision.trim(),
        rejectedAlternatives: form.rejectedAlternatives.filter((a) => a.option.trim() && a.reason.trim()),
        affectedScope: {
          ...(scopeEntityKeys.length > 0 ? { entityKeys: scopeEntityKeys } : {}),
          ...(form.endpointIds.length > 0 ? { endpointIds: form.endpointIds } : {}),
        },
        expectedRevision: form.expectedRevision,
      });
      flashSavedId(id);
      setForm(null);
      await load();
      onChanged?.();
      onNotify(`已保存架构提案「${id}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '保存 ADR 失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAccept = async (adr: ProjectAdr) => {
    if (accepting) return;
    const prev = supersedeId ? acceptedAdrs.find((a) => a.id === supersedeId) : null;
    setAccepting(true);
    try {
      await architectureApi.acceptAdr(projectId, adr.id, {
        expectedRevision: adr.revision,
        ...(prev ? { supersedes: { id: prev.id, expectedRevision: prev.revision } } : {}),
      });
      setAcceptTargetId(null);
      setSupersedeId('');
      flashSavedId(adr.id);
      await load();
      onChanged?.();
      onNotify(`ADR「${adr.id}」已拍板生效${prev ? `（并替代 ${prev.id}）` : ''}`, 'success');
    } catch (err) {
      onNotify(errorText(err, '拍板生效失败'), 'error');
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-stone-500">
          记录不可逆或跨端架构拍板；已生效（accepted）ADR 不可直接编辑，如需变更请新建提案并拍板替代。
        </p>
        {canEdit && !form && (
          <Button variant="primary" size="xs" icon={Plus} onClick={() => setForm(emptyAdrForm())}>
            <span>新建 ADR 提案</span>
          </Button>
        )}
      </div>

      {form && (
        <form onSubmit={handleSave} className="rounded-xl border border-brand-border bg-canvas/50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-stone-900">
              {form.isNew ? '新建 ADR 提案 (proposed)' : `编辑 ADR 提案：${form.id}`}
            </span>
            <Button variant="ghost" size="xs" icon={X} iconOnly aria-label="取消" onClick={() => setForm(null)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">ADR 编号 *</label>
              <input
                type="text"
                disabled={!form.isNew}
                value={form.id}
                onChange={(e) => setForm((f) => (f ? { ...f, id: e.target.value } : f))}
                placeholder="如 ADR-001"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 font-mono disabled:bg-stone-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">决策标题 *</label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm((f) => (f ? { ...f, title: e.target.value } : f))}
                placeholder="如：统一采用 ORD- 订单号前缀并废弃旧版 SO-"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">背景与约束 (Context) *</label>
              <textarea
                rows={3}
                value={form.context}
                onChange={(e) => setForm((f) => (f ? { ...f, context: e.target.value } : f))}
                placeholder="说明决策触发背景、业务/技术限制..."
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">拍板结论 (Decision) *</label>
              <textarea
                rows={3}
                value={form.decision}
                onChange={(e) => setForm((f) => (f ? { ...f, decision: e.target.value } : f))}
                placeholder="明确最终采纳的方案与落地要求..."
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                影响实体（逗号分隔{entityKeys.length > 0 ? `，可选：${entityKeys.join(', ')}` : ''}）
              </label>
              <input
                type="text"
                value={form.entityKeysText}
                onChange={(e) => setForm((f) => (f ? { ...f, entityKeysText: e.target.value } : f))}
                placeholder="如 order, invoice"
                className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 font-mono"
              />
            </div>
            {endpoints.length > 0 && (
              <div>
                <span className="block text-[11px] font-semibold text-stone-600 mb-1">影响产品端</span>
                <div className="flex flex-wrap gap-1.5">
                  {endpoints.map((ep) => {
                    const checked = form.endpointIds.includes(ep.id);
                    return (
                      <label
                        key={ep.id}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 cursor-pointer select-none ${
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
                        />
                        <span>{ep.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-line bg-white p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700">
                已否决备选方案 ({form.rejectedAlternatives.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setForm((f) =>
                    f ? { ...f, rejectedAlternatives: [...f.rejectedAlternatives, { option: '', reason: '' }] } : f
                  )
                }
                className="text-[11px] font-medium text-brand-ink hover:underline cursor-pointer"
              >
                + 添加备选方案
              </button>
            </div>
            {form.rejectedAlternatives.map((alt, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  value={alt.option}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            rejectedAlternatives: f.rejectedAlternatives.map((x, i) =>
                              i === idx ? { ...x, option: e.target.value } : x
                            ),
                          }
                        : f
                    )
                  }
                  placeholder="备选方案名称"
                  className="col-span-4 rounded border border-line bg-canvas/50 px-2 py-1"
                />
                <input
                  type="text"
                  value={alt.reason}
                  onChange={(e) =>
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            rejectedAlternatives: f.rejectedAlternatives.map((x, i) =>
                              i === idx ? { ...x, reason: e.target.value } : x
                            ),
                          }
                        : f
                    )
                  }
                  placeholder="否决原因"
                  className="col-span-7 rounded border border-line bg-canvas/50 px-2 py-1"
                />
                <button
                  type="button"
                  onClick={() =>
                    setForm((f) =>
                      f ? { ...f, rejectedAlternatives: f.rejectedAlternatives.filter((_, i) => i !== idx) } : f
                    )
                  }
                  className="col-span-1 p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                  aria-label="移除备选方案"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button size="xs" onClick={() => setForm(null)} disabled={saving}>取消</Button>
            <Button variant="primary" size="xs" type="submit" loading={saving}>
              <span>保存提案</span>
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-stone-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>加载架构决策…</span>
        </div>
      ) : adrs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas/40 py-8 text-center text-stone-400">
          尚未创建任何架构拍板记录（ADR）。
        </div>
      ) : (
        <div className="space-y-2.5">
          {adrs.map((adr) => {
            const meta = ADR_STATUS_META[adr.status] ?? ADR_STATUS_META.proposed;
            const isAcceptingThis = acceptTargetId === adr.id;
            return (
              <div key={adr.id} className="rounded-xl border border-line bg-white p-3.5 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Gavel className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span className="font-mono font-bold text-brand-ink">{adr.id}</span>
                    <span className="font-bold text-stone-900">{adr.title}</span>
                    <span className={`rounded-full border px-2 py-0.2 text-[10.5px] font-semibold ${meta.cls}`}>
                      {meta.label}
                    </span>
                    {adr.supersededBy && (
                      <span className="text-[11px] text-stone-500">
                        已被 <span className="font-mono font-semibold text-stone-700">{adr.supersededBy}</span> 替代
                      </span>
                    )}
                    {savedId === adr.id && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-emerald-700 font-medium">
                        <Check className="w-3 h-3" />
                        已更新
                      </span>
                    )}
                  </div>

                  {canEdit && adr.status === 'proposed' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button variant="ghost" size="xs" icon={Edit3} onClick={() => setForm(adrFormFrom(adr))}>
                        <span>编辑</span>
                      </Button>
                      <Button
                        variant="success"
                        size="xs"
                        icon={CheckCircle2}
                        onClick={() => {
                          setAcceptTargetId(isAcceptingThis ? null : adr.id);
                          setSupersedeId('');
                        }}
                      >
                        <span>拍板生效</span>
                      </Button>
                    </div>
                  )}
                </div>

                {isAcceptingThis && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold text-emerald-900">确认拍板生效：</span>
                      <select
                        value={supersedeId}
                        onChange={(e) => setSupersedeId(e.target.value)}
                        className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-[11px]"
                      >
                        <option value="">不替代已有 ADR</option>
                        {acceptedAdrs.map((a) => (
                          <option key={a.id} value={a.id}>
                            替代 {a.id} · {a.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button size="xs" onClick={() => setAcceptTargetId(null)} disabled={accepting}>取消</Button>
                      <Button variant="success" size="xs" loading={accepting} onClick={() => void handleAccept(adr)}>
                        <span>确认生效</span>
                      </Button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-canvas/60 border border-line/70 px-2.5 py-2">
                    <div className="text-[10.5px] font-semibold text-stone-500 mb-0.5">背景</div>
                    <div className="text-stone-700 whitespace-pre-wrap">{adr.context}</div>
                  </div>
                  <div className="rounded-lg bg-canvas/60 border border-line/70 px-2.5 py-2">
                    <div className="text-[10.5px] font-semibold text-stone-500 mb-0.5">拍板结论</div>
                    <div className="text-stone-900 font-medium whitespace-pre-wrap">{adr.decision}</div>
                  </div>
                </div>

                {adr.rejectedAlternatives.length > 0 && (
                  <div className="text-[11px] text-stone-600 flex flex-wrap gap-1.5 items-center">
                    <span className="font-semibold text-stone-500">已否决方案：</span>
                    {adr.rejectedAlternatives.map((alt, idx) => (
                      <span key={idx} className="rounded bg-stone-100 px-2 py-0.5">
                        {alt.option}（{alt.reason}）
                      </span>
                    ))}
                  </div>
                )}

                {((adr.affectedScope.entityKeys?.length ?? 0) > 0 || (adr.affectedScope.endpointIds?.length ?? 0) > 0) && (
                  <div className="text-[11px] text-stone-500 flex flex-wrap gap-1.5 items-center">
                    <span className="font-semibold">影响范围：</span>
                    {(adr.affectedScope.entityKeys ?? []).map((ek) => (
                      <span key={ek} className="rounded bg-brand-soft/60 text-brand-ink font-mono px-1.5 py-0.2">
                        entity:{ek}
                      </span>
                    ))}
                    {(adr.affectedScope.endpointIds ?? []).map((epId) => (
                      <span key={epId} className="rounded bg-canvas border border-line px-1.5 py-0.2">
                        {endpointNameById.get(epId) ?? epId}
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
