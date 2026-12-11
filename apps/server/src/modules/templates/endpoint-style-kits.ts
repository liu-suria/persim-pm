import {
  compileEndpointDesignMd,
  getStylePresetById,
  tokenFamilyForKind,
  type PinnedDesignReference,
  type ResolvedTokenSet
} from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import { parseJsonObject } from '../../utils/primitives.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import { searchDesignReferences } from '../design-references/service.js';
import {
  buildDesignSystemMcpGuide,
  compileDesignSystemCss,
  resolveEndpointTokens,
  resolveStyleKitTokenPatch,
  STYLE_PRESETS as LEGACY_STYLE_PRESETS,
  type EndpointDesignTokens,
  type EndpointStyleKit
} from './design-system.js';
import { UiLibraryError, validateEndpointCustomCss } from './template-validation.js';
import { runTransaction } from '../../db/connection.js';

/**
 * The kit a new endpoint starts from follows endpointFormFactor / tokenFamilyForKind (one rule):
 * phones (mobile, miniprogram, h5) start from the consumer kit; tablets (tablet, car_hmi, pos,
 * iot_screen) and desktops (desktop, dashboard) start from the admin kit.
 */
export function defaultStylePreset(kind: string | null | undefined): 'mobile_consumer' | 'enterprise_admin' {
  return tokenFamilyForKind(kind) === 'mobile' ? 'mobile_consumer' : 'enterprise_admin';
}

/**
 * Saves an endpoint style kit. Tokens are merged over the stored ones so a caller that only
 * knows some fields (older clients, library imports) can't silently reset the rest; customCss /
 * componentNotes / presetKey keep their stored value when omitted.
 */
export function persistEndpointStyleKit(
  db: DatabaseSync,
  projectId: string,
  ep: { id: string; code: string; name: string; kind: string; brand_color: string },
  input: {
    presetKey?: string;
    tokens?: Partial<EndpointDesignTokens> | Record<string, unknown>;
    /** Derived keys kept as hand-set; omit to infer (a changed derived value becomes manual). */
    manualKeys?: unknown;
    customCss?: string;
    componentNotes?: string;
    note?: string;
  },
  actor: string
): { styleKit: EndpointStyleKit } {
  if (!db.isTransaction) return runTransaction(db, () => persistEndpointStyleKit(db, projectId, ep, input, actor));
  const stored = loadSingleEndpointStyleKit(db, projectId, ep.id)?.styleKit;
  const incoming = input.tokens && typeof input.tokens === 'object' ? input.tokens : {};
  const resolved = resolveStyleKitTokenPatch(ep, stored, incoming, input.manualKeys);
  const tokens = resolved.tokens;
  const presetKey =
    typeof input.presetKey === 'string' && input.presetKey.trim()
      ? input.presetKey.trim()
      : stored?.presetKey ??
        defaultStylePreset(ep.kind);
  if (input.customCss !== undefined && typeof input.customCss !== 'string') throw new UiLibraryError('customCss 必须是字符串');
  const customCss = input.customCss ?? stored?.customCss ?? '';
  const issues = validateEndpointCustomCss(customCss);
  if (issues.length) throw new UiLibraryError(issues[0]!.message, 400, issues);
  const componentNotes =
    typeof input.componentNotes === 'string' ? input.componentNotes : stored?.componentNotes ?? '';
  const ts = nowIso();
  const styleKit: EndpointStyleKit = {
    endpointId: ep.id,
    presetKey,
    tokens,
    customCss,
    componentNotes,
    manualKeys: resolved.manualKeys,
    adjustments: resolved.adjustments,
    updatedAt: ts
  };

  db.prepare(
    `INSERT INTO project_standard_overrides (id, project_id, dimension, kind, key, label, value_json, updated_at)
     VALUES (?, ?, 'visual_components', 'endpoint_theme', ?, ?, ?, ?)
     ON CONFLICT(project_id, kind, key) DO UPDATE SET
       label = excluded.label,
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(`${projectId}:endpoint_theme:${ep.id}`, projectId, ep.id, `${ep.name} 样式库`, JSON.stringify({ ...styleKit, tokenVersion: 2 }), ts);

  // Keep endpoint.brand_color synced with primary token
  if (/^#[0-9a-fA-F]{6}$/.test(tokens.primary)) {
    db.prepare('UPDATE endpoints SET brand_color = ? WHERE id = ?').run(tokens.primary, ep.id);
  }

  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 500) : '';
  logAudit(db, {
    projectId,
    actor,
    action: 'endpoint.style_kit_updated',
    entityType: 'endpoint',
    entityId: ep.id,
    payload: { presetKey, primary: tokens.primary, radius: tokens.radius, ...(note ? { note } : {}) }
  });
  return { styleKit };
}

export function loadSingleEndpointStyleKit(
  db: DatabaseSync,
  projectId: string,
  endpointId: string
): {
  endpoint: { id: string; code: string; name: string; kind: string; brandColor: string };
  styleKit: EndpointStyleKit;
  compiledCss: string;
  mcpGuide: string;
} | null {
  const ep = db
    .prepare('SELECT id, code, name, kind, brand_color FROM endpoints WHERE id = ? AND project_id = ?')
    .get(endpointId, projectId) as
    | { id: string; code: string; name: string; kind: string; brand_color: string }
    | undefined;
  if (!ep) return null;

  const spec = db
    .prepare(
      `SELECT value_json, updated_at FROM project_standard_overrides
       WHERE project_id = ? AND kind = 'endpoint_theme' AND key = ?`
    )
    .get(projectId, ep.id) as { value_json: string; updated_at: string } | undefined;

  const parsed = parseJsonObject(spec?.value_json);
  const rawTokens = parsed.tokens && typeof parsed.tokens === 'object' ? (parsed.tokens as Record<string, unknown>) : {};
  const manualKeys = Array.isArray(parsed.manualKeys) ? parsed.manualKeys : [];
  const resolved = resolveEndpointTokens(rawTokens, ep.kind, ep.brand_color, manualKeys);
  const tokens = resolved.tokens;
  const presetKey =
    typeof parsed.presetKey === 'string' && parsed.presetKey.trim()
      ? parsed.presetKey.trim()
      : defaultStylePreset(ep.kind);
  const customCss = typeof parsed.customCss === 'string' ? parsed.customCss : '';
  const componentNotes = typeof parsed.componentNotes === 'string' ? parsed.componentNotes : '';
  const styleKit: EndpointStyleKit = {
    endpointId: ep.id,
    presetKey,
    tokens,
    customCss,
    componentNotes,
    manualKeys: resolved.manualKeys,
    adjustments: resolved.adjustments,
    updatedAt: spec?.updated_at
  };

  return {
    endpoint: {
      id: ep.id,
      code: ep.code,
      name: ep.name,
      kind: ep.kind,
      brandColor: ep.brand_color
    },
    styleKit,
    compiledCss: compileDesignSystemCss(tokens, customCss),
    mcpGuide: buildDesignSystemMcpGuide(ep.name, ep.code, tokens, componentNotes)
  };
}

export function loadProjectEndpointStyleKits(db: DatabaseSync, projectId: string) {
  const endpoints = db
    .prepare(
      `SELECT id FROM endpoints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`
    )
    .all(projectId) as Array<{ id: string }>;
  return endpoints
    .map(e => loadSingleEndpointStyleKit(db, projectId, e.id))
    .filter((item): item is NonNullable<typeof item> => item !== null);
}

export interface CompiledEndpointDesignMd {
  projectId: string;
  projectName: string;
  endpoint: { id: string; code: string; name: string; kind: string; brandColor: string };
  presetKey: string;
  presetName?: string;
  pinnedCount: number;
  markdown: string;
}

export function compileProjectEndpointDesignMd(
  db: DatabaseSync,
  projectId: string,
  endpointId: string
): CompiledEndpointDesignMd | null {
  const project = db
    .prepare('SELECT id, name FROM projects WHERE id = ? AND deleted_at IS NULL')
    .get(projectId) as { id: string; name: string } | undefined;
  if (!project) return null;

  const kit = loadSingleEndpointStyleKit(db, project.id, endpointId);
  if (!kit) return null;

  const flatTokens: Record<string, string> = {};
  for (const [k, v] of Object.entries(kit.styleKit.tokens)) {
    if (typeof v === 'string') flatTokens[k] = v;
  }
  const resolved: ResolvedTokenSet = {
    tokens: flatTokens,
    fontSizes: kit.styleKit.tokens.fontSizes,
    spacing: kit.styleKit.tokens.spacing,
    manualKeys: kit.styleKit.manualKeys,
    adjustments: kit.styleKit.adjustments
  };

  const presetName =
    getStylePresetById(kit.styleKit.presetKey)?.name ??
    LEGACY_STYLE_PRESETS[kit.styleKit.presetKey]?.label;

  const pinnedRes = searchDesignReferences(db, { projectId: project.id, pinnedOnly: true, limit: 12 });
  const pinnedReferences: PinnedDesignReference[] = pinnedRes.items.map(item => ({
    id: item.id,
    title: item.title,
    categoryZh: item.categoryZh || item.category || undefined,
    summary: item.summary || undefined
  }));

  const markdown = compileEndpointDesignMd({
    projectName: project.name,
    endpointName: kit.endpoint.name,
    endpointKind: kit.endpoint.kind,
    resolved,
    presetName,
    pinnedReferences: pinnedReferences.length > 0 ? pinnedReferences : undefined,
    extraNotes: kit.styleKit.componentNotes?.trim() ? kit.styleKit.componentNotes : undefined
  });

  return {
    projectId: project.id,
    projectName: project.name,
    endpoint: kit.endpoint,
    presetKey: kit.styleKit.presetKey,
    presetName,
    pinnedCount: pinnedReferences.length,
    markdown
  };
}
