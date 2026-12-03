import { useCallback, useEffect, useState } from 'react';

import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

import { api, type SystemDiagnostics } from '../../lib/api';

import { formatBytes } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { formatPreciseTime } from '../../lib/format';
import { errorText } from '@persim/shared';


export function SystemDiagnosticsCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [diag, setDiag] = useState<SystemDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runCheck = useCallback(
    async (manual = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.getSystemDiagnostics();
        setDiag(res);
        if (manual) {
          onNotify(res.integrityOk ? '系统健康巡检通过' : '巡检发现数据库异常，请检查', res.integrityOk ? 'success' : 'error');
        }
      } catch (err) {
        const msg = errorText(err, '获取系统健康自检失败');
        setErrorMsg(msg);
        if (manual) onNotify(msg, 'error');
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void runCheck(false);
  }, [runCheck]);

  const countCards: Array<{ label: string; value: number }> = diag
    ? [
        { label: '项目', value: diag.counts.projects },
        { label: '需求', value: diag.counts.requirements },
        { label: '页面', value: diag.counts.pages },
        { label: '里程碑', value: diag.counts.milestones },
        { label: '协作工单', value: diag.counts.workOrders },
        { label: '提示词', value: diag.counts.prompts },
        { label: '规则', value: diag.counts.knowledgeRules },
        { label: '项目成员', value: diag.counts.projectMembers },
      ]
    : [];

  return (
    <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-brand" />
            <span>系统健康与数据自检</span>
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            实时检查 SQLite 数据库体积、WAL 日志模式、完整性校验、核心业务资产计数及已绑定评审站域名。
          </p>
        </div>
        <Button className="shrink-0" disabled={loading} onClick={() => void runCheck(true)}>
          <RefreshCw className={`w-3.5 h-3.5 text-brand ${loading ? 'animate-spin' : ''}`} />
          <span>重新巡检</span>
        </Button>
      </div>

      {loading && !diag ? (
        <div className="rounded-xl border border-line/80 bg-canvas/50 py-8 text-center text-xs text-stone-400">
          <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2 text-brand" />
          正在执行数据库与系统自检...
        </div>
      ) : errorMsg && !diag ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : diag ? (
        <div className="space-y-4">
          {/* Status Pills Row */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-canvas border border-line px-3 py-1 text-xs font-semibold text-stone-800">
              <Database className="w-3.5 h-3.5 text-brand" />
              <span>数据库体积：{formatBytes(diag.dbSizeBytes)}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                diag.journalMode === 'WAL'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <span>日志模式：{diag.journalMode}</span>
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                diag.integrityOk
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {diag.integrityOk ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5" />
              )}
              <span>{diag.integrityOk ? '完整性校验：正常 (OK)' : `完整性异常：${diag.integrityMessage || 'FAILED'}`}</span>
            </span>
            <span className="text-[11px] text-stone-400 ml-auto font-mono">
              巡检时间：{formatPreciseTime(diag.checkedAt, '—')}
            </span>
          </div>

          {/* 8-Tile Counts Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {countCards.map((c) => (
              <div
                key={c.label}
                className="rounded-xl border border-line/80 bg-canvas/70 px-3.5 py-2.5 flex items-center justify-between"
              >
                <span className="text-xs text-stone-500 font-medium">{c.label}</span>
                <span className="text-base font-bold font-mono text-stone-900">{c.value}</span>
              </div>
            ))}
          </div>

          {/* Bound Formal Review Domains */}
          <div className="rounded-xl border border-line/80 bg-canvas/50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-stone-700 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-brand" />
                <span>已绑定评审站域名（{diag.boundDomains.length}）</span>
              </span>
            </div>
            {diag.boundDomains.length === 0 ? (
              <p className="text-[11px] text-stone-400">暂无项目绑定评审站域名。</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {diag.boundDomains.map((d) => {
                  const href = /^https?:\/\//i.test(d.publicDomain)
                    ? d.publicDomain
                    : `https://${d.publicDomain}`;
                  return (
                    <a
                      key={`${d.projectId}-${d.publicDomain}`}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white hover:bg-emerald-50 px-2.5 py-1.5 text-xs transition"
                    >
                      <span className="font-semibold text-stone-800">{d.projectName}</span>
                      <span className="text-stone-300">·</span>
                      <span className="font-mono text-emerald-700">{d.publicDomain}</span>
                      <ExternalLink className="w-3 h-3 text-emerald-600" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>

          {/* Deep Project Doctor Report */}
          {diag.doctor && (
            <div className="rounded-xl border border-line/80 bg-canvas/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-stone-800">
                  <ShieldCheck className="w-4 h-4 text-brand" />
                  <span>深度体检报告 (Doctor)</span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      diag.doctor.healthy
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    {diag.doctor.healthy ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <AlertTriangle className="w-3 h-3" />
                    )}
                    <span>{diag.doctor.healthy ? '健康 (Healthy)' : '发现潜在问题'}</span>
                  </span>
                  <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-mono text-stone-600">
                    完整性：{diag.doctor.integrity}
                  </span>
                  <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-mono text-stone-600">
                    WAL：{diag.walMode ? '开启 (WAL)' : `未开启 (${diag.journalMode})`}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="rounded-lg border border-line/80 bg-white px-3 py-2">
                  <div className="text-[11px] text-stone-500">孤立页面</div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      diag.doctor.orphanPagesCount > 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {diag.doctor.orphanPagesCount}
                  </div>
                </div>
                <div className="rounded-lg border border-line/80 bg-white px-3 py-2">
                  <div className="text-[11px] text-stone-500">重复需求编号</div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      diag.doctor.duplicateRequirementCodes.length > 0
                        ? 'text-rose-600'
                        : 'text-emerald-700'
                    }`}
                  >
                    {diag.doctor.duplicateRequirementCodes.length}
                  </div>
                </div>
                <div className="rounded-lg border border-line/80 bg-white px-3 py-2">
                  <div className="text-[11px] text-stone-500">重复页面编号</div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      diag.doctor.duplicatePageCodes.length > 0
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {diag.doctor.duplicatePageCodes.length}
                  </div>
                </div>
                <div className="rounded-lg border border-line/80 bg-white px-3 py-2">
                  <div className="text-[11px] text-stone-500">回收站项目</div>
                  <div className="text-sm font-bold font-mono text-stone-800 mt-0.5">
                    {diag.doctor.trashedProjectsCount}
                  </div>
                </div>
                <div className="rounded-lg border border-line/80 bg-white px-3 py-2">
                  <div className="text-[11px] text-stone-500">7 天滞留协作工单</div>
                  <div
                    className={`text-sm font-bold font-mono mt-0.5 ${
                      diag.doctor.staleOpenWorkOrdersCount > 0
                        ? 'text-amber-700'
                        : 'text-stone-800'
                    }`}
                  >
                    {diag.doctor.staleOpenWorkOrdersCount}
                  </div>
                </div>
              </div>

              {(diag.doctor.duplicateRequirementCodes.length > 0 ||
                diag.doctor.duplicatePageCodes.length > 0) && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 space-y-1">
                  {diag.doctor.duplicateRequirementCodes.length > 0 && (
                    <div>
                      重复需求编号：
                      {diag.doctor.duplicateRequirementCodes
                        .map((d) => `${d.code} (×${d.count})`)
                        .join('、')}
                    </div>
                  )}
                  {diag.doctor.duplicatePageCodes.length > 0 && (
                    <div>
                      重复页面编号：
                      {diag.doctor.duplicatePageCodes
                        .map((d) => `${d.code} (×${d.count})`)
                        .join('、')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
