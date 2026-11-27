import { requestJson } from '../lib/api/client';
import { Gauge, Settings2, Users } from 'lucide-react';
import { MetricsTab } from './system/MetricsTab';
import { WorkbenchAccountsTab } from './system/WorkbenchAccountsTab';
import { PageContainer, PageHeader, SectionNav, type SectionNavGroup } from '../components/ui/PageLayout';
import { useEffect, useState } from 'react';
import { Activity, Bell, Bot, Cpu, Globe } from 'lucide-react';
import { APP_VERSION } from '../lib/app-version';
import {
  type ProjectSummary,
} from '@persim/shared';
import { api, type SystemSettings } from '../lib/api';
import { BrandTab } from './system/BrandTab';
import { IntegrationsTab } from './system/IntegrationsTab';
import { AuditsTab } from './system/AuditsTab';

export interface TriSiteBrandPageProps {
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  systemSettings?: SystemSettings;
  onSystemSettingsUpdated?: (settings: SystemSettings) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type CentralSettingsTab = 'brand' | 'integrations' | 'accounts' | 'metrics' | 'audits';
export type IntegrationProvider = 'llm' | 'feishu' | 'bark' | 'mcp';

export const PROVIDER_META: Record<string, { label: string; cls: string; icon: typeof Bot }> = {
  llm: { label: 'AI 模型 (LLM)', cls: 'bg-brand-soft text-brand-ink border-brand-border', icon: Bot },
  feishu: { label: '飞书 Webhook', cls: 'bg-sky-50 text-sky-700 border-sky-200', icon: Bell },
  bark: { label: 'Bark 推送', cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: Bell },
  mcp: { label: 'MCP 连接', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: Cpu },
};

export function maskSecret(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '未配置';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}

export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower.includes('key') ||
    lower.includes('secret') ||
    lower.includes('token') ||
    lower.includes('password')
  );
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function TriSiteBrandPage({
  projects,
  activeProject,
  systemSettings,
  onSystemSettingsUpdated,
  onNotify,
}: TriSiteBrandPageProps) {
  const [activeTab, setActiveTab] = useState<CentralSettingsTab>('brand');
  const [localSettings, setLocalSettings] = useState<SystemSettings>(
    systemSettings ?? {
      workbenchUrl: typeof window !== 'undefined' ? window.location.origin : 'https://pm.example.com',
      previewUrlTemplate: '{workbenchUrl}/preview/{slug}',
      siteName: '柿柿 AI · 产品工作台',
    }
  );

  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    if (systemSettings) {
      setLocalSettings((prev) => ({ ...prev, ...systemSettings }));
    }
    // Always fetch authenticated /api/system/settings (public site-context omits admin proxy fields)
    api
      .getSystemSettings()
      .then((s) => {
        if (!active) return;
        setLocalSettings(s);
        setSettingsLoaded(true);
      })
      .catch(() => {
        if (active) setSettingsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [systemSettings]);

  const handleSettingsSaved = (next: SystemSettings) => {
    setLocalSettings(next);
    onSystemSettingsUpdated?.(next);
  };

  const activeProjectCount = projects.filter((p) => p.status !== 'archived').length;

  const groups: Array<SectionNavGroup<CentralSettingsTab>> = [
    {
      label: '站点与接入',
      items: [
        { id: 'brand', label: '站点与安全', icon: Globe },
        { id: 'integrations', label: 'AI 模型与通知渠道', icon: Bot },
      ],
    },
    {
      label: '成员与运维',
      items: [
        { id: 'accounts', label: '工作台账号', icon: Users },
        { id: 'metrics', label: '运行状态', icon: Gauge },
        { id: 'audits', label: '系统审计日志', icon: Activity },
      ],
    },
  ];

  const [health, setHealth] = useState<'checking' | 'ok' | 'error'>('checking');
  const [healthAttempt, setHealthAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setHealth('checking');
    requestJson<{ ok: boolean }>('/api/health').then(data => {
      if (current) setHealth(data.ok ? 'ok' : 'error');
    }).catch(() => { if (current) setHealth('error'); });
    return () => { current = false; };
  }, [healthAttempt]);

  return (
    <PageContainer width="wide">
      <PageHeader
        icon={Settings2}
        title="系统与站点设置"
        description="管理工作台的地址、备份、AI 与通知、账号和审计记录。单个项目的品牌色、Logo 和域名，请到该项目的「项目配置 → 项目与域名」修改。"
      />

      {/* Plan A: Compact System Health Summary Strip */}
      <div className="rounded-2xl border border-line bg-white px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className={`inline-flex items-center gap-1.5 font-semibold ${health === 'ok' ? 'text-emerald-700' : 'text-stone-500'}`}>
            <span className={`w-2 h-2 rounded-full ${health === 'ok' ? 'bg-emerald-500' : 'bg-stone-400'}`} />
            <span>{health === 'ok' ? '服务运行中' : health === 'checking' ? '正在检查服务…' : '服务状态读取失败'}</span>
            {health === 'error' && <button onClick={() => setHealthAttempt(n => n + 1)}>重试</button>}
            <span className="font-mono text-[11px] font-normal text-stone-400">v{APP_VERSION}</span>
          </span>
          <span className="text-stone-600">
            工作台地址：<strong className="font-mono text-stone-800">{localSettings.workbenchUrl}</strong>
          </span>
          <span className="text-stone-600 tabular-nums">
            活跃项目：<strong className="text-stone-900">{activeProjectCount}</strong> 个
          </span>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('metrics')}
          className="text-xs font-medium text-brand hover:text-brand-ink transition"
        >
          查看运行状态与备份 →
        </button>
      </div>

      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8 items-start">
        <SectionNav groups={groups} active={activeTab} onChange={setActiveTab} />
        <div key={activeTab} className="ui-fade flex-1 min-w-0 w-full">
          {activeTab === 'brand' && (
            <BrandTab
              projects={projects}
              activeProject={activeProject}
              systemSettings={localSettings}
              settingsLoaded={settingsLoaded}
              onSystemSettingsUpdated={handleSettingsSaved}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'integrations' && (
            <IntegrationsTab workbenchUrl={localSettings.workbenchUrl} onNotify={onNotify} />
          )}

          {activeTab === 'accounts' && <WorkbenchAccountsTab projects={projects} onNotify={onNotify} />}

          {activeTab === 'metrics' && <MetricsTab onNotify={onNotify} />}

          {activeTab === 'audits' && <AuditsTab onNotify={onNotify} />}
        </div>
      </div>
    </PageContainer>
  );
}

export function resolvePreviewUrl(template: string, workbenchUrl: string, slug: string): string {
  const origin = workbenchUrl.replace(/\/+$/, '') || (typeof window !== 'undefined' ? window.location.origin : '');
  const baseTemplate = (template || '').trim() || '{workbenchUrl}/preview/{slug}';
  return baseTemplate.replace(/\{workbenchUrl\}/g, origin).replace(/\{slug\}/g, slug);
}


export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}





