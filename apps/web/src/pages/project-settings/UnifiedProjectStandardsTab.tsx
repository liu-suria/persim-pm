import { Collapse } from '../../components/ui/motion';
import { lazy, Suspense, useEffect, useState } from 'react';
import { BookMarked, BookOpenText, ChevronDown, Layers, ShieldCheck, Sparkles, SwatchBook } from 'lucide-react';
import type { ProjectSummary } from '@persim/shared';
import { MarkdownRenderer } from '../../components/MarkdownRenderer';
import type { WorkbenchStandardDimension, WorkbenchStandardItem } from '../WorkbenchStandardsPage';
import { requestJson } from '../../lib/api/client';

const SpecsTab = lazy(() => import('./SpecsTab').then(m => ({ default: m.SpecsTab })));
const DictionariesTab = lazy(() => import('./DictionariesTab').then(m => ({ default: m.DictionariesTab })));
const SpecialSpecsTab = lazy(() => import('./SpecialSpecsTab').then(m => ({ default: m.SpecialSpecsTab })));
const StyleKitTab = lazy(() => import('./StyleKitTab').then(m => ({ default: m.StyleKitTab })));
const StatusConfigTab = lazy(() => import('./StatusConfigTab').then(m => ({ default: m.StatusConfigTab })));
const ArchitectureGovernanceSection = lazy(() =>
  import('./architecture/ArchitectureGovernanceSection').then(m => ({ default: m.ArchitectureGovernanceSection }))
);

interface EffectiveStandardItem extends WorkbenchStandardItem {
  projectOverrideCount: number;
  projectOverrideSummary: string;
}

export function UnifiedProjectStandardsTab({
  project,
  target, initialDimension = 'language_fields', initialDictionaries = false,
  onNotify,
}: {
  project: ProjectSummary;
  target?: import('../../types/nav').SearchTarget;
  initialDimension?: WorkbenchStandardDimension;
  initialDictionaries?: boolean;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [dim, setDim] = useState<WorkbenchStandardDimension>(initialDimension);
  const [subLangTab, setSubLangTab] = useState<'specs' | 'dictionaries'>(initialDictionaries ? 'dictionaries' : 'specs');
  const [standards, setStandards] = useState<EffectiveStandardItem[]>([]);
  const [showInherited, setShowInherited] = useState(false);

  useEffect(() => {
    setDim(target?.kind === 'field' ? 'language_fields' : initialDimension);
    if (target?.kind === 'field') setSubLangTab('specs');
  }, [initialDimension, target]);

  useEffect(() => {
    let alive = true;
    requestJson<{ standards?: EffectiveStandardItem[] } | null>(`/api/projects/${encodeURIComponent(project.id)}/effective-standards`)
      .then(data => {
        if (alive && data?.standards) setStandards(data.standards);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [project.id]);

  const activeStd = standards.find(s => s.dimension === dim) ?? null;

  const tabs: Array<{
    id: WorkbenchStandardDimension;
    label: string;
    icon: typeof BookOpenText;
  }> = [
    { id: 'language_fields', label: '1. 业务语言与字段', icon: BookOpenText },
    { id: 'interaction_rules', label: '2. 交互与通用规则', icon: BookMarked },
    { id: 'visual_components', label: '3. 视觉与样式组件', icon: SwatchBook },
    { id: 'workflow_ai', label: '4. 流程与状态守卫', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-4">
      {/* 4-Dimension Segmented Switcher */}
      <div className="rounded-2xl border border-line bg-white p-3 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap gap-1.5">
            {tabs.map(t => {
              const Icon = t.icon;
              const std = standards.find(s => s.dimension === t.id);
              const active = dim === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setDim(t.id);
                    setShowInherited(false);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'border-brand-ink bg-brand-ink text-white shadow-xs'
                      : 'border-line bg-canvas/60 text-stone-700 hover:bg-canvas'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                  {std && std.projectOverrideCount > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                        active ? 'bg-white text-brand-ink' : 'bg-brand-soft text-brand-deep'
                      }`}
                    >
                      +{std.projectOverrideCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Inherited Workbench Standard Banner */}
        {activeStd && (
          <div className="rounded-xl border border-brand-border/80 bg-brand-soft/50 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-brand-ink">
                <Sparkles className="h-3.5 w-3.5 text-brand-ink shrink-0" />
                <span className="font-bold">已继承工作台母版「{activeStd.title}」</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-brand-ink border border-brand-border">
                  {activeStd.projectOverrideCount > 0
                    ? `本项目增量：${activeStd.projectOverrideSummary}`
                    : '完全跟随工作台默认'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowInherited(v => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-ink hover:bg-brand-soft cursor-pointer"
              >
                <span>{showInherited ? '收起工作台母版' : '查看继承的通用母版'}</span>
                <ChevronDown data-open={showInherited} className="ui-chevron ui-chevron-down h-3 w-3" />
              </button>
            </div>
            <Collapse open={showInherited} lazy>
              <div className="mt-3 rounded-lg border border-brand-border bg-white p-4 prose prose-xs max-w-none text-stone-700">
                <MarkdownRenderer content={activeStd.markdown} />
              </div>
            </Collapse>
          </div>
        )}
      </div>

      {/* Dimension Content */}
      <Suspense fallback={<div className="py-12 text-center text-xs text-stone-400">正在加载规范模块…</div>}>
        {dim === 'language_fields' && (
          <div className="space-y-3">
            <div className="inline-flex rounded-xl border border-line bg-white p-1 text-xs">
              <button
                type="button"
                onClick={() => setSubLangTab('specs')}
                className={`rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
                  subLangTab === 'specs' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                术语表 · 公共字段 · 用户角色
              </button>
              <button
                type="button"
                onClick={() => setSubLangTab('dictionaries')}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-semibold transition cursor-pointer ${
                  subLangTab === 'dictionaries' ? 'bg-stone-900 text-white' : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Layers className="h-3 w-3" />
                业务字典与字段枚举
              </button>
            </div>
            {subLangTab === 'specs' ? (
              <SpecsTab target={target} project={project} onNotify={onNotify} />
            ) : (
              <DictionariesTab project={project} onNotify={onNotify} />
            )}
          </div>
        )}

        {dim === 'interaction_rules' && <SpecialSpecsTab project={project} onNotify={onNotify} />}
        {dim === 'visual_components' && <StyleKitTab project={project} onNotify={onNotify} />}
        {dim === 'workflow_ai' && <StatusConfigTab project={project} onNotify={onNotify} />}

        <ArchitectureGovernanceSection projectId={project.id} onNotify={onNotify} />
      </Suspense>
    </div>
  );
}
