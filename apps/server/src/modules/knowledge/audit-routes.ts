import type { FastifyInstance } from 'fastify';
import { type AuditLogRow, mapAuditRow } from './knowledge-service.js';

type Filters = { limit?: string; projectId?: string; entityType?: string; entityId?: string; cursor?: string };

export async function registerAuditLogRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: Filters }>('/api/audit-logs', async (request, reply) => {
    const { projectId, entityType, entityId, cursor } = request.query;
    const rawLimit = Number(request.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
    const filters = [projectId?.trim() || '', entityType?.trim() || '', entityId?.trim() || ''];
    const clauses: string[] = [];
    const params: string[] = [];
    ['project_id', 'entity_type', 'entity_id'].forEach((column, i) => {
      if (!filters[i]) return;
      // PRD milestone confirmations use the requirement ID with a separate audit type.
      clauses.push(
        column === 'entity_type' && filters[i] === 'requirement' && filters[2]
          ? "entity_type IN (?, 'requirement_prd')"
          : column + ' = ?',
      );
      params.push(filters[i]);
    });
    if (cursor) {
      try {
        const [at, id, scope] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
        if (typeof at !== 'string' || typeof id !== 'string' || JSON.stringify(filters) !== JSON.stringify(scope))
          throw Error();
        clauses.push('(created_at, id) < (?, ?)');
        params.push(at, id);
      } catch {
        return reply.code(400).send({ error: '翻页位置无效，请从第一页重新检索' });
      }
    }
    const rows = app.db
      .prepare(
        `SELECT id, project_id, actor, action, entity_type, entity_id, payload_json, created_at
      FROM audit_logs ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(...params, limit + 1) as unknown as AuditLogRow[];
    const last = rows[limit - 1];
    return {
      logs: rows.slice(0, limit).map(mapAuditRow),
      nextCursor:
        rows.length > limit
          ? Buffer.from(JSON.stringify([last.created_at, last.id, filters])).toString('base64url')
          : null,
    };
  });
}
