import type {
  RequirementDocumentInput,
  RequirementDocumentPreview,
  RequirementDocumentResult,
} from '@persim/shared';
import type { FastifyInstance } from 'fastify';
import { runTransaction } from '../../db/connection.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { sha256 } from '../../utils/ids.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { assertWorkbenchProjectAccess } from '../auth/project-scope.js';
import { isValidProjectPriority } from '../project-config/dictionaries.js';
import { createRequirement } from './requirement-commands.js';
import { CommandError } from '../../utils/command.js';

interface Section {
  title: string;
  summary: string;
  bodyMarkdown: string;
}

function parseDocumentIntoRequirements(content: string, fallbackTitle: string): Section[] {
  const lines = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .split('\n');
  const sections: Section[] = [];
  let heading = '';
  let body: string[] = [];
  let fence: string | undefined;
  function finish() {
    const text = body.join('\n').trim();
    if (!heading && !text) return;
    const title = (heading || fallbackTitle).slice(0, 120);
    const summary =
      text
        .split('\n')
        .map((line) => line.replace(/^[-*>]\s+/, '').trim())
        .find(Boolean) ?? '';
    sections.push({
      title,
      summary: summary.slice(0, 180),
      bodyMarkdown: ['# ' + (heading || fallbackTitle), text].filter(Boolean).join('\n\n'),
    });
    body = [];
  }
  for (const line of lines) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1]![0] === fence[0] && marker[1]!.length >= fence.length && !marker[2]!.trim())
        fence = undefined;
      body.push(line);
      continue;
    }
    const match = !fence && /^ {0,3}#{1,3}\s+(.+?)\s*$/.exec(line);
    if (match) {
      finish();
      heading = match[1]!.trim();
    } else body.push(line);
  }
  finish();
  return sections;
}

export async function registerDocImportRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { id: string }; Body: RequirementDocumentInput }>(
    '/api/projects/:id/requirements/import-document',
    {
      // JSON escaping can expand one UTF-8 control byte to six bytes on the wire.
      bodyLimit: 6 * 1024 * 1024 + 4096,
      schema: {
        body: {
          type: 'object',
          required: ['content'],
          properties: {
            content: { type: 'string', minLength: 1 },
            filename: { type: 'string', maxLength: 255 },
            preview: { type: 'boolean' },
            endpointId: { type: ['string', 'null'] },
            defaultPriority: { type: 'string', maxLength: 32 },
            requestId: { type: 'string', pattern: '^[a-zA-Z0-9_-]{8,128}$' },
            selectedSections: {
              type: 'array',
              minItems: 1,
              maxItems: 50,
              uniqueItems: true,
              items: { type: 'integer', minimum: 0 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      assertWorkbenchProjectAccess(request.workbenchProjectScope, project.id);
      const input = request.body;
      if (Buffer.byteLength(input.content) > 1024 * 1024)
        return reply.code(413).send({ error: '文档超过 1 MiB，请分成较小的文档导入' });
      const filename = input.filename?.trim() || '导入需求文档';
      const sections = parseDocumentIntoRequirements(
        input.content,
        filename.replace(/\.(?:md|markdown|txt)$/i, '') || '导入需求文档',
      );
      if (!sections.length || sections.length > 50)
        return reply.code(400).send({ error: '每次可导入 1 至 50 段，请检查文档标题或拆分文档' });
      const selected = (input.selectedSections ?? sections.map((_, index) => index)).toSorted((a, b) => a - b);
      if (selected.some((index) => !sections[index]))
        return reply.code(400).send({ error: '选中的段落已超出本文档范围，请重新预览' });
      const endpointId = input.endpointId?.trim() || null;
      if (
        endpointId &&
        !app.db.prepare('SELECT 1 FROM endpoints WHERE project_id=? AND id=?').get(project.id, endpointId)
      )
        return reply.code(400).send({ error: '指定的产品端不属于当前项目' });
      const priority = input.defaultPriority?.trim().toLowerCase() || 'p1';
      if (!isValidProjectPriority(app.db, project.id, priority))
        return reply.code(400).send({ error: '项目中没有该优先级' });
      if (input.preview)
        return {
          sections: sections.map(({ title, summary }, index) => ({ index, title, summary })),
        } satisfies RequirementDocumentPreview;

      const actor = workbenchActor(request);
      const actorId = request.workbenchUser?.id || 'local';
      const payloadHash = sha256(JSON.stringify([filename, input.content, selected, endpointId, priority]));
      const result = runTransaction(app.db, () => {
        if (input.requestId) {
          const previous = app.db
            .prepare(
              'SELECT payload_hash, result_json FROM requirement_document_imports WHERE project_id=? AND actor_id=? AND request_id=?',
            )
            .get(project.id, actorId, input.requestId);
          if (previous) {
            if (previous.payload_hash !== payloadHash)
              throw new CommandError('本次导入标识已用于其他内容，请重新预览', 409);
            return JSON.parse(String(previous.result_json)) as RequirementDocumentResult;
          }
        }
        const read = app.db.prepare('SELECT code FROM requirements WHERE id=?');
        const requirements = selected.map((index) => {
          const { title, summary, bodyMarkdown } = sections[index]!;
          const id = createRequirement(
            app.db,
            project.id,
            { title, summary, priority, endpointId, initialPrdMarkdown: bodyMarkdown },
            { source: 'rest', actor },
          );
          return { id, code: String(read.get(id)!.code), title };
        });
        const result: RequirementDocumentResult = { importedCount: requirements.length, requirements };
        if (input.requestId)
          app.db
            .prepare(
              'INSERT INTO requirement_document_imports (project_id,actor_id,request_id,payload_hash,result_json) VALUES (?,?,?,?,?)',
            )
            .run(project.id, actorId, input.requestId, payloadHash, JSON.stringify(result));
        logAudit(app.db, {
          projectId: project.id,
          actor,
          action: 'requirements.document_imported',
          entityType: 'project',
          entityId: project.id,
          payload: { filename, importedCount: requirements.length },
        });
        return result;
      });
      return reply.code(201).send(result);
    },
  );
}
