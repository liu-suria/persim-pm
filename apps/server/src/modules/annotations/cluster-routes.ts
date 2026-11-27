import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso } from '../../utils/ids.js';

interface AnnotationClusterRow {
  id: string;
  project_id: string;
  page_id: string | null;
  requirement_id: string | null;
  target_type: string;
  category: string;
  content: string;
  author_name: string;
  status: string;
  created_at: string;
  page_title: string | null;
  page_code: string | null;
  req_title: string | null;
  req_code: string | null;
}

export async function registerAnnotationClusterRoutes(app: FastifyInstance): Promise<void> {
  const resolveProject = (idOrSlug: string) =>
    app.db
      .prepare('SELECT id, name FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
      .get(idOrSlug, idOrSlug) as { id: string; name: string } | undefined;

  app.post<{ Params: { id: string }; Body?: { status?: string; pageId?: string } }>(
    '/api/projects/:id/annotations/summarize-and-cluster',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const statusFilter = request.body?.status === 'all' ? null : (request.body?.status || 'open');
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

      const rows = app.db
        .prepare(
          `SELECT a.id, a.project_id, a.page_id, a.requirement_id, a.target_type, a.category,
                  a.content, a.author_name, a.status, a.created_at,
                  p.title AS page_title, p.code AS page_code,
                  r.title AS req_title, r.code AS req_code
           FROM annotations a
           LEFT JOIN pages p ON p.id = a.page_id
           LEFT JOIN requirements r ON r.id = a.requirement_id
           WHERE ${conditions.join(' AND ')}
           ORDER BY a.created_at DESC
           LIMIT 300`
        )
        .all(...params) as unknown as AnnotationClusterRow[];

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

      for (const row of rows) {
        const targetId = row.page_id ?? row.requirement_id ?? null;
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
        `- 统计范围：${statusFilter || '全部状态'}，共 **${rows.length}** 条批注，归类为 **${clusters.length}** 个议题组。`,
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
        totalAnnotations: rows.length,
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
    const project = resolveProject(request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const rawIds = Array.isArray(request.body?.annotationIds)
      ? [...new Set(request.body.annotationIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))]
      : [];
    if (rawIds.length === 0) {
      return reply.code(400).send({ error: '请至少选择 1 条批注再合并转为工单' });
    }

    const placeholders = rawIds.map(() => '?').join(', ');
    const rows = app.db
      .prepare(
        `SELECT a.id, a.project_id, a.page_id, a.requirement_id, a.target_type, a.category,
                a.content, a.author_name, a.status, a.created_at,
                p.title AS page_title, p.code AS page_code,
                r.title AS req_title, r.code AS req_code
         FROM annotations a
         LEFT JOIN pages p ON p.id = a.page_id
         LEFT JOIN requirements r ON r.id = a.requirement_id
         WHERE a.project_id = ? AND a.id IN (${placeholders})`
      )
      .all(project.id, ...rawIds) as unknown as AnnotationClusterRow[];

    if (rows.length === 0) {
      return reply.code(404).send({ error: '未找到属于当前项目的有效批注' });
    }

    const pageIds = [...new Set(rows.map(r => r.page_id).filter((x): x is string => Boolean(x)))];
    const reqIds = [...new Set(rows.map(r => r.requirement_id).filter((x): x is string => Boolean(x)))];
    const actor = workbenchActor(request);
    const ts = nowIso();
    const woId = createId('wo');
    const priority = ['p0', 'p1', 'p2'].includes(String(request.body?.priority ?? '').toLowerCase())
      ? String(request.body?.priority).toLowerCase()
      : 'p1';
    const title =
      request.body?.title?.trim() ||
      `评审意见合并整改（${rows.length} 条批注 · ${pageIds.length || reqIds.length || 1} 处目标）`;

    const checklistLines = rows.map(
      (r, idx) =>
        `${idx + 1}. [${r.category || 'general'}] ${r.page_title ? `(${r.page_title}) ` : r.req_title ? `(${r.req_title}) ` : ''}${r.content.trim()} — ${r.author_name || '评审成员'}`
    );
    const description = `由 ${rows.length} 条评审批注一键合并生成：\n\n${checklistLines.join('\n')}`;

    runTransaction(app.db, () => {
      app.db
        .prepare(
          `INSERT INTO work_orders (
             id, project_id, requirement_id, page_id, linked_requirement_ids_json, linked_page_ids_json,
             title, goal, workflow_type, brief, description, status, priority, assignee, created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'product', '', ?, 'open', ?, 'ai', ?, ?, ?)`
        )
        .run(
          woId,
          project.id,
          reqIds[0] ?? null,
          pageIds[0] ?? null,
          JSON.stringify(reqIds),
          JSON.stringify(pageIds),
          title,
          `一次性闭环处理 ${rows.length} 条评审批注`,
          description,
          priority,
          actor,
          ts,
          ts
        );

      const bindStmt = app.db.prepare('UPDATE annotations SET work_order_id = ?, updated_at = ? WHERE id = ? AND project_id = ?');
      for (const r of rows) {
        bindStmt.run(woId, ts, r.id, project.id);
      }

      logAudit(app.db, {
        projectId: project.id,
        actor,
        action: 'annotations.batch_to_work_order',
        entityType: 'work_order',
        entityId: woId,
        payload: { annotationIds: rows.map(r => r.id), linkedPageIds: pageIds, linkedReqIds: reqIds }
      });
    });

    return reply.code(201).send({
      workOrderId: woId,
      title,
      linkedAnnotationCount: rows.length,
      linkedPageIds: pageIds,
      linkedRequirementIds: reqIds
    });
  });
}
