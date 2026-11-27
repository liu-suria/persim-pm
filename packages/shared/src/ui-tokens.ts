/**
 * v2.15 endpoint colour contract ("端配色契约 v2").
 *
 * Every colour a UI library or prototype may use is one of these tokens. Base tokens (★) are
 * set by the user; every other token is derived by a deterministic formula from the bases and
 * can be overridden one by one ("已手改" → "恢复自动"). Same input → same output, always.
 * Text tokens are nudged until they reach the required contrast against their background, and
 * each nudge is reported.
 *
 * CSS variable = `--ui-` + kebab-case of the key (textPrimary → `--ui-text`, see `cssVar`).
 */

export type UiTokenGroup = 'brand' | 'nav' | 'neutral' | 'semantic' | 'overlay' | 'spec';
export type UiTokenValueKind = 'color' | 'rgba' | 'shadow' | 'length' | 'enum' | 'font';

export interface UiTokenSpec {
  key: string;
  cssVar: string;
  label: string;
  group: UiTokenGroup;
  base: boolean;
  kind: UiTokenValueKind;
  options?: readonly string[];
}

const t = (key: string, cssVar: string, label: string, group: UiTokenGroup, base: boolean, kind: UiTokenValueKind = 'color', options?: readonly string[]): UiTokenSpec => ({
  key,
  cssVar,
  label,
  group,
  base,
  kind,
  ...(options ? { options } : {})
});

export const UI_TOKEN_SPECS: readonly UiTokenSpec[] = [
  t('primary', '--ui-primary', '主色', 'brand', true),
  t('primaryHover', '--ui-primary-hover', '主色悬停', 'brand', false),
  t('primaryActive', '--ui-primary-active', '主色按下', 'brand', false),
  t('primarySoft', '--ui-primary-soft', '主色浅底', 'brand', false),
  t('onPrimary', '--ui-on-primary', '主色上的文字', 'brand', false),

  t('navBg', '--ui-nav-bg', '侧栏底色', 'nav', true),
  t('navText', '--ui-nav-text', '侧栏文字', 'nav', false),
  t('navTextMuted', '--ui-nav-text-muted', '侧栏分组标题', 'nav', false),
  t('navActive', '--ui-nav-active', '侧栏选中底', 'nav', false),
  t('navOnActive', '--ui-nav-on-active', '侧栏选中文字', 'nav', false),
  t('headerBg', '--ui-header-bg', '顶栏底色', 'nav', true),

  t('bg', '--ui-bg', '页面底色', 'neutral', true),
  t('cardBg', '--ui-card-bg', '卡片底色', 'neutral', true),
  t('fill', '--ui-fill', '填充（表头、悬停行）', 'neutral', false),
  t('border', '--ui-border', '分割线', 'neutral', true),
  t('borderStrong', '--ui-border-strong', '输入框边框', 'neutral', false),
  t('textPrimary', '--ui-text', '主文字', 'neutral', true),
  t('textSecondary', '--ui-text-secondary', '次文字', 'neutral', false),
  t('textTertiary', '--ui-text-tertiary', '辅助文字', 'neutral', false),
  t('textDisabled', '--ui-text-disabled', '禁用文字', 'neutral', false),

  t('success', '--ui-success', '成功', 'semantic', true),
  t('successSoft', '--ui-success-soft', '成功浅底', 'semantic', false),
  t('successLine', '--ui-success-line', '成功描边', 'semantic', false),
  t('warning', '--ui-warning', '警告', 'semantic', true),
  t('warningSoft', '--ui-warning-soft', '警告浅底', 'semantic', false),
  t('warningLine', '--ui-warning-line', '警告描边', 'semantic', false),
  t('danger', '--ui-danger', '危险', 'semantic', true),
  t('dangerSoft', '--ui-danger-soft', '危险浅底', 'semantic', false),
  t('dangerLine', '--ui-danger-line', '危险描边', 'semantic', false),
  t('dangerHover', '--ui-danger-hover', '危险悬停', 'semantic', false),
  t('info', '--ui-info', '信息', 'semantic', true),
  t('infoSoft', '--ui-info-soft', '信息浅底', 'semantic', false),
  t('infoLine', '--ui-info-line', '信息描边', 'semantic', false),

  t('mask', '--ui-mask', '遮罩', 'overlay', false, 'rgba'),
  t('maskLight', '--ui-mask-light', '浅遮罩', 'overlay', false, 'rgba'),
  t('shadowPop', '--ui-shadow-pop', '弹层阴影', 'overlay', false, 'shadow'),

  t('radius', '--ui-radius', '圆角', 'spec', true, 'length'),
  t('radiusSm', '--ui-radius-sm', '小圆角', 'spec', false, 'length'),
  t('controlHeight', '--ui-control-h', '控件高度', 'spec', true, 'length'),
  t('controlHeightSm', '--ui-control-h-sm', '小号控件高度', 'spec', false, 'length'),
  t('tableDensity', '', '表格密度', 'spec', true, 'enum', ['compact', 'normal', 'comfortable']),
  t('shadowStyle', '', '卡片阴影', 'spec', true, 'enum', ['none', 'subtle', 'elevated']),
  t('fontFamily', '--ui-font', '字体', 'spec', true, 'font'),
  t('fontMono', '--ui-mono', '等宽字体', 'spec', true, 'font')
];

export const UI_FONT_SCALE_KEYS = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'] as const;
export const UI_SPACE_SCALE_KEYS = ['1', '2', '3', '4', '5', '6'] as const;
export type UiFontScale = Record<(typeof UI_FONT_SCALE_KEYS)[number], string>;
export type UiSpaceScale = Record<(typeof UI_SPACE_SCALE_KEYS)[number], string>;

/** Motion language shared with the workbench (v2.13): fixed, platform-provided. */
export const UI_MOTION_VARS: Readonly<Record<string, string>> = {
  '--ui-ease-standard': 'cubic-bezier(0.2, 0, 0, 1)',
  '--ui-ease-spring': 'cubic-bezier(0.32, 0.72, 0, 1)',
  '--ui-ease-exit': 'cubic-bezier(0.3, 0, 0.8, 0.15)',
  '--ui-dur-instant': '100ms',
  '--ui-dur-fast': '160ms',
  '--ui-dur-base': '240ms',
  '--ui-dur-slow': '360ms'
};

/** Variables the platform computes itself (not user tokens) but that libraries may reference. */
export const UI_COMPUTED_VARS = ['--ui-cell-pad', '--ui-shadow', '--ui-nav-bg', '--brand', '--primary'] as const;

/** Every `--ui-*` variable a library or prototype may reference. */
export const UI_CONTRACT_VARS: ReadonlySet<string> = new Set([
  ...UI_TOKEN_SPECS.filter(s => s.cssVar).map(s => s.cssVar),
  ...UI_FONT_SCALE_KEYS.map(k => `--ui-fs-${k}`),
  ...UI_SPACE_SCALE_KEYS.map(k => `--ui-sp-${k}`),
  '--ui-cell-pad',
  '--ui-shadow',
  ...Object.keys(UI_MOTION_VARS)
]);

export const UI_TOKEN_SPEC_BY_KEY: ReadonlyMap<string, UiTokenSpec> = new Map(UI_TOKEN_SPECS.map(s => [s.key, s]));
export const UI_TOKEN_KEY_BY_VAR: ReadonlyMap<string, string> = new Map(UI_TOKEN_SPECS.filter(s => s.cssVar).map(s => [s.cssVar, s.key]));

/** Fully resolved endpoint tokens (all keys present). */
export type ResolvedUiTokens = Record<string, string> & {
  fontSizes?: never;
  spacing?: never;
};

export interface UiTokenAdjustment {
  key: string;
  from: string;
  to: string;
  against: string;
  ratio: number;
  required: number;
}

export interface ResolvedTokenSet {
  tokens: Record<string, string>;
  fontSizes: UiFontScale;
  spacing: UiSpaceScale;
  /** Derived keys whose value came from the user instead of the formula. */
  manualKeys: string[];
  adjustments: UiTokenAdjustment[];
}

// ── Colour maths (sRGB, deterministic) ─────────────────────────────────────

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SHORT_HEX_RE = /^#[0-9a-fA-F]{3}$/;

export function normalizeHex(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (HEX_COLOR_RE.test(s)) return s.toLowerCase();
  if (SHORT_HEX_RE.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  return null;
}

function rgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map(c => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`;
}

/** Linear sRGB mix: weight 0 → a, 1 → b. */
export function mixHex(a: string, b: string, weight: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return toHex([x[0] + (y[0] - x[0]) * weight, x[1] + (y[1] - x[1]) * weight, x[2] + (y[2] - x[2]) * weight]);
}

export const darken = (hex: string, ratio: number) => mixHex(hex, '#000000', ratio);
export const lighten = (hex: string, ratio: number) => mixHex(hex, '#ffffff', ratio);

export function relativeLuminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export const isDark = (hex: string) => relativeLuminance(hex) < 0.36;

/** Black or white, whichever reads better on `bg`. */
export function readableOn(bg: string): string {
  return contrastRatio('#ffffff', bg) >= contrastRatio('#000000', bg) ? '#ffffff' : '#000000';
}

/**
 * Moves `fg` away from `bg` in small fixed steps until the contrast reaches `required`.
 * Deterministic; ends at pure black/white at worst.
 */
export function ensureContrast(fg: string, bg: string, required: number): string {
  if (contrastRatio(fg, bg) >= required) return fg;
  // Move toward whichever of black / white contrasts more with the background.
  const target = readableOn(bg);
  for (let i = 1; i <= 25; i++) {
    const next = mixHex(fg, target, i * 0.04);
    if (contrastRatio(next, bg) >= required) return next;
  }
  return target;
}

// ── Defaults ───────────────────────────────────────────────────────────────

export type UiTokenFamily = 'desktop' | 'mobile';

export function tokenFamilyForKind(kind: string | null | undefined): UiTokenFamily {
  return kind === 'mobile' || kind === 'miniprogram' || kind === 'h5' ? 'mobile' : 'desktop';
}

const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif';
const MONO_FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

export const DEFAULT_BASE_TOKENS: Record<UiTokenFamily, Record<string, string>> = {
  desktop: {
    primary: '#f58212',
    headerBg: '#ffffff',
    bg: '#f4f6f9',
    cardBg: '#ffffff',
    border: '#e5e7eb',
    textPrimary: '#1f2937',
    success: '#16a34a',
    warning: '#d97706',
    danger: '#dc2626',
    info: '#2563eb',
    radius: '6px',
    controlHeight: '34px',
    tableDensity: 'compact',
    shadowStyle: 'subtle',
    fontFamily: SYSTEM_FONT,
    fontMono: MONO_FONT
  },
  mobile: {
    primary: '#f58212',
    headerBg: '#ffffff',
    bg: '#f5f6f8',
    cardBg: '#ffffff',
    border: '#eceef2',
    textPrimary: '#18181b',
    success: '#16a34a',
    warning: '#ea580c',
    danger: '#e11d48',
    info: '#2563eb',
    radius: '12px',
    controlHeight: '38px',
    tableDensity: 'comfortable',
    shadowStyle: 'elevated',
    fontFamily: SYSTEM_FONT,
    fontMono: MONO_FONT
  }
};

export const DEFAULT_FONT_SCALES: Record<UiTokenFamily, UiFontScale> = {
  desktop: { xs: '12px', sm: '13px', md: '14px', lg: '16px', xl: '20px', xxl: '24px' },
  mobile: { xs: '12px', sm: '13px', md: '15px', lg: '17px', xl: '20px', xxl: '26px' }
};
export const DEFAULT_SPACE_SCALE: UiSpaceScale = { '1': '4px', '2': '8px', '3': '12px', '4': '16px', '5': '20px', '6': '24px' };

const LENGTH_RE = /^\d{1,3}(?:\.\d{1,2})?(?:px|rem|em)$/;
const RGBA = 'rgba?\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*(?:,\\s*(?:0|1|0?\\.\\d{1,3}))?\\s*\\)';
const RGBA_RE = new RegExp(`^${RGBA}$`, 'i');
/** One or more `[inset] x y [blur [spread]] rgba(...)` layers, or `none`. */
const SHADOW_LAYER = `(?:inset\\s+)?-?\\d{1,3}(?:\\.\\d{1,2})?(?:px)?(?:\\s+-?\\d{1,3}(?:\\.\\d{1,2})?(?:px)?){1,3}\\s+${RGBA}`;
const SHADOW_RE = new RegExp(`^(?:none|${SHADOW_LAYER}(?:\\s*,\\s*${SHADOW_LAYER})*)$`, 'i');
const FONT_RE = /^[\w\s"',.-]{1,200}$/;

/** Validates one token value; returns the normalised value or null. */
export function normalizeTokenValue(key: string, value: unknown): string | null {
  const spec = UI_TOKEN_SPEC_BY_KEY.get(key);
  if (!spec || typeof value !== 'string') return null;
  const v = value.trim();
  switch (spec.kind) {
    case 'color':
      return normalizeHex(v);
    case 'length':
      return LENGTH_RE.test(v) ? v : null;
    case 'enum':
      return spec.options?.includes(v) ? v : null;
    case 'rgba':
      return RGBA_RE.test(v) ? v.replace(/\s+/g, ' ') : null;
    case 'shadow':
      return SHADOW_RE.test(v) ? v.replace(/\s+/g, ' ') : null;
    case 'font':
      return FONT_RE.test(v) && !/[;{}<>]/.test(v) ? v : null;
  }
}

function normalizeScale<K extends string>(raw: unknown, keys: readonly K[], fallback: Record<K, string>): Record<K, string> {
  const out = { ...fallback };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of keys) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && LENGTH_RE.test(v.trim())) out[k] = v.trim();
  }
  return out;
}

// ── Derivation ─────────────────────────────────────────────────────────────

type Formula = (v: Record<string, string>) => string;

/** Derived keys in dependency order. */
const FORMULAS: Array<[string, Formula]> = [
  // navBg is a ★ base colour whose default follows the primary until it is set by hand.
  ['navBg', v => darken(v.primary!, 0.15)],
  ['primaryHover', v => darken(v.primary!, 0.12)],
  ['primaryActive', v => darken(v.primary!, 0.24)],
  ['primarySoft', v => mixHex(v.primary!, v.cardBg!, 0.92)],
  ['onPrimary', v => readableOn(v.primary!)],
  ['navText', v => (isDark(v.navBg!) ? mixHex(v.navBg!, '#ffffff', 0.86) : mixHex(v.textPrimary!, v.navBg!, 0.25))],
  ['navTextMuted', v => mixHex(v.navText!, v.navBg!, 0.35)],
  ['navActive', v => (isDark(v.navBg!) ? mixHex(v.navBg!, '#ffffff', 0.12) : v.primarySoft!)],
  ['navOnActive', v => (isDark(v.navActive!) ? '#ffffff' : v.primary!)],
  ['fill', v => mixHex(v.bg!, v.cardBg!, 0.4)],
  ['borderStrong', v => mixHex(v.border!, v.textPrimary!, 0.06)],
  ['textSecondary', v => mixHex(v.textPrimary!, v.cardBg!, 0.3)],
  ['textTertiary', v => mixHex(v.textPrimary!, v.cardBg!, 0.5)],
  ['textDisabled', v => mixHex(v.textPrimary!, v.cardBg!, 0.7)],
  ['successSoft', v => mixHex(v.success!, v.cardBg!, 0.92)],
  ['successLine', v => mixHex(v.success!, v.cardBg!, 0.78)],
  ['warningSoft', v => mixHex(v.warning!, v.cardBg!, 0.92)],
  ['warningLine', v => mixHex(v.warning!, v.cardBg!, 0.78)],
  ['dangerSoft', v => mixHex(v.danger!, v.cardBg!, 0.92)],
  ['dangerLine', v => mixHex(v.danger!, v.cardBg!, 0.78)],
  ['dangerHover', v => darken(v.danger!, 0.12)],
  ['infoSoft', v => mixHex(v.info!, v.cardBg!, 0.92)],
  ['infoLine', v => mixHex(v.info!, v.cardBg!, 0.78)],
  ['mask', () => 'rgba(0, 0, 0, 0.45)'],
  ['maskLight', () => 'rgba(255, 255, 255, 0.7)'],
  ['shadowPop', () => '0 4px 16px rgba(0, 0, 0, 0.12)'],
  ['radiusSm', v => {
    const m = /^(\d+(?:\.\d+)?)(px|rem|em)$/.exec(v.radius!);
    if (!m) return v.radius!;
    const n = parseFloat(m[1]!) * 0.67;
    return m[2] === 'px' ? `${Math.max(2, Math.round(n))}px` : `${Math.round(n * 100) / 100}${m[2]}`;
  }],
  ['controlHeightSm', v => {
    const m = /^(\d+(?:\.\d+)?)(px|rem|em)$/.exec(v.controlHeight!);
    if (!m || m[2] === 'px') return `${Math.max(20, Math.round(parseFloat(v.controlHeight!) * 0.8))}px`;
    return `${Math.round(parseFloat(m[1]!) * 0.8 * 100) / 100}${m[2]}`;
  }]
];


/**
 * [text key, background key, required ratio]. Only text tokens are nudged — base brand and
 * semantic colours are never changed behind the user's back. Disabled text is exempt (WCAG).
 */
const CONTRAST_RULES: Array<[string, string, number]> = [
  ['onPrimary', 'primary', 4.5],
  ['textPrimary', 'cardBg', 4.5],
  ['textSecondary', 'cardBg', 4.5],
  ['textTertiary', 'cardBg', 3],
  ['navText', 'navBg', 4.5],
  ['navTextMuted', 'navBg', 3],
  ['navOnActive', 'navActive', 4.5]
];

/** Bases and both sides of every contrast check are owned by the resolved palette. */
export const UI_PROTECTED_COLOR_VARS: ReadonlySet<string> = new Set(UI_TOKEN_SPECS
  .filter(spec => (spec.base && spec.kind === 'color') || CONTRAST_RULES.some(([fg, bg]) => spec.key === fg || spec.key === bg))
  .map(spec => spec.cssVar));

export const UI_DERIVED_KEYS: readonly string[] = FORMULAS.map(([k]) => k);

export interface TokenInput {
  /** Any subset of token values; bases and manual overrides are read from here. */
  values?: Record<string, unknown>;
  /** Derived keys to take from `values` instead of the formula. */
  manualKeys?: readonly string[];
  fontSizes?: unknown;
  spacing?: unknown;
}

/**
 * Resolves the full token set. Unknown keys and invalid values are ignored (callers that need
 * to report them validate first with `normalizeTokenValue`).
 */
export function resolveUiTokens(kind: string | null | undefined, input: TokenInput = {}): ResolvedTokenSet {
  const family = tokenFamilyForKind(kind);
  const values = input.values ?? {};
  const manual = new Set((input.manualKeys ?? []).filter(k => UI_DERIVED_KEYS.includes(k)));
  const out: Record<string, string> = {};
  const derivedKeys = new Set(FORMULAS.map(([k]) => k));
  for (const spec of UI_TOKEN_SPECS) {
    if (!spec.base || derivedKeys.has(spec.key)) continue;
    const v = normalizeTokenValue(spec.key, values[spec.key]);
    if (v) out[spec.key] = v;
    else if (DEFAULT_BASE_TOKENS[family][spec.key]) out[spec.key] = DEFAULT_BASE_TOKENS[family][spec.key]!;
  }
  const manualKeys: string[] = [];
  for (const [key, formula] of FORMULAS) {
    const own = manual.has(key) ? normalizeTokenValue(key, values[key]) : null;
    if (own) {
      out[key] = own;
      manualKeys.push(key);
    } else {
      out[key] = formula(out);
    }
  }
  const adjustments: UiTokenAdjustment[] = [];
  for (const [fg, bg, required] of CONTRAST_RULES) {
    const before = out[fg]!;
    const after = ensureContrast(before, out[bg]!, required);
    if (after !== before) {
      out[fg] = after;
      adjustments.push({ key: fg, from: before, to: after, against: bg, ratio: Math.round(contrastRatio(before, out[bg]!) * 100) / 100, required });
    }
  }
  return {
    tokens: out,
    fontSizes: normalizeScale(input.fontSizes, UI_FONT_SCALE_KEYS, DEFAULT_FONT_SCALES[family]),
    spacing: normalizeScale(input.spacing, UI_SPACE_SCALE_KEYS, DEFAULT_SPACE_SCALE),
    manualKeys,
    adjustments
  };
}

/** `:root { … }` declarations for the resolved set (plus the computed vars). */
export function uiTokenCssVars(set: ResolvedTokenSet): string[] {
  const lines: string[] = [];
  for (const spec of UI_TOKEN_SPECS) {
    if (spec.cssVar && set.tokens[spec.key]) lines.push(`${spec.cssVar}: ${set.tokens[spec.key]};`);
  }
  for (const k of UI_FONT_SCALE_KEYS) lines.push(`--ui-fs-${k}: ${set.fontSizes[k]};`);
  for (const k of UI_SPACE_SCALE_KEYS) lines.push(`--ui-sp-${k}: ${set.spacing[k]};`);
  for (const [name, value] of Object.entries(UI_MOTION_VARS)) lines.push(`${name}: ${value};`);
  return lines;
}

// ── Raw-colour scanning (library save/import + prototype checks) ──────────

/** CSS named colours (lower-case). `transparent` / `currentcolor` are allowed and not listed. */
export const CSS_NAMED_COLORS: ReadonlySet<string> = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' ')
);

export interface RawColorHit {
  kind: 'raw-color' | 'unknown-var';
  value: string;
}

/** Strips `var(--x, fallback)` calls (fallbacks included — they never apply when the var exists). */
function stripVars(value: string): string {
  let prev = '';
  let cur = value;
  while (cur !== prev) {
    prev = cur;
    cur = cur.replace(/var\(\s*--[\w-]+\s*(?:,[^()]*(?:\([^()]*\)[^()]*)*)?\)/g, ' ');
  }
  return cur;
}

/** Scans CSS declarations (block bodies or a style attribute) for raw colours and unknown `--ui-*` vars. */
export function scanCssForRawColors(css: string): RawColorHit[] {
  const hits: RawColorHit[] = [];
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of cleaned.matchAll(/var\(\s*(--ui-[\w-]+)/g)) {
    if (!UI_CONTRACT_VARS.has(m[1]!)) hits.push({ kind: 'unknown-var', value: m[1]! });
  }
  // Only declaration bodies (innermost `{…}`), or the whole string for a style attribute.
  const bodies = cleaned.includes('{') ? [...cleaned.matchAll(/\{([^{}]*)\}/g)].map(b => b[1]!) : [cleaned];
  for (const m of bodies.flatMap(b => [...b.matchAll(/(^|[;\s])(-{0,2}[a-zA-Z][\w-]*)\s*:\s*([^;]+)/g)])) {
    const prop = m[2]!.toLowerCase();
    if (prop.startsWith('--ui-')) {
      // Defining a contract variable inside a library/prototype is an override → treat as raw.
      hits.push({ kind: UI_CONTRACT_VARS.has(prop) ? 'raw-color' : 'unknown-var', value: `${prop}: ${m[3]!.trim()}` });
      continue;
    }
    const value = stripVars(m[3]!);
    for (const c of value.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi)) {
      hits.push({ kind: 'raw-color', value: `${prop}: ${c[0]}` });
    }
    for (const w of value.replace(/"[^"]*"|'[^']*'/g, ' ').matchAll(/(?<![\w-])[a-zA-Z][\w-]*/g)) {
      if (CSS_NAMED_COLORS.has(w[0].toLowerCase())) hits.push({ kind: 'raw-color', value: `${prop}: ${w[0]}` });
    }
  }
  return hits;
}

/** Read attribute values from opening tags without matching text inside another attribute. */
export function* htmlAttributes(html: string): Generator<[string, string]> {
  const markup = html.replace(/<!--[\s\S]*?-->|<(style|script|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const tag of markup.matchAll(/<[a-z][\w:-]*(?=[\s/>])((?:"[^"]*"|'[^']*'|[^'"<>])*)>/gi)) {
    for (const attr of tag[1]!.matchAll(/([^\s=/<>'"]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      yield [attr[1]!.toLowerCase(), attr[2] ?? attr[3] ?? attr[4]!];
    }
  }
}

const COLOR_ATTRIBUTES = new Set(['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'color', 'bgcolor']);

/** Scans embedded CSS and HTML/SVG presentation attributes. */
export function scanHtmlForRawColors(html: string): RawColorHit[] {
  const hits: RawColorHit[] = [];
  const src = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of src.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) hits.push(...scanCssForRawColors(m[1]!));
  for (const [name, value] of htmlAttributes(src)) {
    if (name === 'style') hits.push(...scanCssForRawColors(value));
    if (!COLOR_ATTRIBUTES.has(name)) continue;
    const v = value.trim();
    if (!v || /^(?:none|currentcolor|transparent|inherit)$/i.test(v) || /^var\(\s*--ui-/.test(v) || /^url\(/i.test(v)) continue;
    hits.push({ kind: 'raw-color', value: `${name}="${v}"` });
  }
  return hits;
}

/** Pulls `--ui-*` declarations out of `:root { … }` blocks and returns the CSS without them. */
export function extractRootTokenDefaults(css: string): { css: string; values: Record<string, string>; unknown: string[] } {
  const values: Record<string, string> = {};
  const unknown: string[] = [];
  const out = css.replace(/:root\s*\{([^{}]*)\}/g, (_all, body: string) => {
    const kept: string[] = [];
    for (const decl of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
      const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(decl);
      if (!m) continue;
      const name = m[1]!;
      const key = UI_TOKEN_KEY_BY_VAR.get(name);
      if (key) values[key] = m[2]!;
      else if (/^--ui-(?:fs|sp)-/.test(name)) values[name] = m[2]!;
      else if (name in UI_MOTION_VARS || name === '--ui-shadow' || name === '--ui-cell-pad') continue; // platform-provided
      else if (name.startsWith('--ui-')) unknown.push(name);
      else kept.push(`${name}: ${m[2]};`);
    }
    return kept.length ? `:root { ${kept.join(' ')} }` : '';
  });
  return { css: out.trim(), values, unknown };
}

// ── Endpoint identity slots (logo / names) ─────────────────────────────────

export interface EndpointIdentity {
  endpointName: string;
  projectName: string;
  logoUrl?: string | null;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Fills `data-slot="endpoint.logo|endpoint.name|project.name"` elements with the endpoint's
 * identity. Only simple (non-nested same-tag) elements are filled; the logo falls back to a
 * primary-colour square with the first character when the endpoint has no logo.
 */
/** Elements whose content may be replaced by an identity slot. */
const DISPLAY_TAGS = new Set(['span', 'div', 'strong', 'b', 'em', 'i', 'p', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'figure', 'small', 'li', 'td', 'th', 'button']);

export function fillEndpointSlots(html: string, id: EndpointIdentity): string {
  const text: Record<string, string> = { 'endpoint.name': id.endpointName, 'project.name': id.projectName };
  const first = [...(id.endpointName || id.projectName || '端')][0] ?? '端';
  const safeLogo = id.logoUrl && /^(?:\/|https?:\/\/|data:image\/)/i.test(id.logoUrl) ? id.logoUrl : '';
  const logo = safeLogo
    ? `<img src="${escapeHtml(safeLogo)}" alt="${escapeHtml(id.endpointName)}" style="width:100%;height:100%;object-fit:contain;display:block;" />`
    : `<span style="display:flex;width:100%;height:100%;min-width:24px;min-height:24px;align-items:center;justify-content:center;border-radius:var(--ui-radius);background:var(--ui-primary);color:var(--ui-on-primary);font-weight:700;">${escapeHtml(first)}</span>`;
  const slots = new Set(['endpoint.logo', 'endpoint.name', 'project.name']);
  // Start tags with their attributes; quoted values are consumed whole, so `<span …>` written
  // inside an attribute value is never mistaken for an element.
  const TAG = /<([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
  const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const fill = (part: string): string => {
    let out = '';
    let last = 0;
    TAG.lastIndex = 0;
    for (let m = TAG.exec(part); m; m = TAG.exec(part)) {
      const tag = m[1]!.toLowerCase();
      if (m[3] || !DISPLAY_TAGS.has(tag)) continue;
      let slot = '';
      ATTR.lastIndex = 0;
      for (let a = ATTR.exec(m[2]!); a; a = ATTR.exec(m[2]!)) {
        if (a[1]!.toLowerCase() === 'data-slot') slot = (a[2] ?? a[3] ?? a[4] ?? '').trim();
      }
      if (!slots.has(slot)) continue;
      const contentStart = m.index + m[0].length;
      const boundary = new RegExp(`</?${tag}(?=[\\s>])`, 'ig');
      boundary.lastIndex = contentStart;
      const next = boundary.exec(part);
      if (!next || !next[0].startsWith('</')) continue;
      const close = next.index;
      const content = slot === 'endpoint.logo' ? logo : escapeHtml(text[slot] ?? '');
      out += part.slice(last, contentStart) + content;
      last = close;
      TAG.lastIndex = close;
    }
    return out + part.slice(last);
  };
  // Never touch comments or script / style / textarea / title bodies.
  const out: string[] = [];
  const raw = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
  let last = 0;
  for (let m = raw.exec(html); m; m = raw.exec(html)) {
    out.push(fill(html.slice(last, m.index)), m[0]);
    last = m.index + m[0].length;
  }
  out.push(fill(html.slice(last)));
  return out.join('');
}

// ── Brand vs danger hue ─────────────────────────────────────────────────────

/** Hue (0–360) and saturation (0–1) of a hex colour (HSL). */
export function hueSaturation(hex: string): { hue: number; saturation: number; lightness: number } {
  const [r, g, b] = rgb(hex).map(c => c / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0, lightness: l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { hue: h, saturation: s, lightness: l };
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return toHex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}

/**
 * When the brand colour sits in the same hue band as the danger colour (a red brand), users can't
 * tell warnings from ordinary actions. Returns a deterministic suggestion that moves danger away.
 */
export function brandDangerClash(primary: string, danger: string): { clash: boolean; suggestion: string } {
  const p = normalizeHex(primary);
  const d = normalizeHex(danger);
  if (!p || !d) return { clash: false, suggestion: danger };
  const a = hueSaturation(p);
  const b = hueSaturation(d);
  const diff = Math.min(Math.abs(a.hue - b.hue), 360 - Math.abs(a.hue - b.hue));
  const clash = a.saturation > 0.35 && b.saturation > 0.35 && diff < 20 && Math.abs(a.lightness - b.lightness) < 0.15;
  if (!clash) return { clash, suggestion: d };
  // Keep danger red (a hue shift would read as "warning"), but separate it clearly in lightness.
  const lightness = a.lightness > 0.42 ? 0.3 : 0.58;
  return { clash, suggestion: hslToHex(b.hue, Math.min(0.85, Math.max(0.55, b.saturation)), lightness) };
}
