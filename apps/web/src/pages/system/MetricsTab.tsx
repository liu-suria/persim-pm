import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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

/** v2.7.10: process / request / database / backup health for workbench admins. */
export function MetricsTab({ onNotify }: { onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void }) {
  const [data, setData] = useState<MetricsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getMetrics());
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

  if (forbidden) {
    return (
      <Card title="运行状态">
        <p className="text-[13px] text-stone-500">仅管理员可以查看运行状态。</p>
      </Card>
    );
  }
  if (!data) {
    return <div className="py-16 text-center text-xs text-stone-400">{loading ? '正在读取运行状态…' : <><span>运行数据读取失败</span> <Button onClick={() => void load()}>重试</Button></>}</div>;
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
