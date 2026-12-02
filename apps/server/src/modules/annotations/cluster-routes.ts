import type { FastifyInstance, FastifyRequest } from 'fastify';
import { resolveActiveProject } from '../../utils/primitives.js';
import { canAccessReviewTarget, isAnnotationWithinActorScope, resolveReviewTargetActor, annotationRequirementSql } from '../review-access/target-scope.js';
import { GUEST_COOKIE_NAME } from '../review-access/guest-session.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import type { AnnotationAnchorRow } from '../work-orders/work-order-pipeline.js';
import { convertAnnotationSelection } from './service.js';

type AnnotationClusterRow = AnnotationAnchorRow & {
  resolved_requirement_id: string | null; page_title: string | null; page_code: string | null; req_title: string | null; req_code: string | null;
};

export async function registerAnnotationClusterRoutes(app: FastifyInstance, requireAuth: boolean): Promise<void> {
  function reader(request: FastifyRequest, projectId: string) {
    const actor = resolveReviewTargetActor(app.db, request, projectId);
    const role = actor.memberSession?.role ?? actor.workbenchSession?.user.role;
    if (role === 'admin' || role === 'pm') return actor;
    if (!requireAuth && !request.reviewSiteProjectId && !role &&
        !request.cookies[MEMBER_COOKIE_NAME] && !request.cookies[GUEST_COOKIE_NAME]) return actor;
    return null;
  }
  app.post<{ Params: { id: string }; Body?: { status?: string; pageId?: string } }>(
    '/api/projects/:id/annotations/summarize-and-cluster',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const actor = reader(request, project.id);
      if (!actor) return reply.code(403).send({error:'仅项目 PM 或管理员可以整理评审批注'});
      const status = request.body?.status ?? 'open';
      if (!['open','resolved','dismissed','all'].includes(status)) {
        return reply.code(400).send({error:'批注状态无效'});
      }
      const statusFilter = status === 'all' ? null : status;
      const pageIdFilter = typeof request.body?.pageId === 'string' && request.body.pageId.trim() ? request.body.pageId.trim() : null;

      const conditions = ['a.project_id = ?'];
      const params: Array<string | number | null> = [project.id];
      if (statusFilter) {
        conditions.push('a.status = ?');
        params.push(statusFilter);
      }
      if (pageIdFilter) {
        conditions.push('a.page_id = ?');
        params.push(pageIdFilter);
      }

      const rows = app.db.prepare(`SELECT a.*, p.title AS page_title, p.code AS page_code,
          r.id AS resolved_requirement_id, r.title AS req_title, r.code AS req_code
        FROM annotations a
        LEFT JOIN pages p ON p.id=a.page_id AND p.project_id=a.project_id
        LEFT JOIN requirements r ON r.project_id=a.project_id AND r.id=${annotationRequirementSql}
        WHERE ${conditions.join(' AND ')}
        ORDER BY a.created_at DESC, a.id DESC`).all(...params) as unknown as AnnotationClusterRow[];
      const visible = rows.filter(row => isAnnotationWithinActorScope(app.db, project.id, row, actor) &&
        canAccessReviewTarget(app.db, project.id, actor, row.requirement_id ?? row.resolved_requirement_id));
      const clusterMap = new Map<
        string,
        {
          key: string;
          targetType: string;
          targetId: string | null;
          targetLabel: string;
          category: string;
          count: number;
          annotationIds: string[];
          items: Array<{ id: string; author: string; content: string; createdAt: string }>;
        }
      >();

      for (const row of visible) {
        const targetId = row.page_id ?? row.resolved_requirement_id;
        const targetLabel = row.page_title
          ? `[页面 ${row.page_code || ''}] ${row.page_title}`.trim()
          : row.req_title
            ? `[需求 ${row.req_code || ''}] ${row.req_title}`.trim()
            : '通用评审批注';
        const category = row.category || 'general';
        const key = `${row.target_type}:${targetId ?? 'global'}:${category}`;
        const existing = clusterMap.get(key);
        const item = { id: row.id, author: row.author_name || '评审成员', content: row.content, createdAt: row.created_at };
        if (existing) {
          existing.count++;
          existing.annotationIds.push(row.id);
          existing.items.push(item);
        } else {
          clusterMap.set(key, {
            key,
            targetType: row.target_type,
            targetId,
            targetLabel,
            category,
            count: 1,
            annotationIds: [row.id],
            items: [item]
          });
        }
      }

      const clusters = [...clusterMap.values()].sort((a, b) => b.count - a.count);
      const mdLines = [
        `# ${project.name} · 评审批注聚类汇总`,
        `- 统计范围：${statusFilter || '全部状态'}，共 **${visible.length}** 条批注，归类为 **${clusters.length}** 个议题组。`,
        ''
      ];
      for (const c of clusters) {
        mdLines.push(`## ${c.targetLabel}（${c.category} · ${c.count} 条）`);
        for (const it of c.items.slice(0, 10)) {
          mdLines.push(`- **${it.author}**：${it.content.replace(/\s+/g, ' ').trim()}`);
        }
        mdLines.push('');
      }

      return {
        projectId: project.id,
        totalAnnotations: visible.length,
        clusterCount: clusters.length,
        clusters,
        summaryMarkdown: mdLines.join('\n')
      };
    }
  );

  app.post<{
    Params: { id: string };
    Body: { annotationIds?: string[]; title?: string; priority?: string };
  }>('/api/projects/:id/annotations/batch-to-work-order', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const actor = reader(request, project.id);
    if (!actor) return reply.code(403).send({error:'仅项目 PM 或管理员可以合并转工单'});
    const result = convertAnnotationSelection(app, request, reply, {
      projectId: project.id, annotationIds: request.body?.annotationIds, title: request.body?.title
    }, actor.isMemberOrWorkbench ? actor.actor : 'pm');
    if (!('workOrder' in result)) return result;
    const order = result.workOrder;
    return {workOrderId:order.id, title:order.title, linkedAnnotationCount:result.boundCount,
      linkedPageIds:[...new Set([order.pageId,...order.linkedPageIds].filter(Boolean))],
      linkedRequirementIds:[...new Set([order.requirementId,...order.linkedRequirementIds].filter(Boolean))],
      created: result.created};
  });
}
