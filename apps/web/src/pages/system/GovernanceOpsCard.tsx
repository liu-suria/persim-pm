import { useCallback, useEffect, useState } from 'react';
import { BellRing, DollarSign, Play, Save } from 'lucide-react';
import { requestJson } from '../../lib/api/client';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { errorText } from '@persim/shared';

interface DigestConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  staleDays: number;
  dispatchWebhooks: boolean;
  lastRunAt: string | null;
}

interface AiBudgetResponse {
  config: {
    monthlyBudgetUsd: number;
    warnThresholdPct: number;
    autoDegradeModelId: string;
  };
  spend: {
    monthStart: string;
    estimatedMonthlyUsd: number;
    usedPct: number;
    status: 'ok' | 'warning' | 'exceeded';
    byModel: Array<{ model: string; calls: number; estimatedUsd: number }>;
  };
}

export function GovernanceOpsCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [digestCfg, setDigestCfg] = useState<DigestConfig | null>(null);
  const [digestPreview, setDigestPreview] = useState('');
  const [runningDigest, setRunningDigest] = useState(false);

  const [budget, setBudget] = useState<AiBudgetResponse | null>(null);
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState('');
  const [warnThresholdPct, setWarnThresholdPct] = useState('');
  const [degradeModel, setDegradeModel] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  const [budgetError, setBudgetError] = useState('');
  const [digestError, setDigestError] = useState('');
  const [savingDigest, setSavingDigest] = useState(false);
  const loadDigest = useCallback(async () => {
    setDigestError('');
    try {
      setDigestCfg(await requestJson<DigestConfig>('/api/system/digest-config'));
    } catch (err) {
      setDigestError(errorText(err, '读取巡检配置失败'));
    }
  }, []);
  const loadBudget = useCallback(async () => {
    setBudgetError('');
    try {
      const data = await requestJson<AiBudgetResponse>('/api/system/ai-budget');
      setBudget(data);
      setDegradeModel(data.config.autoDegradeModelId);
      setMonthlyBudgetUsd(String(data.config.monthlyBudgetUsd));
      setWarnThresholdPct(String(data.config.warnThresholdPct));
    } catch (err) {
      setBudget(null);
      setBudgetError('预算不可用。' + errorText(err, '读取预算配置失败'));
    }
  }, []);
  useEffect(() => {
    void loadDigest();
    void loadBudget();
  }, [loadDigest, loadBudget]);

  const saveDigest = async () => {
    if (!digestCfg || savingDigest || runningDigest) return;
    setSavingDigest(true);
    try {
      const saved = await requestJson<DigestConfig>('/api/system/digest-config', {
        method: 'PUT',
        body: JSON.stringify(digestCfg),
      });
      setDigestCfg(saved);
      onNotify('项目健康日报配置已保存', 'success');
    } catch (err) {
      onNotify(errorText(err, '保存失败'), 'error');
    } finally {
      setSavingDigest(false);
    }
  };

  const runDigestNow = async () => {
    if (!digestCfg || runningDigest || savingDigest) return;
    setRunningDigest(true);
    try {
      const res = await requestJson<{ markdown: string; webhookDispatched: boolean; generatedAt: string }>('/api/system/digest/run', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setDigestPreview(res.markdown);
      onNotify(res.webhookDispatched ? '已生成健康日报并加入 Webhook 发送队列' : '已生成项目健康日报', 'success');
      setDigestCfg(current => current && ({ ...current, lastRunAt: res.generatedAt }));
    } catch (err) {
      onNotify(errorText(err, '生成日报失败'), 'error');
    } finally {
      setRunningDigest(false);
    }
  };

  const saveBudget = async () => {
    if (!budget || savingBudget) return;
    if (!monthlyBudgetUsd.trim() || !warnThresholdPct.trim() || Number(monthlyBudgetUsd) < 0 || Number(warnThresholdPct) < 10 || Number(warnThresholdPct) > 100) {
      onNotify('请填写非负月预算和 10–100 之间的预警阈值', 'error');
      return;
    }
    setSavingBudget(true);
    try {
      const saved = await requestJson<AiBudgetResponse>('/api/system/ai-budget', {
        method: 'PUT',
        body: JSON.stringify({
          autoDegradeModelId: degradeModel.trim(),
          monthlyBudgetUsd: Number(monthlyBudgetUsd) || 0,
          warnThresholdPct: Number(warnThresholdPct) || 80,
        }),
      });
      setBudget(saved);
      onNotify('AI 成本预算配置已更新', 'success');
    } catch (err) {
      setBudget(null);
      setBudgetError('预算不可用。' + errorText(err, '更新预算失败'));
    } finally {
      setSavingBudget(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card
        title="定时项目健康巡检日报 & AI 成本预算"
        description="自动汇总滞留工单、待处理批注、定稿需求与本月 AI 估算花费，无需人工盯盘。"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Digest */}
          <div className="rounded-xl border border-line bg-canvas/30 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <BellRing className="w-3.5 h-3.5 text-brand" />
                <span>项目健康巡检日报</span>
              </div>
              {digestCfg?.lastRunAt && (
                <span className="text-[10px] text-stone-400">上次运行：{digestCfg.lastRunAt.slice(0, 16).replace('T', ' ')}</span>
              )}
            </div>
            {digestError && <p role="alert">{digestError} <button onClick={() => void loadDigest()}>重新读取巡检配置</button></p>}
            {digestCfg && (
              <fieldset disabled={savingDigest} className="grid grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={digestCfg.enabled}
                    onChange={e => setDigestCfg({ ...digestCfg, enabled: e.target.checked })}
                  />
                  <span>启用定时汇总</span>
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={digestCfg.dispatchWebhooks}
                    onChange={e => setDigestCfg({ ...digestCfg, dispatchWebhooks: e.target.checked })}
                  />
                  <span>同步推送 Webhook</span>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-stone-500">频率</span>
                  <select
                    className="w-full h-8 rounded-lg border border-line bg-white px-2 text-xs"
                    value={digestCfg.frequency}
                    onChange={e => setDigestCfg({ ...digestCfg, frequency: e.target.value as 'daily' | 'weekly' })}
                  >
                    <option value="daily">每日巡检</option>
                    <option value="weekly">每周巡检</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-stone-500">滞留工单阈值（天）</span>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    className="w-full h-8 rounded-lg border border-line bg-white px-2 text-xs"
                    value={digestCfg.staleDays}
                    onChange={e => setDigestCfg({ ...digestCfg, staleDays: Number(e.target.value) || 7 })}
                  />
                </label>
              </fieldset>
            )}
            <div className="flex items-center gap-2">
              <Button size="sm" icon={Save} disabled={!digestCfg || runningDigest || savingDigest} loading={savingDigest} onClick={() => void saveDigest()}>保存配置</Button>
              <Button size="sm" variant="primary" icon={Play} disabled={!digestCfg || savingDigest || runningDigest} loading={runningDigest} onClick={() => void runDigestNow()}>
                立即生成巡检日报
              </Button>
            </div>
            {digestPreview && (
              <pre className="rounded-lg border border-line bg-white p-2.5 text-[11px] text-stone-700 whitespace-pre-wrap max-h-44 overflow-y-auto">
                {digestPreview}
              </pre>
            )}
          </div>

          {/* AI Budget */}
          <div className="rounded-xl border border-line bg-canvas/30 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <DollarSign className="w-3.5 h-3.5 text-brand" />
                <span>AI 成本预算预警</span>
              </div>
              {budget && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                  budget.spend.status === 'exceeded'
                    ? 'bg-rose-100 text-rose-700'
                    : budget.spend.status === 'warning'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-700'
                }`}>
                  本月估算 ${budget.spend.estimatedMonthlyUsd}（{budget.spend.usedPct}%）
                </span>
              )}
            </div>
            {budgetError && <p role="alert">{budgetError} <button onClick={() => void loadBudget()}>重新读取预算配置</button></p>}
            <fieldset disabled={!budget || savingBudget} className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] text-stone-500">月预算上限（USD）</span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  className="w-full h-8 rounded-lg border border-line bg-white px-2 text-xs"
                  value={monthlyBudgetUsd}
                  onChange={e => setMonthlyBudgetUsd(e.target.value)}
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-stone-500">预警阈值（%）</span>
                <input
                  type="number"
                  min={10}
                  max={100}
                  className="w-full h-8 rounded-lg border border-line bg-white px-2 text-xs"
                  value={warnThresholdPct}
                  onChange={e => setWarnThresholdPct(e.target.value)}
                />
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span>超预算时使用的模型或集成 ID（留空关闭）</span>
              <input className="w-full h-8 rounded-lg border border-line px-2" value={degradeModel}
                onChange={e => setDegradeModel(e.target.value)} />
            </label>
            </fieldset>
            <Button size="sm" icon={Save} disabled={!budget || savingBudget} loading={savingBudget} onClick={() => void saveBudget()}>
              保存预算阈值
            </Button>
          </div>
        </div>
      </Card>


    </div>
  );
}
