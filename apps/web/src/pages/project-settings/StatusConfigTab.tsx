import { useConfigAccess } from '../../components/workbench-access';
import { Collapse } from '../../components/ui/motion';
import { confirmMessage, promptAction } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
} from 'lucide-react';
import type { ProjectStatusConfigs, ProjectSummary, StatusItemConfig } from '@persim/shared';
import { BUILTIN_REVIEW_STATUS_KEYS, BUILTIN_VERSION_STATUS_KEYS } from '@persim/shared';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';

type StatusScope = 'version' | 'requirement' | 'page';
type StatusUsage = Record<StatusScope, Array<{ key: string; count: number; configured: boolean; enabled: boolean }>>;

interface StatusConfigTabProps {
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const SCOPE_META: Array<{
  id: StatusScope;
  label: string;
  desc: string;
}> = [
  {
    id: 'version',
    label: '版本状态',
    desc: '用于上线版本规划与评审站「按版本」交付状态胶囊（如：规划中、开发中、灰度验证中、已发布）。',
  },
  {
    id: 'requirement',
    label: '需求状态',
    desc: '用于需求级评审与研发测试流转状态胶囊及首页/版本进度分布条。',
  },
  {
    id: 'page',
    label: '页面状态',
    desc: '用于原型页面的独立状态流转（支持精简为 5 态或新增「UI走查中」等专属状态，也可一键复用需求状态）。',
  },
];

const QUICK_MARKS = [
  '○',
  '◌',
  '◈',
  '◇',
  '↻',
  '⧖',
  '▶',
  '✕',
  '↶',
  '↺',
  '◎',
  '✓',
  '⊘',
  '★',
  '▲',
];

interface ColorPalettePreset {
  id: string;
  name: string;
  swatch: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
  barColor: string;
  darkTextColor: string;
  isFilled: boolean;
  isStrikethrough?: boolean;
}

const PRESET_PALETTES: ColorPalettePreset[] = [
  {
    id: 'slate',
    name: '灰',
    swatch: '#64748b',
    bgColor: '#edf1f4',
    textColor: '#52606b',
    borderColor: '#cbd4dc',
    barColor: '#cbd5e1',
    darkTextColor: '#c3ced8',
    isFilled: false,
  },
  {
    id: 'violet',
    name: '紫',
    swatch: '#7c3aed',
    bgColor: '#eee5fb',
    textColor: '#7048a8',
    borderColor: '#c9b0e9',
    barColor: '#7c3aed',
    darkTextColor: '#d5b7fa',
    isFilled: false,
  },
  {
    id: 'fuchsia',
    name: '洋红',
    swatch: '#c026d3',
    bgColor: '#fae8ff',
    textColor: '#86198f',
    borderColor: '#e879f9',
    barColor: '#c026d3',
    darkTextColor: '#f0abfc',
    isFilled: false,
  },
  {
    id: 'cyan',
    name: '青',
    swatch: '#0891b2',
    bgColor: '#d9f2f8',
    textColor: '#006579',
    borderColor: '#8bcbd9',
    barColor: '#0891b2',
    darkTextColor: '#90dfec',
    isFilled: false,
  },
  {
    id: 'blue-solid',
    name: '深蓝实心',
    swatch: '#245bd6',
    bgColor: '#245bd6',
    textColor: '#ffffff',
    borderColor: '#245bd6',
    barColor: '#245bd6',
    darkTextColor: '#a4c4ff',
    isFilled: true,
  },
  {
    id: 'amber',
    name: '琥珀',
    swatch: '#eab308',
    bgColor: '#fff3bf',
    textColor: '#6b5200',
    borderColor: '#e0c24a',
    barColor: '#eab308',
    darkTextColor: '#f3dc7a',
    isFilled: false,
  },
  {
    id: 'indigo-solid',
    name: '靛蓝实心',
    swatch: '#4338ca',
    bgColor: '#4338ca',
    textColor: '#ffffff',
    borderColor: '#4338ca',
    barColor: '#4338ca',
    darkTextColor: '#b4b0ff',
    isFilled: true,
  },
  {
    id: 'red',
    name: '红',
    swatch: '#dc2626',
    bgColor: '#fde8e8',
    textColor: '#a12626',
    borderColor: '#d06666',
    barColor: '#dc2626',
    darkTextColor: '#ffb4b4',
    isFilled: false,
  },
  {
    id: 'orange',
    name: '橙',
    swatch: '#ea580c',
    bgColor: '#ffe2cc',
    textColor: '#9a3f00',
    borderColor: '#f0a766',
    barColor: '#ea580c',
    darkTextColor: '#ffbf8c',
    isFilled: false,
  },
  {
    id: 'rose-solid',
    name: '玫红实心',
    swatch: '#be185d',
    bgColor: '#be185d',
    textColor: '#ffffff',
    borderColor: '#be185d',
    barColor: '#be185d',
    darkTextColor: '#ff9fc9',
    isFilled: true,
  },
  {
    id: 'emerald',
    name: '翠绿',
    swatch: '#16a34a',
    bgColor: '#d7f2df',
    textColor: '#146335',
    borderColor: '#83c49b',
    barColor: '#16a34a',
    darkTextColor: '#a3e0b5',
    isFilled: false,
  },
  {
    id: 'deprecated',
    name: '斜线废弃',
    swatch: '#94a3b8',
    bgColor: '#f1f2f4',
    textColor: '#5f6670',
    borderColor: '#8a919b',
    barColor: '#94a3b8',
    darkTextColor: '#aab2bc',
    isFilled: false,
    isStrikethrough: true,
  },
];

const BUILTIN_KEYS: Record<StatusScope, Set<string>> = {
  version: new Set<string>(BUILTIN_VERSION_STATUS_KEYS),
  requirement: new Set<string>(BUILTIN_REVIEW_STATUS_KEYS),
  page: new Set<string>(BUILTIN_REVIEW_STATUS_KEYS),
};

function cloneConfigs(cfg: ProjectStatusConfigs): ProjectStatusConfigs {
  return {
    version: cfg.version.map(it => ({ ...it })),
    requirement: cfg.requirement.map(it => ({ ...it })),
    page: cfg.page.map(it => ({ ...it })),
  };
}

export function StatusConfigTab({ project, onNotify }: StatusConfigTabProps) {
  const { config } = useConfigAccess();
  const [activeScope, setActiveScope] = useState<StatusScope>('requirement');
  const [configs, setConfigs] = useState<ProjectStatusConfigs | null>(null);
  const [defaults, setDefaults] = useState<ProjectStatusConfigs | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [expandedRowIdx, setExpandedRowIdx] = useState<number | null>(null);
  const [markPickerRowIdx, setMarkPickerRowIdx] = useState<number | null>(null);
  const [usage, setUsage] = useState<StatusUsage | null>(null);
  const [memberRoles, setMemberRoles] = useState<Array<{ key: string; label: string }>>([]);
  const [migrateTargets, setMigrateTargets] = useState<Record<string, string>>({});
  const [migratingKey, setMigratingKey] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    try {
      const res = await api.getProjectStatusUsage(project.id);
      setUsage(res.usage);
    } catch {
      setUsage(null);
    }
  }, [project.id]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getProjectStatusConfigs(project.id);
      const next = cloneConfigs(res.statusConfigs);
      setConfigs(next);
      setDefaults(cloneConfigs(res.defaults));
      setSavedSnapshot(JSON.stringify(next));
      void loadUsage();
      api
        .getProjectDictionaries(project.id)
        .then(d =>
          setMemberRoles(
            d.dictionaries.memberRoles
              .filter(r => r.enabled !== false && r.key !== 'admin')
              .map(r => ({ key: r.key, label: r.label }))
          )
        )
        .catch(() => setMemberRoles([]));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载状态配置失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [loadUsage, onNotify, project.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const isDirty = useMemo(() => {
    if (!configs) return false;
    return JSON.stringify(configs) !== savedSnapshot;
  }, [configs, savedSnapshot]);

  const currentItems = configs?.[activeScope] ?? [];
  const enabledItems = useMemo(
    () => currentItems.filter(it => it.enabled !== false),
    [currentItems]
  );
  /** Keys that exist in the saved config (rename only applies to persisted custom keys). */
  const savedKeys = useMemo(() => {
    try {
      const saved = JSON.parse(savedSnapshot || '{}') as Partial<ProjectStatusConfigs>;
      return new Set((saved[activeScope] ?? []).map(it => it.key));
    } catch {
      return new Set<string>();
    }
  }, [activeScope, savedSnapshot]);
  const usageCount = (key: string): number =>
    usage?.[activeScope]?.find(u => u.key === key)?.count ?? 0;
  /** Keys still held by entities but no longer configured+enabled (per the saved config). */
  const orphanUsage = useMemo(
    () => (usage?.[activeScope] ?? []).filter(u => u.count > 0 && (!u.configured || !u.enabled)),
    [activeScope, usage]
  );

  const handleRenameKey = async (from: string) => {
    const to = (
      await promptAction({
        title: `修改状态编码「${from}」`,
        body: '只能用字母、数字、下划线或连字符。已在用这个状态的记录会一起改过去。',
        defaultValue: from,
        confirmLabel: '改编码',
      })
    )?.trim();
    if (!to || to === from) return;
    setSaving(true);
    try {
      const res = await api.renameProjectStatus(project.id, { kind: activeScope, from, to });
      const next = cloneConfigs(res.statusConfigs);
      setConfigs(next);
      setSavedSnapshot(JSON.stringify(next));
      onNotify(`已将「${from}」改为「${to}」，并迁移 ${res.migrated} 条数据`, 'success');
      void loadUsage();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '修改编码失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMigrate = async (from: string) => {
    const to = migrateTargets[from] || enabledItems.find(it => it.isDefault)?.key || enabledItems[0]?.key;
    if (!to) return;
    const fromCount = usage?.[activeScope]?.find(u => u.key === from)?.count ?? 0;
    if (!(await confirmMessage(`确认将 ${fromCount} 条「${from}」状态的数据批量迁移到「${to}」？`))) return;
    setMigratingKey(from);
    try {
      const res = await api.migrateProjectStatus(project.id, { kind: activeScope, from, to });
      onNotify(`已迁移 ${res.migrated} 条数据到「${to}」`, 'success');
      await loadUsage();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '迁移失败', 'error');
    } finally {
      setMigratingKey(null);
    }
  };

  const updateCurrentItems = (updater: (prev: StatusItemConfig[]) => StatusItemConfig[]) => {
    setConfigs(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        [activeScope]: updater(prev[activeScope]),
      };
    });
  };

  const updateItemAt = (index: number, patch: Partial<StatusItemConfig>) => {
    updateCurrentItems(items =>
      items.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  };

  const handleMoveRow = (index: number, dir: -1 | 1) => {
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= currentItems.length) return;
    updateCurrentItems(items => {
      const copy = [...items];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
    if (expandedRowIdx === index) setExpandedRowIdx(targetIdx);
    else if (expandedRowIdx === targetIdx) setExpandedRowIdx(index);
  };

  const handleSetDefault = (index: number) => {
    updateCurrentItems(items =>
      items.map((item, idx) => ({
        ...item,
        enabled: idx === index ? true : item.enabled !== false,
        isDefault: idx === index,
      }))
    );
  };

  const handleToggleEnabled = (index: number) => {
    const target = currentItems[index];
    if (!target) return;
    const currentlyEnabled = target.enabled !== false;
    if (currentlyEnabled && enabledItems.length <= 1) {
      onNotify('每个维度至少需保留 1 个启用状态', 'error');
      return;
    }
    updateCurrentItems(items => {
      const next = items.map((it, idx) =>
        idx === index ? { ...it, enabled: !currentlyEnabled, isDefault: currentlyEnabled ? false : it.isDefault } : it
      );
      if (!next.some(it => it.enabled !== false && it.isDefault)) {
        const firstEnabled = next.findIndex(it => it.enabled !== false);
        if (firstEnabled >= 0) next[firstEnabled] = { ...next[firstEnabled], isDefault: true };
      }
      return next;
    });
  };

  const handleAddCustomStatus = () => {
    const existingKeys = new Set(currentItems.map(i => i.key.toLowerCase()));
    let seq = currentItems.length + 1;
    let candidateKey = `custom_${seq}`;
    while (existingKeys.has(candidateKey)) {
      seq += 1;
      candidateKey = `custom_${seq}`;
    }
    const palette = PRESET_PALETTES[3]; // cyan default
    const newItem: StatusItemConfig = {
      key: candidateKey,
      label: activeScope === 'version' ? '灰度验证中' : 'UI走查中',
      shortLabel: activeScope === 'version' ? '灰度中' : '走查中',
      mark: '◈',
      bgColor: palette.bgColor,
      textColor: palette.textColor,
      borderColor: palette.borderColor,
      barColor: palette.barColor,
      darkTextColor: palette.darkTextColor,
      isFilled: palette.isFilled,
      isStrikethrough: false,
      separatorBefore: false,
      enabled: true,
      isDefault: false,
    };
    const nextIdx = currentItems.length;
    updateCurrentItems(items => [...items, newItem]);
    setExpandedRowIdx(nextIdx);
  };

  const handleDeleteRow = (index: number) => {
    if (currentItems.length <= 1) {
      onNotify('至少需要保留 1 个状态项', 'error');
      return;
    }
    const target = currentItems[index];
    if (target && target.enabled !== false && enabledItems.length <= 1) {
      onNotify('至少需要保留 1 个启用状态', 'error');
      return;
    }
    updateCurrentItems(items => {
      const next = items.filter((_, idx) => idx !== index);
      if (!next.some(it => it.enabled !== false && it.isDefault)) {
        const firstEnabled = next.findIndex(it => it.enabled !== false);
        if (firstEnabled >= 0) next[firstEnabled] = { ...next[firstEnabled], isDefault: true };
      }
      return next;
    });
    if (expandedRowIdx === index) setExpandedRowIdx(null);
  };

  const handleApplyPalette = (index: number, palette: ColorPalettePreset) => {
    updateItemAt(index, {
      bgColor: palette.bgColor,
      textColor: palette.textColor,
      borderColor: palette.borderColor,
      barColor: palette.barColor,
      darkTextColor: palette.darkTextColor,
      isFilled: palette.isFilled,
      ...(palette.isStrikethrough !== undefined ? { isStrikethrough: palette.isStrikethrough } : {}),
    });
  };

  const handleSyncPageFromRequirement = () => {
    if (!configs) return;
    setConfigs(prev =>
      prev
        ? {
            ...prev,
            page: prev.requirement.map(it => ({ ...it })),
          }
        : prev
    );
    onNotify('已将「需求状态」配置同步复制到「页面状态」，点击右上角保存即可生效', 'info');
  };

  const handleResetScopeDefault = async () => {
    if (!defaults) return;
    const scopeName = SCOPE_META.find(s => s.id === activeScope)?.label ?? activeScope;
    if (!(await confirmMessage(`确认将「${scopeName}」恢复为系统默认状态与配色？`))) return;
    setSaving(true);
    try {
      const res = await api.saveProjectStatusConfigs(project.id, {
        [activeScope]: null,
      });
      const next = cloneConfigs(res.statusConfigs);
      setConfigs(next);
      setSavedSnapshot(JSON.stringify(next));
      setExpandedRowIdx(null);
      onNotify(`已恢复「${scopeName}」为系统默认配置`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '恢复默认失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAll = async () => {
    if (!configs) return;
    if (usage) {
      const affected: string[] = [];
      for (const scope of ['version', 'requirement', 'page'] as const) {
        for (const u of usage[scope] ?? []) {
          if (u.count === 0 || !u.enabled) continue;
          const item = configs[scope].find(it => it.key === u.key);
          if (!item || item.enabled === false) affected.push(`${u.key}（${u.count} 条）`);
        }
      }
      if (
        affected.length > 0 &&
        !(await confirmMessage(
          `以下状态仍有数据在使用，停用/删除后将无法再选择，已有数据保持原样显示：\n${affected.join('、')}\n\n保存后可在「存量状态迁移」中一键迁移。确认保存？`
        ))
      ) {
        return;
      }
    }
    setSaving(true);
    try {
      const res = await api.saveProjectStatusConfigs(project.id, {
        version: configs.version,
        requirement: configs.requirement,
        page: configs.page,
      });
      const next = cloneConfigs(res.statusConfigs);
      setConfigs(next);
      setSavedSnapshot(JSON.stringify(next));
      onNotify('状态与流转样式已保存，评审站与工作台已同步生效', 'success');
      void loadUsage();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存状态配置失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !configs) {
    return (
      <div className="rounded-2xl border border-line bg-white p-12 flex items-center justify-center gap-2 text-xs text-stone-500">
        <Loader2 className="w-4 h-4 animate-spin text-brand" />
        <span>正在加载状态与流转样式引擎…</span>
      </div>
    );
  }

  const activeScopeMeta = SCOPE_META.find(s => s.id === activeScope)!;
  const builtinSet = BUILTIN_KEYS[activeScope];

  return (
    <div className="space-y-5">
      {!config && <p className="text-xs text-stone-500">仅管理员或产品经理可修改状态配置。</p>}
      {/* Top Action & Scope Switcher Card */}
      <div className="rounded-2xl border border-line bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-stone-900">
              项目自定义状态与视觉样式引擎
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              按项目独立定制「版本 / 需求 / 页面」三套流转状态、胶囊配色、符号图标与排序，保存后评审站实时同步渲染。
            </p>
          </div>

          <fieldset disabled={!config} className="flex flex-wrap items-center gap-2">
            {activeScope === 'page' && (
              <Button onClick={handleSyncPageFromRequirement}>
                <Copy className="w-3.5 h-3.5 text-brand" />
                <span>同步复用需求状态配置</span>
              </Button>
            )}
            <Button icon={RotateCcw} disabled={saving} onClick={() => void handleResetScopeDefault()}>
              <span>恢复系统默认</span>
            </Button>
            <Button variant="soft" icon={Plus} onClick={handleAddCustomStatus}>
              <span>新增自定义状态</span>
            </Button>
            <Button
              variant="primary"
              icon={Save}
              loading={saving}
              disabled={saving}
              onClick={() => void handleSaveAll()}
            >
              <span>{isDirty ? '保存修改 *' : '保存状态配置'}</span>
            </Button>
          </fieldset>
        </div>

        {/* 3 Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3.5">
          {SCOPE_META.map(sc => {
            const active = activeScope === sc.id;
            const totalCount = configs[sc.id].length;
            const enabledCount = configs[sc.id].filter(x => x.enabled !== false).length;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => {
                  setActiveScope(sc.id);
                  setExpandedRowIdx(null);
                  setMarkPickerRowIdx(null);
                }}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-stone-200 bg-canvas/60 text-stone-600 hover:bg-stone-100'
                }`}
              >
                <span>{sc.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10.5px] ${
                    active ? 'bg-white text-brand-ink' : 'bg-white text-stone-500'
                  }`}
                >
                  {enabledCount}/{totalCount}
                </span>
              </button>
            );
          })}
          <span className="text-[11px] text-stone-500 ml-1">{activeScopeMeta.desc}</span>
          {isDirty && <span className="text-xs text-amber-700">保存当前修改后可批量迁移或修改编码。</span>}
        </div>
      </div>

      {/* Live Dual Preview Bar: Light Topbar Style + Dark Sidebar Style */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Light Topbar Preview */}
        <div className="rounded-2xl border border-line bg-white p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              实时预览 · 明亮顶栏样式
            </span>
            <span className="text-[11px] text-stone-400">
              启用 {enabledItems.length} 项
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 min-h-[34px] rounded-xl border border-stone-100 bg-canvas/60 p-2.5">
            {enabledItems.map((st, idx) => (
              <span key={`${st.key}-${idx}`} className="inline-flex items-center gap-1.5">
                {st.separatorBefore && idx > 0 && (
                  <span className="h-4 w-px border-l border-dashed border-stone-300 mx-0.5" />
                )}
                {activeScope === 'page' ? (
                  <span
                    style={{ color: st.textColor }}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-medium ${
                      st.isStrikethrough ? 'line-through' : ''
                    }`}
                  >
                    <span className="font-bold">{st.mark || '○'}</span>
                    <span>{st.label}</span>
                  </span>
                ) : (
                  <span
                    style={{
                      backgroundColor: st.bgColor,
                      color: st.textColor,
                      borderColor: st.borderColor,
                    }}
                    className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-xs font-semibold leading-none ${
                      st.isStrikethrough ? 'border-dashed line-through' : ''
                    }`}
                  >
                    <span className="font-bold">{st.mark || '○'}</span>
                    <span>{st.label}</span>
                  </span>
                )}
              </span>
            ))}
          </div>
          {/* Segmented Bar Preview */}
          <div className="space-y-1">
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-stone-100">
              {enabledItems.map((st, idx) => (
                <div
                  key={`${st.key}-bar-${idx}`}
                  style={{
                    width: `${100 / Math.max(1, enabledItems.length)}%`,
                    backgroundColor: st.barColor || st.bgColor,
                  }}
                  title={`${st.label} 进度条色: ${st.barColor}`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Dark Sidebar Preview */}
        <div className="rounded-2xl border border-[#2f3d4a] bg-[#26313b] p-4 space-y-2.5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
              实时预览 · 深色侧边栏样式
            </span>
            <span className="text-[11px] text-slate-400">
              {activeScope === 'page' ? '无底色紧凑文字徽章' : '深底高对比胶囊'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 min-h-[34px] rounded-xl border border-white/10 bg-[#1e2831] p-2.5">
            {enabledItems.map((st, idx) => (
              <span key={`${st.key}-dark-${idx}`} className="inline-flex items-center gap-1.5">
                {st.separatorBefore && idx > 0 && (
                  <span className="h-4 w-px border-l border-dashed border-slate-600 mx-0.5" />
                )}
                {activeScope === 'page' ? (
                  <span
                    style={{ color: st.darkTextColor || st.textColor }}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-xs font-medium ${
                      st.isStrikethrough ? 'line-through' : ''
                    }`}
                  >
                    <span className="font-bold">{st.mark || '○'}</span>
                    <span>{st.label}</span>
                  </span>
                ) : (
                  <span
                    style={{
                      backgroundColor: st.bgColor,
                      color: st.textColor,
                      borderColor:
                        st.isFilled && st.borderColor === st.bgColor
                          ? 'rgba(255,255,255,0.32)'
                          : st.borderColor,
                    }}
                    className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-xs font-semibold leading-none ${
                      st.isStrikethrough ? 'border-dashed line-through' : ''
                    }`}
                  >
                    <span className="font-bold">{st.mark || '○'}</span>
                    <span>{st.label}</span>
                  </span>
                )}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-slate-400">
            点击下方任意状态行的「12 色预设调色盘」可一键配齐底色、文字色、深色栏高对比文字色与进度条色。
          </p>
        </div>
      </div>

      {orphanUsage.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
          <div className="text-[12px] font-semibold text-amber-900">存量状态迁移</div>
          <p className="text-[11px] text-amber-800">
            以下状态已删除或停用，但仍有数据处于该状态（显示为兜底灰色徽标）。可一键迁移到当前启用的状态。
          </p>
          {orphanUsage.map(u => (
            <div key={u.key} className="flex flex-wrap items-center gap-2 text-[12px]">
              <code className="rounded bg-white px-1.5 py-0.5 border border-amber-200">{u.key}</code>
              <span className="text-amber-900">{u.count} 条</span>
              <span className="text-amber-700">→</span>
              <select disabled={!config}
                value={migrateTargets[u.key] ?? ''}
                onChange={e => setMigrateTargets(prev => ({ ...prev, [u.key]: e.target.value }))}
                className="rounded-lg border border-amber-200 bg-white px-2 py-1"
              >
                <option value="">默认状态</option>
                {enabledItems.map(it => (
                  <option key={it.key} value={it.key}>
                    {it.label}（{it.key}）
                  </option>
                ))}
              </select>
              <Button
                variant="warning"
                disabled={!config || migratingKey !== null || isDirty}
                title={isDirty ? '请先保存当前配置' : undefined}
                onClick={() => void handleMigrate(u.key)}
              >
                {migratingKey === u.key ? '迁移中…' : '批量迁移'}
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Status Rows Editor */}
      <div className="space-y-2.5">
        {currentItems.map((item, idx) => {
          const isBuiltin = builtinSet.has(item.key);
          const isEnabled = item.enabled !== false;
          const isExpanded = expandedRowIdx === idx;
          const isMarkPickerOpen = markPickerRowIdx === idx;

          return (
            <div
              key={`${activeScope}-${idx}`}
              className={`rounded-2xl border bg-white transition ${
                !isEnabled
                  ? 'border-stone-200 bg-stone-50/70 opacity-65'
                  : item.isDefault
                    ? 'border-brand/50 shadow-2xs'
                    : 'border-line'
              }`}
            >
              {item.separatorBefore && (
                <div className="px-4 py-1 bg-amber-50/60 border-b border-dashed border-amber-200 text-[10.5px] font-medium text-amber-800 rounded-t-2xl">
                  ── 分组分隔线（菜单中在此状态上方显示虚线分隔） ──
                </div>
              )}

              <div className="p-3.5 sm:p-4 space-y-3">
                {/* Main Row Controls */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Reorder Up/Down */}
                  <div className="inline-flex flex-col rounded-lg border border-stone-200 bg-canvas overflow-hidden shrink-0">
                    <button aria-label="上移"
                      type="button"
                      disabled={!config || idx === 0}
                      onClick={() => handleMoveRow(idx, -1)}
                      title="上移"
                      className="px-1.5 py-0.5 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button aria-label="下移"
                      type="button"
                      disabled={!config || idx === currentItems.length - 1}
                      onClick={() => handleMoveRow(idx, 1)}
                      title="下移"
                      className="px-1.5 py-0.5 border-t border-stone-200 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Enable / Disable Toggle */}
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none shrink-0">
                    <input disabled={!config}
                      type="checkbox"
                      checked={isEnabled}
                      onChange={() => handleToggleEnabled(idx)}
                      className="rounded border-stone-300 text-brand focus:ring-brand"
                    />
                    <span className="text-[11px] font-semibold text-stone-600">启用</span>
                  </label>

                  {/* Default Radio */}
                  <label
                    className="inline-flex items-center gap-1 cursor-pointer select-none rounded-lg border border-stone-200 bg-canvas px-2 py-1 shrink-0"
                    title="新建版本/需求/页面时的默认初始状态"
                  >
                    <input disabled={!config}
                      type="radio"
                      name={`default-status-${activeScope}`}
                      checked={Boolean(item.isDefault)}
                      onChange={() => handleSetDefault(idx)}
                      className="border-stone-300 text-brand focus:ring-brand"
                    />
                    <span className="text-[11px] font-semibold text-stone-700">默认初始态</span>
                  </label>

                  {usageCount(item.key) > 0 && (
                    <span
                      className="inline-flex items-center rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10.5px] font-medium text-sky-800 shrink-0"
                      title="当前处于该状态的数据条数"
                    >
                      {usageCount(item.key)} 条在用
                    </span>
                  )}
                  {item.allowedRoles && item.allowedRoles.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10.5px] font-medium text-violet-800 shrink-0">
                      <Lock className="w-3 h-3" />
                      限 {item.allowedRoles.length} 个角色
                    </span>
                  )}

                  {/* Symbol Mark Picker */}
                  <div className="relative shrink-0">
                    <Button
                      disabled={!config}
                      onClick={() => setMarkPickerRowIdx(isMarkPickerOpen ? null : idx)}
                      title="点击选择符号图标"
                    >
                      <span className="text-sm leading-none">{item.mark || '○'}</span>
                      <ChevronDown className="w-3 h-3 text-stone-400" />
                    </Button>

                    {isMarkPickerOpen && (
                      <div className="ui-pop origin-top-left absolute left-0 top-full mt-1.5 z-30 w-60 rounded-xl border border-line bg-white p-2.5 shadow-xl space-y-2">
                        <div className="text-[11px] font-semibold text-stone-500">快捷选择符号图标</div>
                        <div className="grid grid-cols-5 gap-1">
                          {QUICK_MARKS.map(mk => (
                            <button
                              key={mk}
                              type="button"
                              onClick={() => {
                                updateItemAt(idx, { mark: mk });
                                setMarkPickerRowIdx(null);
                              }}
                              className={`h-8 rounded-lg border text-sm font-bold transition ${
                                item.mark === mk
                                  ? 'border-brand bg-brand-soft text-brand-ink'
                                  : 'border-stone-200 bg-white hover:bg-stone-50 text-stone-800'
                              }`}
                            >
                              {mk}
                            </button>
                          ))}
                        </div>
                        <div className="pt-1 border-t border-stone-100">
                          <input disabled={!config}
                            type="text"
                            value={item.mark ?? ''}
                            maxLength={4}
                            onChange={e => updateItemAt(idx, { mark: e.target.value })}
                            placeholder="自定义符号（如 ★）"
                            className="w-full rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-800 focus:border-brand focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Label Input */}
                  <div className="flex items-center gap-1.5">
                    <input disabled={!config}
                      type="text"
                      value={item.label}
                      onChange={e => updateItemAt(idx, { label: e.target.value })}
                      placeholder="状态名称（如：UI走查中）"
                      className="w-32 sm:w-36 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-900 focus:border-brand focus:outline-none"
                    />
                    <input disabled={!config}
                      type="text"
                      value={item.shortLabel ?? ''}
                      onChange={e => updateItemAt(idx, { shortLabel: e.target.value })}
                      placeholder="简写（可选）"
                      title="窄屏简写名称"
                      className="w-24 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-stone-700 focus:border-brand focus:outline-none"
                    />
                  </div>

                  {/* Key Input */}
                  <div className="relative flex items-center">
                    {isBuiltin ? (
                      <span
                        title="系统内置状态编码已锁定，保证历史数据与跨端协同兼容；可自由修改中文名称、图标和颜色，或取消勾选「启用」隐藏此状态"
                        className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-100 px-2.5 py-1.5 font-mono text-[11px] text-stone-500"
                      >
                        <Lock className="w-3 h-3 text-stone-400" />
                        <span>{item.key}</span>
                      </span>
                    ) : (
                      <input disabled={!config}
                        type="text"
                        value={item.key}
                        onChange={e =>
                          updateItemAt(idx, {
                            key: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                          })
                        }
                        placeholder="状态编码（如 ui_walkthrough）"
                        title="状态英文编码（仅限字母、数字、下划线或连字符）"
                        className="w-36 rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-stone-800 focus:border-brand focus:outline-none"
                      />
                    )}
                  </div>

                  {/* Live Single Row Pill Preview */}
                  <div className="ml-auto flex items-center gap-2">
                    <span
                      style={{
                        backgroundColor: item.bgColor,
                        color: item.textColor,
                        borderColor: item.borderColor,
                      }}
                      className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 text-xs font-semibold leading-none ${
                        item.isStrikethrough ? 'border-dashed line-through' : ''
                      }`}
                    >
                      <span className="font-bold">{item.mark || '○'}</span>
                      <span>{item.label || item.key}</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => setExpandedRowIdx(isExpanded ? null : idx)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                        isExpanded
                          ? 'border-brand bg-brand-soft text-brand-ink'
                          : 'border-stone-200 bg-white text-stone-600 hover:bg-canvas'
                      }`}
                    >
                      <Sliders className="w-3 h-3" />
                      <span>微调</span>
                      <ChevronDown data-open={isExpanded} className="ui-chevron ui-chevron-down w-3 h-3" />
                    </button>

                    {currentItems.length > 1 && (
                      <Button
                        variant="danger"
                        icon={Trash2}
                        iconOnly
                        disabled={!config}
                      onClick={() => handleDeleteRow(idx)}
                        title="移除此状态项"
                      />
                    )}
                  </div>
                </div>

                {/* 12 Curated Color Palettes Strip */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-medium text-stone-400 mr-1">快捷配色：</span>
                  {PRESET_PALETTES.map(pal => {
                    const selected =
                      item.bgColor.toLowerCase() === pal.bgColor.toLowerCase() &&
                      item.textColor.toLowerCase() === pal.textColor.toLowerCase();
                    return (
                      <button
                        key={pal.id}
                        type="button"
                        disabled={!config}
                      onClick={() => handleApplyPalette(idx, pal)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                          selected
                            ? 'border-stone-900 bg-stone-900 text-white shadow-2xs'
                            : 'border-stone-200 bg-canvas/70 text-stone-700 hover:bg-stone-100'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: pal.swatch }}
                        />
                        <span>{pal.name}</span>
                        {selected && <Check className="w-2.5 h-2.5" />}
                      </button>
                    );
                  })}
                </div>

                {/* Expandable Fine-Tuning Drawer */}
                <Collapse open={isExpanded} lazy>
                  <div className="mt-2 rounded-xl border border-stone-200 bg-canvas/70 p-3.5 space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          背景色
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input disabled={!config}
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(item.bgColor) ? item.bgColor : '#edf1f4'}
                            onChange={e => updateItemAt(idx, { bgColor: e.target.value })}
                            className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
                          />
                          <input disabled={!config}
                            type="text"
                            value={item.bgColor}
                            onChange={e => updateItemAt(idx, { bgColor: e.target.value })}
                            className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          文字色
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input disabled={!config}
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(item.textColor) ? item.textColor : '#52606b'}
                            onChange={e => updateItemAt(idx, { textColor: e.target.value })}
                            className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
                          />
                          <input disabled={!config}
                            type="text"
                            value={item.textColor}
                            onChange={e => updateItemAt(idx, { textColor: e.target.value })}
                            className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          边框色
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input disabled={!config}
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(item.borderColor) ? item.borderColor : '#cbd4dc'}
                            onChange={e => updateItemAt(idx, { borderColor: e.target.value })}
                            className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
                          />
                          <input disabled={!config}
                            type="text"
                            value={item.borderColor}
                            onChange={e => updateItemAt(idx, { borderColor: e.target.value })}
                            className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          进度条色
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input disabled={!config}
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(item.barColor) ? item.barColor : '#64748b'}
                            onChange={e => updateItemAt(idx, { barColor: e.target.value })}
                            className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
                          />
                          <input disabled={!config}
                            type="text"
                            value={item.barColor}
                            onChange={e => updateItemAt(idx, { barColor: e.target.value })}
                            className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          深色栏文字
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input disabled={!config}
                            type="color"
                            value={
                              item.darkTextColor && /^#[0-9a-fA-F]{6}$/.test(item.darkTextColor)
                                ? item.darkTextColor
                                : '#c3ced8'
                            }
                            onChange={e => updateItemAt(idx, { darkTextColor: e.target.value })}
                            className="h-7 w-7 rounded border border-stone-200 bg-white cursor-pointer"
                          />
                          <input disabled={!config}
                            type="text"
                            value={item.darkTextColor ?? ''}
                            onChange={e => updateItemAt(idx, { darkTextColor: e.target.value })}
                            className="w-full rounded-lg border border-stone-200 bg-white px-2 py-1 font-mono text-[11px] text-stone-800"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Visual Flags */}
                    <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-stone-200/80 text-xs">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input disabled={!config}
                          type="checkbox"
                          checked={Boolean(item.isFilled)}
                          onChange={e => {
                            const nextFilled = e.target.checked;
                            updateItemAt(idx, {
                              isFilled: nextFilled,
                              ...(nextFilled
                                ? { textColor: '#ffffff', bgColor: item.barColor || item.bgColor, borderColor: item.barColor || item.bgColor }
                                : {}),
                            });
                          }}
                          className="rounded border-stone-300 text-brand focus:ring-brand"
                        />
                        <span className="font-medium text-stone-700">
                          实心高亮样式（关闭则为柔和浅底）
                        </span>
                      </label>

                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input disabled={!config}
                          type="checkbox"
                          checked={Boolean(item.isStrikethrough)}
                          onChange={e => updateItemAt(idx, { isStrikethrough: e.target.checked })}
                          className="rounded border-stone-300 text-brand focus:ring-brand"
                        />
                        <span className="font-medium text-stone-700">
                          删除线样式（废弃/取消态）
                        </span>
                      </label>

                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input disabled={!config}
                          type="checkbox"
                          checked={Boolean(item.separatorBefore)}
                          onChange={e => updateItemAt(idx, { separatorBefore: e.target.checked })}
                          className="rounded border-stone-300 text-brand focus:ring-brand"
                        />
                        <span className="font-medium text-stone-700">
                          上方显示分组分隔线
                        </span>
                      </label>
                    </div>

                    {!isBuiltin && savedKeys.has(item.key) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-stone-500">
                        <span>修改状态编码会同时迁移所有处于该状态的数据（{usageCount(item.key)} 条）。</span>
                        <Button
                          disabled={!config || isDirty || saving}
                          title={isDirty ? '请先保存当前修改' : undefined}
                          onClick={() => void handleRenameKey(item.key)}
                        >
                          修改编码
                        </Button>
                      </div>
                    )}

                    {memberRoles.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-semibold text-stone-600">
                          可设置该状态的角色（不勾选 = 所有有改状态权限的角色；管理员始终可用）
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                          {memberRoles.map(role => {
                            const checked = (item.allowedRoles ?? []).includes(role.key);
                            return (
                              <label key={role.key} className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11.5px]">
                                <input disabled={!config}
                                  type="checkbox"
                                  checked={checked}
                                  onChange={e => {
                                    const current = item.allowedRoles ?? [];
                                    const next = e.target.checked
                                      ? [...current, role.key]
                                      : current.filter(k => k !== role.key);
                                    updateItemAt(idx, { allowedRoles: next.length > 0 ? next : undefined });
                                  }}
                                  className="rounded border-stone-300 text-brand focus:ring-brand"
                                />
                                <span className="text-stone-700">{role.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </Collapse>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
