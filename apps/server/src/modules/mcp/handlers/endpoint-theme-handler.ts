import { isPlainObject } from '../../../utils/primitives.js';
import {
  STYLE_PRESETS,
  UI_DERIVED_KEYS,
  UI_FONT_SCALE_KEYS,
  UI_SPACE_SCALE_KEYS,
  UI_TOKEN_KEY_BY_VAR,
  UI_TOKEN_SPEC_BY_KEY,
  brandDangerClash,
  getStylePresetById,
  normalizeHex,
  normalizeTokenValue
} from '@persim/shared';
import { STYLE_PRESETS as LEGACY_STYLE_PRESETS } from '../../templates/design-system.js';
import { loadSingleEndpointStyleKit, persistEndpointStyleKit } from '../../templates/endpoint-style-kits.js';
import { toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';
import { resolveProjectEndpointForMcp } from './ui-library-handlers.js';

const LENGTH_RE = /^\d{1,3}(?:\.\d{1,2})?(?:px|rem|em)$/;
const DERIVED_KEY_SET = new Set<string>(UI_DERIVED_KEYS);

function tokenFormatHint(key: string): string {
  const spec = UI_TOKEN_SPEC_BY_KEY.get(key);
  if (!spec) return '不支持的变量';
  switch (spec.kind) {
    case 'color':
      return '颜色须为 #RRGGBB 或 #RGB';
    case 'length':
      return '尺寸须为数字加 px/rem/em，如 6px';
    case 'enum':
      return `只能是 ${spec.options?.join(' / ')}`;
    case 'rgba':
      return '须为 rgba(…) 写法';
    case 'shadow':
      return '须为阴影写法，如 0 4px 16px rgba(0, 0, 0, .12)';
    case 'font':
      return '字体名里不能有 ; { } < >';
  }
}

function resolveTokenKey(rawKey: string): string | null {
  const k = rawKey.trim();
  if (!k) return null;
  if (UI_TOKEN_SPEC_BY_KEY.has(k)) return k;
  return UI_TOKEN_KEY_BY_VAR.get(k) ?? null;
}

function mergeScalePatch(
  target: Record<string, string>,
  raw: unknown,
  keys: readonly string[],
  label: string
): string | null {
  if (!isPlainObject(raw)) return `${label} must be an object with keys ${keys.join('/')}`;
  for (const [k, v] of Object.entries(raw)) {
    if (!keys.includes(k)) return `Unsupported ${label} key "${k}"; allowed: ${keys.join(', ')}`;
    if (typeof v !== 'string' || !LENGTH_RE.test(v.trim())) {
      return `Invalid ${label}.${k}: must be a length with px/rem/em`;
    }
    target[k] = v.trim();
  }
  return null;
}

export function handleUpdateEndpointTheme(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const resolved = resolveProjectEndpointForMcp(ctx, args);
  if ('content' in resolved) return resolved;
  const { projectId, endpoint: ep } = resolved;

  let brandColor: string | undefined;
  if (args.brandColor !== undefined) {
    if (typeof args.brandColor !== 'string') {
      return toolResult({ error: 'brandColor must be a hex color string' }, true);
    }
    const hex = normalizeHex(args.brandColor);
    if (!hex) {
      return toolResult({ error: `brandColor "${args.brandColor}" 无效：必须是 #RRGGBB 或 #RGB` }, true);
    }
    brandColor = hex;
  }

  let presetKey: string | undefined;
  let presetBaseTokens: Record<string, string> | undefined;
  if (args.presetKey !== undefined) {
    if (typeof args.presetKey !== 'string' || !args.presetKey.trim()) {
      return toolResult({ error: 'presetKey must be a non-empty string' }, true);
    }
    const key = args.presetKey.trim();
    const sharedPreset = getStylePresetById(key);
    if (sharedPreset) {
      presetKey = sharedPreset.id;
      presetBaseTokens = sharedPreset.baseTokens;
    } else if (Object.hasOwn(LEGACY_STYLE_PRESETS, key)) {
      presetKey = key;
      presetBaseTokens = LEGACY_STYLE_PRESETS[key]!.tokens;
    } else {
      const validKeys = [...STYLE_PRESETS.map(p => p.id), ...Object.keys(LEGACY_STYLE_PRESETS)];
      return toolResult({
        error: `未知的 presetKey "${key}"，可选：${validKeys.join('、')}`
      }, true);
    }
  }

  if (args.applyPreset !== undefined && typeof args.applyPreset !== 'boolean') {
    return toolResult({ error: 'applyPreset must be a boolean' }, true);
  }
  const applyPreset = args.applyPreset === true;
  if (applyPreset && !presetKey) {
    return toolResult({ error: 'presetKey is required when applyPreset is true' }, true);
  }

  let customCss: string | undefined;
  if (args.customCss !== undefined) {
    if (typeof args.customCss !== 'string') {
      return toolResult({ error: 'customCss 必须是字符串' }, true);
    }
    customCss = args.customCss;
  }

  let componentNotes: string | undefined;
  if (args.componentNotes !== undefined) {
    if (typeof args.componentNotes !== 'string') {
      return toolResult({ error: 'componentNotes must be a string' }, true);
    }
    if (args.componentNotes.length > 4000) {
      return toolResult({ error: 'componentNotes exceeds 4000 characters' }, true);
    }
    componentNotes = args.componentNotes.trim();
  }

  let note = '';
  if (args.note !== undefined) {
    if (typeof args.note !== 'string') {
      return toolResult({ error: 'note must be a string' }, true);
    }
    note = args.note.trim().slice(0, 500);
  }

  const restoreKeys = new Set<string>();
  if (args.restoreAuto !== undefined) {
    if (!Array.isArray(args.restoreAuto)) {
      return toolResult({ error: 'restoreAuto must be an array of derived token keys or --ui-* variables' }, true);
    }
    for (const raw of args.restoreAuto) {
      if (typeof raw !== 'string') return toolResult({ error: 'restoreAuto entries must be strings' }, true);
      const key = resolveTokenKey(raw);
      if (!key || !DERIVED_KEY_SET.has(key)) {
        return toolResult({ error: `"${raw}" is not a derivable token key` }, true);
      }
      restoreKeys.add(key);
    }
  }

  const tokenPatch: Record<string, unknown> = {};
  const fontSizesPatch: Record<string, string> = {};
  const spacingPatch: Record<string, string> = {};
  const seenKeys = new Map<string, string>();

  if (args.tokens !== undefined) {
    if (!isPlainObject(args.tokens)) {
      return toolResult({ error: 'tokens must be an object' }, true);
    }
    for (const [rawKey, rawVal] of Object.entries(args.tokens)) {
      if (rawKey === 'fontSizes') {
        const err = mergeScalePatch(fontSizesPatch, rawVal, UI_FONT_SCALE_KEYS, 'tokens.fontSizes');
        if (err) return toolResult({ error: err }, true);
        continue;
      }
      if (rawKey === 'spacing') {
        const err = mergeScalePatch(spacingPatch, rawVal, UI_SPACE_SCALE_KEYS, 'tokens.spacing');
        if (err) return toolResult({ error: err }, true);
        continue;
      }
      if (rawKey.startsWith('--ui-fs-')) {
        const step = rawKey.slice(8);
        if (!(UI_FONT_SCALE_KEYS as readonly string[]).includes(step)) {
          return toolResult({ error: `不支持的字号变量 "${rawKey}"` }, true);
        }
        if (typeof rawVal !== 'string' || !LENGTH_RE.test(rawVal.trim())) {
          return toolResult({ error: `${rawKey} 无效：必须是带 px/rem/em 单位的长度` }, true);
        }
        fontSizesPatch[step] = rawVal.trim();
        continue;
      }
      if (rawKey.startsWith('--ui-sp-')) {
        const step = rawKey.slice(8);
        if (!(UI_SPACE_SCALE_KEYS as readonly string[]).includes(step)) {
          return toolResult({ error: `不支持的间距变量 "${rawKey}"` }, true);
        }
        if (typeof rawVal !== 'string' || !LENGTH_RE.test(rawVal.trim())) {
          return toolResult({ error: `${rawKey} 无效：必须是带 px/rem/em 单位的长度` }, true);
        }
        spacingPatch[step] = rawVal.trim();
        continue;
      }

      const key = resolveTokenKey(rawKey);
      if (!key) {
        return toolResult({ error: `不支持的变量 "${rawKey}"（不在界面变量契约 v2 中）` }, true);
      }
      if (rawVal === null) {
        if (!DERIVED_KEY_SET.has(key)) {
          return toolResult({ error: `基础变量 "${rawKey}" 不能设为 null` }, true);
        }
        restoreKeys.add(key);
        continue;
      }
      const normalized = normalizeTokenValue(key, rawVal);
      if (normalized === null) {
        return toolResult({ error: `${rawKey} 的取值无效：${tokenFormatHint(key)}` }, true);
      }
      const prev = seenKeys.get(key);
      if (prev !== undefined && prev !== normalized) {
        return toolResult({ error: `tokens 中变量 "${key}" 的取值相互冲突` }, true);
      }
      seenKeys.set(key, normalized);
      tokenPatch[key] = normalized;
    }
  }

  if (Object.keys(fontSizesPatch).length > 0) tokenPatch.fontSizes = fontSizesPatch;
  if (Object.keys(spacingPatch).length > 0) tokenPatch.spacing = spacingPatch;

  if (brandColor) {
    if (typeof tokenPatch.primary === 'string' && tokenPatch.primary !== brandColor) {
      return toolResult({ error: `brandColor (${brandColor}) conflicts with tokens.primary (${tokenPatch.primary})` }, true);
    }
    tokenPatch.primary = brandColor;
  }

  const hasMutation =
    Object.keys(tokenPatch).length > 0 ||
    restoreKeys.size > 0 ||
    presetKey !== undefined ||
    customCss !== undefined ||
    componentNotes !== undefined;
  if (!hasMutation) {
    return toolResult({
      error: '请至少提供一项要更新的内容（brandColor、tokens、restoreAuto、presetKey、customCss 或 componentNotes）'
    }, true);
  }

  const stored = loadSingleEndpointStyleKit(ctx.db, projectId, ep.id)?.styleKit;
  const effectiveTokens: Record<string, unknown> = applyPreset && presetBaseTokens
    ? { ...presetBaseTokens, ...tokenPatch }
    : { ...tokenPatch };
  for (const scale of ['fontSizes', 'spacing'] as const) {
    if (effectiveTokens[scale]) {
      effectiveTokens[scale] = { ...(stored?.tokens[scale] ?? {}), ...(effectiveTokens[scale] as object) };
    }
  }

  const manualSet = new Set<string>(applyPreset ? [] : stored?.manualKeys ?? []);
  for (const k of restoreKeys) manualSet.delete(k);
  for (const k of Object.keys(effectiveTokens)) {
    if (DERIVED_KEY_SET.has(k) && !restoreKeys.has(k)) {
      manualSet.add(k);
    }
  }

  const { styleKit } = persistEndpointStyleKit(
    ctx.db,
    projectId,
    ep,
    {
      presetKey,
      tokens: effectiveTokens,
      manualKeys: [...manualSet],
      customCss,
      componentNotes,
      note
    },
    ctx.auth.actor
  );

  const clash = brandDangerClash(styleKit.tokens.primary, styleKit.tokens.danger);
  return toolResult({
    ok: true,
    projectId,
    endpoint: {
      id: ep.id,
      code: ep.code,
      name: ep.name,
      kind: ep.kind,
      brandColor: styleKit.tokens.primary
    },
    styleKit: {
      presetKey: styleKit.presetKey,
      tokens: styleKit.tokens,
      manualKeys: styleKit.manualKeys,
      adjustments: styleKit.adjustments,
      updatedAt: styleKit.updatedAt
    },
    themeCssUrl: `/api/projects/${projectId}/endpoints/${ep.id}/theme.css`,
    ...(note ? { note } : {}),
    ...(clash.clash ? { clashWarning: { message: '主色与警示色色相接近', suggestedDanger: clash.suggestion } } : {})
  });
}

export const ENDPOINT_THEME_TOOL = {
  name: 'update_endpoint_theme',
  description: 'Update endpoint brandColor & UI v2 tokens (--ui-* or camelCase); auto-derives palette & logs audit.',
  inputSchema: {
    type: 'object',
    properties: {
      projectId: { type: 'string' },
      endpoint: { type: 'string', description: 'Endpoint ID or code' },
      brandColor: { type: 'string', description: 'Primary hex color (#RRGGBB)' },
      tokens: { type: 'object', description: 'Token overrides (e.g. --ui-nav-bg, --ui-bg, radius, fontSizes)' },
      restoreAuto: { type: 'array', items: { type: 'string' }, description: 'Derived keys to revert to auto' },
      presetKey: {
        type: 'string',
        description:
          'WCAG-AA style preset ID (e.g. warm-stone-saas, linear-precision, mercury-fintech, retail-brand-red, etc.) or legacy key (enterprise_admin|modern_saas|mobile_consumer|mobile_worker)'
      },
      applyPreset: { type: 'boolean', description: 'Apply preset tokens underneath overrides' },
      customCss: { type: 'string' },
      componentNotes: { type: 'string' },
      note: { type: 'string', description: 'Audit note' }
    },
    required: ['projectId', 'endpoint']
  }
} as const;
