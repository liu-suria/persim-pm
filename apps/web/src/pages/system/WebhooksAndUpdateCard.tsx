import { useCallback, useEffect, useState } from 'react';
import { BellRing, ExternalLink, PlugZap, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { requestJson } from '../../lib/api/client';
import { Button } from '../../components/ui/Button';

export function WebhooksAndUpdateCard({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [updateInfo, setUpdateInfo] = useState<Awaited<ReturnType<typeof api.checkSystemUpdate>> | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const [hooks, setHooks] = useState<Awaited<ReturnType<typeof api.listWebhooks>>['webhooks']>([]);
  const [loadingHooks, setLoadingHooks] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [useProxy, setUseProxy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const loadHooks = useCallback(async () => {
    setLoadingHooks(true);
    try {
      const res = await api.listWebhooks();
      setHooks(res.webhooks);
    } catch {
      // non-admin
    } finally {
      setLoadingHooks(false);
    }
  }, []);

  const checkUpdate = useCallback(async (force = false) => {
    setCheckingUpdate(true);
    try {
      const res = await api.checkSystemUpdate(force);
      setUpdateInfo(res);
      if (force) {
        onNotify(
          res.error
            ? `版本检查失败：${res.error}`
            : res.hasUpdate
              ? `发现新版本 v${res.latestVersion}`
              : `当前已是最新版本 v${res.currentVersion}`,
          res.error ? 'error' : 'info'
        );
      }
    } catch {
      // ignore on initial passive check
    } finally {
      setCheckingUpdate(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadHooks();
    void checkUpdate(false);
  }, [loadHooks, checkUpdate]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim() || saving) return;
    setSaving(true);
    try {
      await api.saveWebhook({ name: name.trim(), url: url.trim(), secret: secret.trim() || undefined, useProxy, enabled: true });
      setName('');
      setUrl('');
      setSecret('');
      setUseProxy(false);
      setAdding(false);
      onNotify('出站 Webhook 已保存', 'success');
      await loadHooks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存 Webhook 失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      const res = await api.testWebhook(id);
      onNotify(res.ok ? `${res.message} · ${res.latencyMs}ms` : `Webhook 测试失败：${res.message}`, res.ok ? 'success' : 'error');
      await loadHooks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '测试失败', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteWebhook(id);
      onNotify('Webhook 已删除', 'success');
      await loadHooks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-5">
      {/* Release Update Checker */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line/70">
        <div>
          <div className="text-sm font-semibold text-stone-900">版本更新检测（GitHub Releases）</div>
          <div className="text-xs text-stone-500 mt-0.5">
            {updateInfo ? (
              updateInfo.hasUpdate ? (
                <span className="text-amber-700 font-semibold">
                  发现新版本 v{updateInfo.latestVersion}（当前 v{updateInfo.currentVersion}）
                </span>
              ) : (
                <span>
                  当前版本 <code className="font-mono">v{updateInfo.currentVersion}</code>
                  {updateInfo.latestVersion ? ` · 最新 v${updateInfo.latestVersion}` : ''}
                </span>
              )
            ) : (
              '可一键检查 GitHub Releases 最新版本（遵循系统 GitHub 代理配置）'
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {updateInfo?.releaseUrl && (
            <a
              href={updateInfo.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-canvas"
            >
              <span>查看 Release</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <Button variant="secondary" size="sm" icon={RefreshCw} loading={checkingUpdate} onClick={() => void checkUpdate(true)}>
            <span>检查更新</span>
          </Button>
        </div>
      </div>

      {/* Outbound Webhooks */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
              <BellRing className="w-4 h-4 text-brand" />
              <span>出站 Webhook 事件总线（HMAC-SHA256 签名）</span>
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              对外联动 Jira、钉钉、企业微信、n8n 或 CI/CD，自动附加 <code className="font-mono">X-Persim-Signature</code> 签名头。
            </p>
          </div>
          <Button variant="primary" size="sm" icon={Plus} onClick={() => setAdding((v) => !v)}>
            <span>{adding ? '收起表单' : '新增 Webhook'}</span>
          </Button>
        </div>

        {adding && (
          <form onSubmit={handleCreate} className="rounded-xl border border-brand-border bg-brand-soft/20 p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="名称，例如：n8n 自动化流水线"
                className="rounded-xl border border-line bg-white px-3 py-1.5"
              />
              <input
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://hooks.example.com/persim"
                className="rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
              />
              <input
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder="HMAC 签名密钥（可选）"
                className="rounded-xl border border-line bg-white px-3 py-1.5 font-mono"
              />
              <label className="inline-flex items-center gap-2 text-stone-700 cursor-pointer">
                <input type="checkbox" checked={useProxy} onChange={(e) => setUseProxy(e.target.checked)} />
                <span>通过系统代理投递</span>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" type="button" onClick={() => setAdding(false)}>取消</Button>
              <Button variant="primary" size="sm" type="submit" loading={saving}>保存 Webhook</Button>
            </div>
          </form>
        )}

        {loadingHooks ? (
          <div className="text-xs text-stone-400">正在加载 Webhook…</div>
        ) : hooks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line py-4 text-center text-xs text-stone-400">
            暂未配置出站 Webhook
          </div>
        ) : (
          <div className="divide-y divide-line/70 rounded-xl border border-line/80 bg-canvas/40">
            {hooks.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-stone-800 flex items-center gap-2">
                    <span>{h.name}</span>
                    {h.hasSecret && <span className="text-[10px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded">HMAC</span>}
                    {h.useProxy && <span className="text-[10px] bg-sky-50 text-sky-700 px-1.5 py-0.5 rounded">系统代理</span>}
                  </div>
                  <div className="text-[11px] font-mono text-stone-500 truncate">{h.url}</div>
                  {h.lastTriggeredAt && (
                    <div className="text-[10px] text-stone-400">
                      最近投递：{h.lastTriggeredAt.slice(0, 19).replace('T', ' ')} · {h.lastError ? `失败(${h.lastError})` : `HTTP ${h.lastStatus}`}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button variant="secondary" size="sm" icon={PlugZap} loading={testingId === h.id} onClick={() => void handleTest(h.id)}>
                    <span>测试</span>
                  </Button>
                  <button type="button" onClick={() => void handleDelete(h.id)} className="p-1.5 text-stone-400 hover:text-rose-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <WebhookOutboxPanel onNotify={onNotify} />
      </div>
    </div>
  );
}

interface OutboxDeliveryItem {
  id: string;
  webhookName: string;
  event: string;
  status: 'pending' | 'delivered' | 'failed';
  canRetry: boolean;
  attempts: number;
  maxAttempts: number;
  lastStatusCode: number | null;
  lastError: string;
  createdAt: string;
}

function WebhookOutboxPanel({
  onNotify,
}: {
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<OutboxDeliveryItem[] | null>(null);
  const [loadError, setLoadError] = useState('');

  const loadDeliveries = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await requestJson<{ deliveries: OutboxDeliveryItem[] }>('/api/system/webhooks/deliveries?limit=20');
      setDeliveries(data.deliveries);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '读取投递日志失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadDeliveries();
  }, [open, loadDeliveries]);

  const handleRetry = async (id: string) => {
    setRetryingId(id);
    try {
      const res = await requestJson<{ delivery: Pick<OutboxDeliveryItem, 'status'> }>(
        `/api/system/webhooks/deliveries/${encodeURIComponent(id)}/retry`, { method: 'POST', body: '{}' }
      );
      if (res.delivery.status === 'delivered') onNotify('已送达', 'success');
      else if (res.delivery.status === 'pending') onNotify('尚未送达，已排队再次重试', 'info');
      else onNotify('重发失败，请查看投递日志', 'error');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重发失败', 'error');
    } finally {
      await loadDeliveries();
      setRetryingId(null);
    }
  };

  return (
    <div className="pt-2 border-t border-line/60 space-y-2">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="text-[11px] font-semibold text-stone-600 hover:text-brand transition"
        >
          {open ? '▾ 收起 Outbox 投递日志与重试队列' : '▸ 查看 Outbox 投递日志与失败重试队列'}
        </button>
        {open && (
          <Button variant="ghost" size="xs" loading={loading} onClick={() => void loadDeliveries()}>
            刷新日志
          </Button>
        )}
      </div>
      {open && loadError && <div role="alert" className="text-xs text-rose-700">{loadError}</div>}
      {open && loading && !deliveries && <div role="status" className="text-xs text-stone-500">正在读取投递日志…</div>}
      {open && deliveries && (
        deliveries.length === 0 ? (
          !loadError && <div className="text-[11px] text-stone-400 py-2">暂无持久化投递记录</div>
        ) : (
          <div className="divide-y divide-line/60 rounded-xl border border-line/80 bg-canvas/40 max-h-52 overflow-y-auto">
            {deliveries.map((d) => (
              <div key={d.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <span className="font-semibold text-stone-800">{d.webhookName}</span>
                  <span className="mx-1.5 font-mono text-stone-500">{d.event}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-semibold ${
                      d.status === 'delivered'
                        ? 'bg-emerald-50 text-emerald-700'
                        : d.status === 'pending'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {d.status === 'delivered' ? '已送达' : d.status === 'pending' ? '重试中' : '失败'} ({d.attempts}/{d.maxAttempts})
                  </span>
                  {d.lastError && <span className="ml-1.5 text-rose-600">{d.lastError}</span>}
                </div>
                {d.canRetry && (
                  <Button
                    variant="secondary"
                    size="xs"
                    loading={retryingId === d.id}
                    disabled={retryingId !== null}
                    onClick={() => void handleRetry(d.id)}
                  >
                    立即重发
                  </Button>
                )}
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
