import { useCallback, useEffect, useState } from 'react';
import { BellRing, DollarSign, Download, FileSearch, Loader2, Play, Save } from 'lucide-react';
import { requestJson } from '../../lib/api/client';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';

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

interface AuditLogRow {
  id: string;
  project_id: string | null;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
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
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState('50');
  const [warnThresholdPct, setWarnThresholdPct] = useState('80');
  const [savingBudget, setSavingBudget] = useState(false);

  const [auditActor, setAuditActor] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditRows, setAuditRows] = useState<AuditLogRow[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [d, b] = await Promise.all([
        requestJson<DigestConfig>('/api/system/digest-config'),
        requestJson<AiBudgetResponse>('/api/system/ai-budget'),
      ]);
      setDigestCfg(d);
      setBudget(b);
      setMonthlyBudgetUsd(String(b.config.monthlyBudgetUsd));
      setWarnThresholdPct(String(b.config.warnThresholdPct));
    } catch {
      // Non-admin or uninitialized
    }
  }, []);

  const searchAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const qs = new URLSearchParams();
      if (auditActor.trim()) qs.set('actor', auditActor.trim());
      if (auditAction.trim()) qs.set('action', auditAction.trim());
      qs.set('limit', '30');
      const res = await requestJson<{ items: AuditLogRow[] }>(`/api/system/audit-logs?${qs.toString()}`);
      setAuditRows(res.items);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载审计日志失败', 'error');
    } finally {
      setLoadingAudit(false);
    }
  }, [auditActor, auditAction, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveDigest = async () => {
    if (!digestCfg) return;
    try {
      const saved = await requestJson<DigestConfig>('/api/system/digest-config', {
        method: 'PUT',
        body: JSON.stringify(digestCfg),
      });
      setDigestCfg(saved);
      onNotify('项目健康日报配置已保存', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败', 'error');
    }
  };

  const runDigestNow = async () => {
    setRunningDigest(true);
    try {
      const res = await requestJson<{ markdown: string; webhookDispatched: boolean }>('/api/system/digest/run', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setDigestPreview(res.markdown);
      onNotify(res.webhookDispatched ? '已生成健康日报并投递至 Webhook' : '已生成项目健康日报', 'success');
      void loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成日报失败', 'error');
    } finally {
      setRunningDigest(false);
    }
  };

  const saveBudget = async () => {
    setSavingBudget(true);
    try {
      const saved = await requestJson<AiBudgetResponse>('/api/system/ai-budget', {
        method: 'PUT',
        body: JSON.stringify({
          monthlyBudgetUsd: Number(monthlyBudgetUsd) || 0,
          warnThresholdPct: Number(warnThresholdPct) || 80,
        }),
      });
      setBudget(saved);
      onNotify('AI 成本预算配置已更新', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新预算失败', 'error');
    } finally {
      setSavingBudget(false);
    }
  };

  const auditCsvHref = `/api/system/audit-logs?format=csv${auditActor.trim() ? `&actor=${encodeURIComponent(auditActor.trim())}` : ''}${auditAction.trim() ? `&action=${encodeURIComponent(auditAction.trim())}` : ''}`;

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
            {digestCfg && (
              <div className="grid grid-cols-2 gap-2 text-xs">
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
              </div>
            )}
            <div className="flex items-center gap-2">
              <Button size="sm" icon={Save} onClick={() => void saveDigest()}>保存配置</Button>
              <Button size="sm" variant="primary" icon={Play} loading={runningDigest} onClick={() => void runDigestNow()}>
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
            <Button size="sm" icon={Save} loading={savingBudget} onClick={() => void saveBudget()}>
              保存预算阈值
            </Button>
          </div>
        </div>
      </Card>

      <Card
        title="管理员审计日志检索与导出"
        description="按操作人或事件动作过滤关键写操作记录，支持一键导出 CSV 留档。"
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="操作人（如 admin / pm）"
              value={auditActor}
              onChange={e => setAuditActor(e.target.value)}
              className="h-8 rounded-lg border border-line bg-white px-2.5 text-xs w-44"
            />
            <input
              type="text"
              placeholder="动作关键词（如 archive / ui_library）"
              value={auditAction}
              onChange={e => setAuditAction(e.target.value)}
              className="h-8 rounded-lg border border-line bg-white px-2.5 text-xs w-56"
            />
            <Button size="sm" icon={loadingAudit ? Loader2 : FileSearch} onClick={() => void searchAudit()}>
              查询日志
            </Button>
            <a
              href={auditCsvHref}
              download
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-line bg-white text-xs text-stone-700 hover:bg-canvas"
            >
              <Download className="w-3.5 h-3.5" />
              导出 CSV
            </a>
          </div>
          {auditRows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-canvas text-stone-500 border-b border-line">
                  <tr>
                    <th className="px-2.5 py-1.5">时间</th>
                    <th className="px-2.5 py-1.5">操作人</th>
                    <th className="px-2.5 py-1.5">动作</th>
                    <th className="px-2.5 py-1.5">对象</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60 bg-white">
                  {auditRows.map(r => (
                    <tr key={r.id}>
                      <td className="px-2.5 py-1.5 font-mono text-stone-500">{r.created_at.slice(0, 19).replace('T', ' ')}</td>
                      <td className="px-2.5 py-1.5 font-medium text-stone-800">{r.actor}</td>
                      <td className="px-2.5 py-1.5 font-mono text-brand-ink">{r.action}</td>
                      <td className="px-2.5 py-1.5 text-stone-600">{r.entity_type}:{r.entity_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
