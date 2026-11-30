import { searchWorkbench } from './query.js';
import { clampInt } from '../../utils/primitives.js';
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
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/system/command-search', async (request) => {
    const q = String(request.query.q ?? '').trim();
    const limit = clampInt(Number(request.query.limit) || 20, 5, 40, 20);
    const found = searchWorkbench(
      app.db,
      request,
      { q },
      {
        targets: q ? ['project', 'requirement', 'page', 'work_order', 'rule'] : ['project'],
        includeCatalog: true,
      },
    );
    const items: CommandSearchItem[] = [
      ...found.projects
        .slice(0, q ? 6 : 8)
        .map((p) => ({
          kind: 'project' as const,
          id: p.id,
          projectId: p.id,
          code: p.slug,
          title: p.name,
          subtitle: p.summary?.slice(0, 60) || '项目',
        })),
      ...found.pages
        .slice(0, 10)
        .map((p) => ({
          kind: 'page' as const,
          id: p.id,
          projectId: p.projectId,
          projectName: p.projectName,
          requirementId: p.requirementId,
          code: p.code,
          title: p.title,
          subtitle: p.projectName + ' · 原型页面',
        })),
      ...found.requirements
        .slice(0, 10)
        .map((r) => ({
          kind: 'requirement' as const,
          id: r.id,
          projectId: r.projectId,
          projectName: r.projectName,
          requirementId: r.id,
          code: r.code,
          title: r.title,
          subtitle: r.projectName + ' · 需求',
        })),
      ...found.workOrders
        .slice(0, 8)
        .map((w) => ({
          kind: 'work_order' as const,
          id: w.id,
          projectId: w.projectId,
          projectName: w.projectName,
          title: w.title,
          subtitle: w.projectName + ' · 工单 (' + w.status + ')',
        })),
      ...found.rules
        .slice(0, 6)
        .map((r) => ({
          kind: 'skill' as const,
          id: r.id,
          code: r.category,
          title: r.title,
          subtitle: '产品方法库',
        })),
    ];
    return { query: q, items: q ? items.slice(0, limit) : items };
  });
}
