import type { DatabaseSync } from 'node:sqlite';
import type { OkIdResponse, PrototypeTemplateRecord, PrototypeTemplateResponse, PrototypeTemplatesListResponse, TemplateEndpointKind } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, slugify } from '../../utils/ids.js';
import {
  buildDesignSystemMcpGuide,
  compileDesignSystemCss,
  resolveEndpointTokens,
  upgradeLegacyTokens,
  resolveStyleKitTokenPatch,
  STYLE_PRESETS,
  type EndpointDesignTokens,
  type EndpointStyleKit
} from './design-system.js';
import { workbenchActor } from '../../utils/actor.js';
import { UiLibraryError, validateEndpointCustomCss } from '../ui-library/document.js';
import { runTransaction } from '../../db/connection.js';
import { BUILTIN_TEMPLATES } from './builtin-templates.js';
export type { TemplateEndpointKind };

const VALID_ENDPOINT_KINDS: TemplateEndpointKind[] = ['desktop', 'mobile', 'miniprogram', 'tablet'];

export interface PrototypeTemplateRow {
  id: string;
  slug: string;
  name: string;
  industry: string;
  endpoint_kind: TemplateEndpointKind;
  description: string;
  design_tokens_json: string;
  sop_rules: string;
  skeleton_html: string;
  is_builtin: number;
  updated_at: string;
}

export type PrototypeTemplateItem = PrototypeTemplateRecord;

function parseTokens(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        out[k] = String(v ?? '');
      }
      return out;
    }
  } catch {
    // ignore
  }
  return {};
}

export function mapPrototypeTemplateRow(row: PrototypeTemplateRow): PrototypeTemplateItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    industry: row.industry,
    endpointKind: row.endpoint_kind,
    description: row.description,
    designTokens: parseTokens(row.design_tokens_json),
    sopRules: row.sop_rules,
    skeletonHtml: row.skeleton_html,
    isBuiltin: Boolean(row.is_builtin),
    updatedAt: row.updated_at
  };
}

export function seedBuiltinPrototypeTemplates(db: DatabaseSync): void {
  const ts = nowIso();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO prototype_templates (
       id, slug, name, industry, endpoint_kind, description,
       design_tokens_json, sop_rules, skeleton_html, is_builtin, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );
  for (const tpl of BUILTIN_TEMPLATES) {
    stmt.run(
      tpl.id,
      tpl.slug,
      tpl.name,
      tpl.industry,
      tpl.endpointKind,
      tpl.description,
      JSON.stringify(tpl.designTokens),
      tpl.sopRules,
      tpl.skeletonHtml,
      ts
    );
  }
}

export async function registerPrototypeTemplateRoutes(app: FastifyInstance): Promise<void> {
  seedBuiltinPrototypeTemplates(app.db);

  app.get<{ Querystring: { industry?: string; endpointKind?: string } }>(
    '/api/prototype-templates',
    async request => {
      const clauses: string[] = [];
      const params: string[] = [];
      if (request.query?.industry?.trim()) {
        clauses.push('industry = ?');
        params.push(request.query.industry.trim());
      }
      if (request.query?.endpointKind?.trim()) {
        clauses.push('endpoint_kind = ?');
        params.push(request.query.endpointKind.trim());
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = app.db
        .prepare(
          `SELECT * FROM prototype_templates ${where} ORDER BY is_builtin DESC, updated_at DESC`
        )
        .all(...params) as unknown as PrototypeTemplateRow[];
      return { templates: rows.map(mapPrototypeTemplateRow) } satisfies PrototypeTemplatesListResponse;
    }
  );

  app.get<{ Params: { id: string } }>('/api/prototype-templates/:id', async (request, reply) => {
    const row = app.db
      .prepare('SELECT * FROM prototype_templates WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as unknown as PrototypeTemplateRow | undefined;
    if (!row) {
      return reply.code(404).send({ error: 'Prototype template not found' });
    }
    return { template: mapPrototypeTemplateRow(row) } satisfies PrototypeTemplateResponse;
  });

  app.post<{
    Body: {
      name?: string;
      slug?: string;
      industry?: string;
      endpointKind?: TemplateEndpointKind;
      description?: string;
      designTokens?: Record<string, string>;
      sopRules?: string;
      skeletonHtml?: string;
    };
  }>('/api/prototype-templates', async (request, reply) => {
    const body = request.body ?? {};
    const name = String(body.name ?? '').trim();
    if (!name) {
      return reply.code(400).send({ error: 'Template name is required' });
    }
    const endpointKind: TemplateEndpointKind =
      body.endpointKind && VALID_ENDPOINT_KINDS.includes(body.endpointKind)
        ? body.endpointKind
        : 'desktop';
    const industry = String(body.industry ?? 'general').trim() || 'general';
    const rawSlug = String(body.slug ?? '').trim() || slugify(name, 'tpl');
    const id = createId('tpl');
    const ts = nowIso();

    const exists = app.db
      .prepare('SELECT id FROM prototype_templates WHERE slug = ?')
      .get(rawSlug) as { id: string } | undefined;
    const slug = exists ? `${rawSlug}-${Date.now().toString(36).slice(-4)}` : rawSlug;

    app.db
      .prepare(
        `INSERT INTO prototype_templates (
           id, slug, name, industry, endpoint_kind, description,
           design_tokens_json, sop_rules, skeleton_html, is_builtin, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        id,
        slug,
        name,
        industry,
        endpointKind,
        String(body.description ?? '').trim(),
        JSON.stringify(body.designTokens ?? {}),
        String(body.sopRules ?? ''),
        String(body.skeletonHtml ?? ''),
        ts
      );

    logAudit(app.db, {
      action: 'prototype_template.created',
      entityType: 'prototype_template',
      entityId: id,
      payload: { slug, name, industry, endpointKind }
    });

    const row = app.db
      .prepare('SELECT * FROM prototype_templates WHERE id = ?')
      .get(id) as unknown as PrototypeTemplateRow;
    return reply.code(201).send({ template: mapPrototypeTemplateRow(row) } satisfies PrototypeTemplateResponse);
  });

  app.patch<{
    Params: { id: string };
    Body: {
      name?: string;
      industry?: string;
      endpointKind?: TemplateEndpointKind;
      description?: string;
      designTokens?: Record<string, string>;
      sopRules?: string;
      skeletonHtml?: string;
    };
  }>('/api/prototype-templates/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT * FROM prototype_templates WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as unknown as PrototypeTemplateRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Prototype template not found' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: string[] = [];
    if (typeof body.name === 'string' && body.name.trim()) {
      updates.push('name = ?');
      params.push(body.name.trim());
    }
    if (typeof body.industry === 'string' && body.industry.trim()) {
      updates.push('industry = ?');
      params.push(body.industry.trim());
    }
    if (body.endpointKind && VALID_ENDPOINT_KINDS.includes(body.endpointKind)) {
      updates.push('endpoint_kind = ?');
      params.push(body.endpointKind);
    }
    if (typeof body.description === 'string') {
      updates.push('description = ?');
      params.push(body.description.trim());
    }
    if (body.designTokens && typeof body.designTokens === 'object') {
      updates.push('design_tokens_json = ?');
      params.push(JSON.stringify(body.designTokens));
    }
    if (typeof body.sopRules === 'string') {
      updates.push('sop_rules = ?');
      params.push(body.sopRules);
    }
    if (typeof body.skeletonHtml === 'string') {
      updates.push('skeleton_html = ?');
      params.push(body.skeletonHtml);
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(nowIso(), existing.id);
      app.db
        .prepare(`UPDATE prototype_templates SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);
    }

    const updated = app.db
      .prepare('SELECT * FROM prototype_templates WHERE id = ?')
      .get(existing.id) as unknown as PrototypeTemplateRow;
    return { template: mapPrototypeTemplateRow(updated) } satisfies PrototypeTemplateResponse;
  });

  app.delete<{ Params: { id: string } }>('/api/prototype-templates/:id', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, slug, name, is_builtin FROM prototype_templates WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as
      | { id: string; slug: string; name: string; is_builtin: number }
      | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Prototype template not found' });
    }
    if (existing.is_builtin) return reply.code(409).send({ error: '内置模板不能删除' });
    runTransaction(app.db, () => {
      app.db.prepare('UPDATE endpoints SET template_id = NULL WHERE template_id = ?').run(existing.id);
      app.db.prepare('DELETE FROM prototype_templates WHERE id = ?').run(existing.id);
    });
    return { ok: true, id: existing.id } satisfies OkIdResponse;
  });

  // ── Project Endpoint Style Kit (Per-Project & Per-Endpoint Design System) ───

  app.get<{ Params: { id: string } }>('/api/projects/:id/style-kit', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, name FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string; name: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }
    const items = loadProjectEndpointStyleKits(app.db, project.id);
    return {
      projectId: project.id,
      presets: STYLE_PRESETS,
      endpoints: items
    };
  });

  app.put<{
    Params: { id: string; epId: string };
    Body: {
      presetKey?: string;
      tokens?: Partial<EndpointDesignTokens>;
      customCss?: string;
      componentNotes?: string;
    };
  }>('/api/projects/:id/endpoints/:epId/style-kit', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
      .get(request.params.id, request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    const ep = app.db
      .prepare('SELECT id, code, name, kind, brand_color FROM endpoints WHERE id = ? AND project_id = ?')
      .get(request.params.epId, project.id) as
      | { id: string; code: string; name: string; kind: string; brand_color: string }
      | undefined;
    if (!ep) {
      return reply.code(404).send({ error: 'Endpoint not found' });
    }

    const body = request.body ?? {};
    let styleKit: EndpointStyleKit;
    try {
      ({ styleKit } = persistEndpointStyleKit(app.db, project.id, ep, body, workbenchActor(request)));
    } catch (err) {
      if (err instanceof UiLibraryError) return reply.code(err.statusCode).send({ error: err.message, issues: err.issues });
      throw err;
    }
    const { tokens, customCss, componentNotes } = styleKit;
    const compiledCss = compileDesignSystemCss(tokens, customCss);
    const mcpGuide = buildDesignSystemMcpGuide(ep.name, ep.code, tokens, componentNotes);
    return { ok: true, styleKit, compiledCss, mcpGuide };
  });

  app.get<{ Params: { id: string; epId: string } }>(
    '/api/projects/:id/endpoints/:epId/theme.css',
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id FROM projects WHERE id = ? OR slug = ?')
        .get(request.params.id, request.params.id) as { id: string } | undefined;
      if (!project) {
        return reply.code(404).send('/* Project not found */');
      }
      const kit = loadSingleEndpointStyleKit(app.db, project.id, request.params.epId);
      if (!kit) {
        return reply.code(404).send('/* Endpoint not found */');
      }
      reply.type('text/css; charset=utf-8');
      reply.header('Cache-Control', 'no-cache');
      return kit.compiledCss;
    }
  );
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
        (ep.kind === 'mobile' || ep.kind === 'miniprogram' ? 'mobile_consumer' : 'enterprise_admin');
  if (input.customCss !== undefined && typeof input.customCss !== 'string') throw new UiLibraryError('customCss must be a string');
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

  let parsed: Record<string, unknown> = {};
  if (spec?.value_json) {
    try {
      const obj = JSON.parse(spec.value_json);
      if (obj && typeof obj === 'object') parsed = obj as Record<string, unknown>;
    } catch {
      // ignore
    }
  }

  const rawTokens = parsed.tokens && typeof parsed.tokens === 'object' ? (parsed.tokens as Record<string, unknown>) : {};
  const upgraded =
    parsed.tokenVersion === 2
      ? { values: rawTokens, manualKeys: Array.isArray(parsed.manualKeys) ? (parsed.manualKeys as string[]) : [] }
      : upgradeLegacyTokens(rawTokens);
  const resolved = resolveEndpointTokens(upgraded.values, ep.kind, ep.brand_color, upgraded.manualKeys);
  const tokens = resolved.tokens;
  const presetKey =
    typeof parsed.presetKey === 'string' && parsed.presetKey.trim()
      ? parsed.presetKey.trim()
      : ep.kind === 'mobile' || ep.kind === 'miniprogram'
        ? 'mobile_consumer'
        : 'enterprise_admin';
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
