import {
  ATOMIC_CONTROLS,
  UI_DERIVED_KEYS,
  UI_TOKEN_SPECS,
  compileAtomicControlsCss,
  normalizeHex,
  resolveUiTokens,
  uiTokenCssVars,
  type ResolvedTokenSet,
  type UiFontScale,
  type UiSpaceScale,
  type UiTokenAdjustment
} from '@persim/shared';

/**
 * Resolved endpoint tokens (v2.15 colour contract, see `@persim/shared` ui-tokens). Every key of
 * `UI_TOKEN_SPECS` is present after resolution; the named fields are the ones server code reads.
 */
export interface EndpointDesignTokens {
  [key: string]: unknown;
  primary: string;
  primaryHover: string;
  primarySoft: string;
  bg: string;
  cardBg: string;
  navBg: string;
  headerBg: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  radius: string;
  controlHeight: string;
  tableDensity: string;
  shadowStyle: string;
  fontSizes: UiFontScale;
  spacing: UiSpaceScale;
}

export interface EndpointStyleKit {
  endpointId: string;
  presetKey: string;
  tokens: EndpointDesignTokens;
  customCss: string;
  componentNotes: string;
  /** Derived tokens the user overrode by hand ("已手改"); the rest follow the formula. */
  manualKeys: string[];
  /** Text colours the contrast check had to adjust. */
  adjustments: UiTokenAdjustment[];
  updatedAt?: string;
}

export const STYLE_PRESETS: Record<
  string,
  { label: string; description: string; kind: 'desktop' | 'mobile'; tokens: Record<string, string> }
> = {
  enterprise_admin: {
    label: '经典精密后台（桌面推荐）',
    description: '高信息密度、白底灰背、清晰分割线与 6px 利落圆角，适合运营/服务商/ERP 后台',
    kind: 'desktop',
    tokens: {
      primary: '#F58212',
      bg: '#F4F6F9',
      cardBg: '#FFFFFF',
      navBg: '#FFFFFF',
      border: '#E5E7EB',
      textPrimary: '#1F2937',
      success: '#16A34A',
      warning: '#D97706',
      danger: '#DC2626',
      radius: '6px',
      controlHeight: '34px',
      tableDensity: 'compact',
      shadowStyle: 'subtle'
    }
  },
  modern_saas: {
    label: '现代清爽 SaaS（科技蓝）',
    description: '更柔和的 8px 圆角与标准表格留白，适合 B2B SaaS 与数据分析工作台',
    kind: 'desktop',
    tokens: {
      primary: '#2563EB',
      bg: '#F8FAFC',
      cardBg: '#FFFFFF',
      navBg: '#FFFFFF',
      border: '#E2E8F0',
      textPrimary: '#0F172A',
      success: '#10B981',
      warning: '#F59E0B',
      danger: '#EF4444',
      radius: '8px',
      controlHeight: '34px',
      tableDensity: 'normal',
      shadowStyle: 'subtle'
    }
  },
  mobile_consumer: {
    label: '轻量消费小程序 / C端 App',
    description: '12px 亲和圆角、38px 易点击大按钮与浅灰卡片底，适合消费者小程序与 H5',
    kind: 'mobile',
    tokens: {
      primary: '#F58212',
      bg: '#F5F6F8',
      cardBg: '#FFFFFF',
      navBg: '#FFFFFF',
      border: '#ECEEF2',
      textPrimary: '#18181B',
      success: '#16A34A',
      warning: '#EA580C',
      danger: '#E11D48',
      radius: '12px',
      controlHeight: '38px',
      tableDensity: 'comfortable',
      shadowStyle: 'elevated'
    }
  },
  mobile_worker: {
    label: '蓝领履约 / 师傅接单端',
    description: '高对比度强主按钮、清晰状态徽章，适合户外/现场单手高频操作',
    kind: 'mobile',
    tokens: {
      primary: '#059669',
      bg: '#F3F4F6',
      cardBg: '#FFFFFF',
      navBg: '#FFFFFF',
      border: '#E5E7EB',
      textPrimary: '#111827',
      success: '#059669',
      warning: '#D97706',
      danger: '#DC2626',
      radius: '8px',
      controlHeight: '38px',
      tableDensity: 'comfortable',
      shadowStyle: 'subtle'
    }
  }
};

export interface ResolvedEndpointTokens {
  tokens: EndpointDesignTokens;
  manualKeys: string[];
  adjustments: UiTokenAdjustment[];
}

/** Resolves stored/incoming values into the full token set (deterministic). */
export function resolveEndpointTokens(
  raw: unknown,
  kind: string,
  brandColor?: string | null,
  manualKeys: readonly string[] = []
): ResolvedEndpointTokens {
  const values: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
  if (!normalizeHex(values.primary) && normalizeHex(brandColor)) values.primary = brandColor;
  const set = resolveUiTokens(kind, { values, manualKeys, fontSizes: values.fontSizes, spacing: values.spacing });
  return {
    tokens: { ...set.tokens, fontSizes: set.fontSizes, spacing: set.spacing } as unknown as EndpointDesignTokens,
    manualKeys: set.manualKeys,
    adjustments: set.adjustments
  };
}

/** Resolve a partial style-kit edit identically for import previews and persisted updates. */
export function resolveStyleKitTokenPatch(
  ep: { kind: string; brand_color: string }, stored: EndpointStyleKit | undefined, incoming: Record<string, unknown>, manualKeys?: unknown
): ResolvedEndpointTokens {
  const derived = new Set<string>(UI_DERIVED_KEYS);
  let manual: string[];
  if (Array.isArray(manualKeys)) {
    manual = manualKeys.filter((k): k is string => typeof k === 'string' && derived.has(k));
  } else {
    const prev = stored?.tokens as Record<string, unknown> | undefined;
    manual = [...(stored?.manualKeys ?? [])];
    for (const k of derived) {
      if (k in incoming && JSON.stringify(incoming[k]) !== JSON.stringify(prev?.[k]) && !manual.includes(k)) manual.push(k);
    }
  }
  const merged: Record<string, unknown> = { ...(stored?.tokens ?? {}), ...incoming };
  for (const scale of ['fontSizes', 'spacing'] as const) {
    const inc = incoming[scale];
    if (inc && typeof inc === 'object' && !Array.isArray(inc)) merged[scale] = { ...(stored?.tokens[scale] ?? {}), ...(inc as object) };
  }
  return resolveEndpointTokens(merged, ep.kind, ep.brand_color, manual);
}

export function buildDefaultTokensForEndpoint(kind: string, brandColor?: string | null): EndpointDesignTokens {
  return resolveEndpointTokens({}, kind, brandColor).tokens;
}

export { UI_DERIVED_KEYS };

function toResolvedSet(tokens: EndpointDesignTokens): ResolvedTokenSet {
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(tokens)) if (typeof v === 'string') flat[k] = v;
  return { tokens: flat, fontSizes: tokens.fontSizes, spacing: tokens.spacing, manualKeys: [], adjustments: [] };
}

/**
 * Compile EndpointDesignTokens + optional customCss into a deterministic, non-destructive
 * Design System stylesheet (.ui-* standard component kit + :root CSS variables).
 * Safe to inject into ALL prototype pages without breaking legacy inline styles.
 */
export function compileDesignSystemCss(
  tokens: EndpointDesignTokens,
  customCss = ''
): string {
  const cellPad =
    tokens.tableDensity === 'compact'
      ? '7px 10px'
      : tokens.tableDensity === 'comfortable'
        ? '13px 14px'
        : '10px 12px';
  const shadow =
    tokens.shadowStyle === 'none'
      ? 'none'
      : tokens.shadowStyle === 'elevated'
        ? '0 4px 14px rgba(28, 25, 23, 0.08)'
        : '0 1px 3px rgba(28, 25, 23, 0.05)';

  return `/* Persim Standardized Endpoint Design System */
:root {
${uiTokenCssVars(toResolvedSet(tokens)).map(l => `  ${l}`).join('\n')}
  --ui-cell-pad: ${cellPad};
  --ui-shadow: ${shadow};
  --primary: var(--ui-primary);
  --brand: var(--ui-primary);
  --p-brand: var(--ui-primary);
  --p-brand-soft: var(--ui-primary-soft);
  --p-brand-ink: var(--ui-on-primary);
  --p-canvas: var(--ui-bg);
  --p-surface: var(--ui-card-bg);
  --p-ink: var(--ui-text);
  --p-sub: var(--ui-text-secondary);
  --p-line: var(--ui-border);
}

.ui-page { background: var(--ui-bg); color: var(--ui-text); font-family: var(--ui-font); font-size: var(--ui-fs-sm); line-height: 1.5; }
.ui-card { background: var(--ui-card-bg); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); padding: 14px 16px; box-shadow: var(--ui-shadow); }
.ui-topbar { height: 52px; background: var(--ui-header-bg); border-bottom: 1px solid var(--ui-border); padding: 0 20px; display: flex; align-items: center; justify-content: space-between; }

/* Standard Buttons */
.ui-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: var(--ui-control-h); padding: 0 14px; border-radius: var(--ui-radius); font-size: 13px; font-weight: 500; border: 1px solid var(--ui-border); background: var(--ui-card-bg); color: var(--ui-text); cursor: pointer; transition: all .15s ease; white-space: nowrap; }
.ui-btn:hover { border-color: var(--ui-primary); color: var(--ui-primary); }
.ui-btn-primary { background: var(--ui-primary); border-color: var(--ui-primary); color: var(--ui-on-primary); }
.ui-btn-primary:hover { background: var(--ui-primary-hover); border-color: var(--ui-primary-hover); color: var(--ui-on-primary); }
.ui-btn-secondary { background: var(--ui-primary-soft); border-color: transparent; color: var(--ui-primary); }
.ui-btn-secondary:hover { background: var(--ui-primary); color: var(--ui-on-primary); }
.ui-btn-danger { background: var(--ui-danger-soft); border-color: var(--ui-danger-line); color: var(--ui-danger); }
.ui-btn-danger:hover { background: var(--ui-danger-hover); border-color: var(--ui-danger-hover); color: #fff; }
.ui-btn-ghost { border-color: transparent; background: transparent; color: var(--ui-text-secondary); }
.ui-btn-ghost:hover { background: var(--ui-fill); color: var(--ui-text); }
.ui-btn-sm { height: var(--ui-control-h-sm); padding: 0 10px; font-size: 12px; }

/* Standard Inputs & Selects */
.ui-input, .ui-select { height: var(--ui-control-h); padding: 0 10px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-card-bg); color: var(--ui-text); font-size: 13px; outline: none; transition: border-color .15s, box-shadow .15s; }
.ui-textarea { padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-card-bg); color: var(--ui-text); font-size: 13px; outline: none; width: 100%; }
.ui-input:focus, .ui-select:focus, .ui-textarea:focus { border-color: var(--ui-primary); box-shadow: 0 0 0 3px var(--ui-primary-soft); }

/* Standard Radio / Checkbox / Switch */
.ui-radio, .ui-checkbox { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--ui-text); cursor: pointer; user-select: none; }
.ui-radio input, .ui-checkbox input { accent-color: var(--ui-primary); width: 15px; height: 15px; cursor: pointer; margin: 0; }
.ui-switch { position: relative; display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; }
.ui-switch input { appearance: none; -webkit-appearance: none; width: 34px; height: 18px; border-radius: 999px; background: var(--ui-border-strong); position: relative; transition: background .15s; cursor: pointer; margin: 0; }
.ui-switch input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--ui-card-bg); transition: transform .15s; box-shadow: var(--ui-shadow-pop); }
.ui-switch input:checked { background: var(--ui-primary); }
.ui-switch input:checked::after { transform: translateX(16px); }

/* Standard Filter Bar (Inline Expandable More Conditions SOP) */
.ui-filter-bar { background: var(--ui-card-bg); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); padding: 14px 16px; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; box-shadow: var(--ui-shadow); }
.ui-filter-bar:has(> .ui-filter-row, > .ui-filter-more) { flex-direction: column; align-items: stretch; flex-wrap: nowrap; }
.ui-filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.ui-filter-more { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding-top: 10px; border-top: 1px dashed var(--ui-border); }
.ui-filter-field { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ui-text-secondary); }

/* Standard Tabs */
.ui-tabs { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--ui-border); }
.ui-tab { padding: 9px 14px; font-size: 13px; font-weight: 500; color: var(--ui-text-secondary); border-bottom: 2px solid transparent; cursor: pointer; background: transparent; border-top: 0; border-left: 0; border-right: 0; }
.ui-tab:hover { color: var(--ui-text); }
.ui-tab.active { color: var(--ui-primary); border-bottom-color: var(--ui-primary); font-weight: 600; }

/* Standard Data Table & Badges */
.ui-table-wrap { overflow-x: auto; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-card-bg); }
.ui-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.ui-table th { background: var(--ui-fill); color: var(--ui-text-secondary); font-weight: 600; font-size: 12px; text-align: left; padding: var(--ui-cell-pad); border-bottom: 1px solid var(--ui-border); white-space: nowrap; }
.ui-table td { padding: var(--ui-cell-pad); border-bottom: 1px solid var(--ui-border); color: var(--ui-text); vertical-align: middle; }
.ui-table tr:last-child td { border-bottom: none; }
.ui-table tbody tr:hover { background: var(--ui-primary-soft); }
.ui-num { font-variant-numeric: tabular-nums; }
.ui-code { font-family: var(--ui-mono); font-variant-numeric: tabular-nums; }

.ui-badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; white-space: nowrap; }
.ui-badge-primary { background: var(--ui-primary-soft); color: var(--ui-primary); }
.ui-badge-success { background: var(--ui-success-soft); color: var(--ui-success); }
.ui-badge-warning { background: var(--ui-warning-soft); color: var(--ui-warning); }
.ui-badge-danger { background: var(--ui-danger-soft); color: var(--ui-danger); }
.ui-badge-neutral { background: var(--ui-fill); color: var(--ui-text-secondary); }
.ui-badge-info { background: var(--ui-info-soft); color: var(--ui-info); }

/* KPI Grid & Pagination */
.ui-kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.ui-kpi-item { background: var(--ui-card-bg); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); padding: 12px 14px; }
.ui-kpi-label { font-size: 12px; color: var(--ui-text-secondary); }
.ui-kpi-value { font-size: 20px; font-weight: 700; color: var(--ui-text); margin-top: 4px; font-variant-numeric: tabular-nums; }
.ui-pagination { display: flex; align-items: center; justify-content: space-between; padding-top: 12px; font-size: 12px; color: var(--ui-text-secondary); }

${compileAtomicControlsCss()}
${customCss.trim() ? `\n/* Project Endpoint Custom CSS */\n${customCss.trim()}\n` : ''}`;
}

const PROTOTYPE_VISUAL_DISCIPLINE_GUIDE = [
  '- **原型视觉与交互硬纪律（Color + Typography + Layout + Form + Table，所有生成原型必须遵循）**：',
  '  1. **配色与对比度**：遵守 60-30-10（中性底色 ≥ 85%，单屏最多 1 个实心主 CTA，次级状态胶囊用 `-soft` 软底深字）；禁止 `:root` 覆写 `--ui-*` 与裸写脱离色阶的 hex；正文对比度 ≥ 4.5:1，所有状态/报错必须「颜色 + 图标或文字」双通道表达；阴影用 `var(--ui-shadow-pop)` 随品牌色温自然着色，禁止冷黑 `rgba(15,23,42,...)`。',
  '  2. **排版与数字**：大标题与 KPI 数值用 `var(--lh-tight)`（1.2）并微收 `-0.02em` 字距，正文用 `var(--lh-body)`（1.6），长文阅读区限宽 `≤ 72ch`；金额、数量、计时、ID 列必须启用 `tabular-nums` 且与单位基线（`baseline`）对齐；段落左对齐、禁用 `text-align: justify`；全站锁定 3 档字重（400 / 500-600 / 700），正文阅读底线 ≥ 12px。',
  '  3. **空间与布局**：采用 4/8px 步进网格与「内紧外松」（卡片内边距为外部间距 50%–75%）；全局控件放外缘、局部控件贴近被操作画布；单屏视觉主焦点仅 1 个、首屏主操作 ≤ 3 个。',
  '  4. **表单、表格与空态**：表单标签永远在输入框上方（禁以 placeholder 替代 label）；报错文案必须告知“如何修复”；高危确认按钮用明确动词（如「删除页面 / 保留」）；数据表文本左对齐、数值右对齐，用 1px 细分割线替代斑马纹；严格区分「无数据空态（引导新建/导入）」与「筛选无结果空态（一键清空筛选）」。',
  '  5. **触控与动效**：图标按钮点击热区 ≥ 24px（移动端 ≥ 44px，可挂 `.ui-hit-24 / .ui-hit-44`）；复用 `--spring-snap / --spring-glide / --spring-flow` 与 `--ease-out / --ease-exit`，仅动画合成层属性，高频切换禁用慢速炫技动效。'
].join('\n');

/**
 * Single-copy shared reference of all platform-injected `.ui-*` component classes and `--ui-*` tokens.
 * Injected once per Work Order Brief / MCP Relay payload to avoid N× duplication across endpoints.
 */
export const SHARED_UI_KIT_GUIDE = [
  '#### 平台自动注入标准设计系统（`.ui-*` 组件库与 `--ui-*` 变量）',
  '- **适用边界（端契约隔离）**：`.ui-*` 组件类适用于**移动端（App / 小程序 / H5）与通用页面**；`data-ctrl` 原子控件覆盖全部 18 类（10 类通用/移动端 + 8 类 PC 管理后台控件，如 `<form class="filter persim-protable-filter" data-ctrl="filter-bar">`）；**PC 管理后台列表页**必须严格遵循 `persim:shared/desktop/admin-*` 与 `.persim-protable-filter` ProTable 契约，**严禁**在桌面管理后台列表页混用 `.ui-filter-bar` 或 `.ui-tabs`。',
  '- **端配色变量（全部在端配置里可改，禁止写死颜色）**：' + UI_TOKEN_SPECS.filter(sp => sp.cssVar).map(sp => '`' + sp.cssVar + '`').join(' / ') + ' / `--ui-cell-pad` / `--ui-shadow`；字号阶梯 `--ui-fs-xs|sm|md|lg|xl|xxl`，间距阶梯 `--ui-sp-1…6`',
  '- **容器与顶栏**：`.ui-page` / `.ui-card` / `.ui-topbar`',
  '- **标准按钮**：`.ui-btn` / `.ui-btn-primary` / `.ui-btn-secondary` / `.ui-btn-danger` / `.ui-btn-ghost` / `.ui-btn-sm`',
  '- **表单控件**：`.ui-input` / `.ui-select` / `.ui-textarea` / `.ui-radio` / `.ui-checkbox` / `.ui-switch`',
  '- **筛选栏（仅移动端/通用页）**：`.ui-filter-bar` > `.ui-filter-row` + 可折叠 `.ui-filter-more` + `.ui-filter-field`（PC 管理后台列表页一律使用 `.persim-protable-filter`）',
  '- **标签与数据表**：`.ui-tabs` / `.ui-tab.active`（仅移动端/通用页）/ `.ui-table-wrap` > `.ui-table` / `.ui-num`（表格对齐数字）/ `.ui-code`（编号，等宽字体）/ `.ui-badge`（`.ui-badge-primary|success|warning|danger|info|neutral`）',
  '- **指标卡与分页**：`.ui-kpi-grid` > `.ui-kpi-item`（`.ui-kpi-label` / `.ui-kpi-value`）/ `.ui-pagination`',
  '- **端级原子控件库（`data-ctrl`，覆盖全部 18 类：10 通用/移动端 + 8 PC 后台，自动跟随端配色）**：\n' +
    ATOMIC_CONTROLS.map(
      c =>
        `  - \`data-ctrl="${c.id}"\`（${c.name}，插槽：${c.slots.map(s => `\`data-slot="${s}"\``).join(' / ')}，变体：${c.variants.join(' | ')}）：\`${c.htmlSnippet.replace(/\s*\n\s*/g, '')}\``
    ).join('\n'),
  '- **强制复用约束**：移动端与通用页面优先复用通用/移动端 `data-ctrl` 原子控件（含必需的 `data-slot` 子节点）、`.ui-*` Class 与 `--ui-*` 变量；PC 管理后台列表页严格复用 `persim:shared/desktop/admin-*`、`.persim-protable-filter` 及对应的 PC 后台 `data-ctrl` 原子控件，禁止硬编码主品牌色或重复发明冲突样式。',
  PROTOTYPE_VISUAL_DISCIPLINE_GUIDE
].join('\n');

export interface EndpointStyleSummaryInput {
  endpoint: { name: string; code: string; kind?: string };
  styleKit: Pick<EndpointStyleKit, 'presetKey' | 'tokens' | 'componentNotes'>;
}

/**
 * Compact per-endpoint token summary + componentNotes (without repeating the `.ui-*` class table).
 */
export function buildEndpointStyleSummary(kit: EndpointStyleSummaryInput): string {
  const { endpoint, styleKit } = kit;
  const { tokens, componentNotes, presetKey } = styleKit;
  return [
    `- **[${endpoint.code}] ${endpoint.name}**${presetKey ? `（预设：\`${presetKey}\`）` : ''}：主色 \`${tokens.primary}\`（悬停 \`${tokens.primaryHover}\` / 浅底 \`${tokens.primarySoft}\`）| 背景 \`${tokens.bg}\` | 卡片 \`${tokens.cardBg}\` | 边框 \`${tokens.border}\` | 主文字 \`${tokens.textPrimary}\` | 次文字 \`${tokens.textSecondary}\` | 圆角 \`${tokens.radius}\` | 控件高度 \`${tokens.controlHeight}\` | 表格密度 \`${tokens.tableDensity}\` | 阴影 \`${tokens.shadowStyle}\``,
    componentNotes.trim() ? `  - 本端专属组件补充约定：${componentNotes.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Generate a standalone AI-facing Design System guide for a single endpoint (kept for backward compatibility).
 */
export function buildDesignSystemMcpGuide(
  endpointName: string,
  endpointCode: string,
  tokens: EndpointDesignTokens,
  componentNotes = ''
): string {
  return [
    `#### [${endpointCode}] ${endpointName} · 固化样式库与标准组件规范（已由平台自动注入 CSS）`,
    `- **锁定配色**：主色 \`${tokens.primary}\` (\`var(--ui-primary)\`) | 悬停 \`${tokens.primaryHover}\` | 浅底 \`${tokens.primarySoft}\` | 页面背景 \`${tokens.bg}\` | 卡片底 \`${tokens.cardBg}\` | 边框 \`${tokens.border}\` | 主文字 \`${tokens.textPrimary}\``,
    `- **锁定规格**：圆角 \`${tokens.radius}\` | 控件高度 \`${tokens.controlHeight}\` | 表格密度 \`${tokens.tableDensity}\` | 阴影 \`${tokens.shadowStyle}\``,
    `- **适用边界**：\`.ui-*\` 适用于移动端（App / 小程序 / H5）与通用页面；\`data-ctrl\` 覆盖全部 18 类原子控件（10 通用/移动端 + 8 PC 管理后台，如 \`data-ctrl="filter-bar"\` 配合 \`.persim-protable-filter\`）；PC 管理后台列表页必须遵循 \`persim:shared/desktop/admin-*\` 与 \`.persim-protable-filter\` ProTable 契约，禁止混用 \`.ui-filter-bar\` 或 \`.ui-tabs\``,
    `- **强制复用标准组件 Class（移动端/通用页，禁止重复发明不同样式）**：`,
    `  - 按钮：\`.ui-btn\` / \`.ui-btn-primary\` / \`.ui-btn-secondary\` / \`.ui-btn-danger\` / \`.ui-btn-ghost\` / \`.ui-btn-sm\``,
    `  - 表单：\`.ui-input\` / \`.ui-select\` / \`.ui-textarea\` / \`.ui-radio\` / \`.ui-checkbox\` / \`.ui-switch\``,
    `  - 筛选栏（仅移动端/通用页）：\`.ui-filter-bar\` > \`.ui-filter-row\` + 可折叠 \`.ui-filter-more\``,
    `  - 列表与标签：\`.ui-tabs\` / \`.ui-tab.active\`（仅移动端/通用页）/ \`.ui-table-wrap\` > \`.ui-table\` / \`.ui-num\` / \`.ui-badge-primary|success|warning|danger|info|neutral\``,
    `  - 卡片与指标：\`.ui-card\` / \`.ui-kpi-grid\` > \`.ui-kpi-item\``,
    `  - 端级原子控件（\`data-ctrl\`，全部 18 类：10 通用/移动端 + 8 PC 后台）：${ATOMIC_CONTROLS.map(c => `\`${c.id}\``).join(' / ')}`,
    PROTOTYPE_VISUAL_DISCIPLINE_GUIDE,
    componentNotes.trim() ? `- **本端专属组件补充约定**：${componentNotes.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n');
}
