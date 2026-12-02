import { browserSiteSettings } from '../lib/review-links';
import { requestJson } from '../lib/api/client';
import { Gauge, Settings2, Users } from 'lucide-react';
import { MetricsTab } from './system/MetricsTab';
import { WorkbenchAccountsTab } from './system/WorkbenchAccountsTab';
import { PageContainer, PageHeader, SectionNav, type SectionNavGroup } from '../components/ui/PageLayout';
import { useEffect, useState } from 'react';
import { Activity, Bot, Globe } from 'lucide-react';
import { APP_VERSION } from '../lib/app-version';
import {
  type ProjectSummary,
} from '@persim/shared';
import { api, type SystemSettings } from '../lib/api';
import { BrandTab, type TriSiteBrandPageProps } from './system/BrandTab';
import { IntegrationsTab } from './system/IntegrationsTab';
import { AuditsTab } from './system/AuditsTab';
import { errorText } from '../lib/error-text';

export type { TriSiteBrandPageProps };

type CentralSettingsTab = 'brand' | 'integrations' | 'accounts' | 'metrics' | 'audits';
export function TriSiteBrandPage({
  projects,
  activeProject,
  systemSettings,
  onSystemSettingsUpdated,
  onNotify,
}: TriSiteBrandPageProps) {
  const [activeTab, setActiveTab] = useState<CentralSettingsTab>('brand');
  const [localSettings, setLocalSettings] = useState<SystemSettings>(
    systemSettings ?? browserSiteSettings()
  );

  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [settingsAttempt, setSettingsAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setSettingsError('');
    setSettingsLoaded(false);
    // Always fetch authenticated /api/system/settings (public site-context omits admin proxy fields)
    api
      .getSystemSettings()
      .then((s) => {
        if (!active) return;
        setLocalSettings(s);
        setSettingsLoaded(true);
      })
      .catch(error => {
        if (active) setSettingsError(errorText(error, '读取站点设置失败'));
      });
    return () => {
      active = false;
    };
  }, [settingsAttempt]);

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
          {activeTab === 'brand' && settingsError && <div role="alert" className="mb-3 flex items-center gap-3">
            <span>未能读取站点设置：{settingsError}</span>
            <button type="button" className="font-medium text-brand" onClick={() => setSettingsAttempt(n => n + 1)}>重新读取站点设置</button>
          </div>}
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
