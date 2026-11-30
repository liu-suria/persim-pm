import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CloudUpload,
  Database,
  Download,
  History,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { api, type DbHealthInfo } from '../../lib/api';
import { formatBytes } from './format';
import { Button } from '../../components/ui/Button';
import { confirmMessage } from '../../components/ui/feedback';

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = typeof reader.result === 'string' ? reader.result : '';
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error('读取备份文件失败'));
    reader.readAsDataURL(file);
  });
}

export function DatabaseBackupWalCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [healthError, setHealthError] = useState('');
  const [health, setHealth] = useState<DbHealthInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'wal' | 'backup' | 'restore' | 'offsite-save' | 'offsite-test' | 'offsite-run' | null>(null);

  // Offsite cloud backup state
  const [encryptionEnabled, setEncryptionEnabled] = useState(false);
  const [offsiteEnabled, setOffsiteEnabled] = useState(false);
  const [provider, setProvider] = useState<'s3' | 'webdav'>('s3');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('ap-guangzhou');
  const [bucket, setBucket] = useState('');
  const [prefix, setPrefix] = useState('persim-backups/');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [webdavUrl, setWebdavUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [intervalHours, setIntervalHours] = useState('24');
  const [offsiteStatus, setOffsiteStatus] = useState<{
    lastRunAt: string | null;
    lastStatus: 'ok' | 'error' | null;
    lastFilename: string | null;
    lastError: string | null;
  } | null>(null);
  const [offsiteLoaded, setOffsiteLoaded] = useState(false);
  const [savedOffsiteSnapshot, setSavedOffsiteSnapshot] = useState('');
  const [savedOffsiteLabel, setSavedOffsiteLabel] = useState('');
  const [offsiteOpen, setOffsiteOpen] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const serializeOffsiteDraft = (vals: {
    enabled: boolean;
    provider: 's3' | 'webdav';
    endpoint: string;
    region: string;
    bucket: string;
    prefix: string;
    accessKeyId: string;
    secretAccessKey: string;
    webdavUrl: string;
    username: string;
    password: string;
    intervalHours: string;
  }) => JSON.stringify(vals);

  const currentOffsiteSnapshot = serializeOffsiteDraft({
    enabled: offsiteEnabled,
    provider,
    endpoint,
    region,
    bucket,
    prefix,
    accessKeyId,
    secretAccessKey,
    webdavUrl,
    username,
    password,
    intervalHours,
  });
  const offsiteDirty = offsiteLoaded && currentOffsiteSnapshot !== savedOffsiteSnapshot;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setHealthError('');
    try {
      const [h, off] = await Promise.all([api.getDbHealth(), api.getOffsiteBackup().catch(() => null)]);
      setHealth(h);
      if (off) {
        const nextRegion = off.config.region || 'ap-guangzhou';
        const nextPrefix = off.config.prefix || 'persim-backups/';
        const nextInterval = String(off.config.intervalHours || 24);
        setOffsiteLoaded(true);
        setEncryptionEnabled(off.encryptionEnabled);
        setOffsiteEnabled(off.config.enabled);
        setProvider(off.config.provider);
        setEndpoint(off.config.endpoint);
        setRegion(nextRegion);
        setBucket(off.config.bucket);
        setPrefix(nextPrefix);
        setAccessKeyId(off.config.accessKeyId);
        setSecretAccessKey(off.config.secretAccessKey);
        setWebdavUrl(off.config.webdavUrl);
        setUsername(off.config.username);
        setPassword(off.config.password);
        setIntervalHours(nextInterval);
        setSavedOffsiteSnapshot(
          serializeOffsiteDraft({
            enabled: off.config.enabled,
            provider: off.config.provider,
            endpoint: off.config.endpoint,
            region: nextRegion,
            bucket: off.config.bucket,
            prefix: nextPrefix,
            accessKeyId: off.config.accessKeyId,
            secretAccessKey: off.config.secretAccessKey,
            webdavUrl: off.config.webdavUrl,
            username: off.config.username,
            password: off.config.password,
            intervalHours: nextInterval,
          })
        );
        setSavedOffsiteLabel(
          off.config.provider === 's3'
            ? off.config.bucket ? `S3/COS · ${off.config.bucket}` : '未配置目标'
            : off.config.webdavUrl ? `WebDAV · ${off.config.webdavUrl}` : '未配置目标'
        );
        setOffsiteStatus(off.status);
      }
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : '数据库状态读取失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleMaintenance = async (createBackup: boolean) => {
    if (busyAction) return;
    setBusyAction(createBackup ? 'backup' : 'wal');
    try {
      const res = await api.runDbMaintenance(createBackup);
      await loadAll();
      if (createBackup) {
        onNotify(
          res.backupFile
            ? `已生成数据库备份：${res.backupFile}（当前共 ${res.backupCount} 份滚动备份）`
            : `数据库备份已完成（当前共 ${res.backupCount} 份滚动备份）`,
          'success'
        );
      } else {
        onNotify(`WAL 日志整理完成（当前 WAL 体积：${formatBytes(res.walSizeBytes)}）`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '数据库维护操作失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveOffsite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    setBusyAction('offsite-save');
    try {
      await api.saveOffsiteBackup({
        enabled: offsiteEnabled,
        provider,
        endpoint,
        region,
        bucket,
        prefix,
        accessKeyId,
        secretAccessKey,
        webdavUrl,
        username,
        password,
        intervalHours: Number(intervalHours) || 24,
      });
      await loadAll();
      onNotify('云端异地备份配置已保存', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存异地备份配置失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestOffsite = async () => {
    if (busyAction) return;
    setBusyAction('offsite-test');
    try {
      const res = await api.testOffsiteBackup();
      onNotify(res.ok ? `${res.message} · ${res.latencyMs}ms` : `连接测试失败：${res.message}`, res.ok ? 'success' : 'error');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '连接测试失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunOffsite = async () => {
    if (busyAction || !offsiteLoaded || offsiteDirty) return;
    setBusyAction('offsite-run');
    try {
      const res = await api.runOffsiteBackup();
      const off = await api.getOffsiteBackup().catch(() => null);
      if (off) setOffsiteStatus(off.status);
      onNotify(`已上传异地备份 ${res.filename}（${formatBytes(res.sizeBytes)}）`, 'success');
    } catch (err) {
      const off = await api.getOffsiteBackup().catch(() => null);
      if (off) setOffsiteStatus(off.status);
      onNotify(err instanceof Error ? err.message : '异地备份上传失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFromLocal = async (filename: string) => {
    if (busyAction) return;
    const ok = await confirmMessage(
      `确定将数据库还原到「${filename}」吗？系统会在恢复前自动生成一份当前库的安全快照以供回滚。`,
      { confirmLabel: '确认还原', danger: true }
    );
    if (!ok) return;
    setBusyAction('restore');
    try {
      const res = await api.restoreDatabase({ backupFilename: filename });
      onNotify(`${res.message}，正在重新载入工作台…`, 'success');
      window.setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '数据库恢复失败', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFromFile = async (file: File) => {
    if (busyAction) return;
    const ok = await confirmMessage(
      `确定使用本地文件「${file.name}」替换当前数据库与资源目录吗？系统会校验备份、核对加密配置，并在恢复前保存快照。`,
      { confirmLabel: '确认上传并还原', danger: true }
    );
    if (!ok) {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
      return;
    }
    setBusyAction('restore');
    try {
      const sqliteBase64 = await readFileAsBase64(file);
      const res = await api.restoreDatabase({ sqliteBase64 });
      onNotify(`${res.message}，正在重新载入工作台…`, 'success');
      window.setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传恢复失败', 'error');
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
      setBusyAction(null);
    }
  };

  const latestBackup = health?.backups?.[0] ?? null;

  return (
    <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-4">
      {healthError && (
        <p role="alert" className="text-xs text-rose-700">
          {healthError} <Button onClick={() => void loadAll()}>重试</Button>
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand" />
            <span>数据库健康、云端异地备份与一键恢复</span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                encryptionEnabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-stone-100 text-stone-500 border-stone-200'
              }`}
              title="通过环境变量 PERSIM_MASTER_KEY 开启 AES-256-GCM 敏感配置静态加密"
            >
              <KeyRound className="w-3 h-3" />
              {encryptionEnabled ? 'AES-256 静态加密已开启' : '未配置主密钥'}
            </span>
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            支持在线滚动快照、云端异地容灾（S3 / 腾讯云 COS / WebDAV）以及带恢复前自动快照的 Web 一键还原。
          </p>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <Button disabled={Boolean(busyAction) || loading} onClick={() => void handleMaintenance(false)}>
            {busyAction === 'wal' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" /> : <RefreshCw className="w-3.5 h-3.5 text-brand" />}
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
          <Button variant="secondary" icon={CloudUpload} onClick={() => setOffsiteOpen((v) => !v)}>
            <span>{offsiteOpen ? '收起云端异地备份' : '云端异地备份配置'}</span>
          </Button>
          <a
            href="/api/system/full-backup-download"
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white hover:bg-canvas px-3 py-1.5 text-xs font-semibold text-stone-700 transition"
            title="打包下载 SQLite + 页面原型资源 + 附件 + SHA-256 校验清单 (.tar.gz)"
          >
            <Download className="w-3.5 h-3.5 text-brand" />
            <span>下载整机灾备包 (.tar.gz)</span>
          </a>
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

        <div className="rounded-xl border border-line/80 bg-canvas/70 px-4 py-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-stone-500">滚动安全快照数</div>
            <div className="text-sm font-bold font-mono text-stone-900 mt-0.5">
              {health ? `${health.backupCount} 份` : '—'}
            </div>
            {latestBackup && (
              <div className="text-[10px] font-mono text-stone-400 truncate mt-0.5" title={latestBackup.filename}>
                最新：{latestBackup.filename}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={api.getSystemBackupUrl()}
              download
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-white hover:bg-brand-soft hover:text-brand-ink px-2 py-1 text-[11px] font-semibold text-stone-600 transition"
              title="下载脱敏后的 SQLite 快照到本地"
            >
              <Download className="w-3 h-3" />
              <span>下载脱敏数据库</span>
            </a>
            <label className="inline-flex items-center gap-1 rounded-lg border border-line bg-white hover:bg-brand-soft hover:text-brand-ink px-2 py-1 text-[11px] font-semibold text-stone-600 transition cursor-pointer">
              <Upload className="w-3 h-3" />
              <span>上传恢复</span>
              <input
                ref={restoreInputRef}
                type="file"
                accept=".sqlite,.db,.tar.gz,.tgz"
                disabled={Boolean(busyAction)}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleRestoreFromFile(f);
                }}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Local rolling backups quick restore list */}
      {health && health.backups.length > 0 && (
        <div className="rounded-xl border border-line/80 bg-canvas/40 p-3 space-y-2">
          <div className="text-[11px] font-semibold text-stone-700 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-brand" />
            <span>本地滚动快照（点击可一键还原，恢复前自动备份当前库）</span>
          </div>
          <div className="divide-y divide-line/60 max-h-36 overflow-y-auto">
            {health.backups.slice(0, 8).map((b) => (
              <div key={b.filename} className="flex items-center justify-between py-1.5 text-[11px]">
                <span className="font-mono text-stone-700 truncate">{b.filename}</span>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-stone-400 font-mono">{formatBytes(b.sizeBytes)}</span>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleRestoreFromLocal(b.filename)}
                    className="text-brand-ink font-semibold hover:underline disabled:opacity-40"
                  >
                    还原此快照
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Offsite Cloud Backup Configuration Panel */}
      {offsiteOpen && (
        <form onSubmit={handleSaveOffsite} className="rounded-xl border border-brand-border bg-brand-soft/20 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
              <CloudUpload className="w-4 h-4 text-brand" />
              <span>云端异地备份目标（S3 / 腾讯云 COS / 阿里云 OSS / WebDAV）</span>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={offsiteEnabled}
                onChange={(e) => setOffsiteEnabled(e.target.checked)}
                className="rounded border-stone-300 text-brand"
              />
              <span>启用异地备份</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="block font-semibold text-stone-700">存储协议</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as 's3' | 'webdav')}
                className="w-full rounded-xl border border-line bg-white px-3 py-1.5"
              >
                <option value="s3">S3 兼容对象存储（腾讯云 COS / 阿里云 OSS / AWS S3 / R2）</option>
                <option value="webdav">WebDAV（坚果云 / Nextcloud / NAS）</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="block font-semibold text-stone-700">备份周期（小时）</label>
              <input
                type="number"
                min={1}
                max={168}
                value={intervalHours}
                onChange={(e) => setIntervalHours(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
              />
            </div>

            {provider === 's3' ? (
              <>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">Endpoint</label>
                  <input
                    type="url"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    placeholder="https://cos.ap-guangzhou.myqcloud.com"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">Region</label>
                  <input
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="ap-guangzhou"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">Bucket 名称</label>
                  <input
                    type="text"
                    value={bucket}
                    onChange={(e) => setBucket(e.target.value)}
                    placeholder="my-backup-bucket-1250000000"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">目录前缀</label>
                  <input
                    type="text"
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    placeholder="persim-backups/"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">AccessKeyId / SecretId</label>
                  <input
                    type="text"
                    value={accessKeyId}
                    onChange={(e) => setAccessKeyId(e.target.value)}
                    placeholder="留 **** 保留原密钥"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">SecretAccessKey / SecretKey</label>
                  <input
                    type="password"
                    value={secretAccessKey}
                    onChange={(e) => setSecretAccessKey(e.target.value)}
                    placeholder="留 **** 保留原密钥"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="sm:col-span-2 space-y-1">
                  <label className="block font-semibold text-stone-700">WebDAV 目录 URL</label>
                  <input
                    type="url"
                    value={webdavUrl}
                    onChange={(e) => setWebdavUrl(e.target.value)}
                    placeholder="https://dav.example.com/persim-backups"
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">用户名</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-stone-700">密码 / 应用专用密码</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
                  />
                </div>
              </>
            )}
          </div>

          {offsiteStatus?.lastRunAt && (
            <div className="text-[11px] text-stone-500">
              最近一次上传：{offsiteStatus.lastRunAt} · 状态：
              <span className={offsiteStatus.lastStatus === 'ok' ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                {offsiteStatus.lastStatus === 'ok' ? `成功 (${offsiteStatus.lastFilename})` : `失败 (${offsiteStatus.lastError})`}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-brand-border/50">
            <span className="text-[11px] text-stone-500">
              {offsiteDirty
                ? '目标配置已修改，请先点击「保存异地配置」再测试或执行上传'
                : savedOffsiteLabel
                  ? `当前生效目标：${savedOffsiteLabel}`
                  : ''}
            </span>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" size="sm" icon={PlugZap} loading={busyAction === 'offsite-test'} disabled={!offsiteLoaded || offsiteDirty || Boolean(busyAction)} type="button" onClick={() => void handleTestOffsite()}>
                <span>测试连接</span>
              </Button>
              <Button variant="secondary" size="sm" icon={CloudUpload} loading={busyAction === 'offsite-run'} disabled={!offsiteLoaded || offsiteDirty || Boolean(busyAction)} type="button" onClick={() => void handleRunOffsite()}>
                <span>立即异地备份</span>
              </Button>
              <Button variant="primary" size="sm" icon={Save} loading={busyAction === 'offsite-save'} disabled={!offsiteLoaded || Boolean(busyAction)} type="submit">
                <span>保存异地配置</span>
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
