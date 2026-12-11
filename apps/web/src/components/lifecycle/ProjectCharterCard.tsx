import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Compass, ExternalLink, Loader2, Lock, Plus, Save, Target, Trash2 } from 'lucide-react';
import {
  lifecycleApi,
  type ProjectCharter,
  type ProjectCompetitorItem,
  type ProjectKpiItem,
} from '../../lib/api/lifecycle';
import { useUnsavedChangesGuard } from '../UnsavedChangesProvider';
import { useConfigAccess } from '../workbench-access';
import { Button } from '../ui/Button';
import { errorText } from '@persim/shared';

interface ProjectCharterCardProps {
  projectId: string;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const KPI_STATUS_BADGE: Record<ProjectKpiItem['status'], { label: string; cls: string }> = {
  on_track: { label: '推进中', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  at_risk: { label: '有风险', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  achieved: { label: '已达成', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  paused: { label: '已暂停', cls: 'bg-stone-100 text-stone-500 border-stone-200' },
};

function charterSnapshot(c: ProjectCharter) {
  return {
    vision: c.vision ?? '',
    problemStatement: c.problemStatement ?? '',
    targetUsers: c.targetUsers ?? '',
    nonGoals: c.nonGoals ?? '',
    successSummary: c.successSummary ?? '',
    businessObjectives: c.businessObjectives ?? '',
    businessValue: c.businessValue ?? '',
    marketOpportunity: c.marketOpportunity ?? '',
    valueProposition: c.valueProposition ?? '',
    risksAssumptions: c.risksAssumptions ?? '',
  };
}

export function ProjectCharterCard({ projectId, onNotify }: ProjectCharterCardProps) {
  const { config: canEdit } = useConfigAccess();
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [brdOpen, setBrdOpen] = useState(false);
  const [mrdOpen, setMrdOpen] = useState(false);
  const [charter, setCharter] = useState<ProjectCharter | null>(null);
  const [baseline, setBaseline] = useState('');
  const [kpis, setKpis] = useState<ProjectKpiItem[]>([]);
  const [competitors, setCompetitors] = useState<ProjectCompetitorItem[]>([]);
  const [saving, setSaving] = useState(false);

  const [newKpiName, setNewKpiName] = useState('');
  const [newKpiTarget, setNewKpiTarget] = useState('');
  const [addingKpi, setAddingKpi] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await lifecycleApi.getCharter(projectId);
      const snap = charterSnapshot(res.charter);
      setCharter({ ...res.charter, ...snap });
      setBaseline(JSON.stringify(snap));
      setKpis(res.kpis);
      setCompetitors(res.competitors ?? []);
      setBrdOpen(Boolean(snap.businessObjectives.trim() || snap.businessValue.trim()));
      setMrdOpen(Boolean(snap.marketOpportunity.trim() || snap.valueProposition.trim() || snap.risksAssumptions.trim()));
    } catch {
      // non-fatal on overview
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const isDirty = Boolean(charter && JSON.stringify(charterSnapshot(charter)) !== baseline);
  useUnsavedChangesGuard(`charter:${projectId}`, isDirty, '项目立项书');

  const handleSaveCharter = async () => {
    if (!charter || saving) return;
    setSaving(true);
    try {
      const snap = charterSnapshot(charter);
      await lifecycleApi.updateCharter(projectId, snap);
      setBaseline(JSON.stringify(snap));
      onNotify?.('项目立项书已保存', 'success');
    } catch (err) {
      onNotify?.(errorText(err, '保存失败'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddKpi = async () => {
    const submittedName = newKpiName.trim();
    const submittedTarget = newKpiTarget.trim();
    if (!submittedName || addingKpi) return;
    setAddingKpi(true);
    try {
      const created = await lifecycleApi.createKpi(projectId, {
        name: submittedName,
        targetValue: submittedTarget,
        status: 'on_track',
      });
      // Append KPI directly without calling load(), so unsaved Charter draft edits are NEVER overwritten.
      setKpis((prev) => [
        ...prev,
        {
          id: created.id,
          name: created.name,
          metricUnit: '',
          baselineValue: '',
          targetValue: submittedTarget,
          currentValue: '',
          status: 'on_track',
          owner: '',
          updatedAt: created.updatedAt,
        },
      ]);
      setNewKpiName((cur) => (cur.trim() === submittedName ? '' : cur));
      setNewKpiTarget((cur) => (cur.trim() === submittedTarget ? '' : cur));
      onNotify?.('已添加北极星 KPI', 'success');
    } catch (err) {
      onNotify?.(errorText(err, '添加 KPI 失败'), 'error');
    } finally {
      setAddingKpi(false);
    }
  };

  const handleDeleteKpi = async (kpiId: string) => {
    try {
      await lifecycleApi.deleteKpi(projectId, kpiId);
      setKpis((prev) => prev.filter((k) => k.id !== kpiId));
    } catch (err) {
      onNotify?.(errorText(err, '删除 KPI 失败'), 'error');
    }
  };

  if (loading || !charter) return null;

  return (
    <section className="rounded-2xl border border-line bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-brand" />
          <h2 className="text-sm font-bold text-stone-900">立项策略与北极星 KPI</h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500">
            <Lock className="w-2.5 h-2.5" />
            仅内部工作台可见
          </span>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="text-xs font-medium text-brand-ink hover:underline"
          >
            {expanded ? '收起立项详情' : '编辑立项书与 KPI'}
          </button>
        )}
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl bg-canvas/70 border border-line/70 p-3 space-y-1">
          <div className="text-[11px] font-semibold text-stone-500">产品愿景与核心问题</div>
          <div className="text-stone-800 line-clamp-2">
            {charter.vision || charter.problemStatement || '尚未填写项目立项愿景，点击右上角「编辑立项书与 KPI」补充。'}
          </div>
        </div>
        <div className="rounded-xl bg-canvas/70 border border-line/70 p-3 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-stone-500">
            <span className="inline-flex items-center gap-1">
              <Target className="w-3 h-3 text-brand" />
              北极星指标（{kpis.length}）
            </span>
          </div>
          {kpis.length === 0 ? (
            <div className="text-stone-400">尚未设定项目 KPI</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {kpis.slice(0, 4).map((k) => {
                const badge = KPI_STATUS_BADGE[k.status] ?? KPI_STATUS_BADGE.on_track;
                return (
                  <span
                    key={k.id}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
                  >
                    <span>{k.name}</span>
                    {k.targetValue && <span className="font-mono">→ {k.targetValue}</span>}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {expanded && (
        <div className="pt-3 border-t border-line/70 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="charter-vision-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                产品愿景（Vision）
              </label>
              <textarea
                id="charter-vision-textarea"
                rows={2}
                value={charter.vision}
                onChange={(e) => setCharter((c) => (c ? { ...c, vision: e.target.value } : c))}
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="charter-problem-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                核心问题与机会（Problem Statement）
              </label>
              <textarea
                id="charter-problem-textarea"
                rows={2}
                value={charter.problemStatement}
                onChange={(e) => setCharter((c) => (c ? { ...c, problemStatement: e.target.value } : c))}
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="charter-users-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                目标用户画像（Target Users）
              </label>
              <textarea
                id="charter-users-textarea"
                rows={2}
                value={charter.targetUsers}
                onChange={(e) => setCharter((c) => (c ? { ...c, targetUsers: e.target.value } : c))}
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="charter-nongoals-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                明确不做什么（Non-Goals）
              </label>
              <textarea
                id="charter-nongoals-textarea"
                rows={2}
                value={charter.nonGoals}
                onChange={(e) => setCharter((c) => (c ? { ...c, nonGoals: e.target.value } : c))}
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {/* Collapsible BRD Section */}
            <div className="rounded-xl border border-line/80 bg-canvas/50">
              <button
                type="button"
                onClick={() => setBrdOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-stone-700 hover:text-stone-900 transition"
              >
                <span className="inline-flex items-center gap-1.5">
                  {brdOpen ? <ChevronDown className="w-3.5 h-3.5 text-stone-400" /> : <ChevronRight className="w-3.5 h-3.5 text-stone-400" />}
                  <span>商业依据（BRD）</span>
                </span>
                <span className="text-[11px] font-normal text-stone-400">
                  已填 {[charter.businessObjectives, charter.businessValue].filter((v) => v?.trim()).length}/2
                </span>
              </button>
              {brdOpen && (
                <div className="px-3 pb-3 pt-1 grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-line/60">
                  <div>
                    <label htmlFor="charter-brd-objectives-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                      业务目标
                    </label>
                    <textarea
                      id="charter-brd-objectives-textarea"
                      rows={2}
                      value={charter.businessObjectives ?? ''}
                      onChange={(e) => setCharter((c) => (c ? { ...c, businessObjectives: e.target.value } : c))}
                      placeholder="说明本项目的商业目标、增长指标或战略定位..."
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="charter-brd-value-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                      预期收益
                    </label>
                    <textarea
                      id="charter-brd-value-textarea"
                      rows={2}
                      value={charter.businessValue ?? ''}
                      onChange={(e) => setCharter((c) => (c ? { ...c, businessValue: e.target.value } : c))}
                      placeholder="量化预期收入、成本节约或效率提升..."
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Collapsible MRD Section */}
            <div className="rounded-xl border border-line/80 bg-canvas/50">
              <button
                type="button"
                onClick={() => setMrdOpen((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-stone-700 hover:text-stone-900 transition"
              >
                <span className="inline-flex items-center gap-1.5">
                  {mrdOpen ? <ChevronDown className="w-3.5 h-3.5 text-stone-400" /> : <ChevronRight className="w-3.5 h-3.5 text-stone-400" />}
                  <span>市场依据（MRD）</span>
                </span>
                <span className="text-[11px] font-normal text-stone-400">
                  已填 {[charter.marketOpportunity, charter.valueProposition, charter.risksAssumptions].filter((v) => v?.trim()).length}/3
                </span>
              </button>
              {mrdOpen && (
                <div className="px-3 pb-3 pt-1 space-y-3 border-t border-line/60">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="charter-mrd-opportunity-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                        市场机会
                      </label>
                      <textarea
                        id="charter-mrd-opportunity-textarea"
                        rows={2}
                        value={charter.marketOpportunity ?? ''}
                        onChange={(e) => setCharter((c) => (c ? { ...c, marketOpportunity: e.target.value } : c))}
                        placeholder="描述市场规模、行业趋势或空白切入点..."
                        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="charter-mrd-proposition-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                        价值主张
                      </label>
                      <textarea
                        id="charter-mrd-proposition-textarea"
                        rows={2}
                        value={charter.valueProposition ?? ''}
                        onChange={(e) => setCharter((c) => (c ? { ...c, valueProposition: e.target.value } : c))}
                        placeholder="相比替代方案，我们给用户的核心差异化价值..."
                        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="charter-mrd-risks-textarea" className="block text-[11px] font-semibold text-stone-600 mb-1">
                      核心风险与假设
                    </label>
                    <textarea
                      id="charter-mrd-risks-textarea"
                      rows={2}
                      value={charter.risksAssumptions ?? ''}
                      onChange={(e) => setCharter((c) => (c ? { ...c, risksAssumptions: e.target.value } : c))}
                      placeholder="列出关键市场假设、合规/依赖风险及验证方式..."
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <Button variant="primary" size="sm" disabled={saving || !isDirty} onClick={() => void handleSaveCharter()}>
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>保存立项书</span>
            </Button>
          </div>

          {competitors.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-line/70">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-stone-700">竞品差异化摘要（{competitors.length}）</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {competitors.map((comp) => (
                  <div
                    key={comp.id}
                    className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-stone-900 truncate">{comp.name}</span>
                      {comp.url && (
                        <a
                          href={comp.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] text-brand-ink hover:underline shrink-0"
                        >
                          <span>访问</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {comp.differentiation && (
                      <div className="text-stone-700 leading-relaxed">
                        <span className="font-semibold text-brand-ink">差异化：</span>
                        {comp.differentiation}
                      </div>
                    )}
                    {(comp.strengths || comp.weaknesses) && (
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-stone-500">
                        {comp.strengths && <span>优势：{comp.strengths}</span>}
                        {comp.weaknesses && <span>短板：{comp.weaknesses}</span>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* KPI Quick Manage */}
          <div className="space-y-2 pt-2 border-t border-line/70">
            <div className="text-xs font-semibold text-stone-700">北极星 KPI 管理</div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newKpiName}
                onChange={(e) => setNewKpiName(e.target.value)}
                placeholder="指标名称（如 7 日留存率）"
                className="flex-1 min-w-[160px] rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={newKpiTarget}
                onChange={(e) => setNewKpiTarget(e.target.value)}
                placeholder="目标值（如 >= 45%）"
                className="w-40 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs"
              />
              <Button variant="secondary" size="sm" disabled={!newKpiName.trim() || addingKpi} onClick={() => void handleAddKpi()}>
                <Plus className="w-3.5 h-3.5" />
                <span>添加 KPI</span>
              </Button>
            </div>
            {kpis.length > 0 && (
              <div className="space-y-1.5">
                {kpis.map((k) => (
                  <div key={k.id} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-1.5 text-xs">
                    <span className="font-medium text-stone-800">
                      {k.name} {k.targetValue ? `（目标：${k.targetValue}）` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteKpi(k.id)}
                      className="p-1 text-stone-400 hover:text-red-600 transition"
                      title="删除 KPI"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
