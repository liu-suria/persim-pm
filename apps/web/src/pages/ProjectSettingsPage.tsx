import { brandBadgeStyle } from '../lib/brand';
import { takeSettingsSectionHint } from './project-settings/section-hint';
import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowRight, Bell, Code2, Layers, Palette, Sparkles, Users } from 'lucide-react';
import { PageContainer, PageHeader, SectionNav, type SectionNavGroup } from '../components/ui/PageLayout';
import { useUnsavedChanges } from '../components/UnsavedChangesProvider';
import type { ProjectSummary } from '@persim/shared';
import { api, type SystemSettings } from '../lib/api';
import type { WorkbenchStandardDimension } from './WorkbenchStandardsPage';

const NotificationRulesTab = lazy(() =>
  import('../components/NotificationRulesTab').then((m) => ({ default: m.NotificationRulesTab }))
);
const DevAccessTab = lazy(() =>
  import('./project-settings/DevAccessTab').then((m) => ({ default: m.DevAccessTab }))
);
const MembersTab = lazy(() =>
  import('./project-settings/MembersTab').then((m) => ({ default: m.MembersTab }))
);
const ProfileAndBrandTab = lazy(() =>
  import('./project-settings/ProfileAndBrandTab').then((m) => ({ default: m.ProfileAndBrandTab }))
);
const UnifiedProjectStandardsTab = lazy(() =>
  import('./project-settings/UnifiedProjectStandardsTab').then((m) => ({
    default: m.UnifiedProjectStandardsTab,
  }))
);

interface ProjectSettingsPageProps {
  target?: import('../types/nav').SearchTarget;
  project: ProjectSummary;
  systemSettings?: SystemSettings;
  onOpenEndpointsHub?: (subTab?: 'overview' | 'endpoints' | 'style-kit' | 'ui-library') => void;
  onProjectUpdated: (project: ProjectSummary) => void;
  onProjectDeleted?: (projectId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type SettingsTab = 'profile' | 'standards' | 'members' | 'notifications' | 'dev';

const LEGACY_STANDARDS_MAP: Record<string, WorkbenchStandardDimension> = {
  specs: 'language_fields',
  dictionaries: 'language_fields',
  'special-specs': 'interaction_rules',
  'style-kit': 'visual_components',
  'status-config': 'workflow_ai',
};

const SETTINGS_SECTIONS: SettingsTab[] = ['profile', 'standards', 'members', 'notifications', 'dev'];

function readSectionFromUrl(): { tab: SettingsTab; initialDim: WorkbenchStandardDimension; dictionaries?: boolean } {
  if (typeof window === 'undefined') return { tab: 'profile', initialDim: 'language_fields' };
  const hinted = takeSettingsSectionHint();
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('section') || hinted;
  const section = raw === 'standards' ? params.get('dim') : raw;
  if (section && Object.hasOwn(LEGACY_STANDARDS_MAP, section)) {
    return { tab: 'standards', initialDim: LEGACY_STANDARDS_MAP[section], dictionaries: section === 'dictionaries' };
  }
  return {
    tab: SETTINGS_SECTIONS.includes(raw as SettingsTab) ? (raw as SettingsTab) : 'profile',
    initialDim: 'language_fields',
  };
}

function writeSectionToUrl(tab: SettingsTab) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.delete('dim');
  if (tab === 'profile') url.searchParams.delete('section');
  else url.searchParams.set('section', tab);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

export function ProjectSettingsPage({
  project,
  target,
  systemSettings,
  onOpenEndpointsHub,
  onProjectUpdated,
  onProjectDeleted,
  onNotify,
}: ProjectSettingsPageProps) {
  const { confirmLeaveIfDirty } = useUnsavedChanges();
  const [initial] = useState(readSectionFromUrl);
  const [activeTab, setActiveTabState] = useState<SettingsTab>(initial.tab);
  const [initialStandardDim] = useState<WorkbenchStandardDimension>(initial.initialDim);
  const [memberCount, setMemberCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listProjectMembers(project.id)
      .catch(() => null)
      .then((mems) => {
        if (cancelled) return;
        if (Array.isArray(mems)) setMemberCount((current) => current ?? mems.length);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  useEffect(() => {
    if (target?.kind === 'field') {
      setActiveTabState('standards');
      writeSectionToUrl('standards');
    }
  }, [target]);

  const setActiveTab = (tab: SettingsTab) => {
    if (tab === activeTab) return;
    void confirmLeaveIfDirty('切换设置标签').then((ok) => {
      if (!ok) return;
      setActiveTabState(tab);
      writeSectionToUrl(tab);
    });
  };

  const groups: Array<SectionNavGroup<SettingsTab>> = [
    {
      label: '基础设置',
      items: [
        {
          id: 'profile',
          label: '项目与域名',
          icon: Palette,
          badge: project.publicDomain ? (
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-px text-[10px] font-semibold text-emerald-700">
              已绑
            </span>
          ) : (
            <span className="rounded-full bg-stone-100 px-1.5 py-px text-[10px] font-medium text-stone-500">
              未绑
            </span>
          ),
        },
        {
          id: 'standards',
          label: '项目规范（跨端）',
          icon: Sparkles,
        },
      ],
    },
    {
      label: '成员与通知',
      items: [
        {
          id: 'members',
          label: '评审站与成员',
          icon: Users,
          badge:
            memberCount !== null ? (
              <span className="rounded-full bg-stone-100 px-1.5 py-px text-[10px] font-semibold text-stone-600 tabular-nums">
                {memberCount} 人
              </span>
            ) : undefined,
        },
        { id: 'notifications', label: '通知规则', icon: Bell },
      ],
    },
    {
      label: '研发接入',
      items: [{ id: 'dev', label: '仓库与开发接入', icon: Code2 }],
    },
  ];
  const activeLabel = groups.flatMap((g) => g.items).find((i) => i.id === activeTab)?.label ?? '';

  return (
    <PageContainer>
      <PageHeader
        icon={
          <span
            className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-sm font-bold shadow-2xs"
            style={brandBadgeStyle(project.brandColor || '#D95D39')}
          >
            {[...project.name][0] || '项'}
          </span>
        }
        title="项目设置"
        description={`${project.name} · 项目档案与域名、跨端项目规范、成员权限、通知规则与研发接入。`}
      />

      {onOpenEndpointsHub && (
        <div className="rounded-xl border border-line bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-stone-600">
            <Layers className="w-4 h-4 text-brand shrink-0" />
            <span>产品端配置、视觉风格套件与界面模板库已升级至独立「产品端与视觉」中心。</span>
          </div>
          <button
            type="button"
            onClick={() => onOpenEndpointsHub('overview')}
            className="inline-flex items-center gap-1 font-semibold text-brand-ink hover:underline"
          >
            <span>前往产品端与视觉</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8">
        <SectionNav groups={groups} active={activeTab} onChange={setActiveTab} />
        <section className="flex-1 min-w-0 space-y-6" aria-label={activeLabel}>
          <Suspense fallback={<div className="py-16 text-center text-xs text-stone-400">正在加载…</div>}>
            {activeTab === 'profile' && (
              <ProfileAndBrandTab
                project={project}
                onProjectUpdated={onProjectUpdated}
                onProjectDeleted={onProjectDeleted}
                onNotify={onNotify}
              />
            )}
            {activeTab === 'standards' && (
              <UnifiedProjectStandardsTab
                target={target}
                project={project}
                initialDimension={initialStandardDim}
                initialDictionaries={initial.dictionaries}
                onNotify={onNotify}
              />
            )}
            {activeTab === 'members' && (
              <MembersTab onCountChange={setMemberCount} project={project} onNotify={onNotify} />
            )}
            {activeTab === 'notifications' && (
              <NotificationRulesTab project={project} onNotify={onNotify} />
            )}
            {activeTab === 'dev' && (
              <DevAccessTab
                project={project}
                systemSettings={systemSettings}
                onNotify={onNotify}
                onNavigateToProfile={() => setActiveTab('profile')}
              />
            )}
          </Suspense>
        </section>
      </div>
    </PageContainer>
  );
}
