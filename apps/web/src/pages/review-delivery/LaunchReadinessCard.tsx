import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Rocket,
  Save,
} from 'lucide-react';
import {
  errorText,
  type LaunchReadinessChecks,
  type VersionLaunchReadiness,
} from '@persim/shared';
import { phaseDApi } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { useFlash } from '../../hooks/useFlash';
import type { NotifyFn } from './types';

interface LaunchReadinessCardProps {
  projectId: string;
  versionId: string;
  canEdit: boolean;
  onNotify: NotifyFn;
}

const CHECKLIST_ITEMS: Array<{ key: keyof LaunchReadinessChecks; label: string }> = [
  { key: 'rolloutReady', label: '灰度放量策略已定' },
  { key: 'rollbackReady', label: '回滚预案已确认' },
  { key: 'dataCompatReady', label: '存量数据兼容已核对' },
  { key: 'trackingVerified', label: '核心埋点已验收' },
  { key: 'gtmSynced', label: '客服与运营话术已同步' },
];

export function LaunchReadinessCard({
  projectId,
  versionId,
  canEdit,
  onNotify,
}: LaunchReadinessCardProps) {
  const [data, setData] = useState<VersionLaunchReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingNotes, setSavingNotes] = useState(false);
  const [togglingKey, setTogglingKey] = useState<keyof LaunchReadinessChecks | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [savedFlash, flashSaved] = useFlash(false);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!versionId) return;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const res = await phaseDApi.getLaunchReadiness(projectId, versionId);
      if (seq !== loadSeqRef.current) return;
      setData(res.launchReadiness);
      const hasNotes = Boolean(
        res.launchReadiness.rolloutStrategy.trim() ||
          res.launchReadiness.rollbackPlan.trim() ||
          res.launchReadiness.dataCompatNotes.trim()
      );
      setNotesOpen(hasNotes);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setData(null);
        onNotify(errorText(err, '加载发布就绪清单失败'), 'error');
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [projectId, versionId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleCheck = async (key: keyof LaunchReadinessChecks) => {
    if (!data || !canEdit || togglingKey) return;
    const prevChecks = data.checks;
    const nextChecks: LaunchReadinessChecks = {
      ...prevChecks,
      [key]: !prevChecks[key],
    };
    setData({ ...data, checks: nextChecks });
    setTogglingKey(key);
    try {
      const res = await phaseDApi.updateLaunchReadiness(projectId, versionId, {
        checks: nextChecks,
      });
      setData(res.launchReadiness);
      flashSaved(true);
    } catch (err) {
      setData((curr) => (curr ? { ...curr, checks: prevChecks } : curr));
      onNotify(errorText(err, '更新发布检查项失败'), 'error');
    } finally {
      setTogglingKey(null);
    }
  };

  const handleSaveNotes = async () => {
    if (!data || !canEdit || savingNotes) return;
    setSavingNotes(true);
    try {
      const res = await phaseDApi.updateLaunchReadiness(projectId, versionId, {
        rolloutStrategy: data.rolloutStrategy,
        rollbackPlan: data.rollbackPlan,
        dataCompatNotes: data.dataCompatNotes,
      });
      setData(res.launchReadiness);
      flashSaved(true);
      onNotify('发布方案与预案已保存', 'success');
    } catch (err) {
      onNotify(errorText(err, '保存发布方案失败'), 'error');
    } finally {
      setSavingNotes(false);
    }
  };

  if (loading && !data) {
    return <div className="h-28 rounded-2xl border border-line bg-white animate-pulse" />;
  }

  if (!data) return null;

  const readyCount = CHECKLIST_ITEMS.filter((item) => data.checks[item.key]).length;
  const allReady = readyCount === CHECKLIST_ITEMS.length;

  return (
    <section className="rounded-2xl border border-line bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Rocket className="w-4 h-4 text-brand" />
          <h3 className="text-sm font-bold text-stone-900">上线就绪度与灰度发布清单</h3>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
              allReady
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}
          >
            {readyCount} / 5 项就绪
          </span>
          {savedFlash && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
              <Check className="w-3.5 h-3.5" />
              已保存
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setNotesOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink hover:underline cursor-pointer"
        >
          {notesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          <span>{notesOpen ? '收起灰度与回滚方案' : '填写灰度 / 回滚 / 兼容说明'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        {CHECKLIST_ITEMS.map((item) => {
          const checked = data.checks[item.key];
          const busy = togglingKey === item.key;
          return (
            <label
              key={item.key}
              className={`rounded-xl border px-3 py-2 flex items-center gap-2 text-xs transition ${
                checked
                  ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900 font-medium'
                  : 'border-line bg-canvas/50 text-stone-700'
              } ${canEdit ? 'cursor-pointer hover:border-brand/50' : 'opacity-85 cursor-default'}`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={!canEdit || busy}
                onChange={() => void handleToggleCheck(item.key)}
                className="rounded border-stone-300 text-brand focus:ring-brand"
              />
              <span className="leading-snug">{item.label}</span>
            </label>
          );
        })}
      </div>

      {notesOpen && (
        <div className="pt-3 border-t border-line/70 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-stone-600">灰度方案 (rolloutStrategy)</span>
              <textarea
                rows={3}
                disabled={!canEdit}
                value={data.rolloutStrategy}
                onChange={(e) => setData({ ...data, rolloutStrategy: e.target.value })}
                placeholder="例如：先内测白名单 → 10% 门店灰度 24h → 全量放量..."
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs disabled:opacity-70"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-stone-600">回滚预案 (rollbackPlan)</span>
              <textarea
                rows={3}
                disabled={!canEdit}
                value={data.rollbackPlan}
                onChange={(e) => setData({ ...data, rollbackPlan: e.target.value })}
                placeholder="例如：触发异常阈值后关闭 Feature Flag，回退至上一镜像版本..."
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs disabled:opacity-70"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-stone-600">
                存量数据兼容说明 (dataCompatNotes)
              </span>
              <textarea
                rows={3}
                disabled={!canEdit}
                value={data.dataCompatNotes}
                onChange={(e) => setData({ ...data, dataCompatNotes: e.target.value })}
                placeholder="例如：新增字段均提供默认值，历史订单无需迁移即可正常展示..."
                className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs disabled:opacity-70"
              />
            </label>
          </div>

          {canEdit && (
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={savingNotes}
                onClick={() => void handleSaveNotes()}
              >
                {savingNotes ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{savingNotes ? '保存中...' : '保存发布方案'}</span>
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
