import type { FastifyInstance } from 'fastify';

export interface CommandSearchItem {
  kind: 'project' | 'requirement' | 'page' | 'work_order' | 'skill';
  id: string;
  projectId?: string;
  projectName?: string;
  requirementId?: string;
  code?: string;
  title: string;
  subtitle?: string;
}

export async function registerCommandSearchRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { q?: string; limit?: string } }>(
    '/api/system/command-search',
    async (request) => {
      const q = String(request.query.q ?? '').trim();
      const limit = Math.max(5, Math.min(40, Number(request.query.limit ?? 20) || 20));
      const scope = request.workbenchProjectScope;
      const inScope = (projectId: string) => !scope || scope.has(projectId);

      if (!q) {
        const recentProjects = (
          app.db
            .prepare('SELECT id, slug, name, summary FROM projects WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 8')
            .all() as Array<{ id: string; slug: string; name: string; summary: string }>
        ).filter((p) => inScope(p.id));
        return {
          query: '',
          items: recentProjects.map((p): CommandSearchItem => ({
            kind: 'project',
            id: p.id,
            projectId: p.id,
            code: p.slug,
            title: p.name,
            subtitle: p.summary?.slice(0, 60) || '项目工作台',
          })),
        };
      }

      const like = `%${q.replace(/[%_]/g, '')}%`;
      const items: CommandSearchItem[] = [];

      const projects = (
        app.db
          .prepare('SELECT id, slug, name, summary FROM projects WHERE deleted_at IS NULL AND (name LIKE ? OR slug LIKE ?) LIMIT 6')
          .all(like, like) as Array<{ id: string; slug: string; name: string; summary: string }>
      ).filter((p) => inScope(p.id));
      for (const p of projects) {
        items.push({
          kind: 'project',
          id: p.id,
          projectId: p.id,
          code: p.slug,
          title: p.name,
          subtitle: p.summary?.slice(0, 60) || '项目',
        });
      }

      const pages = (
        app.db
          .prepare(
            `SELECT pg.id, pg.project_id, pg.requirement_id, pg.code, pg.title, pr.name AS project_name
             FROM pages pg
             JOIN projects pr ON pr.id = pg.project_id AND pr.deleted_at IS NULL
             WHERE pg.deleted_at IS NULL AND (pg.code LIKE ? OR pg.title LIKE ?)
             ORDER BY pg.updated_at DESC LIMIT 10`
          )
          .all(like, like) as Array<{
          id: string;
          project_id: string;
          requirement_id: string;
          code: string;
          title: string;
          project_name: string;
        }>
      ).filter((pg) => inScope(pg.project_id));
      for (const pg of pages) {
        items.push({
          kind: 'page',
          id: pg.id,
          projectId: pg.project_id,
          projectName: pg.project_name,
          requirementId: pg.requirement_id,
          code: pg.code,
          title: pg.title,
          subtitle: `${pg.project_name} · 原型页面`,
        });
      }

      const reqs = (
        app.db
          .prepare(
            `SELECT r.id, r.project_id, r.code, r.title, pr.name AS project_name
             FROM requirements r
             JOIN projects pr ON pr.id = r.project_id AND pr.deleted_at IS NULL
             WHERE r.deleted_at IS NULL AND (r.code LIKE ? OR r.title LIKE ?)
             ORDER BY r.updated_at DESC LIMIT 10`
          )
          .all(like, like) as Array<{
          id: string;
          project_id: string;
          code: string;
          title: string;
          project_name: string;
        }>
      ).filter((r) => inScope(r.project_id));
      for (const r of reqs) {
        items.push({
          kind: 'requirement',
          id: r.id,
          projectId: r.project_id,
          projectName: r.project_name,
          requirementId: r.id,
          code: r.code,
          title: r.title,
          subtitle: `${r.project_name} · 需求`,
        });
      }

      const orders = (
        app.db
          .prepare(
            `SELECT wo.id, wo.project_id, wo.title, wo.status, pr.name AS project_name
             FROM work_orders wo
             JOIN projects pr ON pr.id = wo.project_id AND pr.deleted_at IS NULL
             WHERE wo.title LIKE ? OR wo.goal LIKE ?
             ORDER BY wo.updated_at DESC LIMIT 8`
          )
          .all(like, like) as Array<{
          id: string;
          project_id: string;
          title: string;
          status: string;
          project_name: string;
        }>
      ).filter((wo) => inScope(wo.project_id));
      for (const wo of orders) {
        items.push({
          kind: 'work_order',
          id: wo.id,
          projectId: wo.project_id,
          projectName: wo.project_name,
          title: wo.title,
          subtitle: `${wo.project_name} · 工单 (${wo.status})`,
        });
      }

      if (!scope) {
        const skills = app.db
          .prepare(
            `SELECT id, title, category FROM knowledge_rules
             WHERE enabled = 1 AND title LIKE ?
             ORDER BY updated_at DESC LIMIT 6`
          )
          .all(like) as Array<{ id: string; title: string; category: string }>;
        for (const s of skills) {
          items.push({
            kind: 'skill',
            id: s.id,
            code: s.category,
            title: s.title,
            subtitle: '全局技能与规则库',
          });
        }
      }

      return { query: q, items: items.slice(0, limit) };
    }
  );
}
