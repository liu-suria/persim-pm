import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Layers,
  Loader2,
  Palette,
  Save,
  Sparkles,
} from 'lucide-react';
import { UI_DERIVED_KEYS, resolveUiTokens, type ProjectSummary } from '@persim/shared';
import { TokenPalette } from './TokenPalette';
import { AtomicControlGallery } from '../../components/AtomicControlGallery';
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
import { errorText } from '@persim/shared';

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
  const [showAdvancedCss, setShowAdvancedCss] = useState(false);

  // Live preview sandbox interactive states
  const [previewMoreFilters, setPreviewMoreFilters] = useState(false);
  const [previewTab, setPreviewTab] = useState<'all' | 'pending' | 'done'>('all');
  const [previewRadio, setPreviewRadio] = useState<'a' | 'b'>('a');
  const [previewSwitch, setPreviewSwitch] = useState(true);
  const [previewMode, setPreviewMode] = useState<'controls' | 'sandbox'>('controls');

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

  const handleApplyPreset = (key: string) => {
    if (!data?.presets[key]) return;
    setPresetKey(key);
    setTokens(prev => ({ ...(prev ?? {}), ...data.presets[key].tokens }));
    setManualKeys(Object.keys(data.presets[key].tokens).filter(k => UI_DERIVED_KEYS.includes(k)));
    onNotify(`已套用预设「${data.presets[key].label}」，点击保存即可生效`, 'info');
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

  const cellPad =
    t.tableDensity === 'compact'
      ? '6px 10px'
      : t.tableDensity === 'comfortable'
        ? '12px 14px'
        : '9px 12px';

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
          {/* Quick Presets */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-stone-900">
              <Sparkles className="h-3.5 w-3.5 text-brand" />
              一键套用基础风格预设
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {Object.entries(data.presets).map(([key, preset]) => {
                const isSelected = presetKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleApplyPreset(key)}
                    className={`rounded-xl border p-2.5 text-left transition ${
                      isSelected
                        ? 'border-brand bg-brand-soft/60'
                        : 'border-stone-200 bg-stone-50/50 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{ backgroundColor: preset.tokens.primary }}
                      />
                      <span className="text-xs font-semibold text-stone-800 truncate">
                        {preset.label}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-stone-500">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Color Palette Tokens */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-xs font-bold text-stone-900">端配色</div>
              <span className="text-[11px] leading-relaxed text-stone-400">★ 为基础色，其余自动派生（可单独改）</span>
            </div>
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

          {/* Layout & Control Geometry */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4 space-y-3">
            <div className="text-xs font-bold text-stone-900">控件圆角、高度与列表密度</div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="mb-1 text-[11px] text-stone-500">圆角风格</div>
                <select
                  value={t.radius}
                  onChange={(e) =>
                    setTokens((prev) => (prev ? { ...prev, radius: e.target.value } : prev))
                  }
                  className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="4px">4px · 利落紧凑</option>
                  <option value="6px">6px · 经典后台</option>
                  <option value="8px">8px · 现代柔和</option>
                  <option value="12px">12px · 亲和圆润</option>
                </select>
              </div>
              <div>
                <div className="mb-1 text-[11px] text-stone-500">按钮 / 输入框高度</div>
                <select
                  value={t.controlHeight}
                  onChange={(e) =>
                    setTokens((prev) => (prev ? { ...prev, controlHeight: e.target.value } : prev))
                  }
                  className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="30px">30px · 紧凑型</option>
                  <option value="34px">34px · 标准型</option>
                  <option value="38px">38px · 宽松/移动端</option>
                </select>
              </div>
              <div>
                <div className="mb-1 text-[11px] text-stone-500">列表 / 表格密度</div>
                <select
                  value={t.tableDensity}
                  onChange={(e) =>
                    setTokens((prev) => (prev ? { ...prev, tableDensity: e.target.value } : prev))
                  }
                  className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="compact">紧凑（高信息密度）</option>
                  <option value="normal">标准（均衡留白）</option>
                  <option value="comfortable">宽松（易点击阅读）</option>
                </select>
              </div>
              <div>
                <div className="mb-1 text-[11px] text-stone-500">卡片阴影</div>
                <select
                  value={t.shadowStyle}
                  onChange={(e) =>
                    setTokens((prev) => (prev ? { ...prev, shadowStyle: e.target.value } : prev))
                  }
                  className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="none">无阴影（纯描边）</option>
                  <option value="subtle">轻阴影（推荐）</option>
                  <option value="elevated">立体阴影（卡片感）</option>
                </select>
              </div>
            </div>

            <div className="pt-1">
              <label className="mb-1 block text-[11px] font-medium text-stone-600">
                本端专属组件约定（自动注入协作工单）
              </label>
              <textarea
                rows={2}
                value={componentNotes}
                onChange={(e) => setComponentNotes(e.target.value)}
                placeholder="例如：所有金额统一右对齐保留两位小数；删除操作必须使用二次确认弹窗；列表操作列最多放 3 个按钮..."
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-xs text-stone-800 focus:border-brand focus:outline-none"
              />
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowAdvancedCss((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 hover:text-stone-800"
              >
                <Code2 className="h-3.5 w-3.5" />
                {showAdvancedCss ? '收起高级自定义 CSS' : '展开高级自定义补充 CSS（可选）'}
              </button>
              {showAdvancedCss && (
                <textarea
                  rows={4}
                  value={customCss}
                  onChange={(e) => setCustomCss(e.target.value)}
                  placeholder="/* 可补充本项目专属组件样式类，将自动注入本产品端所有页面 */"
                  className="mt-2 w-full rounded-xl border border-stone-200 bg-stone-950 px-3 py-2 font-mono text-[11px] text-emerald-300 focus:outline-none"
                />
              )}
            </div>
          </div>
        </div>

        {/* Right: Live Interactive Atomic Control Library & Component Sandbox (7 cols) */}
        <div className="xl:col-span-7 rounded-2xl border border-stone-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-3 bg-stone-50/70">
            <div className="text-xs font-bold text-stone-800">
              端级控件库与实时预览 · {activeItem.endpoint.name}
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-stone-200/70 p-0.5">
              <button
                type="button"
                onClick={() => setPreviewMode('controls')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  previewMode === 'controls'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                原子控件库 (10 类)
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('sandbox')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  previewMode === 'sandbox'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                表单/表格沙盒
              </button>
            </div>
          </div>

          {previewMode === 'controls' ? (
            <div className="p-4">
              <AtomicControlGallery
                palette={{
                  primary: t.primary,
                  primarySoft: t.primarySoft,
                  onPrimary: String(t.onPrimary ?? '#ffffff'),
                  bg: t.bg,
                  cardBg: t.cardBg,
                  headerBg: typeof t.headerBg === 'string' ? t.headerBg : undefined,
                  border: t.border,
                  textPrimary: t.textPrimary,
                  textSecondary: t.textSecondary,
                  success: t.success,
                  successSoft: typeof t.successSoft === 'string' ? t.successSoft : undefined,
                  warning: t.warning,
                  warningSoft: typeof t.warningSoft === 'string' ? t.warningSoft : undefined,
                  danger: t.danger,
                  dangerSoft: typeof t.dangerSoft === 'string' ? t.dangerSoft : undefined,
                  radius: t.radius,
                }}
                endpointKind={activeItem.endpoint.kind}
                endpointName={activeItem.endpoint.name}
                onNotify={onNotify}
              />
            </div>
          ) : (
          <div
            className="design-token-preview p-5 space-y-4 transition-colors"
            style={{
              backgroundColor: t.bg,
              color: t.textPrimary,
              fontSize: '13px',
            }}
          >
            {/* 1. Buttons & Badges Preview */}
            <div
              className="p-4 space-y-3"
              style={{
                backgroundColor: t.cardBg,
                border: `1px solid ${t.border}`,
                borderRadius: t.radius,
                boxShadow:
                  t.shadowStyle === 'none'
                    ? 'none'
                    : t.shadowStyle === 'elevated'
                      ? '0 4px 14px rgba(28,25,23,0.08)'
                      : '0 1px 3px rgba(28,25,23,0.05)',
              }}
            >
              <div className="text-xs font-semibold" style={{ color: t.textSecondary }}>
                标准按钮 & 状态徽章（.ui-btn / .ui-badge）
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    backgroundColor: t.primary,
                    color: String(t.onPrimary ?? '#ffffff'),
                    padding: '0 14px',
                    fontWeight: 600,
                    fontSize: '12px',
                  }}
                >
                  主操作按钮
                </button>
                <button
                  type="button"
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    backgroundColor: t.primarySoft,
                    color: t.primary,
                    padding: '0 14px',
                    fontWeight: 600,
                    fontSize: '12px',
                  }}
                >
                  次级强调按钮
                </button>
                <button
                  type="button"
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    backgroundColor: t.cardBg,
                    color: t.textPrimary,
                    border: `1px solid ${t.border}`,
                    padding: '0 14px',
                    fontSize: '12px',
                  }}
                >
                  默认线框按钮
                </button>
                <button
                  type="button"
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    backgroundColor: '#FEF2F2',
                    color: t.danger,
                    border: '1px solid #FECACA',
                    padding: '0 14px',
                    fontSize: '12px',
                  }}
                >
                  危险删除
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{ backgroundColor: t.primarySoft, color: t.primary }}
                >
                  品牌高亮
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{ backgroundColor: '#ECFDF5', color: t.success }}
                >
                  已完成
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{ backgroundColor: '#FFFBEB', color: t.warning }}
                >
                  待审核
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{ backgroundColor: '#FEF2F2', color: t.danger }}
                >
                  异常预警
                </span>
              </div>
            </div>

            {/* 2. Filter Bar (Inline Expandable SOP) + Radio/Checkbox/Switch */}
            <div
              className="p-4 space-y-3"
              style={{
                backgroundColor: t.cardBg,
                border: `1px solid ${t.border}`,
                borderRadius: t.radius,
              }}
            >
              <div className="text-xs font-semibold" style={{ color: t.textSecondary }}>
                标准筛选栏（原地展开更多条件 SOP）& 单选 / 多选 / 开关
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="搜索单号 / 关键词..."
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    border: `1px solid ${t.border}`,
                    backgroundColor: t.cardBg,
                    padding: '0 10px',
                    fontSize: '12px',
                    width: '170px',
                  }}
                />
                <select
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    border: `1px solid ${t.border}`,
                    backgroundColor: t.cardBg,
                    padding: '0 10px',
                    fontSize: '12px',
                  }}
                >
                  <option>全部业务状态</option>
                  <option>待派单</option>
                  <option>履约中</option>
                </select>
                <button
                  type="button"
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    backgroundColor: t.primary,
                    color: String(t.onPrimary ?? '#ffffff'),
                    padding: '0 12px',
                    fontSize: '12px',
                    fontWeight: 600,
                  }}
                >
                  查询
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMoreFilters((v) => !v)}
                  style={{
                    height: t.controlHeight,
                    borderRadius: t.radius,
                    backgroundColor: previewMoreFilters ? t.primarySoft : t.cardBg,
                    color: previewMoreFilters ? t.primary : t.textSecondary,
                    border: `1px solid ${previewMoreFilters ? t.primary : t.border}`,
                    padding: '0 10px',
                    fontSize: '12px',
                  }}
                >
                  {previewMoreFilters ? '收起条件 ▴' : '更多条件 ▾'}
                </button>
              </div>

              {previewMoreFilters && (
                <div
                  className="flex flex-wrap items-center gap-2 pt-2.5"
                  style={{ borderTop: `1px dashed ${t.border}` }}
                >
                  <select
                    style={{
                      height: t.controlHeight,
                      borderRadius: t.radius,
                      border: `1px solid ${t.border}`,
                      padding: '0 10px',
                      fontSize: '12px',
                    }}
                  >
                    <option>全部来源渠道</option>
                    <option>小程序</option>
                    <option>人工录单</option>
                  </select>
                  <input
                    type="text"
                    placeholder="金额区间（元）"
                    style={{
                      height: t.controlHeight,
                      borderRadius: t.radius,
                      border: `1px solid ${t.border}`,
                      padding: '0 10px',
                      fontSize: '12px',
                      width: '130px',
                    }}
                  />
                </div>
              )}

              <div
                className="flex flex-wrap items-center gap-5 pt-2 text-xs"
                style={{ borderTop: `1px solid ${t.border}` }}
              >
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={previewRadio === 'a'}
                    onChange={() => setPreviewRadio('a')}
                    style={{ accentColor: t.primary }}
                  />
                  <span>单选：即时生效</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={previewRadio === 'b'}
                    onChange={() => setPreviewRadio('b')}
                    style={{ accentColor: t.primary }}
                  />
                  <span>定时生效</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" defaultChecked style={{ accentColor: t.primary }} />
                  <span>多选：同步通知客户</span>
                </label>
                <button
                  type="button"
                  onClick={() => setPreviewSwitch((v) => !v)}
                  className="inline-flex items-center gap-2"
                >
                  <span
                    className="relative inline-block h-4 w-8 rounded-full transition-colors"
                    style={{ backgroundColor: previewSwitch ? t.primary : '#CBD5E1' }}
                  >
                    <span
                      className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white transition-transform duration-[var(--dur-fast)] ease-[var(--ease-spring)] ${
                        previewSwitch ? 'translate-x-3.5' : 'translate-x-0'
                      }`}
                    />
                  </span>
                  <span>开关：{previewSwitch ? '开启' : '关闭'}</span>
                </button>
              </div>
            </div>

            {/* 3. Standard Tabs + Data Table */}
            <div
              className="overflow-hidden"
              style={{
                backgroundColor: t.cardBg,
                border: `1px solid ${t.border}`,
                borderRadius: t.radius,
              }}
            >
              <div
                className="flex items-center gap-1 px-3"
                style={{ borderBottom: `1px solid ${t.border}` }}
              >
                {(
                  [
                    { id: 'all', label: '全部工单 (128)' },
                    { id: 'pending', label: '待处理 (16)' },
                    { id: 'done', label: '已完成 (112)' },
                  ] as const
                ).map((tab) => {
                  const active = previewTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewTab(tab.id)}
                      className="px-3 py-2.5 text-xs font-medium transition"
                      style={{
                        color: active ? t.primary : t.textSecondary,
                        borderBottom: `2px solid ${active ? t.primary : 'transparent'}`,
                        fontWeight: active ? 600 : 500,
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr style={{ backgroundColor: t.bg, color: t.textSecondary }}>
                      <th style={{ padding: cellPad, textAlign: 'left', borderBottom: `1px solid ${t.border}` }}>
                        单号
                      </th>
                      <th style={{ padding: cellPad, textAlign: 'left', borderBottom: `1px solid ${t.border}` }}>
                        服务项目
                      </th>
                      <th style={{ padding: cellPad, textAlign: 'right', borderBottom: `1px solid ${t.border}` }}>
                        实付金额
                      </th>
                      <th style={{ padding: cellPad, textAlign: 'left', borderBottom: `1px solid ${t.border}` }}>
                        状态
                      </th>
                      <th style={{ padding: cellPad, textAlign: 'right', borderBottom: `1px solid ${t.border}` }}>
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { no: 'ORD-2026112301', name: '空调深度清洗（立式）', amt: '¥ 189.00', st: '履约中', color: t.primary, bg: t.primarySoft },
                      { no: 'ORD-2026112302', name: '油烟机拆洗保养', amt: '¥ 248.50', st: '已完成', color: t.success, bg: '#ECFDF5' },
                      { no: 'ORD-2026112303', name: '洗衣机排水异常检修', amt: '¥ 120.00', st: '待核销', color: t.warning, bg: '#FFFBEB' },
                    ].map((row, idx) => (
                      <tr key={row.no} style={{ borderBottom: idx < 2 ? `1px solid ${t.border}` : 'none' }}>
                        <td style={{ padding: cellPad, fontFamily: 'monospace', color: t.primary, fontWeight: 600 }}>
                          {row.no}
                        </td>
                        <td style={{ padding: cellPad }}>{row.name}</td>
                        <td style={{ padding: cellPad, textAlign: 'right', fontFamily: 'monospace', fontWeight: 600 }}>
                          {row.amt}
                        </td>
                        <td style={{ padding: cellPad }}>
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                            style={{ backgroundColor: row.bg, color: row.color }}
                          >
                            {row.st}
                          </span>
                        </td>
                        <td style={{ padding: cellPad, textAlign: 'right' }}>
                          <span style={{ color: t.primary, fontWeight: 600, cursor: 'pointer' }}>
                            详情
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          )}
        </div>
      </div>
    </fieldset>
  );
}
