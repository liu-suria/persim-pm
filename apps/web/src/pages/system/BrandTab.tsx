import { TwoFactorCard } from '../system/TwoFactorCard';
import { useEffect, useState } from 'react';
import { Link2, Save } from 'lucide-react';
import { api, type SystemSettings } from '../../lib/api';
import { type TriSiteBrandPageProps, resolvePreviewUrl } from '../TriSiteBrandPage';
import { DatabaseBackupWalCard } from './DatabaseBackupWalCard';
import { SystemDiagnosticsCard } from './SystemDiagnosticsCard';
import { AdminSecurityCard } from './AdminSecurityCard';
import { Button } from '../../components/ui/Button';

// ============================================================================
// Tab 1: 站点与系统配置（v2.15: 项目品牌色、Logo、简介只在「项目配置 → 项目与域名」里改）
// ============================================================================
export function BrandTab({
  projects,
  activeProject,
  systemSettings,
  onSystemSettingsUpdated,
  onNotify,
}: TriSiteBrandPageProps & {
  systemSettings: SystemSettings;
  onSystemSettingsUpdated: (settings: SystemSettings) => void;
}) {
  // System settings form state
  const [workbenchUrlInput, setWorkbenchUrlInput] = useState(systemSettings.workbenchUrl);
  const [previewTemplateInput, setPreviewTemplateInput] = useState(systemSettings.previewUrlTemplate);
  const [siteNameInput, setSiteNameInput] = useState(systemSettings.siteName);
  const [savingSystem, setSavingSystem] = useState(false);

  useEffect(() => {
    setWorkbenchUrlInput(systemSettings.workbenchUrl);
    setPreviewTemplateInput(systemSettings.previewUrlTemplate);
    setSiteNameInput(systemSettings.siteName);
  }, [systemSettings.workbenchUrl, systemSettings.previewUrlTemplate, systemSettings.siteName]);

  // Example URL only: uses the open project (or the first one) to fill the {slug} placeholder.
  const exampleProject = activeProject ?? projects[0];
  const projectSlug = exampleProject?.slug || 'demo';
  const previewExampleName = exampleProject?.name || projectSlug;
  const fallbackOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://pm.example.com';
  const liveWorkbenchUrl = (workbenchUrlInput.trim() || systemSettings.workbenchUrl || fallbackOrigin).replace(/\/+$/, '');
  const livePreviewUrl = resolvePreviewUrl(
    previewTemplateInput.trim() || systemSettings.previewUrlTemplate,
    liveWorkbenchUrl,
    projectSlug
  );

  const handleSaveSystemSettings = async (e: React.FormEvent) => {
    e.preventDefault();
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
            <input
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
            <input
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
            <input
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
          <Button variant="primary" icon={Save} loading={savingSystem} type="submit" disabled={savingSystem}>
            <span>保存设置</span>
          </Button>
        </div>
      </form>

      {/* Database Health & Atomic Snapshot Backup (WAL / VACUUM INTO) Card */}
      <DatabaseBackupWalCard onNotify={onNotify} />

      {/* System Health & Data Self-Check Card */}
      <SystemDiagnosticsCard onNotify={onNotify} />

      {/* Admin Account & Security Card */}
      <AdminSecurityCard onNotify={onNotify} />
      <TwoFactorCard onNotify={onNotify} />
    </div>
  );
}
