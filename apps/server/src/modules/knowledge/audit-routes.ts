import { Readable } from 'node:stream';
import { csvEscapeCell } from '../../utils/primitives.js';
import type { FastifyInstance } from 'fastify';
import { type AuditLogRow, mapAuditRow } from './knowledge-service.js';

type Filters = {
  limit?: string;
  projectId?: string;
  entityType?: string;
  entityId?: string;
  cursor?: string;
  actor?: string;
  action?: string;
  from?: string;
  to?: string;
  format?: string;
};

export async function registerAuditLogRoutes(app: FastifyInstance): Promise<void> {
  for (const path of ['/api/audit-logs', '/api/system/audit-logs'])
    app.get<{ Querystring: Filters }>(path, async (request, reply) => {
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
      for (const key of ['actor', 'action', 'from', 'to'] as const) {
        const value = request.query[key]?.trim() || '';
        filters.push(value);
        if (!value) continue;
        if (key === 'actor' || key === 'action') {
          clauses.push(`instr(lower(${key}),lower(?)) > 0`);
          params.push(value);
        } else {
          const isDate = /^\d{4}-\d{2}-\d{2}$/.test(value);
          const instant = new Date(isDate ? value + 'T00:00:00.000Z' : value);
          if (!Number.isFinite(instant.getTime())) return reply.code(400).send({ error: '无效的审计日期' });
          if (key === 'to' && isDate) instant.setUTCDate(instant.getUTCDate() + 1);
          clauses.push(key === 'from' ? 'created_at >= ?' : isDate ? 'created_at < ?' : 'created_at <= ?');
          params.push(instant.toISOString());
        }
      }
      if (cursor) {
        try {
          const [at, id, scope] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
          if (
            typeof at !== 'string' ||
            typeof id !== 'string' ||
            (JSON.stringify(filters) !== JSON.stringify(scope) &&
              !(filters.slice(3).every((v) => !v) && JSON.stringify(filters.slice(0, 3)) === JSON.stringify(scope)))
          )
            throw Error();
          clauses.push('(created_at, id) < (?, ?)');
          params.push(at, id);
        } catch {
          return reply.code(400).send({ error: '翻页位置无效，请从第一页重新检索' });
        }
      }
      const sql = `SELECT id, project_id, actor, action, entity_type, entity_id, payload_json, created_at
      FROM audit_logs ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY created_at DESC, id DESC`;
      if (request.query.format === 'csv') {
        reply
          .header('Content-Disposition', 'attachment; filename="persim-audit-logs.csv"')
          .type('text/csv; charset=utf-8');
        const rows = request.query.limit
          ? app.db.prepare(sql + ' LIMIT ?').iterate(...params, limit)
          : app.db.prepare(sql).iterate(...params);
        function* csv() {
          const fields = ['created_at', 'actor', 'project_id', 'action', 'entity_type', 'entity_id', 'payload_json'];
          yield fields.join(',');
          for (const row of rows) yield '\r\n' + fields.map((field) => csvEscapeCell(row[field])).join(',');
        }
        return reply.send(Readable.from(csv()));
      }
      const rows = app.db.prepare(sql + ' LIMIT ?').all(...params, limit + 1) as unknown as AuditLogRow[];
      if (path === '/api/system/audit-logs')
        return { items: rows.slice(0, limit), count: Math.min(rows.length, limit) };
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
