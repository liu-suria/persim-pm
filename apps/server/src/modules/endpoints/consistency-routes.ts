import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';

export type ShellVariant = 'sidebar_top' | 'tabbar_top' | 'minimal_top' | 'none';

export interface ShellContract {
  variant: ShellVariant;
  fixedRegions: string[];
  contentSlot: string;
  version: number;
  notes: string;
}

export interface GoldenPageSummary {
  id: string;
  pageId: string;
  code: string;
  title: string;
  requirementId: string;
  confirmedVersion: number;
  note: string;
  pinnedBy: string;
  createdAt: string;
}

const VALID_VARIANTS = new Set<ShellVariant>(['sidebar_top', 'tabbar_top', 'minimal_top', 'none']);

const DEFAULT_SHELL_BY_KIND = new Map<string, ShellContract>([
  ['web_admin', { variant: 'sidebar_top', fixedRegions: ['aside', 'header'], contentSlot: 'main', version: 1, notes: '管理后台标准左侧导航 + 顶部栏 + 主内容区' }],
  ['desktop', { variant: 'sidebar_top', fixedRegions: ['aside', 'header'], contentSlot: 'main', version: 1, notes: '桌面端左侧导航 + 顶部栏' }],
  ['miniprogram', { variant: 'tabbar_top', fixedRegions: ['header', 'nav'], contentSlot: 'main', version: 1, notes: '小程序顶部导航栏 + 底部 TabBar' }],
  ['mobile', { variant: 'tabbar_top', fixedRegions: ['header', 'nav'], contentSlot: 'main', version: 1, notes: '移动端顶部导航 + 底部标签栏' }],
  ['h5', { variant: 'minimal_top', fixedRegions: ['header'], contentSlot: 'main', version: 1, notes: 'H5 精简顶栏 + 内容区' }],
]);

export function defaultShellContract(endpointKind: string): ShellContract {
  const found = DEFAULT_SHELL_BY_KIND.get(endpointKind);
  if (found) return { ...found, fixedRegions: [...found.fixedRegions] };
  return {
    variant: 'minimal_top',
    fixedRegions: ['header'],
    contentSlot: 'main',
    version: 1,
    notes: '',
  };
}

export function parseShellContract(raw: string | null | undefined, endpointKind: string): ShellContract {
  if (!raw) return defaultShellContract(endpointKind);
  try {
    const parsed = JSON.parse(raw) as Partial<ShellContract>;
    const variant: ShellVariant =
      parsed.variant && VALID_VARIANTS.has(parsed.variant) ? parsed.variant : defaultShellContract(endpointKind).variant;
    const fixedRegions = Array.isArray(parsed.fixedRegions)
      ? parsed.fixedRegions.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 8)
      : defaultShellContract(endpointKind).fixedRegions;
    const contentSlot = typeof parsed.contentSlot === 'string' && parsed.contentSlot.trim()
      ? parsed.contentSlot.trim().slice(0, 64)
      : 'main';
    const version = Number.isInteger(parsed.version) && (parsed.version ?? 0) > 0 ? (parsed.version as number) : 1;
    const notes = typeof parsed.notes === 'string' ? parsed.notes.slice(0, 500) : '';
    return { variant, fixedRegions, contentSlot, version, notes };
  } catch {
    return defaultShellContract(endpointKind);
  }
}

export function getEndpointConsistencySummary(db: DatabaseSync, projectId: string, endpointId: string) {
  const ep = db
    .prepare('SELECT id, code, name, kind FROM endpoints WHERE id = ? AND project_id = ?')
    .get(endpointId, projectId) as { id: string; code: string; name: string; kind: string } | undefined;
  if (!ep) return null;

  const lib = db
    .prepare('SELECT id, shell_contract_json FROM ui_libraries WHERE endpoint_id = ?')
    .get(endpointId) as { id: string; shell_contract_json: string | null } | undefined;
  const shellContract = parseShellContract(lib?.shell_contract_json, ep.kind);

  const goldenRows = db
    .prepare(
      `SELECT g.id, g.page_id, g.note, g.pinned_by, g.created_at,
              p.code, p.title, p.requirement_id, p.confirmed_version
       FROM endpoint_golden_pages g
       JOIN pages p ON p.id = g.page_id AND p.deleted_at IS NULL AND p.project_id = g.project_id AND p.endpoint_id = g.endpoint_id
       WHERE g.project_id = ? AND g.endpoint_id = ?
       ORDER BY g.created_at ASC`
    )
    .all(projectId, endpointId) as Array<{
    id: string;
    page_id: string;
    note: string;
    pinned_by: string;
    created_at: string;
    code: string;
    title: string;
    requirement_id: string;
    confirmed_version: number;
  }>;

  const goldenPages: GoldenPageSummary[] = goldenRows.map((r) => ({
    id: r.id,
    pageId: r.page_id,
    code: r.code,
    title: r.title,
    requirementId: r.requirement_id,
    confirmedVersion: Number(r.confirmed_version ?? 0),
    note: r.note,
    pinnedBy: r.pinned_by,
    createdAt: r.created_at,
  }));

  return { endpoint: ep, shellContract, goldenPages };
}

function htmlContainsLandmark(html: string, region: string): boolean {
  const token = region.trim().toLowerCase();
  if (!token) return true;
  if (/^[a-z][a-z0-9-]*$/.test(token)) {
    const tagRe = new RegExp(`<${token}\\b`, 'i');
    const roleRe = new RegExp(`role=["']${token}["']`, 'i');
    const dataSlotRe = new RegExp(`data-shell-region=["']${token}["']`, 'i');
    return tagRe.test(html) || roleRe.test(html) || dataSlotRe.test(html);
  }
  if (token.startsWith('#')) {
    const id = token.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`id=["']${id}["']`, 'i').test(html);
  }
  if (token.startsWith('.')) {
    const cls = token.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`class=["'][^"']*\\b${cls}\\b`, 'i').test(html);
  }
  return html.toLowerCase().includes(token);
}

export async function registerEndpointConsistencyRoutes(app: FastifyInstance): Promise<void> {
  const resolveProject = (idOrSlug: string) =>
    app.db.prepare('SELECT id FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL').get(idOrSlug, idOrSlug) as
      | { id: string }
      | undefined;

  app.get<{ Params: { id: string; epId: string } }>(
    '/api/projects/:id/endpoints/:epId/consistency',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const summary = getEndpointConsistencySummary(app.db, project.id, request.params.epId);
      if (!summary) return reply.code(404).send({ error: 'Endpoint not found' });
      return summary;
    }
  );

  app.put<{
    Params: { id: string; epId: string };
    Body: { variant?: ShellVariant; fixedRegions?: string[]; contentSlot?: string; notes?: string };
  }>('/api/projects/:id/endpoints/:epId/shell-contract', async (request, reply) => {
    const project = resolveProject(request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const ep = app.db
      .prepare('SELECT id, name, kind FROM endpoints WHERE id = ? AND project_id = ?')
      .get(request.params.epId, project.id) as { id: string; name: string; kind: string } | undefined;
    if (!ep) return reply.code(404).send({ error: 'Endpoint not found' });

    const body = request.body ?? {};
    if (body.variant !== undefined && !VALID_VARIANTS.has(body.variant)) {
      return reply.code(400).send({ error: '无效的端壳形态（variant）' });
    }

    const existingLib = app.db
      .prepare('SELECT id, shell_contract_json FROM ui_libraries WHERE endpoint_id = ?')
      .get(ep.id) as { id: string; shell_contract_json: string | null } | undefined;
    const prev = parseShellContract(existingLib?.shell_contract_json, ep.kind);
    const nextVariant = body.variant ?? prev.variant;
    const nextRegions = Array.isArray(body.fixedRegions)
      ? Array.from(
          new Set(
            body.fixedRegions
              .filter((v): v is string => typeof v === 'string')
              .map((s) => s.trim().slice(0, 48))
              .filter(Boolean)
          )
        ).slice(0, 8)
      : prev.fixedRegions;
    const nextSlot =
      typeof body.contentSlot === 'string' && body.contentSlot.trim()
        ? body.contentSlot.trim().slice(0, 64)
        : prev.contentSlot;
    const nextNotes = typeof body.notes === 'string' ? body.notes.slice(0, 500) : prev.notes;

    const changed =
      nextVariant !== prev.variant ||
      nextSlot !== prev.contentSlot ||
      nextNotes !== prev.notes ||
      JSON.stringify(nextRegions) !== JSON.stringify(prev.fixedRegions);

    const next: ShellContract = {
      variant: nextVariant,
      fixedRegions: nextRegions,
      contentSlot: nextSlot,
      version: changed || !existingLib?.shell_contract_json ? prev.version + 1 : prev.version,
      notes: nextNotes,
    };

    const now = nowIso();
    const json = JSON.stringify(next);
    if (existingLib) {
      if (changed || !existingLib.shell_contract_json) {
        app.db
          .prepare('UPDATE ui_libraries SET shell_contract_json = ?, draft_dirty = 1, updated_at = ? WHERE id = ?')
          .run(json, now, existingLib.id);
      }
    } else {
      const libId = createId('uilib');
      app.db
        .prepare(
          `INSERT INTO ui_libraries (id, project_id, endpoint_id, name, base_css, published_version, draft_dirty, shell_contract_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', 0, 1, ?, ?, ?)`
        )
        .run(libId, project.id, ep.id, `${ep.name} 界面库`, json, now, now);
    }

    logAudit(app.db, {
      projectId: project.id,
      actor: workbenchActor(request),
      action: 'endpoint.shell_contract.update',
      entityType: 'endpoint',
      entityId: ep.id,
      payload: { ...next },
    });
    return { shellContract: next };
  });

  app.post<{ Params: { id: string; epId: string }; Body: { pageId?: string; note?: string } }>(
    '/api/projects/:id/endpoints/:epId/golden-pages',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const ep = app.db
        .prepare('SELECT id FROM endpoints WHERE id = ? AND project_id = ?')
        .get(request.params.epId, project.id) as { id: string } | undefined;
      if (!ep) return reply.code(404).send({ error: 'Endpoint not found' });

      const pageId = String(request.body?.pageId ?? '').trim();
      if (!pageId) return reply.code(400).send({ error: '缺少 pageId' });
      const page = app.db
        .prepare('SELECT id, endpoint_id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
        .get(pageId, project.id) as { id: string; endpoint_id: string | null } | undefined;
      if (!page) return reply.code(404).send({ error: '页面不存在' });
      if (page.endpoint_id !== ep.id) {
        return reply.code(400).send({ error: '该页面不属于当前产品端' });
      }

      const now = nowIso();
      const note = String(request.body?.note ?? '').trim().slice(0, 300);
      const actor = workbenchActor(request);
      const pinErr = runTransaction(app.db, () => {
        const countRow = app.db
          .prepare(
            `SELECT COUNT(*) AS cnt
             FROM endpoint_golden_pages g
             JOIN pages p ON p.id = g.page_id AND p.deleted_at IS NULL AND p.project_id = g.project_id AND p.endpoint_id = g.endpoint_id
             WHERE g.endpoint_id = ?`
          )
          .get(ep.id) as { cnt: number };
        const existing = app.db
          .prepare('SELECT id FROM endpoint_golden_pages WHERE endpoint_id = ? AND page_id = ?')
          .get(ep.id, pageId) as { id: string } | undefined;
        if (!existing && Number(countRow?.cnt ?? 0) >= 5) {
          return '每个产品端最多固定 5 个视觉基准页';
        }
        if (existing) {
          app.db
            .prepare('UPDATE endpoint_golden_pages SET note = ?, pinned_by = ? WHERE id = ?')
            .run(note, actor, existing.id);
        } else {
          app.db
            .prepare(
              `INSERT INTO endpoint_golden_pages (id, project_id, endpoint_id, page_id, note, pinned_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(createId('gold'), project.id, ep.id, pageId, note, actor, now);
        }
        return null;
      });
      if (pinErr) return reply.code(400).send({ error: pinErr });
      return getEndpointConsistencySummary(app.db, project.id, ep.id);
    }
  );

  app.delete<{ Params: { id: string; epId: string; pageId: string } }>(
    '/api/projects/:id/endpoints/:epId/golden-pages/:pageId',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const ep = app.db
        .prepare('SELECT id FROM endpoints WHERE id = ? AND project_id = ?')
        .get(request.params.epId, project.id) as { id: string } | undefined;
      if (!ep) return reply.code(404).send({ error: 'Endpoint not found' });
      app.db
        .prepare('DELETE FROM endpoint_golden_pages WHERE project_id = ? AND endpoint_id = ? AND page_id = ?')
        .run(project.id, request.params.epId, request.params.pageId);
      return getEndpointConsistencySummary(app.db, project.id, request.params.epId);
    }
  );

  app.post<{ Params: { id: string; epId: string } }>(
    '/api/projects/:id/endpoints/:epId/consistency/lint',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const summary = getEndpointConsistencySummary(app.db, project.id, request.params.epId);
      if (!summary) return reply.code(404).send({ error: 'Endpoint not found' });

      const pages = app.db
        .prepare(
          `SELECT p.id, p.code, p.title, p.requirement_id,
                  COALESCE(d.content, '') AS html
           FROM pages p
           LEFT JOIN working_drafts d
             ON d.project_id = p.project_id AND d.entity_type = 'page_html' AND d.entity_id = p.id AND d.slot = 'current'
           WHERE p.project_id = ? AND p.endpoint_id = ? AND p.deleted_at IS NULL
           ORDER BY p.code ASC`
        )
        .all(project.id, request.params.epId) as Array<{
        id: string;
        code: string;
        title: string;
        requirement_id: string;
        html: string;
      }>;

      const { shellContract } = summary;
      const results = pages.map((pg) => {
        if (shellContract.variant === 'none') {
          return {
            pageId: pg.id,
            code: pg.code,
            title: pg.title,
            requirementId: pg.requirement_id,
            passed: true,
            missingRegions: [] as string[],
            missingContentSlot: false,
          };
        }
        const missingRegions = shellContract.fixedRegions.filter((r) => !htmlContainsLandmark(pg.html, r));
        const missingContentSlot = !htmlContainsLandmark(pg.html, shellContract.contentSlot);
        return {
          pageId: pg.id,
          code: pg.code,
          title: pg.title,
          requirementId: pg.requirement_id,
          passed: missingRegions.length === 0 && !missingContentSlot,
          missingRegions,
          missingContentSlot,
        };
      });

      const passedCount = results.filter((r) => r.passed).length;
      return {
        contractVersion: shellContract.version,
        variant: shellContract.variant,
        totalPages: results.length,
        passedCount,
        failedCount: results.length - passedCount,
        results,
      };
    }
  );
}
