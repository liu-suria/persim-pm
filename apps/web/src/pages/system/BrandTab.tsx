import { browserSiteSettings } from '../../lib/review-links';
import { DEFAULT_SITE_SETTINGS, type ProjectSummary } from '@persim/shared';
import { TwoFactorCard } from '../system/TwoFactorCard';
import { useEffect, useState } from 'react';
import { CheckCircle2, Globe, Link2, PlugZap, Save, XCircle } from 'lucide-react';
import { api, type SystemSettings } from '../../lib/api';

export interface TriSiteBrandPageProps {
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  systemSettings?: SystemSettings;
  onSystemSettingsUpdated?: (settings: SystemSettings) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}
import { DatabaseBackupWalCard } from './DatabaseBackupWalCard';
import { SystemDiagnosticsCard } from './SystemDiagnosticsCard';
import { ManualCleanupCard } from './ManualCleanupCard';
import { AdminSecurityCard } from './AdminSecurityCard';
import { WebhooksAndUpdateCard } from './WebhooksAndUpdateCard';
import { GovernanceOpsCard } from './GovernanceOpsCard';
import { Button } from '../../components/ui/Button';

function resolvePreviewUrl(template: string, workbenchUrl: string, slug: string): string {
  const origin = workbenchUrl.replace(/\/+$/, '') || (typeof window !== 'undefined' ? window.location.origin : '');
  const baseTemplate = (template || '').trim() || DEFAULT_SITE_SETTINGS.previewUrlTemplate;
  return baseTemplate.replace(/\{workbenchUrl\}/g, origin).replace(/\{slug\}/g, slug);
}


// ============================================================================
// Tab 1: 站点与系统配置（v2.15: 项目品牌色、Logo、简介只在「项目配置 → 项目与域名」里改）
// ============================================================================
export function BrandTab({
  projects,
  activeProject,
  systemSettings,
  settingsLoaded = true,
  onSystemSettingsUpdated,
  onNotify,
}: TriSiteBrandPageProps & {
  systemSettings: SystemSettings;
  settingsLoaded?: boolean;
  onSystemSettingsUpdated: (settings: SystemSettings) => void;
}) {
  // System settings form state
  const [workbenchUrlInput, setWorkbenchUrlInput] = useState(systemSettings.workbenchUrl);
  const [previewTemplateInput, setPreviewTemplateInput] = useState(systemSettings.previewUrlTemplate);
  const [siteNameInput, setSiteNameInput] = useState(systemSettings.siteName);
  const [savingSystem, setSavingSystem] = useState(false);

  // Network proxy form state
  const [proxyUrlInput, setProxyUrlInput] = useState(systemSettings.proxyUrl ?? '');
  const [proxyForGithubInput, setProxyForGithubInput] = useState(Boolean(systemSettings.proxyForGithub));
  const [savingProxy, setSavingProxy] = useState(false);
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<{ ok: boolean; latencyMs: number; message: string } | null>(null);

  useEffect(() => {
    setWorkbenchUrlInput(systemSettings.workbenchUrl);
    setPreviewTemplateInput(systemSettings.previewUrlTemplate);
    setSiteNameInput(systemSettings.siteName);
  }, [systemSettings.workbenchUrl, systemSettings.previewUrlTemplate, systemSettings.siteName]);
  useEffect(() => {
    setProxyUrlInput(systemSettings.proxyUrl ?? '');
    setProxyForGithubInput(Boolean(systemSettings.proxyForGithub));
  }, [systemSettings.proxyUrl, systemSettings.proxyForGithub]);

  // Example URL only: uses the open project (or the first one) to fill the {slug} placeholder.
  const exampleProject = activeProject ?? projects[0];
  const projectSlug = exampleProject?.slug || 'demo';
  const previewExampleName = exampleProject?.name || projectSlug;
  const fallbackOrigin = browserSiteSettings().workbenchUrl;
  const liveWorkbenchUrl = (workbenchUrlInput.trim() || systemSettings.workbenchUrl || fallbackOrigin).replace(/\/+$/, '');
  const livePreviewUrl = resolvePreviewUrl(
    previewTemplateInput.trim() || systemSettings.previewUrlTemplate,
    liveWorkbenchUrl,
    projectSlug
  );

  const handleSaveSystemSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsLoaded) return;
    setSavingSystem(true);
    try {
      const updated = await api.updateSystemSettings({
        workbenchUrl: workbenchUrlInput.trim(),
        previewUrlTemplate: previewTemplateInput.trim(),
        siteName: siteNameInput.trim(),
      });
      onSystemSettingsUpdated(updated);
      onNotify('工作台设置已保存', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存系统配置失败', 'error');
    } finally {
      setSavingSystem(false);
    }
  };

  const handleSaveProxySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsLoaded) return;
    setSavingProxy(true);
    try {
      const updated = await api.updateSystemSettings({
        proxyUrl: proxyUrlInput.trim(),
        proxyForGithub: proxyForGithubInput,
      });
      onSystemSettingsUpdated(updated);
      // Always sync input with server-masked value (even if rotating only password produces identical mask)
      setProxyUrlInput(updated.proxyUrl ?? '');
      setProxyForGithubInput(Boolean(updated.proxyForGithub));
      setProxyTestResult(null);
      onNotify(updated.proxyConfigured ? '网络代理配置已保存' : '已清除系统网络代理', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存代理配置失败', 'error');
    } finally {
      setSavingProxy(false);
    }
  };

  const handleTestProxy = async () => {
    setTestingProxy(true);
    setProxyTestResult(null);
    try {
      const res = await api.testSystemProxy(proxyUrlInput.trim());
      setProxyTestResult(res);
      onNotify(res.ok ? `代理连通成功 · ${res.latencyMs}ms` : `代理测试失败：${res.message}`, res.ok ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '代理测试失败';
      setProxyTestResult({ ok: false, latencyMs: 0, message: msg });
      onNotify(msg, 'error');
    } finally {
      setTestingProxy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* System Settings: Workbench & Preview URLs */}
      <form
        onSubmit={handleSaveSystemSettings}
        className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-5"
      >
        <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
          <Link2 className="w-4 h-4 text-brand" />
          <span>工作台名称与地址</span>
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="system-workbench-url" className="block text-xs font-semibold text-stone-700">
              工作台网址
            </label>
            <input disabled={!settingsLoaded || savingSystem || savingProxy}
              id="system-workbench-url"
              type="url"
              value={workbenchUrlInput}
              onChange={(e) => setWorkbenchUrlInput(e.target.value)}
              placeholder="例如：https://pm.example.com"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="system-site-name" className="block text-xs font-semibold text-stone-700">
              工作台名称
            </label>
            <input disabled={!settingsLoaded || savingSystem || savingProxy}
              id="system-site-name"
              type="text"
              value={siteNameInput}
              onChange={(e) => setSiteNameInput(e.target.value)}
              placeholder="例如：柿柿 AI · 产品工作台"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs text-stone-900 focus:border-brand focus:outline-none"
            />
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <label htmlFor="system-preview-template" className="block text-xs font-semibold text-stone-700">
              实时预览地址规则
            </label>
            <input disabled={!settingsLoaded || savingSystem || savingProxy}
              id="system-preview-template"
              type="text"
              value={previewTemplateInput}
              onChange={(e) => setPreviewTemplateInput(e.target.value)}
              placeholder="例如：{workbenchUrl}/preview/{slug}"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-brand focus:outline-none"
            />
            <p className="text-[11px] text-stone-500">
              可用 <code className="font-mono text-brand-ink">{'{workbenchUrl}'}</code>（工作台网址）和 <code className="font-mono text-brand-ink">{'{slug}'}</code>（项目标识），打开实时预览时自动替换。
            </p>
            <div className="text-[11px] text-stone-400">
              以「{previewExampleName}」为例：<span className="font-mono">{livePreviewUrl}</span>
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-line/70">
          <Button variant="primary" icon={Save} loading={savingSystem} type="submit" disabled={!settingsLoaded || savingSystem || savingProxy}>
            <span>保存设置</span>
          </Button>
        </div>
      </form>

      {/* Network Proxy Settings (GitHub Skills & Overseas AI Models) */}
      <form
        onSubmit={handleSaveProxySettings}
        className="rounded-2xl border border-line bg-white p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
            <Globe className="w-4 h-4 text-brand" />
            <span>网络代理配置（GitHub 拉取 &amp; 海外 AI 模型）</span>
          </h2>
          {systemSettings.proxyConfigured && (
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
              已配置系统代理
            </span>
          )}
        </div>

        <p className="text-xs text-stone-500 leading-relaxed">
          在此配置全局 HTTP/HTTPS 代理后，可用于加速 GitHub Skills 拉取/整库扫描；在「AI 模型与通知渠道」中可按模型单独勾选是否走系统代理（海外模型勾选，国内模型保持直连）。
        </p>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="system-proxy-url" className="block text-xs font-semibold text-stone-700">
              代理地址（留空并保存即关闭）
            </label>
            <input disabled={!settingsLoaded || savingSystem || savingProxy}
              id="system-proxy-url"
              type="text"
              value={proxyUrlInput}
              onChange={(e) => {
                setProxyUrlInput(e.target.value);
                setProxyTestResult(null);
              }}
              placeholder="例如：http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
              className="w-full rounded-xl border border-line bg-canvas/50 focus:bg-white px-3 py-2 text-xs font-mono text-stone-900 focus:border-brand focus:outline-none"
            />
            <p className="text-[11px] text-stone-400">
              支持 <code className="font-mono">http://</code>、<code className="font-mono">https://</code> 与 <code className="font-mono">socks5://</code> 代理，账密自动脱敏并支持 AES-256 加密存储；Docker 访问宿主机可用 <code className="font-mono">http://host.docker.internal:端口</code>。
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 cursor-pointer">
            <input disabled={!settingsLoaded || savingSystem || savingProxy}
              type="checkbox"
              checked={proxyForGithubInput}
              onChange={(e) => setProxyForGithubInput(e.target.checked)}
              className="rounded border-stone-300 text-brand focus:ring-brand"
            />
            <span>Skills 在线拉取与 GitHub 整库扫描走系统代理</span>
          </label>

          {proxyTestResult && (
            <div
              className={`rounded-xl border px-3 py-2 text-xs flex items-center gap-2 ${
                proxyTestResult.ok
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                  : 'border-rose-200 bg-rose-50/70 text-rose-800'
              }`}
            >
              {proxyTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 text-rose-600" />
              )}
              <span>
                {proxyTestResult.message}
                {proxyTestResult.latencyMs > 0 ? `（耗时 ${proxyTestResult.latencyMs}ms）` : ''}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line/70">
          <Button
            variant="secondary"
            icon={PlugZap}
            loading={testingProxy}
            type="button"
            disabled={!settingsLoaded || testingProxy || savingProxy || !proxyUrlInput.trim()}
            onClick={() => void handleTestProxy()}
          >
            <span>测试代理连通性</span>
          </Button>
          <Button variant="primary" icon={Save} loading={savingProxy} type="submit" disabled={!settingsLoaded || savingProxy || savingSystem || testingProxy}>
            <span>保存代理配置</span>
          </Button>
        </div>
      </form>

      {/* Database Health & Atomic Snapshot Backup (WAL / VACUUM INTO) Card */}
      <DatabaseBackupWalCard onNotify={onNotify} />

      {/* System Health & Data Self-Check Card */}
      <SystemDiagnosticsCard onNotify={onNotify} />

      {/* Disk Manual Cleanup Queue Card (v1.2.1) */}
      <ManualCleanupCard onNotify={onNotify} />

      {/* Outbound Webhooks & Release Update Checker (v1.0.11) */}
      <WebhooksAndUpdateCard onNotify={onNotify} />
      <GovernanceOpsCard onNotify={onNotify} />

      {/* Admin Account & Security Card */}
      <AdminSecurityCard onNotify={onNotify} />
      <TwoFactorCard onNotify={onNotify} />
    </div>
  );
}
