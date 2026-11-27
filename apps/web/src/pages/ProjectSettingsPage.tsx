import { takeSettingsSectionHint } from './project-settings/section-hint';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Bell, Code2, LayoutTemplate, Layers, Palette, Sparkles, Users } from 'lucide-react';
import { PageContainer, PageHeader, SectionNav, type SectionNavGroup } from '../components/ui/PageLayout';
import type { ProjectSummary } from '@persim/shared';
import { api, type SystemSettings } from '../lib/api';
import type { WorkbenchStandardDimension } from './WorkbenchStandardsPage';

// v2.7.7: each settings section is its own chunk (the page was ~200 KB up front).
const NotificationRulesTab = lazy(() =>
  import('../components/NotificationRulesTab').then(m => ({ default: m.NotificationRulesTab }))
);
const DevAccessTab = lazy(() =>
  import('./project-settings/DevAccessTab').then(m => ({ default: m.DevAccessTab }))
);
const EndpointsTab = lazy(() =>
  import('./project-settings/EndpointsTab').then(m => ({ default: m.EndpointsTab }))
);
const MembersTab = lazy(() =>
  import('./project-settings/MembersTab').then(m => ({ default: m.MembersTab }))
);
const ProfileAndBrandTab = lazy(() =>
  import('./project-settings/ProfileAndBrandTab').then(m => ({ default: m.ProfileAndBrandTab }))
);
const UiLibraryTab = lazy(() =>
  import('./project-settings/UiLibraryTab').then(m => ({ default: m.UiLibraryTab }))
);
const UnifiedProjectStandardsTab = lazy(() =>
  import('./project-settings/UnifiedProjectStandardsTab').then(m => ({
    default: m.UnifiedProjectStandardsTab,
  }))
);

interface ProjectSettingsPageProps {
  target?: import('../types/nav').SearchTarget;
  project: ProjectSummary;
  systemSettings?: SystemSettings;
  onProjectUpdated: (project: ProjectSummary) => void;
  onProjectDeleted?: (projectId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type SettingsTab = 'profile' | 'standards' | 'ui-library' | 'endpoints' | 'members' | 'notifications' | 'dev';

const LEGACY_STANDARDS_MAP: Record<string, WorkbenchStandardDimension> = {
  specs: 'language_fields',
  dictionaries: 'language_fields',
  'special-specs': 'interaction_rules',
  'style-kit': 'visual_components',
  'status-config': 'workflow_ai',
};

const SETTINGS_SECTIONS: SettingsTab[] = [
  'profile',
  'standards',
  'ui-library',
  'endpoints',
  'members',
  'notifications',
  'dev',
];

/** `?section=` keeps the open settings section across reloads and shareable links. */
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
  project, target,
  systemSettings,
  onProjectUpdated,
  onProjectDeleted,
  onNotify,
}: ProjectSettingsPageProps) {
  const [initial] = useState(readSectionFromUrl);
  const [activeTab, setActiveTabState] = useState<SettingsTab>(initial.tab);
  const [initialStandardDim] = useState<WorkbenchStandardDimension>(initial.initialDim);
  const [endpointCount, setEndpointCount] = useState<number | null>(null);
  const [memberCount, setMemberCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.listEndpoints(project.id).catch(() => null),
      api.listProjectMembers(project.id).catch(() => null),
    ]).then(([eps, mems]) => {
      if (cancelled) return;
      if (Array.isArray(eps)) setEndpointCount(current => current ?? eps.length);
      if (Array.isArray(mems)) setMemberCount(current => current ?? mems.length);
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
    setActiveTabState(tab);
    writeSectionToUrl(tab);
  };

  const groups: Array<SectionNavGroup<SettingsTab>> = [
    {
      label: '基础与多端',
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
          id: 'endpoints',
          label: '产品端配置',
          icon: Layers,
          badge:
            endpointCount !== null ? (
              <span className="rounded-full bg-stone-100 px-1.5 py-px text-[10px] font-semibold text-stone-600 tabular-nums">
                {endpointCount} 个产品端
              </span>
            ) : undefined,
        },
      ],
    },
    {
      label: '统一规范（继承工作台）',
      items: [
        {
          id: 'standards',
          label: '项目规范',
          icon: Sparkles,
        },
        { id: 'ui-library', label: '界面模板库', icon: LayoutTemplate },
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
  const activeLabel = groups.flatMap(g => g.items).find(i => i.id === activeTab)?.label ?? '';

  return (
    <PageContainer>
      <PageHeader
        icon={
          <span
            className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-sm font-bold text-white shadow-2xs"
            style={{ backgroundColor: project.brandColor || '#D95D39' }}
          >
            {[...project.name][0] || '项'}
          </span>
        }
        title="项目配置"
        description={`${project.name} · 项目与域名、产品端配置、继承自工作台的统一 4 维项目规范、成员与研发接入。`}
      />

      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8">
        <SectionNav groups={groups} active={activeTab} onChange={setActiveTab} />
        <section key={activeTab} className="ui-fade flex-1 min-w-0 space-y-6" aria-label={activeLabel}>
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
            {activeTab === 'ui-library' && <UiLibraryTab project={project} onNotify={onNotify} />}
            {activeTab === 'endpoints' && <EndpointsTab onCountChange={setEndpointCount} project={project} onNotify={onNotify} />}
            {activeTab === 'members' && <MembersTab onCountChange={setMemberCount} project={project} onNotify={onNotify} />}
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
