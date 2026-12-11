import { useConfigAccess } from '../../components/workbench-access';
import { confirmMessage, promptAction } from '../../components/ui/feedback';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { errorText, type ProjectStatusConfigs, type ProjectSummary, type StatusItemConfig, type StatusScope } from '@persim/shared';
import { api } from '../../lib/api';
import {
  BUILTIN_KEYS,
  PRESET_PALETTES,
  SCOPE_META,
  cloneConfigs,
  type ColorPalettePreset,
  type StatusUsage,
} from './status-config-presets';
import { StatusScopeHeader } from './status-config/StatusScopeHeader';
import { StatusPreviewBars } from './status-config/StatusPreviewBars';
import { OrphanStatusMigrationCard } from './status-config/OrphanStatusMigrationCard';
import { StatusRowCard } from './status-config/StatusRowCard';

interface StatusConfigTabProps {
  project: ProjectSummary;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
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
      onNotify(errorText(err, '加载状态配置失败'), 'error');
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
      onNotify(errorText(err, '修改编码失败'), 'error');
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
      onNotify(errorText(err, '迁移失败'), 'error');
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
      onNotify(errorText(err, '恢复默认失败'), 'error');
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
      onNotify(errorText(err, '保存状态配置失败'), 'error');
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

  const builtinSet = BUILTIN_KEYS[activeScope];

  return (
    <div className="space-y-5">
      {!config && <p className="text-xs text-stone-500">仅管理员或产品经理可修改状态配置。</p>}

      <StatusScopeHeader
        canEdit={config}
        activeScope={activeScope}
        configs={configs}
        saving={saving}
        isDirty={isDirty}
        onSelectScope={scope => {
          setActiveScope(scope);
          setExpandedRowIdx(null);
          setMarkPickerRowIdx(null);
        }}
        onSyncPageFromRequirement={handleSyncPageFromRequirement}
        onResetScopeDefault={() => void handleResetScopeDefault()}
        onAddCustomStatus={handleAddCustomStatus}
        onSaveAll={() => void handleSaveAll()}
      />

      <StatusPreviewBars activeScope={activeScope} enabledItems={enabledItems} />

      <OrphanStatusMigrationCard
        canEdit={config}
        orphanUsage={orphanUsage}
        enabledItems={enabledItems}
        migrateTargets={migrateTargets}
        migratingKey={migratingKey}
        isDirty={isDirty}
        onChangeTarget={(fromKey, targetKey) =>
          setMigrateTargets(prev => ({ ...prev, [fromKey]: targetKey }))
        }
        onMigrate={fromKey => void handleMigrate(fromKey)}
      />

      <div className="space-y-2.5">
        {currentItems.map((item, idx) => (
          <StatusRowCard
            key={`${activeScope}-${idx}`}
            activeScope={activeScope}
            item={item}
            idx={idx}
            totalCount={currentItems.length}
            canEdit={config}
            isBuiltin={builtinSet.has(item.key)}
            isSavedKey={savedKeys.has(item.key)}
            usageCount={usageCount(item.key)}
            isDirty={isDirty}
            saving={saving}
            isExpanded={expandedRowIdx === idx}
            isMarkPickerOpen={markPickerRowIdx === idx}
            memberRoles={memberRoles}
            onMoveRow={handleMoveRow}
            onToggleEnabled={handleToggleEnabled}
            onSetDefault={handleSetDefault}
            onToggleMarkPicker={rowIdx =>
              setMarkPickerRowIdx(markPickerRowIdx === rowIdx ? null : rowIdx)
            }
            onCloseMarkPicker={() => setMarkPickerRowIdx(null)}
            onToggleExpanded={rowIdx =>
              setExpandedRowIdx(expandedRowIdx === rowIdx ? null : rowIdx)
            }
            onPatchItem={updateItemAt}
            onApplyPalette={handleApplyPalette}
            onDeleteRow={handleDeleteRow}
            onRenameKey={key => void handleRenameKey(key)}
          />
        ))}
      </div>
    </div>
  );
}
