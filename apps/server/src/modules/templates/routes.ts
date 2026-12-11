import { parseJsonObject } from '../../utils/json.js';
import type { DatabaseSync } from 'node:sqlite';
import type { OkIdResponse, PrototypeTemplateRecord, PrototypeTemplateResponse, PrototypeTemplatesListResponse, TemplateEndpointKind } from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, slugify } from '../../utils/ids.js';
import { buildDesignSystemMcpGuide, compileDesignSystemCss, STYLE_PRESETS, type EndpointDesignTokens, type EndpointStyleKit } from './design-system.js';
import { workbenchActor } from '../../utils/actor.js';
import { UiLibraryError } from './template-validation.js';
import { runTransaction } from '../../db/connection.js';
import { BUILTIN_TEMPLATES } from './builtin-templates.js';
import { compileProjectEndpointDesignMd, loadProjectEndpointStyleKits, loadSingleEndpointStyleKit, persistEndpointStyleKit } from './endpoint-style-kits.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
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
  const out: Record<string, string> = {};
  try {
    for (const [k, v] of Object.entries(parseJsonObject(raw))) out[k] = String(v ?? '');
  } catch {
    return {}; // a value whose string conversion throws: treat the whole stored row as empty, as before
  }
  return out;
}

function mapPrototypeTemplateRow(row: PrototypeTemplateRow): PrototypeTemplateItem {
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

function seedBuiltinPrototypeTemplates(db: DatabaseSync): void {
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
      return reply.code(404).send({ error: '原型模板不存在' });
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
      return reply.code(400).send({ error: '请填写模板名称' });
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
      return reply.code(404).send({ error: '原型模板不存在' });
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
      return reply.code(404).send({ error: '原型模板不存在' });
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
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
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
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const ep = app.db
      .prepare('SELECT id, code, name, kind, brand_color FROM endpoints WHERE id = ? AND project_id = ?')
      .get(request.params.epId, project.id) as
      | { id: string; code: string; name: string; kind: string; brand_color: string }
      | undefined;
    if (!ep) {
      return reply.code(404).send({ error: '产品端不存在' });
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
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send('/* Project not found */');
      }
      const kit = loadSingleEndpointStyleKit(app.db, project.id, request.params.epId);
      if (!kit) {
        return reply.code(404).send('/* Endpoint not found */');
      }
      reply.type('text/css; charset=utf-8');
      reply.header('Cache-Control', 'private, no-cache');
      reply.header('Vary', 'Cookie, Authorization');
      return kit.compiledCss;
    }
  );

  app.get<{ Params: { id: string; epId: string } }>(
    '/api/projects/:id/endpoints/:epId/design.md',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send(`# ${PROJECT_NOT_FOUND}\n`);
      }
      const compiled = compileProjectEndpointDesignMd(app.db, project.id, request.params.epId);
      if (!compiled) {
        return reply.code(404).send('# Endpoint not found\n');
      }
      reply.type('text/markdown; charset=utf-8');
      reply.header('Cache-Control', 'private, no-cache');
      reply.header('Vary', 'Cookie, Authorization');
      reply.header('X-Content-Type-Options', 'nosniff');
      return compiled.markdown;
    }
  );
}
