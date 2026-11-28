import { findInstalledSkills, previewTaskRules, readProjectRules } from '../../knowledge/task-rules.js';
import { isTaskRuleScene } from '@persim/shared';
import { specInScope } from '../../dev-collab/content-scope.js';
import { listProjectSpecs } from '../../../db/project-specs.js';
import { workbenchStandardsForAgents } from '../../workbench-standards/standards.js';
import { logAudit } from '../../../utils/crypto.js';
import { createId, nowIso } from '../../../utils/ids.js';
import { buildEndpointStyleSummary, SHARED_UI_KIT_GUIDE } from '../../templates/design-system.js';
import { projectUiLibraries, UI_LIBRARY_AGENT_RULES } from '../../ui-library/agent-guide.js';
import { loadProjectEndpointStyleKits } from '../../templates/endpoint-style-kits.js';
import { getEndpointConsistencySummary } from '../../endpoints/consistency-routes.js';
import { safeParseJson, toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';

interface TargetPageRow {
  id: string;
  project_id: string;
  requirement_id: string;
  code: string;
  legacy_code: string;
  title: string;
}

export function handleLinkRequirementContextPages(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db, auth } = ctx;
  const rawReqId = String(args.requirementId ?? '').trim();
  if (!rawReqId) {
    return toolResult({ error: 'requirementId is required' }, true);
  }
  if (!Array.isArray(args.pages)) {
    return toolResult({ error: 'pages array is required' }, true);
  }

  let req = db
    .prepare('SELECT id, project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
    .get(rawReqId) as { id: string; project_id: string } | undefined;
  if (!req && auth.tokenProjectId) {
    req = db
      .prepare('SELECT id, project_id FROM requirements WHERE project_id = ? AND code = ? AND deleted_at IS NULL')
      .get(auth.tokenProjectId, rawReqId) as { id: string; project_id: string } | undefined;
  }
  if (!req || (auth.tokenProjectId && req.project_id !== auth.tokenProjectId)) {
    return toolResult({ error: `Requirement not found: ${rawReqId}` }, true);
  }

  if (auth.allowedRequirementIds && !auth.allowedRequirementIds.has(req.id)) return toolResult({ error: '需求超出当前令牌的授权范围' }, true);
  const resolvedItems: Array<{
    page: TargetPageRow;
    role: 'context' | 'reference';
    note: string;
  }> = [];

  for (let i = 0; i < args.pages.length; i += 1) {
    const rawItem = args.pages[i];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return toolResult({ error: `pages[${i}] must be an object` }, true);
    }
    const item = rawItem as Record<string, unknown>;
    const rawPageId = typeof item.pageId === 'string' ? item.pageId.trim() : '';
    const rawPageCode =
      typeof item.pageCode === 'string' && item.pageCode.trim()
        ? item.pageCode.trim()
        : typeof item.code === 'string'
          ? item.code.trim()
          : '';
    const note = typeof item.note === 'string' ? item.note.trim() : '';
    const role: 'context' | 'reference' = item.role === 'reference' ? 'reference' : 'context';

    if (!rawPageId && !rawPageCode) {
      return toolResult({ error: `pages[${i}] requires pageId or pageCode` }, true);
    }

    let targetPage: TargetPageRow | undefined;
    if (rawPageId) {
      targetPage = db
        .prepare(
          `SELECT id, project_id, requirement_id, code, legacy_code, title
           FROM pages
           WHERE project_id = ? AND deleted_at IS NULL AND id = ?`
        )
        .get(req.project_id, rawPageId) as TargetPageRow | undefined;
      if (!targetPage && rawPageCode) {
        targetPage = db
          .prepare(
            `SELECT id, project_id, requirement_id, code, legacy_code, title
             FROM pages
             WHERE project_id = ? AND deleted_at IS NULL
               AND (
                 LOWER(code) = LOWER(?)
                 OR (legacy_code != '' AND LOWER(legacy_code) = LOWER(?))
                 OR (base_code != '' AND LOWER(base_code) = LOWER(?))
               )
             ORDER BY
               CASE
                 WHEN LOWER(code) = LOWER(?) THEN 0
                 WHEN legacy_code != '' AND LOWER(legacy_code) = LOWER(?) THEN 1
                 ELSE 2
               END,
               CASE WHEN requirement_id != ? THEN 0 ELSE 1 END,
               version_num DESC,
               confirmed_version DESC,
               updated_at DESC
             LIMIT 1`
          )
          .get(
            req.project_id,
            rawPageCode,
            rawPageCode,
            rawPageCode,
            rawPageCode,
            rawPageCode,
            req.id
          ) as TargetPageRow | undefined;
      }
      if (!targetPage) {
        return toolResult({ error: `Target page not found in project: ${rawPageId}` }, true);
      }
    } else {
      targetPage = db
        .prepare(
          `SELECT id, project_id, requirement_id, code, legacy_code, title
           FROM pages
           WHERE project_id = ? AND deleted_at IS NULL
             AND (
               LOWER(code) = LOWER(?)
               OR (legacy_code != '' AND LOWER(legacy_code) = LOWER(?))
               OR (base_code != '' AND LOWER(base_code) = LOWER(?))
             )
           ORDER BY
             CASE
               WHEN LOWER(code) = LOWER(?) THEN 0
               WHEN legacy_code != '' AND LOWER(legacy_code) = LOWER(?) THEN 1
               ELSE 2
             END,
             CASE WHEN requirement_id != ? THEN 0 ELSE 1 END,
             version_num DESC,
             confirmed_version DESC,
             updated_at DESC
           LIMIT 1`
        )
        .get(
          req.project_id,
          rawPageCode,
          rawPageCode,
          rawPageCode,
          rawPageCode,
          rawPageCode,
          req.id
        ) as TargetPageRow | undefined;
      if (!targetPage) {
        return toolResult({ error: `Target page not found in project: ${rawPageCode}` }, true);
      }
    }

    if (auth.allowedRequirementIds && !auth.allowedRequirementIds.has(targetPage.requirement_id)) return toolResult({ error: '页面超出当前令牌的授权范围' }, true);
    resolvedItems.push({ page: targetPage, role, note });
  }

  const replace = args.replace === true;
  if (replace) {
    const scope = auth.allowedRequirementIds;
    db.prepare(`DELETE FROM requirement_page_refs WHERE requirement_id=? AND
      (? IS NULL OR page_id IN (SELECT id FROM pages WHERE requirement_id IN (SELECT value FROM json_each(?))))`)
      .run(req.id, scope ? 1 : null, JSON.stringify([...(scope ?? [])]));
  }

  let baseSortOrder = 0;
  if (!replace) {
    const maxRow = db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM requirement_page_refs WHERE requirement_id = ?'
      )
      .get(req.id) as { max_order: number } | undefined;
    baseSortOrder = Number(maxRow?.max_order ?? -1) + 1;
  }

  const ts = nowIso();
  const upsertStmt = db.prepare(
    `INSERT INTO requirement_page_refs (id, project_id, requirement_id, page_id, role, note, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(requirement_id, page_id) DO UPDATE SET
       role = excluded.role,
       note = excluded.note,
       sort_order = excluded.sort_order`
  );

  resolvedItems.forEach((item, index) => {
    upsertStmt.run(
      createId('rpref'),
      req.project_id,
      req.id,
      item.page.id,
      item.role,
      item.note,
      replace ? index : baseSortOrder + index,
      ts
    );
  });

  const rows = db
    .prepare(
      `SELECT r.id, r.project_id, r.requirement_id, r.page_id, r.role, r.note, r.sort_order, r.created_at,
              p.code AS page_code, p.legacy_code AS page_legacy_code, p.title AS page_title,
              p.endpoint_id AS page_endpoint_id, p.requirement_id AS page_requirement_id
       FROM requirement_page_refs r
       JOIN pages p ON p.id = r.page_id AND p.deleted_at IS NULL
       WHERE r.requirement_id = ?
       ORDER BY r.sort_order ASC, r.created_at ASC`
    )
    .all(req.id) as Array<Record<string, unknown>>;

  const refs = rows.filter(r => !auth.allowedRequirementIds || auth.allowedRequirementIds.has(String(r.page_requirement_id))).map(r => ({
    id: String(r.id),
    projectId: String(r.project_id),
    requirementId: String(r.requirement_id),
    pageId: String(r.page_id),
    pageCode: String(r.page_code ?? ''),
    legacyCode: String(r.page_legacy_code ?? ''),
    title: String(r.page_title ?? ''),
    endpointId: (r.page_endpoint_id as string | null) ?? null,
    sourceRequirementId: String(r.page_requirement_id ?? ''),
    role: r.role === 'reference' ? 'reference' : 'context',
    note: String(r.note ?? ''),
    sortOrder: Number(r.sort_order ?? 0),
    createdAt: String(r.created_at)
  }));

  logAudit(db, {
    projectId: req.project_id,
    actor: auth.actor,
    action: 'mcp.link_requirement_context_pages',
    entityType: 'requirement',
    entityId: req.id,
    payload: { replace, linkedCount: refs.length }
  });

  return toolResult({
    ok: true,
    requirementId: req.id,
    linkedCount: refs.length,
    refs
  });
}

export function handleGetPrototypeTemplate(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db } = ctx;
  const tplId = typeof args.templateId === 'string' ? args.templateId.trim() : '';
  if (tplId) {
    const row = db
      .prepare('SELECT * FROM prototype_templates WHERE id = ? OR slug = ?')
      .get(tplId, tplId) as Record<string, unknown> | undefined;
    if (!row) {
      return toolResult({ error: `Prototype template not found: ${tplId}` }, true);
    }
    return toolResult({
      template: {
        id: row.id,
        slug: row.slug,
        name: row.name,
        industry: row.industry,
        endpointKind: row.endpoint_kind,
        description: row.description,
        designTokens: (() => {
          try {
            return JSON.parse(String(row.design_tokens_json ?? '{}'));
          } catch {
            return {};
          }
        })(),
        sopRules: row.sop_rules,
        skeletonHtml: row.skeleton_html
      }
    });
  }
  const rows = db
    .prepare(
      'SELECT id, slug, name, industry, endpoint_kind, description, sop_rules FROM prototype_templates ORDER BY is_builtin DESC, updated_at DESC'
    )
    .all() as Array<Record<string, unknown>>;
  return toolResult({
    templates: rows.map(r => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      industry: r.industry,
      endpointKind: r.endpoint_kind,
      description: r.description,
      sopRules: r.sop_rules
    }))
  });
}

export function handleGetProjectSpecs(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): ProductToolResult {
  const { db } = ctx;
  const projectIdOrSlug = String(args.projectId ?? '').trim();
  if (!projectIdOrSlug) {
    return toolResult({ error: 'projectId is required' }, true);
  }
  const project = db
    .prepare('SELECT id, slug, name, company, summary FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
    .get(projectIdOrSlug, projectIdOrSlug) as
    | { id: string; slug: string; name: string; company: string; summary: string }
    | undefined;
  if (!project) {
    return toolResult({ error: `Project not found: ${projectIdOrSlug}` }, true);
  }

  if (args.ruleId !== undefined) {
    const [rule] = readProjectRules(db, project.id, { ruleId: String(args.ruleId) });
    if (!rule) return toolResult({ error: 'Rule not found in project' }, true);
    const { id, title, content, category, version, scope } = rule;
    return toolResult({ projectId: project.id, rule: { id, title, content, category, version, scope } });
  }
  if (args.skillQuery !== undefined) {
    if (typeof args.skillQuery !== 'string') return toolResult({ error: 'skillQuery must be text' }, true);
    return toolResult({ projectId: project.id, skills: findInstalledSkills(db, project.id, args.skillQuery.trim()) });
  }
  if (args.ruleScene !== undefined) {
    if (!isTaskRuleScene(args.ruleScene)) return toolResult({ error: 'Unknown rule scene' }, true);
    return toolResult({ projectId: project.id, ...previewTaskRules(db, project.id, args.ruleScene) });
  }

  const specRows = listProjectSpecs(db, project.id, { excludeEndpointTheme: true }).filter(row => specInScope(db, ctx.auth, row));

  const endpoints = db
    .prepare(
      `SELECT id, code, name, kind, brand_color, logo_url, template_id, status,
              description, target_users_json, supported_features, navigation_notes
       FROM endpoints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`
    )
    .all(project.id) as Array<{
    id: string;
    code: string;
    name: string;
    kind: string;
    brand_color: string;
    logo_url: string | null;
    template_id: string | null;
    status: string;
    description?: string;
    target_users_json?: string;
    supported_features?: string;
    navigation_notes?: string;
  }>;

  const requestedEndpointId = typeof args.endpointId === 'string' ? args.endpointId.trim() : '';
  const filteredEndpoints = requestedEndpointId
    ? endpoints.filter((ep) => ep.id === requestedEndpointId || ep.code === requestedEndpointId)
    : endpoints;
  if (requestedEndpointId && filteredEndpoints.length === 0) {
    return toolResult({ error: `Endpoint not found: ${requestedEndpointId}` }, true);
  }
  const resolvedEndpointId = filteredEndpoints[0]?.id ?? '';
  const endpointConsistency =
    requestedEndpointId && resolvedEndpointId
      ? getEndpointConsistencySummary(db, project.id, resolvedEndpointId)
      : null;

  const allowedReqIds = ctx.auth?.allowedRequirementIds ?? null;
  const scopedGoldenPages = endpointConsistency
    ? endpointConsistency.goldenPages
        .filter((g) => !allowedReqIds || allowedReqIds.has(g.requirementId))
        .map((g) => ({
          pageId: g.pageId,
          code: g.code,
          title: g.title,
          note: g.note,
        }))
    : [];

  const endpointStyleKits = loadProjectEndpointStyleKits(db, project.id)
    .filter((k) => !requestedEndpointId || k.endpoint.id === resolvedEndpointId)
    .map(k => ({
      endpointId: k.endpoint.id,
      endpointCode: k.endpoint.code,
      endpointName: k.endpoint.name,
      presetKey: k.styleKit.presetKey,
      tokens: k.styleKit.tokens,
      componentNotes: k.styleKit.componentNotes,
      summary: buildEndpointStyleSummary(k)
    }));

  const uiLibraries = projectUiLibraries(db, project.id).filter(
    (u) => !requestedEndpointId || u.endpointId === resolvedEndpointId
  );
  return toolResult({
    project,
    uiKitGuide: SHARED_UI_KIT_GUIDE,
    // v2.15: endpoints with a published UI library build from it (get_ui_library); others use uiKitGuide.
    ...(uiLibraries.length ? { uiLibraryRules: UI_LIBRARY_AGENT_RULES, uiLibraries } : {}),
    ...(endpointConsistency
      ? {
          endpointConsistency: {
            endpointId: endpointConsistency.endpoint.id,
            shellContract: endpointConsistency.shellContract,
            goldenPages: scopedGoldenPages,
          },
        }
      : {}),
    // Workbench-wide baseline every project inherits; `specs` are this project's refinements.
    workbenchStandards: workbenchStandardsForAgents(db, { externalDev: String(ctx.auth?.actor ?? '').startsWith('mcp:fullstack:') }),
    specs: specRows.map(s => ({
      id: s.id,
      kind: s.kind,
      key: s.key,
      label: s.label,
      value: safeParseJson(s.value_json),
      updatedAt: s.updated_at
    })),
    endpoints: filteredEndpoints.map(ep => {
      const targetUsers = (() => {
        try {
          const parsed = JSON.parse(ep.target_users_json || '[]');
          return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
        } catch {
          return [];
        }
      })();
      return {
        id: ep.id,
        code: ep.code,
        name: ep.name,
        kind: ep.kind,
        brandColor: ep.brand_color,
        logoUrl: ep.logo_url,
        templateId: ep.template_id,
        ...(ep.description ? { description: ep.description } : {}),
        ...(targetUsers.length > 0 ? { targetUsers } : {}),
        ...(ep.supported_features ? { supportedFeatures: ep.supported_features } : {}),
        ...(ep.navigation_notes ? { navigationNotes: ep.navigation_notes } : {}),
        status: ep.status
      };
    }),
    endpointStyleKits
  });
}
