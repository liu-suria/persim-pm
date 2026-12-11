import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Layers,
  Loader2,
  Palette,
  Save,
} from 'lucide-react';
import {
  UI_DERIVED_KEYS,
  errorText,
  getStylePresetById,
  resolveUiTokens,
  type ProjectSummary,
  type StylePreset,
} from '@persim/shared';
import { TokenPalette } from './TokenPalette';
import { StylePresetPicker } from './StylePresetPicker';
import { DesignMdBar } from './DesignMdBar';
import {
  api,
  type EndpointDesignTokens,
  type EndpointStyleKitItem,
  type ProjectStyleKitResponse,
} from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { confirmMessage } from '../../components/ui/feedback';
import { useUnsavedChangesGuard } from '../../components/UnsavedChangesProvider';
import { copyText } from '../../lib/clipboard';
import { useFlash } from '../../hooks/useFlash';
import { GeometryNotesCard } from './style-kit/GeometryNotesCard';
import { StyleKitPreviewPanel } from './style-kit/StyleKitPreviewPanel';

interface StyleKitTabProps {
  project: ProjectSummary;
  initialEndpointId?: string;
  onEndpointChange?: (endpointId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export function StyleKitTab({ project, initialEndpointId, onEndpointChange, onNotify }: StyleKitTabProps) {
  const [data, setData] = useState<ProjectStyleKitResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedEpId, setSelectedEpId] = useState<string>(initialEndpointId ?? '');
  const [saving, setSaving] = useState(false);
  const savingRequest = useRef(false);
  const [readError, setReadError] = useState('');
  const [readAttempt, retryRead] = useState(0);
  const [copiedGuide, flashCopiedGuide] = useFlash(false);

  // Editable state for currently selected endpoint
  const [presetKey, setPresetKey] = useState('enterprise_admin');
  const [tokens, setTokens] = useState<Record<string, unknown> | null>(null);
  const [manualKeys, setManualKeys] = useState<string[]>([]);
  const [customCss, setCustomCss] = useState('');
  const [componentNotes, setComponentNotes] = useState('');

  useEffect(() => {
    let live = true;
    setLoading(true);
    setReadError('');
    api.getProjectStyleKit(project.id).then(res => {
      if (!live) return;
      setData(res);
      setSelectedEpId(current => res.endpoints.some(e => e.endpoint.id === current)
        ? current : res.endpoints[0]?.endpoint.id ?? '');
    }).catch(err => {
      if (live) setReadError(errorText(err, '加载产品端样式库失败'));
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, [project.id, readAttempt]);

  const activeItem: EndpointStyleKitItem | null = useMemo(
    () => data?.endpoints.find((e) => e.endpoint.id === selectedEpId) ?? null,
    [data, selectedEpId]
  );

  useEffect(() => {
    if (!activeItem) return;
    setPresetKey(activeItem.styleKit.presetKey);
    setTokens({ ...activeItem.styleKit.tokens });
    setManualKeys([...(activeItem.styleKit.manualKeys ?? [])]);
    setCustomCss(activeItem.styleKit.customCss || '');
    setComponentNotes(activeItem.styleKit.componentNotes || '');
  }, [activeItem]);

  // Unsaved edits for this endpoint (switching endpoints reloads the saved values).
  const isDirty = Boolean(
    activeItem &&
      (presetKey !== activeItem.styleKit.presetKey ||
        JSON.stringify(tokens) !== JSON.stringify(activeItem.styleKit.tokens) ||
        JSON.stringify(manualKeys) !== JSON.stringify(activeItem.styleKit.manualKeys ?? []) ||
        customCss !== (activeItem.styleKit.customCss || '') ||
        componentNotes !== (activeItem.styleKit.componentNotes || ''))
  );
  useUnsavedChangesGuard(`style-kit:${project.id}`, isDirty, '视觉风格套件');

  const switchEndpoint = async (epId: string) => {
    if (epId === selectedEpId) return;
    if (
      isDirty &&
      !(await confirmMessage('当前产品端的样式改动还没保存，切换会丢失修改？', {
        confirmLabel: '放弃修改并切换',
        cancelLabel: '留下继续编辑',
        danger: true,
      }))
    )
      return;
    setSelectedEpId(epId);
    onEndpointChange?.(epId);
  };

  const handleApplyStylePreset = (preset: StylePreset) => {
    setPresetKey(preset.id);
    setTokens(prev => {
      const next: Record<string, unknown> = { ...(prev ?? {}) };
      for (const k of UI_DERIVED_KEYS) {
        delete next[k];
      }
      return { ...next, ...preset.baseTokens };
    });
    setManualKeys([]);
    onNotify(`已套用预设「${preset.name}」，点击保存即可生效`, 'info');
  };

  const handleSave = async () => {
    if (!activeItem || !tokens || savingRequest.current) return;
    savingRequest.current = true;
    setSaving(true);
    try {
      const res = await api.saveEndpointStyleKit(project.id, activeItem.endpoint.id, {
        presetKey,
        tokens,
        manualKeys,
        customCss,
        componentNotes,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              endpoints: prev.endpoints.map((item) =>
                item.endpoint.id === activeItem.endpoint.id
                  ? {
                      ...item,
                      endpoint: { ...item.endpoint, brandColor: res.styleKit.tokens.primary },
                      styleKit: res.styleKit,
                      compiledCss: res.compiledCss,
                      mcpGuide: res.mcpGuide,
                    }
                  : item
              ),
            }
          : prev
      );
      onNotify(
        `「${activeItem.endpoint.name}」样式库已保存，本产品端所有原型页与协作工单已同步生效`,
        'success'
      );
    } catch (err) {
      onNotify(errorText(err, '保存样式库失败'), 'error');
    } finally {
      savingRequest.current = false;
      setSaving(false);
    }
  };

  const handleCopyGuide = async () => {
    if (!activeItem) return;
    try {
      if (!(await copyText(activeItem.mcpGuide))) throw new Error('复制失败');
      flashCopiedGuide(true);
      onNotify('已复制本端 AI 标准组件规范速查表', 'success');
    } catch {
      onNotify('复制失败，请手动选中复制', 'error');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-stone-400">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载产品端样式库...
      </div>
    );
  }

  if (readError) {
    return <div className="space-y-2 rounded-xl border border-line bg-white p-4">
      <p role="alert">{readError}</p>
      <Button onClick={() => retryRead(n => n + 1)}>重新读取视觉风格套件</Button>
    </div>;
  }

  if (!data || data.endpoints.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-10 text-center space-y-2">
        <Layers className="mx-auto h-8 w-8 text-stone-300" />
        <div className="text-sm font-semibold text-stone-700">当前项目尚未配置多端</div>
        <p className="text-xs text-stone-500">
          请先在「产品端配置」Tab 中添加运营后台、小程序或 App 端，再为每个产品端固化专属样式库与组件规范。
        </p>
      </div>
    );
  }

  if (!tokens || !activeItem) return null;
  const resolvedSet = resolveUiTokens(activeItem.endpoint.kind, {
    values: tokens,
    manualKeys,
    fontSizes: tokens.fontSizes,
    spacing: tokens.spacing
  });
  const t = resolvedSet.tokens as unknown as EndpointDesignTokens;

  return (
    <fieldset disabled={saving} className="min-w-0 space-y-5">
      {/* Top Banner + Endpoint Switcher */}
      <div className="rounded-2xl border border-stone-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-brand" />
              <h2 className="text-sm font-bold text-stone-900">
                项目专属产品端样式库与标准组件规范（同端防跑偏引擎）
              </h2>
            </div>
            <p className="mt-1 text-xs text-stone-500">
              每个产品端独立锁定主色、背景色、圆角、控件高度与表格密度。保存后系统会自动注入到本产品端所有原型页面并同步下发给协作工单，确保同一端出品高度稳定统一。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={() => void handleCopyGuide()}>
              {copiedGuide ? (
                <Check className="ui-check h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              复制 AI 组件规范
            </Button>
            <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {isDirty ? '保存并同步（有未保存修改）' : '保存并同步本产品端页面'}
            </Button>
          </div>
        </div>

        {/* Endpoint Pills */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {data.endpoints.map((item) => {
            const active = item.endpoint.id === selectedEpId;
            return (
              <button
                key={item.endpoint.id}
                type="button"
                onClick={() => void switchEndpoint(item.endpoint.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-stone-200 bg-stone-50/70 text-stone-700 hover:bg-white'
                }`}
              >
                <span
                  className="h-3 w-3 rounded-full border border-black/10"
                  style={{ backgroundColor: item.styleKit.tokens.primary }}
                />
                <span>{item.endpoint.name}</span>
                <span className="font-mono text-[10px] opacity-65">{item.endpoint.code}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split: Left Token Controls + Right Live Component Sandbox */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Controls (5 cols) */}
        <div className="xl:col-span-5 space-y-4">
          <StylePresetPicker
            activePresetId={presetKey}
            onApplyPreset={handleApplyStylePreset}
          />

          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-xs font-bold text-stone-900">端配色</div>
              <span className="text-[11px] leading-relaxed text-stone-400">★ 为基础色，其余自动派生（可单独改）</span>
            </div>
            <DesignMdBar
              projectName={project.name}
              endpointName={activeItem.endpoint.name}
              endpointCode={activeItem.endpoint.code}
              endpointKind={activeItem.endpoint.kind}
              resolved={resolvedSet}
              presetName={getStylePresetById(presetKey)?.name ?? data.presets[presetKey]?.label}
              extraNotes={componentNotes}
              onNotify={onNotify}
            />
            <TokenPalette
              resolved={resolvedSet}
              rawValues={tokens}
              manualKeys={manualKeys}
              onSetBase={(key, value) => setTokens(prev => (prev ? { ...prev, [key]: value } : prev))}
              onOverride={(key, value) => {
                setTokens(prev => (prev ? { ...prev, [key]: value } : prev));
                setManualKeys(prev => (prev.includes(key) ? prev : [...prev, key]));
              }}
              onRestore={key => setManualKeys(prev => prev.filter(k => k !== key))}
            />
          </div>

          <GeometryNotesCard
            tokens={t}
            componentNotes={componentNotes}
            customCss={customCss}
            onPatchToken={(patch) => setTokens((prev) => (prev ? { ...prev, ...patch } : prev))}
            onChangeComponentNotes={setComponentNotes}
            onChangeCustomCss={setCustomCss}
          />
        </div>

        <StyleKitPreviewPanel
          endpointName={activeItem.endpoint.name}
          endpointKind={activeItem.endpoint.kind}
          tokens={t}
          onNotify={onNotify}
        />
      </div>
    </fieldset>
  );
}
