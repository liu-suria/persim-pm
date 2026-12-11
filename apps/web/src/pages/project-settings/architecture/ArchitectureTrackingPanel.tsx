import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Activity, Check, Edit3, Loader2, Plus, Trash2, X } from 'lucide-react';
import {
  errorText,
  type EndpointItem,
  type ProjectTrackingEvent,
  type RequirementItem,
  type TrackingEventProperty,
  type TrackingEventStatus,
} from '@persim/shared';
import { api, phaseDApi } from '../../../lib/api';
import { lifecycleApi, type ProjectKpiItem } from '../../../lib/api/lifecycle';
import { Button } from '../../../components/ui/Button';
import { confirmMessage } from '../../../components/ui/feedback';
import { useFlash } from '../../../hooks/useFlash';

interface ArchitectureTrackingPanelProps {
  projectId: string;
  endpoints: EndpointItem[];
  canEdit: boolean;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

interface TrackingFormState {
  id: string | null;
  eventKey: string;
  eventName: string;
  triggerAction: string;
  requirementId: string;
  endpointId: string;
  kpiId: string;
  status: TrackingEventStatus;
  owner: string;
  properties: TrackingEventProperty[];
}

const STATUS_META: Record<TrackingEventStatus, { label: string; cls: string; next: TrackingEventStatus }> = {
  planned: { label: '待埋点', cls: 'bg-stone-100 text-stone-700 border-stone-200 hover:bg-stone-200/70', next: 'implemented' },
  implemented: { label: '已埋点', cls: 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100/80', next: 'verified' },
  verified: { label: '已验收', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/80', next: 'planned' },
};

const PROP_TYPES: TrackingEventProperty['type'][] = ['string', 'number', 'boolean', 'enum', 'object'];
const INPUT_CLS = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs';

function emptyForm(): TrackingFormState {
  return { id: null, eventKey: '', eventName: '', triggerAction: '', requirementId: '', endpointId: '', kpiId: '', status: 'planned', owner: '', properties: [] };
}

function formFromEvent(ev: ProjectTrackingEvent): TrackingFormState {
  return {
    id: ev.id,
    eventKey: ev.eventKey,
    eventName: ev.eventName,
    triggerAction: ev.triggerAction,
    requirementId: ev.requirementId ?? '',
    endpointId: ev.endpointId ?? '',
    kpiId: ev.kpiId ?? '',
    status: ev.status,
    owner: ev.owner,
    properties: ev.properties.map((p) => ({ ...p })),
  };
}

export function ArchitectureTrackingPanel({
  projectId,
  endpoints,
  canEdit,
  onNotify,
  onChanged,
}: ArchitectureTrackingPanelProps) {
  const [events, setEvents] = useState<ProjectTrackingEvent[]>([]);
  const [requirements, setRequirements] = useState<RequirementItem[]>([]);
  const [kpis, setKpis] = useState<ProjectKpiItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | TrackingEventStatus>('all');
  const [form, setForm] = useState<TrackingFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savedId, flashSavedId] = useFlash<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [evRes, reqs, charterRes] = await Promise.all([
        phaseDApi.listTrackingEvents(projectId),
        api.listRequirements(projectId).catch(() => [] as RequirementItem[]),
        lifecycleApi.getCharter(projectId).catch(() => null),
      ]);
      setEvents(evRes.events);
      setRequirements(reqs);
      setKpis(charterRes?.kpis ?? []);
    } catch (err) {
      onNotify(errorText(err, '加载数据埋点方案失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, onNotify]);

  useEffect(() => {
    setForm(null);
    void load();
  }, [load]);

  const endpointById = useMemo(() => new Map(endpoints.map((e) => [e.id, e.name])), [endpoints]);
  const reqById = useMemo(() => new Map(requirements.map((r) => [r.id, `${r.code} ${r.title}`])), [requirements]);
  const kpiById = useMemo(() => new Map(kpis.map((k) => [k.id, k.name])), [kpis]);
  const filteredEvents = useMemo(
    () => (statusFilter === 'all' ? events : events.filter((ev) => ev.status === statusFilter)),
    [events, statusFilter]
  );

  const updateProp = (idx: number, patch: Partial<TrackingEventProperty>) => {
    if (!form) return;
    setForm({ ...form, properties: form.properties.map((p, i) => (i === idx ? { ...p, ...patch } : p)) });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    const eventKey = form.eventKey.trim();
    if (!eventKey) return onNotify('请填写埋点事件标识（eventKey）', 'error');

    const payload = {
      eventKey,
      eventName: form.eventName.trim(),
      triggerAction: form.triggerAction.trim(),
      requirementId: form.requirementId || null,
      endpointId: form.endpointId || null,
      kpiId: form.kpiId || null,
      status: form.status,
      owner: form.owner.trim(),
      properties: form.properties
        .map((p) => ({
          name: p.name.trim(),
          type: p.type,
          required: Boolean(p.required),
          ...(p.description?.trim() ? { description: p.description.trim() } : {}),
        }))
        .filter((p) => p.name),
    };

    setSaving(true);
    try {
      const res = form.id
        ? await phaseDApi.updateTrackingEvent(projectId, form.id, payload)
        : await phaseDApi.createTrackingEvent(projectId, payload);
      flashSavedId(res.event.id);
      setForm(null);
      await load();
      onChanged?.();
      onNotify(`已保存埋点「${res.event.eventKey}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '保存埋点事件失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCycleStatus = async (ev: ProjectTrackingEvent) => {
    if (!canEdit || busyId) return;
    setBusyId(ev.id);
    try {
      const res = await phaseDApi.updateTrackingEvent(projectId, ev.id, { status: STATUS_META[ev.status].next });
      setEvents((prev) => prev.map((it) => (it.id === ev.id ? res.event : it)));
      flashSavedId(ev.id);
      onChanged?.();
    } catch (err) {
      onNotify(errorText(err, '更新埋点状态失败'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (ev: ProjectTrackingEvent) => {
    if (!canEdit || busyId) return;
    if (!(await confirmMessage(`确定删除埋点事件「${ev.eventKey}」吗？`))) return;
    setBusyId(ev.id);
    try {
      await phaseDApi.deleteTrackingEvent(projectId, ev.id);
      setEvents((prev) => prev.filter((it) => it.id !== ev.id));
      onChanged?.();
      onNotify(`已删除埋点「${ev.eventKey}」`, 'success');
    } catch (err) {
      onNotify(errorText(err, '删除埋点事件失败'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'planned', 'implemented', 'verified'] as const).map((st) => {
            const count = st === 'all' ? events.length : events.filter((e) => e.status === st).length;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition cursor-pointer tabular-nums ${
                  statusFilter === st
                    ? 'bg-brand-soft text-brand-ink border-brand-border'
                    : 'bg-canvas/70 text-stone-600 border-line hover:bg-canvas'
                }`}
              >
                {st === 'all' ? '全部' : STATUS_META[st].label} · {count}
              </button>
            );
          })}
        </div>
        {canEdit && !form && (
          <Button variant="primary" size="xs" icon={Plus} onClick={() => setForm(emptyForm())}>
            <span>新增埋点事件</span>
          </Button>
        )}
      </div>

      {form && (
        <form onSubmit={handleSave} className="rounded-xl border border-brand-border bg-brand-soft/15 p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-stone-900">{form.id ? '编辑埋点事件' : '新建埋点事件'}</span>
            <button type="button" onClick={() => setForm(null)} className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-white cursor-pointer" aria-label="关闭表单">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">事件标识 (eventKey) *</span>
              <input type="text" required value={form.eventKey} onChange={(e) => setForm({ ...form, eventKey: e.target.value })} placeholder="如 checkout_submit_click" className={`${INPUT_CLS} font-mono`} />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">事件名称</span>
              <input type="text" value={form.eventName} onChange={(e) => setForm({ ...form, eventName: e.target.value })} placeholder="如 结算页提交订单点击" className={INPUT_CLS} />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">负责人</span>
              <input type="text" value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} placeholder="数据 / 前端负责人" className={INPUT_CLS} />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-stone-600">触发时机 (triggerAction)</span>
            <input type="text" value={form.triggerAction} onChange={(e) => setForm({ ...form, triggerAction: e.target.value })} placeholder="例如：用户点击「立即支付」按钮且校验通过后上报" className={INPUT_CLS} />
          </label>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">关联需求</span>
              <select value={form.requirementId} onChange={(e) => setForm({ ...form, requirementId: e.target.value })} className={INPUT_CLS}>
                <option value="">未关联</option>
                {requirements.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.title}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">关联端侧</span>
              <select value={form.endpointId} onChange={(e) => setForm({ ...form, endpointId: e.target.value })} className={INPUT_CLS}>
                <option value="">未关联</option>
                {endpoints.map((ep) => <option key={ep.id} value={ep.id}>{ep.name}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">关联北极星 KPI</span>
              <select value={form.kpiId} onChange={(e) => setForm({ ...form, kpiId: e.target.value })} className={INPUT_CLS}>
                <option value="">未关联</option>
                {kpis.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">状态</span>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TrackingEventStatus })} className={INPUT_CLS}>
                <option value="planned">待埋点 (planned)</option>
                <option value="implemented">已埋点 (implemented)</option>
                <option value="verified">已验收 (verified)</option>
              </select>
            </label>
          </div>

          <div className="space-y-2 pt-1 border-t border-line/70">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-stone-700">事件属性（Properties · {form.properties.length}）</span>
              <Button type="button" size="xs" icon={Plus} onClick={() => setForm({ ...form, properties: [...form.properties, { name: '', type: 'string', required: true, description: '' }] })}>
                <span>添加属性</span>
              </Button>
            </div>
            {form.properties.map((prop, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <input type="text" value={prop.name} onChange={(e) => updateProp(idx, { name: e.target.value })} placeholder="属性名 (如 order_amount)" className="col-span-3 rounded-lg border border-line bg-white px-2 py-1 font-mono text-[11px]" />
                <select value={prop.type} onChange={(e) => updateProp(idx, { type: e.target.value as TrackingEventProperty['type'] })} className="col-span-2 rounded-lg border border-line bg-white px-1.5 py-1 text-[11px]">
                  {PROP_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <label className="col-span-2 inline-flex items-center gap-1 text-[11px] text-stone-600">
                  <input type="checkbox" checked={prop.required} onChange={(e) => updateProp(idx, { required: e.target.checked })} />
                  <span>必填</span>
                </label>
                <input type="text" value={prop.description ?? ''} onChange={(e) => updateProp(idx, { description: e.target.value })} placeholder="口径/枚举说明" className="col-span-4 rounded-lg border border-line bg-white px-2 py-1 text-[11px]" />
                <button type="button" onClick={() => setForm({ ...form, properties: form.properties.filter((_, i) => i !== idx) })} className="col-span-1 justify-self-end p-1 text-stone-400 hover:text-rose-600 cursor-pointer" aria-label="删除属性">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" size="xs" onClick={() => setForm(null)}>取消</Button>
            <Button type="submit" variant="primary" size="xs" disabled={saving}>
              {saving && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{saving ? '保存中...' : '保存埋点'}</span>
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-2">
          <div className="h-14 rounded-xl bg-canvas animate-pulse" />
          <div className="h-14 rounded-xl bg-canvas animate-pulse" />
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas/50 py-8 text-center text-xs text-stone-400">
          <Activity className="w-5 h-5 mx-auto mb-1.5 opacity-60" />
          暂无数据埋点方案，可点击右上角新增核心转化事件与属性契约。
        </div>
      ) : (
        <div className="divide-y divide-line/70 rounded-xl border border-line bg-white overflow-hidden">
          {filteredEvents.map((ev) => {
            const meta = STATUS_META[ev.status] ?? STATUS_META.planned;
            const isBusy = busyId === ev.id;
            return (
              <div key={ev.id} className="px-3.5 py-3 flex flex-wrap items-start justify-between gap-3 hover:bg-canvas/40 transition">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-stone-900">{ev.eventKey}</span>
                    {ev.eventName && <span className="text-xs font-medium text-stone-700">{ev.eventName}</span>}
                    {ev.owner && <span className="text-[10.5px] text-stone-500">负责人：{ev.owner}</span>}
                    {savedId === ev.id && (
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-emerald-700">
                        <Check className="w-3 h-3" />已保存
                      </span>
                    )}
                  </div>
                  {ev.triggerAction && <p className="text-[11px] text-stone-500 leading-relaxed">触发时机：{ev.triggerAction}</p>}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-stone-500">
                    {ev.requirementId && reqById.get(ev.requirementId) && (
                      <span className="rounded bg-canvas border border-line px-1.5 py-0.2">需求：{reqById.get(ev.requirementId)}</span>
                    )}
                    {ev.endpointId && endpointById.get(ev.endpointId) && (
                      <span className="rounded bg-canvas border border-line px-1.5 py-0.2">端：{endpointById.get(ev.endpointId)}</span>
                    )}
                    {ev.kpiId && kpiById.get(ev.kpiId) && (
                      <span className="rounded bg-brand-soft/60 text-brand-ink px-1.5 py-0.2">KPI：{kpiById.get(ev.kpiId)}</span>
                    )}
                    {ev.properties.length > 0 && (
                      <span className="font-mono text-stone-500">
                        属性({ev.properties.length})：{ev.properties.slice(0, 4).map((p) => `${p.name}:${p.type}${p.required ? '*' : ''}`).join(', ')}{ev.properties.length > 4 ? '…' : ''}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!canEdit || isBusy}
                    onClick={() => void handleCycleStatus(ev)}
                    title={canEdit ? '点击切换状态（待埋点 → 已埋点 → 已验收）' : meta.label}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${meta.cls} ${canEdit ? 'cursor-pointer' : 'cursor-default opacity-80'}`}
                  >
                    {isBusy ? '...' : meta.label}
                  </button>
                  {canEdit && (
                    <>
                      <button type="button" onClick={() => setForm(formFromEvent(ev))} className="p-1.5 rounded-lg text-stone-400 hover:text-stone-800 hover:bg-canvas transition cursor-pointer" title="编辑埋点">
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" disabled={isBusy} onClick={() => void handleDelete(ev)} className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer" title="删除埋点">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
