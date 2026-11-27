import { useCallback, useEffect, useRef, useState } from 'react';
import { HardDrive, RefreshCw, Sparkles, Terminal, Trash2 } from 'lucide-react';
import type { MetricsResponse } from '@persim/shared';
import { api } from '../../lib/api';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function fmtDuration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d} 天 ${h} 小时` : h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`;
}

export function MetricsTab({ onNotify }: { onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void }) {
  const [data, setData] = useState<MetricsResponse | null>(null);
  const [aiUsage, setAiUsage] = useState<Awaited<ReturnType<typeof api.getAiUsage>> | null>(null);
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof api.getSystemStorage>> | null>(null);
  const [logs, setLogs] = useState<Awaited<ReturnType<typeof api.getSystemLogs>>['entries']>([]);
  const [logsError, setLogsError] = useState('');
  const [logLevel, setLogLevel] = useState<'all' | 'error' | 'warn' | 'info'>('all');
  const [logQuery, setLogQuery] = useState('');
  const [cleaningOrphans, setCleaningOrphans] = useState(false);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const logSeqRef = useRef(0);

  const loadLogs = useCallback(async (level: string, q: string) => {
    const seq = ++logSeqRef.current;
    setLogsError('');
    try {
      const lg = await api.getSystemLogs({ level, q, limit: 80 });
      if (seq === logSeqRef.current) setLogs(lg.entries);
    } catch (err) {
      if (seq === logSeqRef.current) {
        setLogsError(err instanceof Error ? err.message : '读取系统日志失败');
      }
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [m, ai, st] = await Promise.all([
        api.getMetrics(),
        api.getAiUsage().catch(() => null),
        api.getSystemStorage().catch(() => null),
      ]);
      setData(m);
      setAiUsage(ai);
      setStorage(st);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/403|无权/.test(msg)) setForbidden(true);
      else onNotify(msg || '加载运行状态失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLogs(logLevel, logQuery);
    }, 150);
    return () => clearTimeout(timer);
  }, [loadLogs, logLevel, logQuery]);

  const handleCleanupOrphans = async () => {
    if (cleaningOrphans) return;
    setCleaningOrphans(true);
    try {
      const res = await api.cleanupOrphanStorage();
      onNotify(`已清理 ${res.removedCount} 个孤儿附件文件，释放 ${fmtBytes(res.freedBytes)}`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '清理孤儿文件失败', 'error');
    } finally {
      setCleaningOrphans(false);
    }
  };

  if (forbidden) {
    return (
      <Card title="运行状态">
        <p className="text-[13px] text-stone-500">仅管理员可以查看运行状态。</p>
      </Card>
    );
  }
  if (!data) {
    return (
      <div className="py-16 text-center text-xs text-stone-400">
        {loading ? '正在读取运行状态…' : <><span>运行数据读取失败</span> <Button onClick={() => void load()}>重试</Button></>}
      </div>
    );
  }

  const backupAge = data.database.newestBackupAgeSec;
  const backupStale = backupAge === null || backupAge > 26 * 3600;
  const errorRate = data.requests.total > 0 ? (data.requests.byStatus['5xx'] ?? 0) / data.requests.total : 0;
  const stats: Array<{ label: string; value: string; hint?: string; tone?: 'success' | 'warning' | 'danger' }> = [
    { label: '版本 / 运行时长', value: `v${data.version}`, hint: `已运行 ${fmtDuration(data.process.uptimeSec)} · Node ${data.process.node}` },
    { label: '内存占用', value: fmtBytes(data.process.rssBytes), hint: `堆内存 ${fmtBytes(data.process.heapUsedBytes)}` },
    {
      label: '请求 / 5xx 比例',
      value: `${data.requests.total}`,
      hint: `5xx ${(errorRate * 100).toFixed(2)}%`,
      tone: errorRate > 0.01 ? 'danger' : 'success',
    },
    {
      label: '数据库',
      value: fmtBytes(data.database.dbSizeBytes),
      hint: `WAL ${fmtBytes(data.database.walSizeBytes)} · ${data.database.walMode ? 'WAL 模式' : '非 WAL'}`,
    },
    {
      label: '最近备份',
      value: backupAge === null ? '无备份' : `${fmtDuration(backupAge)}前`,
      hint: `共 ${data.database.backupCount} 份`,
      tone: backupStale ? 'warning' : 'success',
    },
  ];

  return (
    <div className="space-y-6">
      <Card
        title="运行状态"
        description="进程、请求、数据库与备份健康度。也可通过 /api/metrics?format=prometheus 接入监控系统。"
        actions={
          <Button variant="ghost" icon={RefreshCw} loading={loading} onClick={() => void load()}>
            刷新
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {stats.map(s => (
            <div key={s.label} className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">{s.label}</div>
              <div className="mt-1 flex items-center gap-2 text-lg font-semibold text-stone-900">
                {s.value}
                {s.tone && <Badge tone={s.tone}>{s.tone === 'success' ? '正常' : s.tone === 'warning' ? '注意' : '异常'}</Badge>}
              </div>
              {s.hint && <div className="mt-0.5 text-[11px] text-stone-400">{s.hint}</div>}
            </div>
          ))}
        </div>
      </Card>

      {/* AI Usage & Fallback Stats */}
      {aiUsage && (
        <Card
          title="AI 调用用量与自动降级统计（近 30 天）"
          description="统计内置 AI 模型调用次数、Token 消耗与主备自动降级命中情况。"
          actions={<Sparkles className="w-4 h-4 text-brand" />}
        >
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">总调用次数</div>
              <div className="text-lg font-semibold text-stone-900 tabular-nums">{aiUsage.summary.totalCalls}</div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">主模型成功</div>
              <div className="text-lg font-semibold text-emerald-700 tabular-nums">{aiUsage.summary.okCalls}</div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">备用降级成功</div>
              <div className="text-lg font-semibold text-amber-700 tabular-nums">{aiUsage.summary.fallbackCalls}</div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">累计 Token</div>
              <div className="text-lg font-semibold text-stone-900 tabular-nums">{aiUsage.summary.totalTokens.toLocaleString()}</div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">平均耗时</div>
              <div className="text-lg font-semibold text-stone-900 tabular-nums">{aiUsage.summary.avgLatencyMs} ms</div>
            </div>
          </div>
          {aiUsage.byModel.length > 0 && (
            <div className="overflow-x-auto border border-line/70 rounded-xl">
              <table className="w-full text-left text-[12px]">
                <thead className="bg-canvas text-stone-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">模型</th>
                    <th className="px-3 py-2 text-right font-medium">次数</th>
                    <th className="px-3 py-2 text-right font-medium">降级命中</th>
                    <th className="px-3 py-2 text-right font-medium">失败</th>
                    <th className="px-3 py-2 text-right font-medium">Token</th>
                    <th className="px-3 py-2 text-right font-medium">均耗 ms</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {aiUsage.byModel.map(m => (
                    <tr key={m.model}>
                      <td className="px-3 py-1.5 font-mono text-stone-800">{m.model}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.calls}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-amber-700">{m.fallbacks}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-rose-600">{m.errors}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.totalTokens.toLocaleString()}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{m.avgLatencyMs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Disk & Orphan Storage Cleanup */}
      {storage && (
        <Card
          title="磁盘空间与存储分布"
          description="监控数据盘余量（低于 15% 告警），支持安全清理无引用孤儿附件文件。"
          actions={
            <Button
              variant="secondary"
              size="sm"
              icon={Trash2}
              loading={cleaningOrphans}
              disabled={cleaningOrphans || storage.orphans.count === 0}
              onClick={() => void handleCleanupOrphans()}
            >
              <span>清理孤儿附件 ({storage.orphans.count})</span>
            </Button>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500 flex items-center gap-1">
                <HardDrive className="w-3.5 h-3.5" />
                <span>磁盘可用空间</span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-base font-semibold text-stone-900">
                {storage.disk.totalBytes > 0 ? `${fmtBytes(storage.disk.freeBytes)} (${storage.disk.freePct}%)` : '—'}
                {storage.disk.lowSpaceAlert && <Badge tone="danger">空间不足</Badge>}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">本地滚动备份</div>
              <div className="mt-1 text-base font-semibold text-stone-900">{fmtBytes(storage.backups.bytes)}</div>
              <div className="text-[11px] text-stone-400">{storage.backups.files} 个文件</div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">页面资源与附件</div>
              <div className="mt-1 text-base font-semibold text-stone-900">{fmtBytes(storage.assets.bytes)}</div>
              <div className="text-[11px] text-stone-400">{storage.assets.files} 个文件</div>
            </div>
            <div className="rounded-xl border border-line bg-canvas/60 p-3">
              <div className="text-[11px] text-stone-500">可回收孤儿附件</div>
              <div className="mt-1 text-base font-semibold text-stone-900">{fmtBytes(storage.orphans.bytes)}</div>
              <div className="text-[11px] text-stone-400">{storage.orphans.count} 个文件</div>
            </div>
          </div>
        </Card>
      )}

      {/* Live Redacted System Logs */}
      <Card
        title="实时系统日志（内存环形缓冲 · 自动脱敏）"
        description="实时捕获 4xx/5xx 异常与慢请求，自动脱敏 Authorization / Cookie / Token。"
        actions={<Terminal className="w-4 h-4 text-brand" />}
      >
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {(['all', 'error', 'warn', 'info'] as const).map(lvl => (
            <button
              key={lvl}
              type="button"
              onClick={() => setLogLevel(lvl)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition ${
                logLevel === lvl ? 'bg-brand-soft text-brand-ink border-brand-border' : 'bg-white text-stone-600 border-line'
              }`}
            >
              {lvl === 'all' ? '全部' : lvl.toUpperCase()}
            </button>
          ))}
          <input
            type="text"
            value={logQuery}
            onChange={e => setLogQuery(e.target.value)}
            placeholder="按路由、请求 ID 或关键字过滤..."
            className="flex-1 min-w-[180px] rounded-xl border border-line bg-white px-3 py-1 text-xs"
          />
        </div>
        <div className="max-h-60 overflow-y-auto rounded-xl border border-line bg-stone-950 p-3 font-mono text-[11px] text-stone-200 space-y-1">
          {logsError ? (
            <div className="text-rose-400 text-center py-6">日志加载失败：{logsError}</div>
          ) : logs.length === 0 ? (
            <div className="text-stone-500 text-center py-6">暂无匹配的运行日志</div>
          ) : (
            logs.map(l => (
              <div key={l.id} className="flex items-start gap-2 leading-relaxed">
                <span className="text-stone-500 shrink-0">{l.ts.slice(11, 19)}</span>
                <span
                  className={`shrink-0 uppercase font-bold ${
                    l.level === 'error' ? 'text-rose-400' : l.level === 'warn' ? 'text-amber-400' : 'text-sky-400'
                  }`}
                >
                  [{l.level}]
                </span>
                <span className="break-all">{l.message}</span>
                {l.reqId && <span className="text-stone-500 shrink-0">({l.reqId.slice(0, 8)})</span>}
              </div>
            ))
          )}
        </div>
      </Card>

      <Card title="接口耗时（按调用次数 Top 30，自进程启动起）" padded={false}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="bg-canvas text-stone-500">
              <tr>
                <th className="px-4 py-2 font-medium">接口</th>
                <th className="px-3 py-2 text-right font-medium">次数</th>
                <th className="px-3 py-2 text-right font-medium">5xx</th>
                <th className="px-3 py-2 text-right font-medium">平均 ms</th>
                <th className="px-3 py-2 text-right font-medium">P95 ms</th>
                <th className="px-4 py-2 text-right font-medium">最大 ms</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {data.requests.topRoutes.map(r => (
                <tr key={r.route}>
                  <td className="px-4 py-1.5 font-mono text-[11.5px] text-stone-700">{r.route}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{r.count}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${r.errors > 0 ? 'text-rose-600 font-semibold' : 'text-stone-400'}`}>{r.errors}{r.errors > 0 && ' 异常'}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{r.avgMs}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${r.p95Ms > 500 ? 'text-amber-600 font-semibold' : ''}`}>{r.p95Ms}{r.p95Ms > 500 && ' 偏慢'}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{r.maxMs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
