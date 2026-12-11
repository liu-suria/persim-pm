import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Edit3, Link2, Loader2, MessageSquareQuote, Plus, Trash2, X } from 'lucide-react';
import {
  errorText,
  type InsightSourceChannel,
  type ProjectCustomerInsight,
  type RequirementItem,
} from '@persim/shared';
import { api, phaseDApi } from '../../lib/api';
import { Button } from '../ui/Button';
import { confirmMessage } from '../ui/feedback';
import { useFlash } from '../../hooks/useFlash';
import { formatDate } from '../../lib/format';

interface CustomerInsightsSectionProps {
  projectId: string;
  requirements?: RequirementItem[];
  onOpenRequirement?: (requirementId: string) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

interface InsightFormState {
  id: string | null;
  sourceChannel: InsightSourceChannel;
  actorRole: string;
  verbatimQuote: string;
  painSummary: string;
  linkedRequirementId: string;
}

const CHANNEL_LIST: Array<{ key: 'all' | InsightSourceChannel; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'support', label: '客服反馈' },
  { key: 'interview', label: '用户访谈' },
  { key: 'store', label: '门店一线' },
  { key: 'analytics', label: '数据异常' },
  { key: 'competitor', label: '竞品洞察' },
];

const CHANNEL_BADGE: Record<InsightSourceChannel, { label: string; cls: string }> = {
  support: { label: '客服反馈', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  interview: { label: '用户访谈', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  store: { label: '门店一线', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  analytics: { label: '数据异常', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  competitor: { label: '竞品洞察', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

const INPUT_CLS = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs';

function emptyForm(): InsightFormState {
  return { id: null, sourceChannel: 'interview', actorRole: '', verbatimQuote: '', painSummary: '', linkedRequirementId: '' };
}

function formFromInsight(item: ProjectCustomerInsight): InsightFormState {
  return {
    id: item.id,
    sourceChannel: item.sourceChannel,
    actorRole: item.actorRole,
    verbatimQuote: item.verbatimQuote,
    painSummary: item.painSummary,
    linkedRequirementId: item.linkedRequirementId ?? '',
  };
}

export function CustomerInsightsSection({
  projectId,
  requirements: externalRequirements,
  onOpenRequirement,
  onNotify,
}: CustomerInsightsSectionProps) {
  const [insights, setInsights] = useState<ProjectCustomerInsight[]>([]);
  const [fetchedReqs, setFetchedReqs] = useState<RequirementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [channelFilter, setChannelFilter] = useState<'all' | InsightSourceChannel>('all');
  const [form, setForm] = useState<InsightFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savedId, flashSavedId] = useFlash<string | null>(null);

  const requirements = externalRequirements ?? fetchedReqs;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, reqs] = await Promise.all([
        phaseDApi.listInsights(projectId),
        externalRequirements ? Promise.resolve(externalRequirements) : api.listRequirements(projectId).catch(() => [] as RequirementItem[]),
      ]);
      setInsights(res.insights);
      if (!externalRequirements) setFetchedReqs(reqs);
    } catch (err) {
      onNotify?.(errorText(err, '加载用户原声 VOC 失败'), 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, externalRequirements, onNotify]);

  useEffect(() => {
    setForm(null);
    void load();
  }, [load]);

  const reqById = useMemo(() => new Map(requirements.map((r) => [r.id, r])), [requirements]);
  const filtered = useMemo(
    () => (channelFilter === 'all' ? insights : insights.filter((it) => it.sourceChannel === channelFilter)),
    [insights, channelFilter]
  );

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    const quote = form.verbatimQuote.trim();
    if (!quote) return onNotify?.('请填写客户原话', 'error');

    const payload = {
      sourceChannel: form.sourceChannel,
      actorRole: form.actorRole.trim(),
      verbatimQuote: quote,
      painSummary: form.painSummary.trim(),
      linkedRequirementId: form.linkedRequirementId || null,
    };

    setSaving(true);
    try {
      const res = form.id
        ? await phaseDApi.updateInsight(projectId, form.id, payload)
        : await phaseDApi.createInsight(projectId, payload);
      flashSavedId(res.insight.id);
      setForm(null);
      await load();
      onNotify?.(form.id ? '已更新用户原声记录' : '已沉淀用户原声 VOC', 'success');
    } catch (err) {
      onNotify?.(errorText(err, '保存用户原声失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: ProjectCustomerInsight) => {
    if (deletingId) return;
    if (!(await confirmMessage('确定删除这条用户原声洞察吗？'))) return;
    setDeletingId(item.id);
    try {
      await phaseDApi.deleteInsight(projectId, item.id);
      setInsights((prev) => prev.filter((it) => it.id !== item.id));
      onNotify?.('已删除用户原声记录', 'success');
    } catch (err) {
      onNotify?.(errorText(err, '删除用户原声失败'), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {CHANNEL_LIST.map((ch) => {
            const count = ch.key === 'all' ? insights.length : insights.filter((it) => it.sourceChannel === ch.key).length;
            return (
              <button
                key={ch.key}
                type="button"
                onClick={() => setChannelFilter(ch.key)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition cursor-pointer tabular-nums ${
                  channelFilter === ch.key
                    ? 'bg-brand-soft text-brand-ink border-brand-border'
                    : 'bg-canvas/70 text-stone-600 border-line hover:bg-canvas'
                }`}
              >
                {ch.label}{count > 0 ? ` · ${count}` : ''}
              </button>
            );
          })}
        </div>

        {!form && (
          <Button variant="primary" size="xs" icon={Plus} onClick={() => setForm(emptyForm())}>
            <span>记一条用户原声</span>
          </Button>
        )}
      </div>

      {form && (
        <form onSubmit={handleSave} className="rounded-xl border border-brand-border bg-brand-soft/15 p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-stone-900">{form.id ? '编辑用户原声 VOC' : '新增用户原声 VOC'}</span>
            <button type="button" onClick={() => setForm(null)} className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-white cursor-pointer" aria-label="关闭表单">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">来源渠道</span>
              <select value={form.sourceChannel} onChange={(e) => setForm({ ...form, sourceChannel: e.target.value as InsightSourceChannel })} className={INPUT_CLS}>
                {CHANNEL_LIST.filter((c) => c.key !== 'all').map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">反馈角色</span>
              <input type="text" value={form.actorRole} onChange={(e) => setForm({ ...form, actorRole: e.target.value })} placeholder="如 复购老客 / 门店店长" className={INPUT_CLS} />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">关联需求（可选）</span>
              <select value={form.linkedRequirementId} onChange={(e) => setForm({ ...form, linkedRequirementId: e.target.value })} className={INPUT_CLS}>
                <option value="">暂不关联</option>
                {requirements.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.title}</option>)}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-stone-600">客户原话 *</span>
            <textarea required rows={2} value={form.verbatimQuote} onChange={(e) => setForm({ ...form, verbatimQuote: e.target.value })} placeholder="粘贴或记录真实的一线原话、客服工单摘录..." className={INPUT_CLS} />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-stone-600">痛点提炼</span>
            <input type="text" value={form.painSummary} onChange={(e) => setForm({ ...form, painSummary: e.target.value })} placeholder="一句话提炼核心卡点或机会点" className={INPUT_CLS} />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button type="button" size="xs" onClick={() => setForm(null)}>取消</Button>
            <Button type="submit" variant="primary" size="xs" disabled={saving}>
              {saving && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{saving ? '保存中...' : '保存原声'}</span>
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="space-y-2">
          <div className="h-16 rounded-xl bg-canvas animate-pulse" />
          <div className="h-16 rounded-xl bg-canvas animate-pulse" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas/50 py-6 text-center text-xs text-stone-400">
          <MessageSquareQuote className="w-5 h-5 mx-auto mb-1 opacity-60" />
          当前筛选下暂无用户原声洞察，沉淀一线反馈可作为需求立项证据。
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((item) => {
            const badge = CHANNEL_BADGE[item.sourceChannel] ?? CHANNEL_BADGE.interview;
            const linkedReq = item.linkedRequirementId ? reqById.get(item.linkedRequirementId) : undefined;
            return (
              <article key={item.id} className="rounded-xl border border-line bg-white p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className={`rounded-full border px-2 py-0.2 font-medium ${badge.cls}`}>{badge.label}</span>
                    {item.actorRole && <span className="font-semibold text-stone-700">{item.actorRole}</span>}
                    {formatDate(item.createdAt) && <span className="text-stone-400 tabular-nums">{formatDate(item.createdAt)}</span>}
                    {savedId === item.id && (
                      <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                        <Check className="w-3 h-3" />已保存
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setForm(formFromInsight(item))} className="p-1 rounded-md text-stone-400 hover:text-stone-800 hover:bg-canvas transition cursor-pointer" title="编辑">
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" disabled={deletingId === item.id} onClick={() => void handleDelete(item)} className="p-1 rounded-md text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer" title="删除">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <blockquote className="rounded-lg border-l-2 border-brand/70 bg-canvas/70 px-3 py-2 text-xs text-stone-800 whitespace-pre-wrap leading-relaxed">
                  “{item.verbatimQuote}”
                </blockquote>

                {(item.painSummary || linkedReq) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-stone-600">{item.painSummary ? `痛点：${item.painSummary}` : ''}</span>
                    {linkedReq && (
                      <button type="button" onClick={() => onOpenRequirement?.(linkedReq.id)} className="inline-flex items-center gap-1 rounded-full bg-brand-soft/70 hover:bg-brand-soft text-brand-ink px-2 py-0.5 font-medium transition cursor-pointer">
                        <Link2 className="w-3 h-3" />
                        <span className="font-mono">{linkedReq.code}</span>
                        <span className="truncate max-w-[180px]">{linkedReq.title}</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
