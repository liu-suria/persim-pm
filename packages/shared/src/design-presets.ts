import {
  UI_FONT_SCALE_KEYS,
  UI_MOTION_VARS,
  UI_SPACE_SCALE_KEYS,
  UI_TOKEN_SPECS,
  contrastRatio,
  type ResolvedTokenSet,
  type UiTokenSpec
} from './ui-tokens.js';

export type StylePresetCategory = 'saas' | 'fintech' | 'consumer' | 'content' | 'enterprise' | 'dark';

export interface StylePreset {
  id: string;
  name: string;
  nameEn: string;
  category: StylePresetCategory;
  categoryZh: string;
  tagline: string;
  bestFor: string;
  baseTokens: Record<string, string>;
}

const SANS_MODERN = 'Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif';
const SANS_APPLE = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif';
const SANS_EDITORIAL = '"Source Han Sans SC", "PingFang SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
const MONO_CODE = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const MONO_SYSTEM = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

export const STYLE_PRESETS: readonly StylePreset[] = [
  {
    id: 'warm-stone-saas',
    name: '暖石极简 SaaS',
    nameEn: 'Warm Stone SaaS',
    category: 'saas',
    categoryZh: 'SaaS 工作台',
    tagline: '温润石膏底色与克制赤陶主色，久看不累的现代协作工作台。',
    bestFor: '知识协作、项目交付、文档与工单类 SaaS 后台',
    baseTokens: {
      primary: '#b84a14',
      navBg: '#f2f0ec',
      headerBg: '#ffffff',
      bg: '#f7f6f3',
      cardBg: '#ffffff',
      border: '#e7e5e0',
      textPrimary: '#1c1917',
      success: '#15803d',
      warning: '#b45309',
      danger: '#b91c1c',
      info: '#1d4ed8',
      radius: '8px',
      controlHeight: '34px',
      tableDensity: 'normal',
      shadowStyle: 'subtle',
      fontFamily: SANS_MODERN,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'linear-precision',
    name: '锐利研发风',
    nameEn: 'Linear Precision',
    category: 'saas',
    categoryZh: 'SaaS 工作台',
    tagline: '高密度细线框与冷靛蓝主色，面向高频键盘流与研发效率工具。',
    bestFor: '研发效能、缺陷追踪、API 平台与开发者控制台',
    baseTokens: {
      primary: '#525fd1',
      navBg: '#16181d',
      headerBg: '#ffffff',
      bg: '#f6f7f9',
      cardBg: '#ffffff',
      border: '#e2e5ec',
      textPrimary: '#111318',
      success: '#15803d',
      warning: '#c26d0a',
      danger: '#dc2626',
      info: '#2563eb',
      radius: '6px',
      controlHeight: '32px',
      tableDensity: 'compact',
      shadowStyle: 'none',
      fontFamily: SANS_MODERN,
      fontMono: MONO_CODE
    }
  },
  {
    id: 'mercury-fintech',
    name: '专业金融管理',
    nameEn: 'Mercury Fintech',
    category: 'fintech',
    categoryZh: '金融与数据',
    tagline: '沉稳深蓝与通透灰白层次，强调数字精度、资金信任与低噪浏览。',
    bestFor: '财资管理、企业账单、风控审计与 BI 数据分析平台',
    baseTokens: {
      primary: '#2f45c5',
      navBg: '#eef1f6',
      headerBg: '#ffffff',
      bg: '#f5f7fa',
      cardBg: '#ffffff',
      border: '#dfe4ec',
      textPrimary: '#0f172a',
      success: '#0f766e',
      warning: '#b45309',
      danger: '#be123c',
      info: '#1d4ed8',
      radius: '8px',
      controlHeight: '36px',
      tableDensity: 'normal',
      shadowStyle: 'subtle',
      fontFamily: SANS_MODERN,
      fontMono: MONO_CODE
    }
  },
  {
    id: 'retail-brand-red',
    name: '零售品牌红',
    nameEn: 'Retail Brand Red',
    category: 'consumer',
    categoryZh: '消费与零售',
    tagline: '鲜明品牌绯红搭配深酒红侧栏，强化门店营销与交易转化辨识度。',
    bestFor: '新零售商家端、会员营销、促销活动与连锁门店中台',
    baseTokens: {
      primary: '#c81e3a',
      navBg: '#231417',
      headerBg: '#ffffff',
      bg: '#f8f6f5',
      cardBg: '#ffffff',
      border: '#ebe5e4',
      textPrimary: '#1f1617',
      success: '#15803d',
      warning: '#b45309',
      danger: '#7f1d1d',
      info: '#1d4ed8',
      radius: '8px',
      controlHeight: '36px',
      tableDensity: 'normal',
      shadowStyle: 'subtle',
      fontFamily: SANS_MODERN,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'consumer-coral',
    name: '消费级暖橙',
    nameEn: 'Consumer Coral',
    category: 'consumer',
    categoryZh: '消费与零售',
    tagline: '亲和暖珊瑚橙与舒展大圆角，传递轻快、有温度的 C 端消费体验。',
    bestFor: '消费生活 App、社区电商、旅行预订与创作者服务端',
    baseTokens: {
      primary: '#c94318',
      navBg: '#fff8f5',
      headerBg: '#ffffff',
      bg: '#faf7f5',
      cardBg: '#ffffff',
      border: '#efe6e1',
      textPrimary: '#241a16',
      success: '#15803d',
      warning: '#b45309',
      danger: '#be123c',
      info: '#1d4ed8',
      radius: '12px',
      controlHeight: '38px',
      tableDensity: 'comfortable',
      shadowStyle: 'elevated',
      fontFamily: SANS_APPLE,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'fresh-commerce-green',
    name: '本地生活清绿',
    nameEn: 'Fresh Commerce Green',
    category: 'consumer',
    categoryZh: '消费与零售',
    tagline: '自然生鲜翠绿配柔和鼠尾草灰底，清爽直观地呈现履约与订单流。',
    bestFor: '即时零售、生鲜供应链、本地生活商户后台与履约调度',
    baseTokens: {
      primary: '#15803d',
      navBg: '#ecf4ee',
      headerBg: '#ffffff',
      bg: '#f4f8f5',
      cardBg: '#ffffff',
      border: '#dce8df',
      textPrimary: '#132419',
      success: '#0f766e',
      warning: '#b45309',
      danger: '#dc2626',
      info: '#0369a1',
      radius: '10px',
      controlHeight: '36px',
      tableDensity: 'normal',
      shadowStyle: 'subtle',
      fontFamily: SANS_MODERN,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'vercel-monochrome',
    name: '极客黑白',
    nameEn: 'Vercel Monochrome',
    category: 'saas',
    categoryZh: 'SaaS 工作台',
    tagline: '极致黑白灰对比与零多余装饰，让代码、状态与核心指标成为唯一主角。',
    bestFor: '云基础设施、AI 开发者平台、部署流水线与技术型官网',
    baseTokens: {
      primary: '#111111',
      navBg: '#ffffff',
      headerBg: '#ffffff',
      bg: '#fafafa',
      cardBg: '#ffffff',
      border: '#e5e5e5',
      textPrimary: '#0a0a0a',
      success: '#15803d',
      warning: '#a16207',
      danger: '#dc2626',
      info: '#1d4ed8',
      radius: '6px',
      controlHeight: '34px',
      tableDensity: 'compact',
      shadowStyle: 'none',
      fontFamily: SANS_MODERN,
      fontMono: MONO_CODE
    }
  },
  {
    id: 'apple-hig-airy',
    name: '呼吸感极简',
    nameEn: 'Apple HIG Airy',
    category: 'content',
    categoryZh: '内容与人文',
    tagline: '充裕留白、清澈系统蓝与柔和层级，带来原生桌面级顺滑与从容感。',
    bestFor: '个人效率工具、跨端桌面应用、轻量会员中心与教育产品',
    baseTokens: {
      primary: '#0066cc',
      navBg: '#f2f2f5',
      headerBg: '#ffffff',
      bg: '#f5f5f7',
      cardBg: '#ffffff',
      border: '#e5e5ea',
      textPrimary: '#1d1d1f',
      success: '#15803d',
      warning: '#b45309',
      danger: '#d92d20',
      info: '#026aa2',
      radius: '12px',
      controlHeight: '38px',
      tableDensity: 'comfortable',
      shadowStyle: 'subtle',
      fontFamily: SANS_APPLE,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'editorial-amber',
    name: '人文编辑暖金',
    nameEn: 'Editorial Amber',
    category: 'content',
    categoryZh: '内容与人文',
    tagline: '羊皮纸米白与古铜琥珀金，适合长文本阅读、专栏策展与内容沉淀。',
    bestFor: '内容社区、电子刊物、知识库、品牌故事与研究报告平台',
    baseTokens: {
      primary: '#9a5b13',
      navBg: '#f2ece1',
      headerBg: '#fffdf9',
      bg: '#f9f6f0',
      cardBg: '#fffdf9',
      border: '#e6dfd1',
      textPrimary: '#231f1a',
      success: '#166534',
      warning: '#9a5b13',
      danger: '#b91c1c',
      info: '#1e40af',
      radius: '8px',
      controlHeight: '36px',
      tableDensity: 'comfortable',
      shadowStyle: 'none',
      fontFamily: SANS_EDITORIAL,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'enterprise-cobalt',
    name: '政企稳重蓝',
    nameEn: 'Enterprise Cobalt',
    category: 'enterprise',
    categoryZh: '政企与专业',
    tagline: '深海蓝导航搭配权威钴蓝主色，结构严谨、信息承载力强的业务系统。',
    bestFor: '政企信息化、ERP/OA 审批、供应链管理与大型 B 端中后台',
    baseTokens: {
      primary: '#1d4ed8',
      navBg: '#0f213d',
      headerBg: '#ffffff',
      bg: '#f2f5f9',
      cardBg: '#ffffff',
      border: '#dbe2ec',
      textPrimary: '#0f172a',
      success: '#15803d',
      warning: '#b45309',
      danger: '#dc2626',
      info: '#0369a1',
      radius: '4px',
      controlHeight: '34px',
      tableDensity: 'compact',
      shadowStyle: 'subtle',
      fontFamily: SANS_MODERN,
      fontMono: MONO_SYSTEM
    }
  },
  {
    id: 'obsidian-dark-ops',
    name: '暗色运维看板',
    nameEn: 'Obsidian Dark Ops',
    category: 'dark',
    categoryZh: '暗色指挥台',
    tagline: '深黑曜石底色与高对比冷青主色，为全天候监控与实时告警减缓眩光。',
    bestFor: '可观测性监控、安全态势感知、交易大屏与 DevOps 指挥台',
    baseTokens: {
      primary: '#38bdf8',
      navBg: '#080b10',
      headerBg: '#10151f',
      bg: '#0b0e14',
      cardBg: '#131822',
      border: '#242c3d',
      textPrimary: '#eef2f8',
      success: '#22c55e',
      warning: '#f59e0b',
      danger: '#f87171',
      info: '#60a5fa',
      radius: '6px',
      controlHeight: '32px',
      tableDensity: 'compact',
      shadowStyle: 'none',
      fontFamily: SANS_MODERN,
      fontMono: MONO_CODE
    }
  },
  {
    id: 'medical-calm-teal',
    name: '医疗冷静青',
    nameEn: 'Medical Calm Teal',
    category: 'enterprise',
    categoryZh: '政企与专业',
    tagline: '洁净冷静青绿与低压力浅灰底，兼顾临床专业信赖与长时间清晰读数。',
    bestFor: '数字医疗、临床工作站、生命科学实验平台与健康管理后台',
    baseTokens: {
      primary: '#0f766e',
      navBg: '#e8f3f2',
      headerBg: '#ffffff',
      bg: '#f3f8f8',
      cardBg: '#ffffff',
      border: '#d6e6e5',
      textPrimary: '#112426',
      success: '#15803d',
      warning: '#b45309',
      danger: '#be123c',
      info: '#0369a1',
      radius: '8px',
      controlHeight: '36px',
      tableDensity: 'normal',
      shadowStyle: 'subtle',
      fontFamily: SANS_MODERN,
      fontMono: MONO_SYSTEM
    }
  }
] as const;

export function getStylePresetById(id: string): StylePreset | undefined {
  return STYLE_PRESETS.find(p => p.id === id);
}

// ── Deterministic DESIGN.md Compiler ───────────────────────────────────────

export interface PinnedDesignReference {
  id: string;
  title: string;
  categoryZh?: string;
  summary?: string;
}

export interface CompileDesignMdInput {
  projectName: string;
  endpointName: string;
  endpointKind: string;
  resolved: ResolvedTokenSet;
  presetName?: string;
  pinnedReferences?: PinnedDesignReference[];
  extraNotes?: string;
}

const GROUP_LABEL: Record<UiTokenSpec['group'], string> = {
  brand: 'Brand',
  nav: 'Navigation',
  neutral: 'Surface & Neutral',
  semantic: 'Semantic',
  overlay: 'Overlay & Elevation',
  spec: 'Layout & Spec'
};

function mdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function formatRatio(fg: string | undefined, bg: string | undefined): string {
  if (!fg || !bg || !fg.startsWith('#') || !bg.startsWith('#')) return 'n/a';
  return `${contrastRatio(fg, bg).toFixed(2)}:1`;
}

/**
 * Compiles a deterministic, machine-readable `DESIGN.md` contract for an endpoint's
 * resolved token set so AI coding agents and reviewers share one single source of truth.
 */
export function compileEndpointDesignMd(input: CompileDesignMdInput): string {
  const { projectName, endpointName, endpointKind, resolved, presetName, pinnedReferences, extraNotes } = input;
  const { tokens, fontSizes, spacing } = resolved;

  const lines: string[] = [];

  // 1. Header & Endpoint Identity
  lines.push(`# DESIGN.md — ${projectName} / ${endpointName}`);
  lines.push('');
  lines.push('> Deterministic visual & interaction contract generated from the endpoint token set. Treat every `--ui-*` variable below as the single source of truth.');
  lines.push('');
  lines.push('## 1. Endpoint Identity');
  lines.push('');
  lines.push(`- **Project**: ${projectName}`);
  lines.push(`- **Endpoint**: ${endpointName}`);
  lines.push(`- **Endpoint Kind**: \`${endpointKind}\``);
  if (presetName) {
    lines.push(`- **Style Preset**: ${presetName}`);
  }
  lines.push(`- **WCAG AA Contrast Check**: \`onPrimary/primary\` ${formatRatio(tokens.onPrimary, tokens.primary)} · \`textPrimary/cardBg\` ${formatRatio(tokens.textPrimary, tokens.cardBg)} · \`textSecondary/cardBg\` ${formatRatio(tokens.textSecondary, tokens.cardBg)} · \`navText/navBg\` ${formatRatio(tokens.navText, tokens.navBg)}`);
  lines.push('');

  // 2. Color Roles & CSS Variables
  lines.push('## 2. Color Roles & CSS Variables');
  lines.push('');
  lines.push('| CSS Variable | Value | Semantic Role | Group |');
  lines.push('| --- | --- | --- | --- |');
  for (const spec of UI_TOKEN_SPECS) {
    if (!spec.cssVar || spec.group === 'spec') continue;
    const val = tokens[spec.key];
    if (!val) continue;
    lines.push(`| \`${spec.cssVar}\` | \`${mdCell(val)}\` | ${mdCell(spec.label)} (\`${spec.key}\`) | ${GROUP_LABEL[spec.group]} |`);
  }
  lines.push('');

  // 3. Typography, Line-Height & Tabular-Nums
  lines.push('## 3. Typography, Line-Height & Tabular-Nums');
  lines.push('');
  lines.push(`- **UI Sans (\`--ui-font\`)**: \`${tokens.fontFamily ?? ''}\``);
  lines.push(`- **Monospace (\`--ui-mono\`)**: \`${tokens.fontMono ?? ''}\``);
  lines.push('- **Type Scale**: ' + UI_FONT_SCALE_KEYS.map(k => `\`--ui-fs-${k}: ${fontSizes[k]}\``).join(' · '));
  lines.push('- **Line-Height Discipline**:');
  lines.push('  - `1.2` for display figures, page titles, and section headings (`h1`–`h3`)');
  lines.push('  - `1.35` for compact UI controls, card headers, badges, and table rows');
  lines.push('  - `1.6` for multi-line descriptions, empty states, and long-form body copy');
  lines.push('- **Text Wrapping**: apply `text-wrap: balance` on headings/card titles and `text-wrap: pretty` on body paragraphs to avoid orphan words.');
  lines.push('- **Numeric Alignment**: always apply `font-variant-numeric: tabular-nums` on KPIs, currency amounts, percentages, table numeric columns, counters, and timestamps.');
  lines.push('');

  // 4. Spacing, Radius, Control Height, Density & Elevation
  lines.push('## 4. Spacing, Radius, Control Height, Density & Elevation');
  lines.push('');
  lines.push('- **Spacing Scale**: ' + UI_SPACE_SCALE_KEYS.map(k => `\`--ui-sp-${k}: ${spacing[k]}\``).join(' · '));
  lines.push(`- **Border Radius**: \`--ui-radius: ${tokens.radius ?? '6px'}\` · \`--ui-radius-sm: ${tokens.radiusSm ?? '4px'}\``);
  lines.push(`- **Control Height**: \`--ui-control-h: ${tokens.controlHeight ?? '34px'}\` · \`--ui-control-h-sm: ${tokens.controlHeightSm ?? '28px'}\``);
  lines.push(`- **Table Density**: \`${tokens.tableDensity ?? 'normal'}\``);
  lines.push(`- **Card Shadow Style**: \`${tokens.shadowStyle ?? 'subtle'}\``);
  lines.push(`- **Popover Elevation (\`--ui-shadow-pop\`)**: \`${tokens.shadowPop ?? ''}\``);
  lines.push('- **Warm / Tinted Shadows**: shadows are tinted from surface ink and brand hue (`--ui-shadow-pop`); never substitute harsh pure-black drop shadows.');
  lines.push('');

  // 5. Motion Physics
  lines.push('## 5. Motion Physics');
  lines.push('');
  lines.push('Use spring-inspired physics tokens and platform motion variables for tactile, interruption-safe transitions:');
  lines.push('');
  lines.push('| Token | Value | Intended Use |');
  lines.push('| --- | --- | --- |');
  lines.push('| `--spring-snap` | `cubic-bezier(0.22, 1, 0.36, 1)` (160ms) | Micro-interactions, toggles, tabs, active indicators |');
  lines.push('| `--spring-glide` | `cubic-bezier(0.32, 0.72, 0, 1)` (240ms) | Drawers, popovers, dropdowns, card state transitions |');
  lines.push('| `--spring-flow` | `cubic-bezier(0.2, 0, 0, 1)` (360ms) | Page panels, modal entrances, layout shifts |');
  for (const [name, value] of Object.entries(UI_MOTION_VARS)) {
    lines.push(`| \`${name}\` | \`${value}\` | Platform motion contract |`);
  }
  lines.push('');
  lines.push('- **Reduced Motion**: wrap motion rules with `@media (prefers-reduced-motion: reduce)` so transform/slide animations collapse to instant state changes while preserving focus and opacity feedback.');
  lines.push('');

  // 6. Do & Don't Guardrails for AI Coding Agents
  lines.push("## 6. Do & Don't Guardrails for AI Coding Agents");
  lines.push('');
  lines.push('### Do');
  lines.push('- Reference `--ui-*` CSS variables for every color, radius, control height, font, spacing, and shadow value.');
  lines.push('- Keep all foreground/background text pairs at WCAG AA `>= 4.5:1` (`>= 3:1` for large text and non-text UI indicators).');
  lines.push('- Reuse components, shells, tables, and form primitives from the endpoint UI library before creating bespoke markup.');
  lines.push('- Apply `font-variant-numeric: tabular-nums` to financial figures, metrics, counts, and tabular data.');
  lines.push('- Honor `@media (prefers-reduced-motion: reduce)` on all animated surfaces.');
  lines.push('');
  lines.push("### Don't");
  lines.push('- Do NOT hardcode raw hex (`#...`), `rgb(...)`, `hsl(...)`, or CSS named colors in stylesheets or inline `style` attributes.');
  lines.push('- Do NOT use cold pure-black shadows (`rgba(0, 0, 0, ...)`) on cards, popovers, or modals.');
  lines.push('- Do NOT redefine `:root` `--ui-*` contract variables or invent undocumented `--ui-*` variable names inside prototypes.');
  lines.push('- Do NOT mix conflicting radii, control heights, or table densities within the same endpoint.');
  lines.push('');

  // 7. Optional Pinned Design References
  if (pinnedReferences && pinnedReferences.length > 0) {
    lines.push('## 7. Pinned Design References');
    lines.push('');
    for (const ref of pinnedReferences) {
      const category = ref.categoryZh ? ` [${ref.categoryZh}]` : '';
      const summary = ref.summary ? ` — ${ref.summary}` : '';
      lines.push(`- **${ref.title}** (\`${ref.id}\`)${category}${summary}`);
    }
    lines.push('');
  }

  if (extraNotes && extraNotes.trim()) {
    const sectionNum = pinnedReferences && pinnedReferences.length > 0 ? 8 : 7;
    lines.push(`## ${sectionNum}. Additional Design Notes`);
    lines.push('');
    lines.push(extraNotes.trim());
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}
