import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';

interface ParsedRequirementSection {
  title: string;
  summary: string;
  bodyMarkdown: string;
}

export function parseDocumentIntoRequirements(rawContent: string, fallbackTitle: string): ParsedRequirementSection[] {
  const normalized = rawContent.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const sections: Array<{ title: string; bodyLines: string[] }> = [];
  let current: { title: string; bodyLines: string[] } | null = null;

  for (const line of lines) {
    const headingMatch = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      if (current && (current.bodyLines.join('\n').trim().length > 0 || sections.length > 0)) {
        sections.push(current);
      }
      current = { title: headingMatch[2]!.trim().slice(0, 120), bodyLines: [] };
    } else {
      if (!current) {
        current = { title: fallbackTitle.slice(0, 120), bodyLines: [] };
      }
      current.bodyLines.push(line);
    }
  }
  if (current) sections.push(current);

  const filtered = sections.filter(s => s.title.trim().length > 0 && (s.bodyLines.join('\n').trim().length > 0 || sections.length === 1));
  if (filtered.length === 0) {
    return [
      {
        title: fallbackTitle.slice(0, 120),
        summary: normalized.slice(0, 160),
        bodyMarkdown: `# ${fallbackTitle}\n\n${normalized}`
      }
    ];
  }

  return filtered.slice(0, 50).map(sec => {
    const body = sec.bodyLines.join('\n').trim();
    const firstSentence = body
      .split('\n')
      .map(l => l.replace(/^[-*>\d.]+\s*/, '').trim())
      .find(l => l.length > 0) ?? '';
    return {
      title: sec.title,
      summary: firstSentence.slice(0, 180),
      bodyMarkdown: `# ${sec.title}\n\n${body || '（由外部文档导入，待补充详细业务规则）'}`
    };
  });
}

export async function registerDocImportRoutes(app: FastifyInstance): Promise<void> {
  app.post<{
    Params: { id: string };
    Body: { filename?: string; content?: string; endpointId?: string | null; defaultPriority?: string };
  }>(
    '/api/projects/:id/requirements/import-document',
    { bodyLimit: 1024 * 1024 },
    async (request, reply) => {
      const project = app.db
        .prepare('SELECT id, requirement_code_prefix FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(request.params.id, request.params.id) as { id: string; requirement_code_prefix: string } | undefined;
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const content = typeof request.body?.content === 'string' ? request.body.content.trim() : '';
      if (!content) return reply.code(400).send({ error: '导入文档内容不能为空' });

      const filename = (request.body?.filename || '导入需求文档').replace(/\.[^.]+$/, '').trim() || '导入需求文档';
      const sections = parseDocumentIntoRequirements(content, filename);
      if (sections.length === 0) {
        return reply.code(400).send({ error: '未能从文档中解析出有效需求条目' });
      }

      const priority = ['p0', 'p1', 'p2'].includes(String(request.body?.defaultPriority ?? '').toLowerCase())
        ? String(request.body?.defaultPriority).toLowerCase()
        : 'p1';
      const endpointId =
        typeof request.body?.endpointId === 'string' && request.body.endpointId.trim()
          ? request.body.endpointId.trim()
          : null;
      if (endpointId) {
        const ownsEp = app.db
          .prepare('SELECT id FROM endpoints WHERE id = ? AND project_id = ?')
          .get(endpointId, project.id);
        if (!ownsEp) {
          return reply.code(400).send({ error: '指定的产品端不属于当前项目' });
        }
      }
      const endpointIdsJson = endpointId ? JSON.stringify([endpointId]) : '[]';
      const actor = workbenchActor(request);
      const ts = nowIso();
      const prefix = (project.requirement_code_prefix || 'REQ').replace(/[^A-Za-z0-9_-]/g, '') || 'REQ';

      const existingCount = (
        app.db.prepare('SELECT COUNT(*) AS n FROM requirements WHERE project_id = ?').get(project.id) as { n: number }
      ).n;

      const created: Array<{ id: string; code: string; title: string }> = [];

      runTransaction(app.db, () => {
        const reqStmt = app.db.prepare(
          `INSERT INTO requirements (
             id, project_id, endpoint_id, endpoint_ids_json, code, title, status, priority, doc_mode,
             summary, review_status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, 'prd', ?, 'ready', ?, ?)`
        );
        const draftStmt = app.db.prepare(
          `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, updated_by, updated_at)
           VALUES (?, ?, 'requirement_prd', ?, 'current', ?, ?, ?, ?)`
        );

        sections.forEach((sec, idx) => {
          const id = createId('req');
          const code = `${prefix}-${String(existingCount + idx + 1).padStart(3, '0')}`;
          reqStmt.run(id, project.id, endpointId, endpointIdsJson, code, sec.title, priority, sec.summary, ts, ts);
          draftStmt.run(createId('wd'), project.id, id, sec.bodyMarkdown, sha256(sec.bodyMarkdown), actor, ts);
          created.push({ id, code, title: sec.title });
        });

        logAudit(app.db, {
          projectId: project.id,
          actor,
          action: 'requirements.document_imported',
          entityType: 'project',
          entityId: project.id,
          payload: { filename, importedCount: created.length }
        });
      });

      return reply.code(201).send({
        importedCount: created.length,
        requirements: created
      });
    }
  );
}
