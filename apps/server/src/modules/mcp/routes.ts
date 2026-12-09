import { getOpenDevIssueStatuses } from '../project-config/dictionaries.js';
import type { FastifyInstance } from 'fastify';
import { mapAnnotationRow } from '../annotations/service.js';
import type { AnnotationAnchorRow } from '../work-order-model/work-order-pipeline.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/agent/projects/:id/state', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const projectId = String(project.id);

    const endpoints = app.db
      .prepare('SELECT id, code, name, kind, tech_stack, status FROM endpoints WHERE project_id = ? ORDER BY created_at ASC, id ASC')
      .all(projectId) as Array<Record<string, unknown>>;

    const reqRows = app.db
      .prepare(
        `SELECT id, endpoint_id, code, title, status, priority, summary, confirmed_version, confirmed_at, prd_score, updated_at
         FROM requirements WHERE project_id = ? AND deleted_at IS NULL ORDER BY code ASC`
      )
      .all(projectId) as Array<Record<string, unknown>>;

    const pageRows = app.db
      .prepare(
        `SELECT id, requirement_id, endpoint_id, code, title, entry_file, confirmed_version, updated_at
         FROM pages WHERE project_id = ? AND deleted_at IS NULL ORDER BY code ASC`
      )
      .all(projectId) as Array<Record<string, unknown>>;

    const draftRows = app.db
      .prepare(
        // PRD drafts are working_drafts rows; a page's current draft is its head, its previous the package before.
        `SELECT entity_type, entity_id, slot, content_hash, updated_at
         FROM working_drafts WHERE project_id = ? AND entity_type = 'requirement_prd'
         UNION ALL SELECT 'page_html', page_id, 'current', draft_package_id, updated_at FROM page_heads WHERE project_id = ?
         UNION ALL SELECT 'page_html', page_id, 'previous', previous_package_id, updated_at FROM page_heads
           WHERE project_id = ? AND previous_package_id IS NOT NULL`
      )
      .all(projectId, projectId, projectId) as Array<{
      entity_type: string;
      entity_id: string;
      slot: 'current' | 'previous';
      content_hash: string;
      updated_at: string;
    }>;

    const draftMeta = new Map<
      string,
      { hasCurrent: boolean; hasPrevious: boolean; currentUpdatedAt: string | null; previousUpdatedAt: string | null }
    >();
    for (const d of draftRows) {
      const key = `${d.entity_type}:${d.entity_id}`;
      const cur = draftMeta.get(key) ?? {
        hasCurrent: false,
        hasPrevious: false,
        currentUpdatedAt: null,
        previousUpdatedAt: null
      };
      if (d.slot === 'current') {
        cur.hasCurrent = true;
        cur.currentUpdatedAt = d.updated_at;
      } else {
        cur.hasPrevious = true;
        cur.previousUpdatedAt = d.updated_at;
      }
      draftMeta.set(key, cur);
    }

    const pagesByReq = new Map<string, Array<Record<string, unknown>>>();
    for (const pg of pageRows) {
      const ds = draftMeta.get(`page_html:${pg.id}`) ?? {
        hasCurrent: false,
        hasPrevious: false,
        currentUpdatedAt: null,
        previousUpdatedAt: null
      };
      const reqId = String(pg.requirement_id);
      const list = pagesByReq.get(reqId) ?? [];
      list.push({
        id: pg.id,
        code: pg.code,
        title: pg.title,
        endpointId: pg.endpoint_id,
        entryFile: pg.entry_file,
        confirmedVersion: Number(pg.confirmed_version ?? 0),
        draftStatus: ds
      });
      pagesByReq.set(reqId, list);
    }

    const requirements = reqRows.map(r => {
      const ds = draftMeta.get(`requirement_prd:${r.id}`) ?? {
        hasCurrent: false,
        hasPrevious: false,
        currentUpdatedAt: null,
        previousUpdatedAt: null
      };
      return {
        id: r.id,
        code: r.code,
        title: r.title,
        status: r.status,
        priority: r.priority,
        endpointId: r.endpoint_id,
        summary: r.summary,
        confirmedVersion: Number(r.confirmed_version ?? 0),
        confirmedAt: r.confirmed_at,
        prdScore: r.prd_score === null || r.prd_score === undefined ? null : Number(r.prd_score),
        draftStatus: ds,
        pages: pagesByReq.get(String(r.id)) ?? []
      };
    });

    const openWorkOrderRows = app.db
      .prepare(
        `SELECT * FROM work_orders
         WHERE project_id = ? AND status IN ('open', 'in_progress', 'submitted', 'awaiting_review', 'rework')
         ORDER BY updated_at DESC, id DESC`
      )
      .all(projectId) as Array<Record<string, unknown>>;

    const woIds = openWorkOrderRows.map(w => String(w.id));
    const annsByWo = new Map<string, ReturnType<typeof mapAnnotationRow>[]>();
    if (woIds.length > 0) {
      const placeholders = woIds.map(() => '?').join(', ');
      const annRows = app.db
        .prepare(
          `SELECT * FROM annotations WHERE work_order_id IN (${placeholders}) ORDER BY created_at ASC, id ASC`
        )
        .all(...woIds) as unknown as AnnotationAnchorRow[];
      for (const a of annRows) {
        if (!a.work_order_id) continue;
        const list = annsByWo.get(a.work_order_id) ?? [];
        list.push(mapAnnotationRow(a));
        annsByWo.set(a.work_order_id, list);
      }
    }

    const openWorkOrders = openWorkOrderRows.map(w => ({
      id: w.id,
      requirementId: w.requirement_id,
      pageId: w.page_id,
      title: w.title,
      goal: w.goal,
      workflowType: w.workflow_type,
      status: w.status,
      priority: w.priority,
      brief: w.brief,
      updatedAt: w.updated_at,
      annotations: annsByWo.get(String(w.id)) ?? []
    }));

    const contractRows = app.db
      .prepare(
        `SELECT id, requirement_id, title, version, format, status, endpoint_count, paths_summary_json, updated_at
         FROM api_contracts WHERE project_id = ? AND status = 'published' ORDER BY updated_at DESC, id DESC`
      )
      .all(projectId) as Array<Record<string, unknown>>;

    const publishedContracts = contractRows.map(c => {
      let pathsSummary: unknown[] = [];
      try {
        const parsed = JSON.parse(String(c.paths_summary_json ?? '[]'));
        if (Array.isArray(parsed)) pathsSummary = parsed;
      } catch {
        pathsSummary = [];
      }
      return {
        id: c.id,
        requirementId: c.requirement_id,
        title: c.title,
        version: c.version,
        format: c.format,
        endpointCount: Number(c.endpoint_count ?? 0),
        pathsSummary,
        updatedAt: c.updated_at
      };
    });

    const openIssueStatuses = getOpenDevIssueStatuses(app.db, projectId);
    const issueRows = app.db
      .prepare(
        `SELECT id, requirement_id, contract_id, work_order_id, from_track, to_track, category, title, description, reply, status, updated_at
         FROM dev_issues WHERE project_id = ? AND status IN (${openIssueStatuses.map(() => '?').join(', ')}) ORDER BY updated_at DESC, id DESC`
      )
      .all(projectId, ...openIssueStatuses) as Array<Record<string, unknown>>;

    const openDevIssues = issueRows.map(i => ({
      id: i.id,
      requirementId: i.requirement_id,
      contractId: i.contract_id,
      workOrderId: i.work_order_id,
      fromTrack: i.from_track,
      toTrack: i.to_track,
      category: i.category,
      title: i.title,
      description: i.description,
      reply: i.reply,
      status: i.status,
      updatedAt: i.updated_at
    }));

    return {
      project: {
        id: project.id,
        slug: project.slug,
        name: project.name,
        company: project.company,
        summary: project.summary,
        brandColor: project.brand_color,
        status: project.status,
        updatedAt: project.updated_at
      },
      endpoints: endpoints.map(ep => ({
        id: ep.id,
        code: ep.code,
        name: ep.name,
        kind: ep.kind,
        techStack: ep.tech_stack,
        status: ep.status
      })),
      requirements,
      openWorkOrders,
      publishedContracts,
      openDevIssues
    };
  });
}
