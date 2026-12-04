import { readRootFile } from '../../utils/safe-file.js';
import { registerManualCleanup } from '../../db/manual-cleanup.js';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { removeDeletedAttachmentFiles } from './attachment-files.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { UploadWorkOrderAttachmentSchema } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024; // 8MB
const TOO_LARGE = '单个附件不能超过 8 MB';
export function attachmentOwner(request: FastifyRequest) {
  return request.workbenchUser?.id ?? 'local-workbench';
}

const MAX_EXTRACTED_CHARS = 12000;

export interface WorkOrderAttachmentRow {
  id: string;
  project_id: string;
  work_order_id: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  extracted_text: string;
  is_image: number;
  uploaded_by: string | null;
  created_at: string;
}

export function mayAccessAttachment(row: Pick<WorkOrderAttachmentRow,'work_order_id'|'uploaded_by'>, owner: string) {
  return row.work_order_id !== null || row.uploaded_by === owner;
}

export function mapAttachmentRow(row: WorkOrderAttachmentRow) {
  return {
    id: row.id,
    projectId: row.project_id,
    workOrderId: row.work_order_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes ?? 0),
    isImage: Boolean(row.is_image),
    extractedText: row.extracted_text || '',
    url: `/api/projects/${encodeURIComponent(row.project_id)}/work-orders/attachments/${encodeURIComponent(row.id)}/file`,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
  };
}

function isTextLikeFile(fileName: string, mimeType: string): boolean {
  const m = mimeType.toLowerCase();
  if (m.startsWith('text/') || m.includes('json') || m.includes('xml') || m.includes('csv') || m.includes('markdown')) {
    return true;
  }
  const ext = extname(fileName).toLowerCase();
  return ['.md', '.markdown', '.txt', '.json', '.csv', '.tsv', '.html', '.htm', '.xml', '.yaml', '.yml', '.sql'].includes(ext);
}

function isImageFile(fileName: string, mimeType: string): boolean {
  if (mimeType.toLowerCase().startsWith('image/')) return true;
  const ext = extname(fileName).toLowerCase();
  return ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext);
}

async function extractDocumentText(buf: Buffer, fileName: string, mimeType: string): Promise<string> {
  if (isTextLikeFile(fileName, mimeType)) {
    return buf.toString('utf8').slice(0, MAX_EXTRACTED_CHARS);
  }
  const ext = extname(fileName).toLowerCase();
  const m = mimeType.toLowerCase();

  // Extract PDF text via pdf-parse (supports both v1 function export and v2 PDFParse class export)
  if (ext === '.pdf' || m === 'application/pdf') {
    try {
      const mod = (await import('pdf-parse')) as Record<string, unknown>;
      if (typeof mod.PDFParse === 'function') {
        const ParserCtor = mod.PDFParse as new (opts: { data: Buffer }) => { getText: () => Promise<{ text?: string }>; destroy?: () => Promise<void> };
        const parser = new ParserCtor({ data: buf });
        try {
          const result = await parser.getText();
          return String(result?.text ?? '').trim().slice(0, MAX_EXTRACTED_CHARS);
        } finally {
          await parser.destroy?.().catch(() => {});
        }
      }
      const fn = (mod.default ?? mod) as (input: Buffer) => Promise<{ text?: string }>;
      if (typeof fn === 'function') {
        const result = await fn(buf);
        return String(result?.text ?? '').trim().slice(0, MAX_EXTRACTED_CHARS);
      }
    } catch {
      return '';
    }
  }

  // Extract Word (.docx) text via mammoth
  if (ext === '.docx' || m.includes('wordprocessingml')) {
    try {
      const mod = (await import('mammoth')) as { default?: { extractRawText: (opts: { buffer: Buffer }) => Promise<{ value?: string }> }; extractRawText?: (opts: { buffer: Buffer }) => Promise<{ value?: string }> };
      const extractor = mod.extractRawText ?? mod.default?.extractRawText;
      if (typeof extractor === 'function') {
        const result = await extractor({ buffer: buf });
        return String(result?.value ?? '').trim().slice(0, MAX_EXTRACTED_CHARS);
      }
    } catch {
      return '';
    }
  }

  return '';
}

function sanitizeFileName(name: string): string {
  const base = name.replace(/[/\\]/g, '_').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 80);
  return base || 'attachment';
}

export function registerWorkOrderAttachmentRoutes(
  app: FastifyInstance,
  assetsRootDir: string
): {
  accessibleAttachment: (id: string, projectId: string, request: FastifyRequest) => WorkOrderAttachmentRow | undefined;
  readAttachment: (row: WorkOrderAttachmentRow) => Buffer | undefined;
} {
  const privateRoot = assetsRootDir + '-private';
  function accessibleAttachment(id: string, projectId: string, request: FastifyRequest) {
    const row = app.db.prepare('SELECT * FROM work_order_attachments WHERE id=? AND project_id=?')
      .get(id, projectId) as unknown as WorkOrderAttachmentRow | undefined;
    return row && mayAccessAttachment(row, attachmentOwner(request)) ? row : undefined;
  }

  function readAttachment(row: WorkOrderAttachmentRow) {
    const slug = app.db.prepare('SELECT slug FROM projects WHERE id=?').get(row.project_id)?.slug;
    const parts = row.storage_path.split('/');
    for (const [root,label] of [[privateRoot,'assets-private'],[assetsRootDir,'assets']] as const) {
      try {
        if (parts.length !== 3 || parts[0] !== slug || parts[1] !== 'work-order-attachments')
          throw new Error('附件目录与项目不符');
        const bytes = readRootFile(root,row.storage_path);
        if (bytes) return bytes;
      } catch {
        registerManualCleanup(app.db,'attachment_path',label,row.storage_path,row.id,'附件存储路径无法核实');
        return undefined;
      }
    }
  }

  // POST /api/projects/:id/work-orders/attachments
  app.post<{
    Params: { id: string };
    Body: {
      fileName?: string;
      mimeType?: string;
      dataBase64?: string;
      workOrderId?: string | null;
    };
  }>('/api/projects/:id/work-orders/attachments', {
    bodyLimit: Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4 + 16 * 1024,
    errorHandler(error, request, reply) {
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ error: TOO_LARGE });
      throw error;
    }
  }, async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as { id: string; slug: string } | undefined;
    if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const parsed = UploadWorkOrderAttachmentSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid attachment payload' });
    }
    const { fileName, mimeType, dataBase64: rawB64, workOrderId: parsedWoId } = parsed.data;

    const strippedB64 = rawB64.replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(strippedB64, 'base64');
    if (buf.length === 0) {
      return reply.code(400).send({ error: '文件内容为空' });
    }
    if (buf.length > MAX_ATTACHMENT_BYTES) {
      return reply.code(413).send({ error: TOO_LARGE });
    }

    const img = isImageFile(fileName, mimeType);
    const extractedText = img ? '' : await extractDocumentText(buf, fileName, mimeType);

    // Re-check after async extraction: the project may have been trashed or deleted while extracting.
    const stillActive = app.db
      .prepare('SELECT id, slug FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(project.id) as { id: string; slug: string } | undefined;
    if (!stillActive) return reply.code(404).send({ error: PROJECT_NOT_FOUND });

    const workOrderId = parsedWoId?.trim() || null;
    if (workOrderId && !app.db.prepare('SELECT 1 FROM work_orders WHERE id = ? AND project_id = ?').get(workOrderId, stillActive.id)) {
      return reply.code(404).send({ error: '该项目中不存在此工单' });
    }

    const attId = createId('woa');
    const safeSlug = stillActive.slug.replace(/[^a-zA-Z0-9_-]/g, '') || stillActive.id;
    const safeName = sanitizeFileName(fileName);
    const dir = resolve(privateRoot, safeSlug, 'work-order-attachments');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const diskName = `${attId}-${safeName}`;
    const fullPath = resolve(dir, diskName);
    writeFileSync(fullPath, buf, { flag: 'wx', mode: 0o600 });

    const ts = nowIso();
    try {
      app.db
        .prepare(
          `INSERT INTO work_order_attachments (
            id, project_id, work_order_id, file_name, mime_type, size_bytes,
            storage_path, extracted_text, is_image, created_at, uploaded_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          attId,
          project.id,
          workOrderId,
          fileName,
          mimeType,
          buf.length,
          `${safeSlug}/work-order-attachments/${diskName}`,
          extractedText,
          img ? 1 : 0,
          ts,
          attachmentOwner(request)
        );
    } catch (err) {
      unlinkSync(fullPath);
      throw err;
    }

    const created = app.db
      .prepare('SELECT * FROM work_order_attachments WHERE id = ?')
      .get(attId) as unknown as WorkOrderAttachmentRow;

    return reply.code(201).send({ ok: true, attachment: mapAttachmentRow(created) });
  });

  // GET /api/projects/:id/work-orders/:woId/attachments
  app.get<{
    Params: { id: string; woId: string };
  }>('/api/projects/:id/work-orders/:woId/attachments', async (request, reply) => {
    const rows = app.db
      .prepare(
        'SELECT * FROM work_order_attachments WHERE project_id = ? AND work_order_id = ? ORDER BY created_at ASC'
      )
      .all(request.params.id, request.params.woId) as unknown as WorkOrderAttachmentRow[];
    return { attachments: rows.map(mapAttachmentRow) };
  });

  // GET /api/projects/:id/work-orders/attachments/:attId/file
  app.get<{
    Params: { id: string; attId: string };
  }>('/api/projects/:id/work-orders/attachments/:attId/file', async (request, reply) => {
    const row = accessibleAttachment(request.params.attId, request.params.id, request);
    if (!row) return reply.code(404).send({ error: '附件不存在' });

    const buf = readAttachment(row);
    if (!buf) {
      return reply.code(404).send({ error: '附件文件已丢失' });
    }
    return reply
      .header('Content-Type', ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'].includes(row.mime_type)
        ? row.mime_type : 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(sanitizeFileName(row.file_name))}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store')
      .send(buf);
  });

  // DELETE /api/projects/:id/work-orders/attachments/:attId
  app.delete<{
    Params: { id: string; attId: string };
  }>('/api/projects/:id/work-orders/attachments/:attId', async (request, reply) => {
    const row = accessibleAttachment(request.params.attId, request.params.id, request);
    if (!row) return reply.code(404).send({ error: '附件不存在' });

    app.db.prepare('DELETE FROM work_order_attachments WHERE id = ?').run(row.id);
    removeDeletedAttachmentFiles(app.db, assetsRootDir);
    return { ok: true, id: row.id };
  });


  return { accessibleAttachment, readAttachment };
}
