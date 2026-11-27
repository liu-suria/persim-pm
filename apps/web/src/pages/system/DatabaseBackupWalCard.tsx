import { useCallback, useEffect, useState } from 'react';
import { Database, Download, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, type DbHealthInfo } from '../../lib/api';
import { formatBytes } from '../TriSiteBrandPage';
import { Button } from '../../components/ui/Button';

export function DatabaseBackupWalCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [healthError, setHealthError] = useState('');
  const [health, setHealth] = useState<DbHealthInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'wal' | 'backup' | null>(null);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setHealthError('');
    try {
      const res = await api.getDbHealth();
      setHealth(res);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : '数据库状态读取失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleMaintenance = async (createBackup: boolean) => {
    if (busyAction) return;
    setBusyAction(createBackup ? 'backup' : 'wal');
    try {
      const res = await api.runDbMaintenance(createBackup);
      await loadHealth();
      if (createBackup) {
        onNotify(
          res.backupFile
            ? `已生成数据库备份：${res.backupFile}（当前共 ${res.backupCount} 份滚动备份）`
            : `数据库备份已完成（当前共 ${res.backupCount} 份滚动备份）`,
          'success'
        );
      } else {
        onNotify(
          `WAL 日志整理完成（当前 WAL 体积：${formatBytes(res.walSizeBytes)}）`,
          'success'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : '数据库维护操作失败',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const latestBackup = health?.backups?.[0] ?? null;

  return (
    <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-4">
      {healthError && <p role="alert">{healthError} <Button onClick={() => void loadHealth()}>重试</Button></p>}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand" />
            <span>数据库健康与在线备份</span>
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            在线备份数据库（需求、PRD、草稿与里程碑记录、工单、评论等），不影响当前使用；系统自动保留最近几份。不含原型页面文件、资源文件与工单附件，这些需在服务器上单独备份。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button disabled={Boolean(busyAction) || loading} onClick={() => void handleMaintenance(false)}>
            {busyAction === 'wal' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-brand" />
            )}
            <span>整理 WAL 日志</span>
          </Button>

          <Button
            variant="primary"
            icon={Database}
            loading={busyAction === 'backup'}
            disabled={Boolean(busyAction) || loading}
            onClick={() => void handleMaintenance(true)}
          >
            <span>立即备份数据库</span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-line/80 bg-canvas/70 px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-stone-500">主数据库体积</div>
            <div className="text-sm font-bold font-mono text-stone-900 mt-0.5">
              {health ? formatBytes(health.dbSizeBytes) : '—'}
            </div>
          </div>
          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
              health?.walMode !== false
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {health?.walMode !== false ? 'WAL 开启' : 'DELETE 模式'}
          </span>
        </div>

        <div className="rounded-xl border border-line/80 bg-canvas/70 px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-stone-500">WAL 增量日志体积</div>
            <div className="text-sm font-bold font-mono text-stone-900 mt-0.5">
              {health ? formatBytes(health.walSizeBytes) : '—'}
            </div>
          </div>
          <span className="text-[10px] font-mono text-stone-400">
            SHM {health ? formatBytes(health.shmSizeBytes) : '0 KB'}
          </span>
        </div>

        <div className="rounded-xl border border-line/80 bg-canvas/70 px-4 py-3 flex items-center justify-between">
          <div className="min-w-0">
            <div className="text-[11px] text-stone-500">滚动安全快照数</div>
            <div className="text-sm font-bold font-mono text-stone-900 mt-0.5">
              {health ? `${health.backupCount} 份` : '—'}
            </div>
            {latestBackup && (
              <div
                className="text-[10px] font-mono text-stone-400 truncate mt-0.5"
                title={latestBackup.filename}
              >
                最新：{latestBackup.filename}
              </div>
            )}
          </div>
          <a
            href={api.getSystemBackupUrl()}
            download
            className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line bg-white hover:bg-brand-soft hover:text-brand-ink px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition"
            title="下载脱敏后的 SQLite 快照到本地"
          >
            <Download className="w-3 h-3" />
            <span>下载</span>
          </a>
        </div>
      </div>
    </div>
  );
}
