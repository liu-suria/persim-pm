import { browserSiteSettings } from '../../lib/review-links';

import { confirmMessage } from '../../components/ui/feedback';

import { useCallback, useEffect, useState } from 'react';

import {
  Bot,
  Bell,
  CheckCircle2,
  Cpu,
  Edit3,
  Loader2,
  PlugZap,
  Plus,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

import { api, type IntegrationItem, type IntegrationTestResult } from '../../lib/api';

import { Button } from '../../components/ui/Button';
import { formatPreciseTime } from '../../lib/format';


type IntegrationProvider = 'llm' | 'feishu' | 'bark' | 'mcp';

const PROVIDER_META: Record<string, { label: string; cls: string; icon: typeof Bot }> = {
  llm: { label: 'AI 模型 (LLM)', cls: 'bg-brand-soft text-brand-ink border-brand-border', icon: Bot },
  feishu: { label: '飞书 Webhook', cls: 'bg-sky-50 text-sky-700 border-sky-200', icon: Bell },
  bark: { label: 'Bark 推送', cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: Bell },
  mcp: { label: 'MCP 连接', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: Cpu },
};

function maskSecret(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '未配置';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}

function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower.includes('key') ||
    lower.includes('secret') ||
    lower.includes('token') ||
    lower.includes('password')
  );
}

// ============================================================================
// Tab 2: AI 模型与通知渠道 (integrations)
// ============================================================================
export function IntegrationsTab({
  workbenchUrl,
  onNotify,
}: {
  workbenchUrl: string;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const workbenchOrigin = (
    workbenchUrl ||
    browserSiteSettings().workbenchUrl
  ).replace(/\/+$/, '');
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<IntegrationItem | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [testingIds, setTestingIds] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, IntegrationTestResult>>({});
  const [saving, setSaving] = useState(false);

  const [provider, setProvider] = useState<IntegrationProvider>('llm');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [temperature, setTemperature] = useState('0.4');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [useProxy, setUseProxy] = useState(false);
  const [isFallback, setIsFallback] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [mcpEndpoint, setMcpEndpoint] = useState('');
  const [enabled, setEnabled] = useState(true);

  const loadIntegrations = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listIntegrations();
      setItems(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载集成配置失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  const resetForm = (nextProvider: IntegrationProvider = 'llm') => {
    setEditingItem(null);
    setProvider(nextProvider);
    setName('');
    setBaseUrl('');
    setModel('');
    setApiKey('');
    setTemperature('0.4');
    setSystemPrompt('');
    setUseProxy(false);
    setIsFallback(false);
    setWebhookUrl('');
    setMcpEndpoint('');
    setEnabled(true);
  };

  const openEditModal = (item: IntegrationItem) => {
    const prov: IntegrationProvider =
      item.provider === 'feishu' || item.provider === 'bark' || item.provider === 'mcp'
        ? item.provider
        : 'llm';
    setEditingItem(item);
    setProvider(prov);
    setName(item.name || '');
    setBaseUrl(String(item.config?.baseUrl ?? ''));
    setModel(String(item.config?.model ?? ''));
    setTemperature(item.config?.temperature !== undefined ? String(item.config.temperature) : '0.4');
    setSystemPrompt(String(item.config?.systemPrompt ?? ''));
    setUseProxy(item.config?.useProxy === true);
    setIsFallback(item.config?.isFallback === true);
    setWebhookUrl(String(item.config?.webhookUrl ?? ''));
    setMcpEndpoint(String(item.config?.endpoint ?? ''));
    // Leave secret input empty so masked secrets are preserved unless explicitly replaced
    setApiKey('');
    setEnabled(item.enabled);
    setModalOpen(true);
  };

  const confirmDisable = (label: string) => confirmMessage(
    `停用「${label}」？使用这项集成的功能将无法调用该服务。`, { confirmLabel: '停用集成', danger: true }
  );

  const handleToggleEnabled = async (item: IntegrationItem) => {
    const nextEnabled = !item.enabled;
    if (!nextEnabled && !(await confirmDisable(item.name))) return;
    setTogglingId(item.id);
    try {
      const saved = await api.saveIntegration({
        id: item.id,
        projectId: item.projectId,
        provider: item.provider,
        name: item.name,
        enabled: nextEnabled,
      });
      setItems((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      onNotify(
        nextEnabled ? `已启用集成「${saved.name}」` : `已停用集成「${saved.name}」`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '切换状态失败', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('请填写配置名称', 'error');
      return;
    }

    if (editingItem?.enabled && !enabled && !(await confirmDisable(editingItem.name))) return;
    const existingConfig = editingItem?.config ?? {};
    let config: Record<string, unknown> = {};
    if (provider === 'llm') {
      const nextApiKey = apiKey.trim() || String(existingConfig.apiKey ?? '');
      const parsedTemp = Number(temperature);
      config = {
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ...(Number.isFinite(parsedTemp) ? { temperature: Math.min(1.5, Math.max(0, parsedTemp)) } : {}),
        ...(systemPrompt.trim() ? { systemPrompt: systemPrompt.trim() } : {}),
        ...(useProxy ? { useProxy: true } : {}),
        ...(isFallback ? { isFallback: true } : {}),
        ...(nextApiKey ? { apiKey: nextApiKey } : {}),
      };
    } else if (provider === 'feishu' || provider === 'bark') {
      const nextSecret = apiKey.trim() || String(existingConfig.secret ?? '');
      config = {
        webhookUrl: webhookUrl.trim(),
        ...(nextSecret ? { secret: nextSecret } : {}),
      };
    } else {
      const nextToken = apiKey.trim() || String(existingConfig.token ?? '');
      config = {
        endpoint: mcpEndpoint.trim(),
        ...(nextToken ? { token: nextToken } : {}),
      };
    }

    setSaving(true);
    try {
      const saved = await api.saveIntegration({
        ...(editingItem ? { id: editingItem.id, projectId: editingItem.projectId } : {}),
        provider,
        name: name.trim(),
        config,
        enabled,
      });
      setItems((prev) => {
        const exists = prev.some((x) => x.id === saved.id);
        return exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...prev];
      });
      setModalOpen(false);
      resetForm();
      onNotify(
        editingItem ? `已更新集成配置「${saved.name}」` : `已保存集成配置「${saved.name}」`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: IntegrationItem) => {
    if (!(await confirmMessage(`确定删除集成配置「${item.name}」吗？`))) return;
    try {
      await api.deleteIntegration(item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      onNotify(`已删除「${item.name}」`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const handleTestIntegration = async (item: IntegrationItem) => {
    setTestingIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await api.testIntegration(item.id);
      setTestResults((prev) => ({ ...prev, [item.id]: res }));
      if (res.ok) {
        onNotify(`「${item.name}」连通成功 · ${res.latencyMs}ms`, 'success');
      } else {
        onNotify(`「${item.name}」连通失败：${res.message}`, 'error');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连通性测试失败';
      setTestResults((prev) => ({
        ...prev,
        [item.id]: { ok: false, statusCode: null, latencyMs: 0, message: msg },
      }));
      onNotify(msg, 'error');
    } finally {
      setTestingIds((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">AI 模型、通知渠道与 MCP 集成</h2>
          <p className="text-xs text-stone-500 mt-0.5">
            配置全局大模型服务（服务地址、模型和 API 密钥）、飞书 / Bark 通知 Webhook 与 MCP 连接，密钥自动脱敏展示。
          </p>
        </div>
        <Button
          variant="primary"
          icon={Plus}
          onClick={() => {
            resetForm('llm');
            setModalOpen(true);
          }}
        >
          <span>新增集成配置</span>
        </Button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-white p-10 text-center text-xs text-stone-400">
          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-brand" />
          正在加载集成配置...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center space-y-2">
          <Bot className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-xs font-semibold text-stone-700">尚未配置 AI 模型或通知渠道</div>
          <p className="text-[11px] text-stone-400">点击右上角「新增集成配置」添加 LLM、飞书、Bark 或 MCP。</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => {
            const meta = PROVIDER_META[item.provider] ?? {
              label: item.provider,
              cls: 'bg-stone-100 text-stone-700 border-stone-200',
              icon: Cpu,
            };
            const Icon = meta.icon;
            const entries = Object.entries(item.config || {});
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-line bg-white p-4 space-y-3 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-brand-soft border border-brand-border text-brand flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-stone-900 truncate">{item.name}</span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            item.enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'
                          }`}
                        >
                          {item.enabled ? '已启用' : '已停用'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full border ${meta.cls}`}>
                          {meta.label}
                        </span>
                        {item.provider === 'llm' && item.config?.useProxy === true && (
                          <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-sky-50 text-sky-700 border-sky-200">
                            走系统代理
                          </span>
                        )}
                        {item.provider === 'llm' && item.config?.isFallback === true && (
                          <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-amber-50 text-amber-800 border-amber-200">
                            备用降级
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={togglingId === item.id}
                      onClick={() => void handleToggleEnabled(item)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        item.enabled
                          ? 'border-line bg-white text-stone-600 hover:bg-stone-50'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {togglingId === item.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : item.enabled ? (
                        '停用'
                      ) : (
                        '启用'
                      )}
                    </button>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={Edit3}
                      iconOnly
                      onClick={() => openEditModal(item)}
                      title="编辑配置"
                    />
                    <Button
                      variant="danger"
                      icon={Trash2}
                      iconOnly
                      onClick={() => void handleDelete(item)}
                      title="删除配置"
                    />
                  </div>
                </div>

                {entries.length > 0 && (
                  <details className="rounded-xl bg-canvas border border-line/70 p-3 space-y-1.5">
                    <summary className="cursor-pointer text-xs">高级配置详情</summary>
                    {entries.map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-[11px] text-stone-400 shrink-0">{k}</span>
                        <span className="font-mono text-[11px] text-stone-700 truncate">
                          {isSecretKey(k) ? maskSecret(v) : String(v ?? '—')}
                        </span>
                      </div>
                    ))}
                  </details>
                )}

                <div className="pt-2 border-t border-line/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Button
                      size="xs"
                      disabled={Boolean(testingIds[item.id])}
                      onClick={() => void handleTestIntegration(item)}
                    >
                      {testingIds[item.id] ? (
                        <Loader2 className="w-3 h-3 animate-spin text-brand" />
                      ) : (
                        <PlugZap className="w-3 h-3 text-brand" />
                      )}
                      <span>{testingIds[item.id] ? '测试中...' : '测试连通性'}</span>
                    </Button>

                    {testResults[item.id] && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold max-w-[240px] truncate ${
                          testResults[item.id].ok
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-rose-50 border-rose-200 text-rose-700'
                        }`}
                        title={testResults[item.id].message}
                      >
                        {testResults[item.id].ok ? (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        ) : (
                          <XCircle className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">
                          {testResults[item.id].ok
                            ? `连通成功 · ${testResults[item.id].latencyMs}ms`
                            : testResults[item.id].message}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="text-[10px] text-stone-400 shrink-0">
                    更新于 {formatPreciseTime(item.updatedAt, '—')}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-stone-900/40" onClick={() => setModalOpen(false)} />
          <div className="relative w-full max-w-lg rounded-2xl border border-line bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line/80 bg-canvas flex items-center justify-between">
              <h3 className="text-sm font-bold text-stone-900">
                {editingItem ? '编辑 AI 模型 / 通知渠道配置' : '新增 AI 模型 / 通知渠道配置'}
              </h3>
              <Button
                variant="ghost"
                size="xs"
                icon={X}
                iconOnly
                aria-label="关闭"
                onClick={() => {
                  setModalOpen(false);
                  setEditingItem(null);
                }}
              />
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">渠道类型</label>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as IntegrationProvider)}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  >
                    <option value="llm">AI 模型服务</option>
                    <option value="feishu">飞书机器人 Webhook</option>
                    <option value="bark">Bark 推送通知</option>
                    <option value="mcp">MCP 服务连接</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-stone-700">配置名称 *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={provider === 'llm' ? '例如：主力推理模型' : '例如：研发群通知'}
                    className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              {provider === 'llm' && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-stone-700">API 服务地址</label>
                    <input
                      type="url"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.openai.com/v1"
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-stone-700">模型名称</label>
                      <input
                        type="text"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder="gpt-4.1 / claude-sonnet-4"
                        className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-stone-700">API 密钥</label>
                      <input
                        type="password"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder={editingItem ? '留空则保留原密钥' : 'sk-...'}
                        className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-stone-700">生成随机度</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="1.5"
                        value={temperature}
                        onChange={(e) => setTemperature(e.target.value)}
                        placeholder="0.4"
                        className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-xs font-semibold text-stone-700">
                        内置 AI 完善系统提示词（可选，留空使用内置资深 CPO 模板）
                      </label>
                      <input
                        type="text"
                        value={systemPrompt}
                        onChange={(e) => setSystemPrompt(e.target.value)}
                        placeholder="可自定义工单「内置 AI 完善」的润色风格与输出要求…"
                        className="w-full rounded-xl border border-line px-3 py-2 text-xs focus:border-brand focus:outline-none"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2 rounded-xl border border-line bg-canvas/50 px-3 py-2.5 text-xs text-stone-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useProxy}
                      onChange={(e) => setUseProxy(e.target.checked)}
                      className="mt-0.5 rounded border-stone-300 text-brand focus:ring-brand"
                    />
                    <span>
                      <span className="font-semibold text-stone-800">通过系统代理请求该模型</span>
                      <span className="block text-[11px] text-stone-500 mt-0.5">
                        适用于 OpenAI / Anthropic / Gemini 等海外接口；国内模型保持不勾选直连即可。代理地址在「系统配置 → 网络代理配置」中统一设置。
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 rounded-xl border border-line bg-canvas/50 px-3 py-2.5 text-xs text-stone-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isFallback}
                      onChange={(e) => setIsFallback(e.target.checked)}
                      className="mt-0.5 rounded border-stone-300 text-brand focus:ring-brand"
                    />
                    <span>
                      <span className="font-semibold text-stone-800">设为备用降级模型（Fallback）</span>
                      <span className="block text-[11px] text-stone-500 mt-0.5">
                        勾选后优先使用未勾选的主模型；当主模型超时、429 限流或 5xx 异常时自动无缝切换到此备用模型。
                      </span>
                    </span>
                  </label>
                </>
              )}

              {(provider === 'feishu' || provider === 'bark') && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-stone-700">Webhook / 推送 URL *</label>
                    <input
                      type="url"
                      required
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      placeholder={
                        provider === 'feishu'
                          ? 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                          : 'https://api.day.app/your-device-key/'
                      }
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-stone-700">签名密钥（可选）</label>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={editingItem ? '留空则保留原密钥' : '可选签名密钥'}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                    />
                  </div>
                </>
              )}

              {provider === 'mcp' && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-stone-700">MCP 接入地址 *</label>
                    <input
                      type="url"
                      required
                      value={mcpEndpoint}
                      onChange={(e) => setMcpEndpoint(e.target.value)}
                      placeholder={`${workbenchOrigin}/mcp`}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-stone-700">访问令牌（可选）</label>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={editingItem ? '留空则保留原令牌' : 'Bearer Token'}
                      className="w-full rounded-xl border border-line px-3 py-2 text-xs font-mono focus:border-brand focus:outline-none"
                    />
                  </div>
                </>
              )}

              <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="rounded border-stone-300 text-brand focus:ring-brand"
                />
                <span>保存后立即启用</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setModalOpen(false)}>
                  取消
                </Button>
                <Button variant="primary" loading={saving} type="submit" disabled={saving}>
                  <span>保存配置</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
