import { outbound } from '../../utils/outbound.js';
import { readRootFile } from '../../utils/safe-file.js';
import { registerManualCleanup } from '../../db/manual-cleanup.js';
import { untrustedMaterial, untrustedPolicy } from '../prompts/untrusted.js';
import { PUBLIC_SPEC_KIND_SQL } from '../../db/project-specs.js';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { removeDeletedAttachmentFiles } from './attachment-files.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { PolishWorkOrderPromptSchema, UploadWorkOrderAttachmentSchema } from '@persim/shared';
import { createId, nowIso } from '../../utils/ids.js';
import {
  MISSING_LLM_ERROR,
  callBuiltinLlmJson,
  callBuiltinLlmText,
  extractPrioritizedPrdContext,
  formatEndpointProfileBrief,
  loadActiveLlmConfig,
  normalizeAcceptanceList,
  normalizeMetricsList,
  normalizeNumberedLines,
  normalizePlainParagraph,
  normalizeTargetUsersList,
} from '../builtin-ai/core.js';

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

function formatProjectSpecForContext(row: {
  kind: string;
  key: string;
  label: string;
  value_json: string;
}): string {
  const title = (row.label || row.key || '').trim();
  if (!title) return '';
  let valText = '';
  try {
    const parsed = JSON.parse(row.value_json || 'null') as unknown;
    if (typeof parsed === 'string') {
      valText = parsed.trim();
    } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      const preferred = [obj.summary, obj.description, obj.positioning, obj.rule, obj.value, obj.content, obj.note]
        .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
      valText = preferred ? preferred.trim() : JSON.stringify(parsed);
    } else if (parsed !== null && parsed !== undefined) {
      valText = String(parsed);
    }
  } catch {
    valText = String(row.value_json || '').trim();
  }
  const compactVal = valText.replace(/\s+/g, ' ').slice(0, 80);
  return compactVal ? `${title}：${compactVal}` : title;
}

function formatKnowledgeRuleForContext(row: {
  category: string;
  title: string;
  content: string;
}): string {
  const title = (row.title || '').trim();
  if (!title) return '';
  const compactContent = String(row.content || '')
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return compactContent ? `${title}（${compactContent}）` : title;
}

function prdStructure(text: string): string[] {
  const identifiers = text.match(/\b[A-Z][A-Z0-9]*-\d+(?:-v\d+)?\b/g) ?? [];
  const headings = text.split(/\r?\n/).filter(line => /^#{1,6}\s/.test(line)).map(line => line.trim());
  const tables = text.split(/\r?\n/).filter(line => /^\s*\|/.test(line)).map(line => line.split("|").length);
  return [...headings, ...identifiers, ...tables.map(n => "table:" + n)];
}

export function registerWorkOrderAttachmentsAndPolishRoutes(
  app: FastifyInstance,
  assetsRootDir: string
): void {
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
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const parsed = UploadWorkOrderAttachmentSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid attachment payload' });
    }
    const { fileName, mimeType, dataBase64: rawB64, workOrderId: parsedWoId } = parsed.data;

    const strippedB64 = rawB64.replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(strippedB64, 'base64');
    if (buf.length === 0) {
      return reply.code(400).send({ error: 'Empty file payload' });
    }
    if (buf.length > MAX_ATTACHMENT_BYTES) {
      return reply.code(413).send({ error: TOO_LARGE });
    }

    const img = isImageFile(fileName, mimeType);
    const extractedText = img ? '' : await extractDocumentText(buf, fileName, mimeType);

    const workOrderId = parsedWoId?.trim() || null;
    if (workOrderId && !app.db.prepare('SELECT 1 FROM work_orders WHERE id = ? AND project_id = ?').get(workOrderId, project.id)) {
      return reply.code(404).send({ error: 'Work order not found in project' });
    }

    const attId = createId('woa');
    const safeSlug = project.slug.replace(/[^a-zA-Z0-9_-]/g, '') || project.id;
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
    if (!row) return reply.code(404).send({ error: 'Attachment not found' });

    const buf = readAttachment(row);
    if (!buf) {
      return reply.code(404).send({ error: 'Attachment file missing on disk' });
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
    if (!row) return reply.code(404).send({ error: 'Attachment not found' });

    app.db.prepare('DELETE FROM work_order_attachments WHERE id = ?').run(row.id);
    removeDeletedAttachmentFiles(app.db, assetsRootDir);
    return { ok: true, id: row.id };
  });

  // POST /api/projects/:id/work-orders/polish-prompt (Built-in AI Prompt Polisher)
  app.post<{
    Params: { id: string };
    Body: {
      scene?: 'new' | 'refactor' | 'quick_fix' | 'project_tidy';
      goal?: string;
      requirementId?: string;
      newReqTitle?: string;
      endpointIds?: string[];
      tidyScopes?: string[];
      attachmentIds?: string[];
    };
  }>('/api/projects/:id/work-orders/polish-prompt', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug, name, company, summary FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as
      | { id: string; slug: string; name: string; company: string; summary: string }
      | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const parsed = PolishWorkOrderPromptSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid polish request' });
    }
    const body = parsed.data;
    const rawGoal = String(body.goal ?? '').trim();
    if (!rawGoal && !(body.tidyScopes && body.tidyScopes.length > 0)) {
      return reply.code(400).send({ error: '请先输入几句想法或勾选整理项，再使用内置 AI 完善' });
    }

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) {
      return reply.code(400).send(MISSING_LLM_ERROR);
    }

    // Gather project context (including endpoint business profiles)
    const endpoints = app.db
      .prepare(
        `SELECT id, code, code_prefix, name, kind, description, target_users_json, supported_features, navigation_notes
         FROM endpoints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`
      )
      .all(project.id) as Array<{
      id: string;
      code: string;
      code_prefix: string;
      name: string;
      kind: string;
      description?: string;
      target_users_json?: string;
      supported_features?: string;
      navigation_notes?: string;
    }>;

    const targetReq = body.requirementId
      ? (app.db
          .prepare('SELECT id, code, title, summary, jtbd_json, endpoint_id, endpoint_ids_json FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
          .get(body.requirementId, project.id) as
          | { id: string; code: string; title: string; summary: string; jtbd_json: string | null; endpoint_id: string | null; endpoint_ids_json: string }
          | undefined)
      : undefined;

    let selectedEpIds = Array.isArray(body.endpointIds) ? body.endpointIds.filter(Boolean) : [];
    if (request.body?.endpointIds === undefined && targetReq) {
      try {
        const ids: unknown = JSON.parse(targetReq.endpoint_ids_json || '[]');
        if (Array.isArray(ids)) selectedEpIds = ids.filter((id): id is string => typeof id === 'string' && Boolean(id));
      } catch {
        // Older requirements may only have a primary endpoint.
      }
      if (!selectedEpIds.length && targetReq.endpoint_id) selectedEpIds = [targetReq.endpoint_id];
    }
    const selectedEndpoints = selectedEpIds
      .map(id => endpoints.find(e => e.id === id))
      .filter((e): e is (typeof endpoints)[number] => Boolean(e));

    const recentReqs = app.db
      .prepare('SELECT code, title FROM requirements WHERE project_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 12')
      .all(project.id) as Array<{ code: string; title: string }>;

    const samplePages = body.requirementId
      ? (app.db
          .prepare('SELECT code, title, menu_path FROM pages WHERE project_id = ? AND requirement_id = ? AND deleted_at IS NULL ORDER BY code LIMIT 20')
          .all(project.id, body.requirementId) as Array<{ code: string; title: string; menu_path: string }>)
      : (app.db
          .prepare('SELECT code, title, menu_path FROM pages WHERE project_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 18')
          .all(project.id) as Array<{ code: string; title: string; menu_path: string }>);

    const projectSpecs = app.db
      .prepare(
        `SELECT kind, key, label, value_json
         FROM project_standard_overrides
         WHERE project_id = ? AND kind IN (${PUBLIC_SPEC_KIND_SQL})
           AND kind NOT IN ('endpoint_theme', 'status_config', 'dictionary', 'project_dictionary')
         ORDER BY updated_at DESC, id DESC
         LIMIT 8`
      )
      .all(project.id) as Array<{ kind: string; key: string; label: string; value_json: string }>;

    const knowledgeRules = app.db
      .prepare(
        `SELECT category, title, content
         FROM knowledge_rules
         WHERE enabled = 1 AND (project_id = ? OR (scope = 'global' AND project_id IS NULL))
         ORDER BY CASE WHEN project_id = ? THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 8`
      )
      .all(project.id, project.id) as Array<{ category: string; title: string; content: string }>;

    // Load attachments (text + optional image base64)
    const attIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.filter(Boolean).slice(0, 8) : [];
    const attachments: WorkOrderAttachmentRow[] = [];
    for (const aid of attIds) {
      const r = accessibleAttachment(aid, project.id, request);
      if (!r) return reply.code(404).send({ error: 'Attachment not found' });
      attachments.push(r);
    }

    const sceneLabelMap: Record<string, string> = {
      new: '新建需求（从 0 到 1 孵化新功能）',
      refactor: '修改已有需求 · 需求重构 / 方向变更',
      quick_fix: '修改已有需求 · 极速修补（局部精准修改）',
      project_tidy: '项目整理（项目内部整理师 · 校准品牌定位、功能清单与页面流转关系）',
    };
    const scene = body.scene || 'new';

    const specItems = projectSpecs.map(formatProjectSpecForContext).filter(Boolean);
    const ruleItems = knowledgeRules.map(formatKnowledgeRuleForContext).filter(Boolean);

    let targetReqDefSummary = '';
    if (targetReq?.jtbd_json) {
      try {
        const def = JSON.parse(targetReq.jtbd_json) as Record<string, unknown>;
        const parts: string[] = [];
        if (typeof def.goal === 'string' && def.goal.trim()) parts.push(`目标：${def.goal.trim().slice(0, 140)}`);
        if (typeof def.inScope === 'string' && def.inScope.trim()) parts.push(`本期范围：${def.inScope.replace(/\s+/g, ' ').trim().slice(0, 180)}`);
        if (typeof def.outOfScope === 'string' && def.outOfScope.trim()) parts.push(`暂不做：${def.outOfScope.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
        targetReqDefSummary = parts.join('；');
      } catch {
        // ignore malformed jtbd_json
      }
    }
    const baseContextLines: string[] = [
      `【当前项目】${project.name}${project.company ? `（${project.company}）` : ''}`,
      project.summary ? `【项目简介】${project.summary.slice(0, 220)}` : '',
      selectedEndpoints.length > 0
        ? `【本次涉及终端（重点）】${selectedEndpoints.map(formatEndpointProfileBrief).join('；')}`
        : '',
      endpoints.length > 0
        ? `【项目全部业务端】${endpoints.map(formatEndpointProfileBrief).join('；').slice(0, 620)}`
        : '',
      `【本次协作类型】${sceneLabelMap[scene] || scene}`,
      '【本次目标端】' + (selectedEndpoints.map(e => e.name).join('、') || '未指定'),
      body.newReqTitle ? `【拟定需求名称】${body.newReqTitle}` : '',
      targetReq
        ? `【目标需求】${targetReq.code} ${targetReq.title}${targetReq.summary ? `（${targetReq.summary.slice(0, 120)}）` : ''}`
        : '',
      targetReqDefSummary ? `【目标需求结构化定义】${targetReqDefSummary}` : '',
      body.tidyScopes && body.tidyScopes.length > 0 ? `【勾选整理项】${body.tidyScopes.join('、')}` : '',
      recentReqs.length > 0
        ? `【项目已有需求参考】${recentReqs.map(r => `${r.code} ${r.title}`).join('；')}`
        : '',
      samplePages.length > 0
        ? `【现有相关页面】${samplePages.map(p => `${p.code} ${p.title}${p.menu_path ? `(${p.menu_path})` : ''}`).join('；')}`
        : '',
    ].filter(Boolean);

    // Keep total base project context compact (<= 2,200 chars) while injecting specs & rules
    const MAX_BASE_CONTEXT_CHARS = 2200;
    const contextLines: string[] = [...baseContextLines];
    let currentBaseLen = contextLines.join('\n').length;

    const appendCompactContextLine = (prefix: string, items: string[], maxLineChars: number) => {
      if (items.length === 0) return;
      const remaining = MAX_BASE_CONTEXT_CHARS - currentBaseLen - 1;
      const budget = Math.min(remaining, maxLineChars);
      if (budget <= prefix.length + 12) return;
      const picked: string[] = [];
      let len = prefix.length;
      for (const item of items) {
        const sep = picked.length > 0 ? '；' : '';
        if (len + sep.length + item.length > budget) {
          if (picked.length === 0) {
            picked.push(item.slice(0, Math.max(10, budget - prefix.length - 1)) + '…');
          }
          break;
        }
        picked.push(item);
        len += sep.length + item.length;
      }
      if (picked.length > 0) {
        const line = `${prefix}${picked.join('；')}`;
        contextLines.push(line);
        currentBaseLen += line.length + 1;
      }
    };

    appendCompactContextLine('【项目规范与定位】', specItems, 520);
    appendCompactContextLine('【业务规则与约束】', ruleItems, 520);

    for (const att of attachments) {
      if (att.extracted_text) {
        contextLines.push(`【附件文档：${att.file_name}】\n${att.extracted_text.slice(0, 3500)}`);
      } else if (att.is_image) {
        contextLines.push(`【参考图片】${att.file_name}`);
      }
    }

    const defaultSystemPrompt =
      '你是一位资深产品总监（CPO），擅长把产品经理口语化的几句想法，结合当前项目的真实业务背景、多端画像（含已有功能与导航结构）、需求定义与已有页面，改写为一份精炼、结构清晰、可直接交给 AI 协作 Agent 执行的高质量协作目标说明。\n' +
      '输出要求：\n' +
      '1. 直接输出完善后的协作目标正文（简洁 Markdown 分点，不要寒暄废话，不要输出 <think> 思考过程，严禁「赋能/抓手/闭环/一站式/降本增效」等空洞套话，不要编造团队排期/法务/组织分工）；\n' +
      '2. 若是「新建需求」或「需求重构」（280~580 字），按以下 4 段清晰组织：\n' +
      '   - **核心目标与业务场景**\n' +
      '   - **涉及终端与复用/新增页面**（结合端画像与已有页面编号，避免重复造轮子）\n' +
      '   - **关键业务规则与异常边界**\n' +
      '   - **待 Agent 追问确认点**（2~3 条）\n' +
      '3. 若是「极速修补」（150~300 字），直奔具体改动页面/位置、改动逻辑与验收标准；\n' +
      '4. 若是「项目整理」，聚焦整理范围、核查清单（品牌定位/现行功能/页面流转与外部入口/重复状态清理）和产出标准。';

    const systemPrompt = [llm.systemPrompt, defaultSystemPrompt].filter(Boolean).join('\n');
    const userTextPrompt = `${contextLines.join('\n')}\n\n【用户原始想法】\n${rawGoal || '请根据勾选的整理范围生成完整的项目整理协作指令。'}\n\n请帮我把上述原始想法改写完善为可直接用于 AI 协作工单的高质量目标描述。`;

    // Build multimodal content if images are attached (fallback to text-only if provider rejects vision)
    const includedImageIds = new Set<string>();
    const imageParts: Array<{ type: 'image_url'; image_url: { url: string } }> = [];
    for (const att of attachments.filter(a => a.is_image).slice(0, 3)) {
      const bytes = att.size_bytes <= 3 * 1024 * 1024 && readAttachment(att);
      if (bytes && bytes.length <= 3 * 1024 * 1024) {
        const b64 = bytes.toString('base64');
        includedImageIds.add(att.id);
        imageParts.push({
          type: 'image_url',
          image_url: { url: `data:${att.mime_type || 'image/png'};base64,${b64}` },
        });
      }
    }

    let textOnlyFallback = false;
    let finalResult = await callBuiltinLlmText(llm, {
      systemPrompt,
      userContent:
        imageParts.length > 0
          ? [{ type: 'text', text: userTextPrompt }, ...imageParts]
          : userTextPrompt,
      maxTokens: 4096,
      temperature: llm.temperature ?? 0.35,
    });

    if (!finalResult.ok && imageParts.length > 0) {
      textOnlyFallback = true;
      finalResult = await callBuiltinLlmText(llm, {
        systemPrompt,
        userContent: userTextPrompt,
        maxTokens: 4096,
        temperature: llm.temperature ?? 0.35,
      });
    }
    if (!finalResult.ok) {
      return reply.code(finalResult.status).send({ error: finalResult.error });
    }

    const attachmentCoverage = attachments.map(att => ({
      id: att.id,
      fileName: att.file_name,
      textChars: Math.min(3500, (att.extracted_text ?? '').length),
      imageSent: includedImageIds.has(att.id) && !textOnlyFallback,
      ...(att.is_image && (textOnlyFallback || !includedImageIds.has(att.id))
        ? {
            skippedReason: includedImageIds.has(att.id)
              ? '供应商不支持图像'
              : att.size_bytes > 3 * 1024 * 1024
                ? '超过模型图片大小限制'
                : '超过图片数量限制或文件不可用',
          }
        : {}),
    }));
    if (attachmentCoverage.some(att => att.skippedReason && !att.textChars)) {
      return reply.code(422).send({
        error: '部分参考图片未进入模型，请缩小图片或提供文字说明后重试',
        textOnlyFallback,
        attachmentCoverage,
      });
    }
    return {
      ok: true,
      polishedGoal: finalResult.text,
      model: finalResult.model,
      textOnlyFallback,
      attachmentCoverage,
    };
  });

  // POST /api/projects/:id/requirements/:reqId/humanize-prd (Built-in AI De-AI PRD Polisher)
  app.post<{
    Params: { id: string; reqId: string };
    Body: {
      content?: string;
      tone?: 'concise' | 'business';
    };
  }>('/api/projects/:id/requirements/:reqId/humanize-prd', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug, name, company FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as { id: string; slug: string; name: string; company: string } | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const reqRow = app.db
      .prepare('SELECT id, code, title FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
      .get(request.params.reqId, project.id) as { id: string; code: string; title: string } | undefined;
    if (!reqRow) return reply.code(404).send({ error: 'Requirement not found' });

    const body = (request.body ?? {}) as { content?: unknown; tone?: unknown };
    let sourceContent = typeof body.content === 'string' ? body.content.trim() : '';

    if (!sourceContent) {
      const draftRow = app.db
        .prepare(
          `SELECT content FROM working_drafts
           WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'
           LIMIT 1`
        )
        .get(reqRow.id) as { content?: string } | undefined;
      sourceContent = String(draftRow?.content ?? '').trim();
    }

    if (!sourceContent) {
      const milestoneRow = app.db
        .prepare(
          `SELECT content FROM milestones
           WHERE entity_type = 'requirement_prd' AND entity_id = ?
           ORDER BY version DESC
           LIMIT 1`
        )
        .get(reqRow.id) as { content?: string } | undefined;
      sourceContent = String(milestoneRow?.content ?? '').trim();
    }

    if (!sourceContent) {
      return reply.code(400).send({ error: '当前需求暂无可润色的 PRD 正文内容' });
    }

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) {
      return reply.code(400).send(MISSING_LLM_ERROR);
    }

    const tone: 'concise' | 'business' = body.tone === 'business' ? 'business' : 'concise';
    const toneInstruction =
      tone === 'business'
        ? '行文风格：正式、严谨、克制的业务评审文档风格，表述清晰明确，不堆砌形容词和宏观口号。'
        : '行文风格：精炼、干练、直接的研发可执行文档风格，删掉冗余铺垫与空洞形容词，直奔具体角色、动作、条件与结果。';

    const systemPrompt =
      '你是一位资深产品总监（CPO）兼产品文档主编，负责对 PRD Markdown 进行「去 AI 味润色」。\n' +
      '核心任务：清除空泛的 AI 套话与大词，让每一句话都具体、克制、像资深人类产品经理写给研发和测试看的一手需求文档。\n' +
      '必须严格遵守的规则：\n' +
      '1. 去除空洞套话与宏观口号（如「赋能」「抓手」「闭环」「全方位」「一站式」「显著提升」「核心痛点」「生态体系」「降本增效」「深度融合」「无缝衔接」「智能化升级」等），改写为具体的业务动作、触发条件、角色分工或可验证指标；\n' +
      '2. 完整保留原文的所有 Markdown 标题层级（# / ## / ###）、表格结构与列数、Mermaid 代码块（```mermaid ... ``` 原样保留不得破坏语法）、页面编号（如 C-001、M-001、B-001 等）、业务规则、字段校验约束、状态流转与验收标准（AC），不得删减关键细节，也不得凭空编造原文没有的需求或指标；\n' +
      `3. ${toneInstruction}\n` +
      '4. 直接输出润色后的完整 Markdown 正文，不要加任何开场白、解释说明或最外层 ```markdown 代码块包裹。';

    const userPrompt =
      `【所属项目】${project.name}${project.company ? `（${project.company}）` : ''}\n` +
      `【目标需求】${reqRow.code} ${reqRow.title}\n\n` +
      `请对以下 PRD Markdown 正文进行去 AI 味润色，严格保留原有结构、表格、Mermaid 图表、页面编号与全部业务规则：\n\n` +
      sourceContent;

    const result = await callBuiltinLlmText(llm, {
      systemPrompt,
      userContent: userPrompt,
      maxTokens: Math.min(16000, Math.max(8192, sourceContent.length * 2)),
      temperature: llm.temperature ?? 0.3,
      rejectTruncated: true,
    });

    if (!result.ok) {
      return reply.code(result.status).send({ error: result.error });
    }
    if (JSON.stringify(prdStructure(sourceContent)) !== JSON.stringify(prdStructure(result.text))) {
      return reply.code(502).send({ error: '模型未保留全部章节、页面编号或表格结构，请重新润色' });
    }
    return { ok: true, humanizedMarkdown: result.text, model: result.model };
  });

  // POST /api/projects/:id/requirements/polish-definition (Built-in AI Requirement Definition Assistant)
  app.post<{
    Params: { id: string };
    Body: {
      mode?: 'fill_empty' | 'polish_all' | 'from_prd';
      requirementId?: string;
      idea?: string;
      title?: string;
      summary?: string;
      docMode?: 'prd' | 'quick_spec';
      endpointIds?: string[];
      currentDefinition?: {
        background?: string;
        goal?: string;
        targetUsers?: string[];
        metrics?: string[];
        inScope?: string;
        outOfScope?: string;
        acceptance?: string[];
      };
      includeSpecs?: boolean;
      includeRules?: boolean;
      includePages?: boolean;
    };
  }>('/api/projects/:id/requirements/polish-definition', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, slug, name, company, summary FROM projects WHERE id = ? AND deleted_at IS NULL')
      .get(request.params.id) as
      | { id: string; slug: string; name: string; company: string; summary: string }
      | undefined;
    if (!project) return reply.code(404).send({ error: 'Project not found' });

    const body = request.body ?? {};
    const targetReq = typeof body.requirementId === 'string'
      ? (app.db
          .prepare(
            'SELECT id, code, title, summary, doc_mode, jtbd_json FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL'
          )
          .get(body.requirementId, project.id) as
          | { id: string; code: string; title: string; summary: string; doc_mode: string; jtbd_json: string | null }
          | undefined)
      : undefined;

    if (body.requirementId !== undefined && !targetReq) {
      return reply.code(404).send({ error: '需求不存在' });
    }

    const mode: 'fill_empty' | 'polish_all' | 'from_prd' =
      body.mode === 'polish_all' || body.mode === 'from_prd' ? body.mode : 'fill_empty';
    const docMode: 'prd' | 'quick_spec' = (body.docMode ?? targetReq?.doc_mode) === 'quick_spec' ? 'quick_spec' : 'prd';
    const rawIdea = String(body.idea ?? '').trim();
    const rawTitle = String(body.title ?? '').trim();
    const rawSummary = String(body.summary ?? '').trim();
    const curDef = body.currentDefinition ?? {};

    const hasAnyInput = Boolean(
      rawIdea ||
        rawTitle ||
        rawSummary ||
        body.requirementId ||
        String(curDef.background ?? '').trim() ||
        String(curDef.goal ?? '').trim() ||
        String(curDef.inScope ?? '').trim()
    );
    if (!hasAnyInput) {
      return reply.code(400).send({ error: '请先输入需求标题或几句想法，再使用内置 AI 完善需求定义' });
    }

    const llm = loadActiveLlmConfig(app, project.id);
    if (!llm) {
      return reply.code(400).send(MISSING_LLM_ERROR);
    }

    const endpoints = app.db
      .prepare(
        `SELECT id, code, code_prefix, name, kind, description, target_users_json, supported_features, navigation_notes
         FROM endpoints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC, id ASC`
      )
      .all(project.id) as Array<{
      id: string;
      code: string;
      code_prefix: string;
      name: string;
      kind: string;
      description?: string;
      target_users_json?: string;
      supported_features?: string;
      navigation_notes?: string;
    }>;

    // Source order: the saved working draft, else the latest milestone. The response says which,
    // so the UI can label the button with what the model actually read.
    let prdSource = '';
    let prdSourceKind: 'draft' | 'milestone' | null = null;
    if (targetReq) {
      const draftRow = app.db
        .prepare(
          `SELECT content FROM working_drafts
           WHERE entity_type = 'requirement_prd' AND entity_id = ? AND slot = 'current'
           LIMIT 1`
        )
        .get(targetReq.id) as { content?: string } | undefined;
      prdSource = String(draftRow?.content ?? '').trim();
      if (prdSource) prdSourceKind = 'draft';
      if (!prdSource) {
        const milestoneRow = app.db
          .prepare(
            `SELECT content FROM milestones
             WHERE entity_type = 'requirement_prd' AND entity_id = ?
             ORDER BY version DESC
             LIMIT 1`
          )
          .get(targetReq.id) as { content?: string } | undefined;
        prdSource = String(milestoneRow?.content ?? '').trim();
        if (prdSource) prdSourceKind = 'milestone';
      }
    }

    if (mode === 'from_prd' && !prdSource) {
      return reply.code(400).send({
        error: '当前需求暂无可提取的 PRD 正文，请改用「仅补全空白」或「全面梳理润色」',
      });
    }

    const includeSpecs = body.includeSpecs !== false;
    const includeRules = body.includeRules !== false;
    const includePages = body.includePages !== false;

    // Unticking a context box must keep that material away from the model provider.
    const recentReqs = !includePages ? [] : app.db
      .prepare(
        'SELECT code, title FROM requirements WHERE project_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 12'
      )
      .all(project.id) as Array<{ code: string; title: string }>;

    const samplePages = includePages
      ? targetReq
        ? (app.db
            .prepare(
              'SELECT code, title, menu_path FROM pages WHERE project_id = ? AND requirement_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, code ASC LIMIT 24'
            )
            .all(project.id, targetReq.id) as Array<{ code: string; title: string; menu_path: string }>)
        : (app.db
            .prepare(
              'SELECT code, title, menu_path FROM pages WHERE project_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 18'
            )
            .all(project.id) as Array<{ code: string; title: string; menu_path: string }>)
      : [];

    const projectSpecs = includeSpecs
      ? (app.db
          .prepare(
            `SELECT kind, key, label, value_json
             FROM project_standard_overrides
             WHERE project_id = ? AND kind IN (${PUBLIC_SPEC_KIND_SQL})
               AND kind NOT IN ('endpoint_theme', 'status_config', 'dictionary', 'project_dictionary')
             ORDER BY updated_at DESC, id DESC
             LIMIT 8`
          )
          .all(project.id) as Array<{ kind: string; key: string; label: string; value_json: string }>)
      : [];

    const knowledgeRules = includeRules
      ? (app.db
          .prepare(
            `SELECT category, title, content
             FROM knowledge_rules
             WHERE enabled = 1 AND (project_id = ? OR (scope = 'global' AND project_id IS NULL))
             ORDER BY CASE WHEN project_id = ? THEN 0 ELSE 1 END, updated_at DESC
             LIMIT 8`
          )
          .all(project.id, project.id) as Array<{ category: string; title: string; content: string }>)
      : [];

    const selectedEpIds = Array.isArray(body.endpointIds) ? body.endpointIds.filter(Boolean) : [];
    const selectedEndpoints = selectedEpIds
      .map(id => endpoints.find(e => e.id === id))
      .filter((e): e is (typeof endpoints)[number] => Boolean(e));

    const specItems = projectSpecs.map(formatProjectSpecForContext).filter(Boolean);
    const ruleItems = knowledgeRules.map(formatKnowledgeRuleForContext).filter(Boolean);

    const contextLines: string[] = [
      `【当前项目】${project.name}${project.company ? `（${project.company}）` : ''}`,
      project.summary ? `【项目简介】${project.summary.slice(0, 260)}` : '',
      includeSpecs && endpoints.length > 0
        ? `【项目全部业务端】${endpoints.map(formatEndpointProfileBrief).join('；').slice(0, 700)}`
        : '',
      includeSpecs && selectedEndpoints.length > 0
        ? `【本需求已选终端】${selectedEndpoints.map(formatEndpointProfileBrief).join('；').slice(0, 500)}`
        : '',
      `【文档模式】${docMode === 'quick_spec' ? '轻量变更单（quick_spec，要求极度精炼）' : '标准 PRD（prd，要求完整闭环定义）'}`,
      targetReq ? `【编辑目标需求】${targetReq.code} ${targetReq.title}` : '【场景】新建需求定义',
      recentReqs.length > 0
        ? `【同项目已有需求参考】${recentReqs.map(r => `${r.code} ${r.title}`).join('；').slice(0, 420)}`
        : '',
      samplePages.length > 0
        ? `【${targetReq ? '本需求关联原型页面' : '项目已有页面参考'}】${samplePages
            .map(p => `${p.code} ${p.title}${p.menu_path ? `(${p.menu_path})` : ''}`)
            .join('；')
            .slice(0, 520)}`
        : '',
      specItems.length > 0 ? `【项目规范与定位】${specItems.join('；').slice(0, 560)}` : '',
      ruleItems.length > 0 ? `【业务规则与约束】${ruleItems.join('；').slice(0, 560)}` : '',
    ].filter(Boolean);

    let persistedDef: Record<string, unknown> = {};
    if (body.currentDefinition === undefined && targetReq?.jtbd_json) {
      try {
        const parsed = JSON.parse(targetReq.jtbd_json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          persistedDef = parsed as Record<string, unknown>;
        }
      } catch {
        persistedDef = {};
      }
    }
    const effectiveDef = body.currentDefinition !== undefined ? curDef : {
      background: typeof persistedDef.background === 'string' ? persistedDef.background : '',
      goal: typeof persistedDef.goal === 'string' ? persistedDef.goal : '',
      targetUsers: Array.isArray(persistedDef.targetUsers) ? persistedDef.targetUsers.map(String) : [],
      metrics: Array.isArray(persistedDef.metrics) ? persistedDef.metrics.map(String) : [],
      inScope: typeof persistedDef.inScope === 'string' ? persistedDef.inScope : '',
      outOfScope: typeof persistedDef.outOfScope === 'string' ? persistedDef.outOfScope : '',
      acceptance: Array.isArray(persistedDef.acceptance) ? persistedDef.acceptance.map(String) : [],
    };

    const currentFieldsSnapshot = {
      title: body.title !== undefined ? rawTitle : (targetReq?.title || ''),
      summary: body.summary !== undefined ? rawSummary : (targetReq?.summary || ''),
      background: String(effectiveDef.background ?? '').trim(),
      goal: String(effectiveDef.goal ?? '').trim(),
      targetUsers: Array.isArray(effectiveDef.targetUsers) ? effectiveDef.targetUsers.map(String).filter(Boolean) : [],
      metrics: Array.isArray(effectiveDef.metrics) ? effectiveDef.metrics.map(String).filter(Boolean) : [],
      inScope: String(effectiveDef.inScope ?? '').trim(),
      outOfScope: String(effectiveDef.outOfScope ?? '').trim(),
      acceptance: Array.isArray(effectiveDef.acceptance) ? effectiveDef.acceptance.map(String).filter(Boolean) : [],
    };

    const FIELD_LABELS: Array<{ key: keyof typeof currentFieldsSnapshot; label: string; isEmpty: boolean }> = [
      { key: 'summary', label: 'summary（一句话简介）', isEmpty: !currentFieldsSnapshot.summary },
      { key: 'background', label: 'background（业务背景）', isEmpty: !currentFieldsSnapshot.background },
      { key: 'goal', label: 'goal（核心目标）', isEmpty: !currentFieldsSnapshot.goal },
      { key: 'targetUsers', label: 'targetUsers（目标用户/角色）', isEmpty: currentFieldsSnapshot.targetUsers.length === 0 },
      { key: 'metrics', label: 'metrics（核心衡量指标）', isEmpty: currentFieldsSnapshot.metrics.length === 0 },
      { key: 'inScope', label: 'inScope（本期要做）', isEmpty: !currentFieldsSnapshot.inScope },
      { key: 'outOfScope', label: 'outOfScope（暂不做 Non-Goals）', isEmpty: !currentFieldsSnapshot.outOfScope },
      { key: 'acceptance', label: 'acceptance（核心验收标准）', isEmpty: currentFieldsSnapshot.acceptance.length === 0 },
    ];
    const missingFieldLabels = FIELD_LABELS.filter(f => f.isEmpty).map(f => f.label);
    const lockedFieldLabels = FIELD_LABELS.filter(f => !f.isEmpty).map(f => f.label);

    const modeInstructionMap: Record<'fill_empty' | 'polish_all' | 'from_prd', string> = {
      fill_empty:
        '当前模式为「fill_empty（仅补全空白项）」：你必须且仅需补全【本次待补填的空白字段清单】中的所有字段，保证每一项空白字段都有高质量、符合规范的输出；【已填写锁定字段】仅作为上下文参考，原样保留或留空即可，绝不改写。',
      polish_all:
        '当前模式为「polish_all（全面梳理润色）」：保留用户核心业务意图，对全部 8 个结构化字段进行去 AI 味润色、补齐盲区与可测试验收标准；若原标题为空或过于口语化，可在 suggestedTitle 给出更规范的标题，否则 suggestedTitle 留空字符串。',
      from_prd:
        '当前模式为「from_prd（从当前 PRD 正文反推定义）」：严格依据提供的 PRD 正文、摘要与关联页面编号忠实提炼全部 8 个结构化字段，确保需求概览与 PRD 保持严格一致，不得凭空编造 PRD 外的新功能。',
    };

    const isQuick = docMode === 'quick_spec';
    const systemPrompt =
      '你是一位资深产品总监（CPO），负责结合当前项目的真实业务背景、多端业务画像、项目规范、业务规则及关联页面/PRD，将产品经理的零散想法或既有文档沉淀为结构清晰、可直接对齐研发/测试/AI Agent 的「结构化需求定义」。\n\n' +
      '必须严格遵守以下规则：\n' +
      '1. 【去 AI 味铁律】严禁空洞套话与宏观口号（如「赋能」「抓手」「闭环」「全方位」「一站式」「生态体系」「降本增效」「智能化升级」「显著提升」「深度融合」等），每句话必须落到具体角色、触发条件、业务动作、页面编号或可验证结果。\n' +
      '2. 【不编造硬数据】不要凭空杜撰项目里不存在的费率、排期、组织分工或硬性 SLA；若衡量指标缺少基线数值，在指标末尾标注「（待定基线）」并在 missingQuestions 中提醒人工确认。\n' +
      `3. 【模式守卫】${modeInstructionMap[mode]}\n` +
      '4. 【逐字段格式与内容硬约束（必须逐条严格遵守）】\n' +
      '   - `suggestedTitle`（string）：仅当原标题为空或过于口语化时给出规范标题（≤28字），否则留空字符串 ""。\n' +
      '   - `summary`（string）：1 句话简介（40~80 字），直接陈述「谁在什么场景做什么、达成什么结果」，禁止以「本需求旨在/为了…」开头，禁止换行与 Markdown 符号。\n' +
      `   - \`background\`（string）：${isQuick ? '1~2 句精炼说明改动诱因与现状痛点' : '2~3 句说明当前痛点、触发场景与现状瓶颈'}；纯文本，不要带 Markdown 标题或 **加粗**。\n` +
      `   - \`goal\`（string）：${isQuick ? '1~2 句明确本次改动要达成的直接结果' : '1~3 句明确本期要落地的业务流程与核心成果'}；纯文本，不要带 Markdown 符号。\n` +
      '   - `targetUsers`（string[]）：2~5 个精炼角色短名（每个 2~12 字），**严禁在角色名里加括号长解释、序号、逗号或顿号**。正例：["平台财务运营", "服务商管理员"]；反例：["1. 平台财务运营（负责每月1日生成对账单）"]。\n' +
      `   - \`metrics\`（string[]）：${isQuick ? '1~2 条' : '2~4 条'}可衡量短指标，格式为「指标名 + 目标值/方向」（每条 ≤24 字）。**单条字符串内部严禁出现逗号（, / ，）、顿号（、）、分号（; / ；）、斜杠（/）、换行、序号或大段解释**，因为前端会以逗号拼接展示并按逗号拆分存储！正例：["月度对账耗时 ≤ 1 天", "服务商线上确认率 ≥ 95%（待定基线）"]；反例：["对账耗时 ≤ 1 天，线上确认率 ≥ 95%", "1. 提升对账效率；降低人工出错率"]。\n` +
      `   - \`inScope\`（string）：使用「1. 」「2. 」数字编号的逐行纯文本清单（${isQuick ? '2~4 条' : '3~6 条'}，每条占一行用 \\n 分隔），具体列出本期包含的功能模块与已知页面编号，禁止使用 **加粗** 或 ### 标题。\n` +
      '   - `outOfScope`（string）：使用「1. 」「2. 」数字编号的逐行纯文本清单（2~3 条，每条占一行用 \\n 分隔），写清本期明确不做的相邻能力以防范围蔓延，禁止使用 **加粗** 或 ### 标题。\n' +
      `   - \`acceptance\`（string[]）：${isQuick ? '2~4 条' : '3~6 条'}可测试验收标准，格式为「角色/前置条件 + 具体操作 + 可验证系统结果」。**数组中每一项必须是纯文本单句，严禁自带 1. / - / AC1: 等序号前缀**。\n` +
      '   - `missingQuestions`（string[]）：0~2 条真正阻塞研发/设计的业务决策待确认点（如账期口径、权限归属、异常处理），信息充足时返回空数组 []。\n' +
      '5. 【严格 JSON 输出】只输出合法 JSON 对象，不要加任何开场白、解释说明、<think> 思考过程或 ```json 代码块包裹。JSON 字段键名必须严格为：suggestedTitle, summary, background, goal, targetUsers, metrics, inScope, outOfScope, acceptance, missingQuestions。';

    const prdBudget = mode === 'from_prd' ? 8000 : 3000;
    const prdExcerpt = prdSource ? extractPrioritizedPrdContext(prdSource, prdBudget) : '';
    const taskLines: string[] = [];
    if (mode === 'fill_empty') {
      taskLines.push(
        missingFieldLabels.length > 0
          ? `【本次待补填的空白字段清单（必须全部生成）】\n- ${missingFieldLabels.join('\n- ')}`
          : '【本次待补填的空白字段清单】无（所有字段均已填写）'
      );
      if (lockedFieldLabels.length > 0) {
        taskLines.push(`【已填写锁定字段（禁止改写）】${lockedFieldLabels.join('、')}`);
      }
    }

    const userPromptParts: string[] = [
      contextLines.join('\n'),
      taskLines.length > 0 ? `\n${taskLines.join('\n')}` : '',
      rawIdea ? `\n【产品经理补充想法 / 改动意图】\n${rawIdea.slice(0, 2000)}` : '',
      `\n【当前表单已填内容（currentFields）】\n${JSON.stringify(currentFieldsSnapshot, null, 2)}`,
      prdExcerpt ? `\n【当前需求 PRD 正文参考】\n${prdExcerpt}` : '',
      '\n请严格按照逐字段格式规范输出合法 JSON 对象。',
    ].filter(Boolean);

    const llmRes = await callBuiltinLlmJson(llm, {
      systemPrompt,
      userPrompt: userPromptParts.join('\n'),
      maxTokens: 8192,
      temperature: llm.temperature ?? 0.3,
    });
    if (!llmRes.ok) {
      if (llmRes.parseCategory) {
        app.log.warn(
          {
            requestId: request.id,
            model: llmRes.model ?? llm.model,
            mode,
            finishReason: llmRes.finishReason,
            outputLength: llmRes.outputLength ?? 0,
            parseCategory: llmRes.parseCategory,
          },
          'polish-definition: failed to extract valid JSON object from built-in AI response'
        );
      }
      return reply.code(llmRes.status).send({ error: llmRes.error });
    }
    const parsedDef = llmRes.parsed;

    const rawDefinition = {
      suggestedTitle: normalizePlainParagraph(parsedDef.suggestedTitle).replace(/\s+/g, ' ').slice(0, 60),
      summary: normalizePlainParagraph(parsedDef.summary).replace(/\s+/g, ' '),
      background: normalizePlainParagraph(parsedDef.background),
      goal: normalizePlainParagraph(parsedDef.goal),
      targetUsers: normalizeTargetUsersList(parsedDef.targetUsers, 8),
      metrics: normalizeMetricsList(parsedDef.metrics, 6),
      inScope: normalizeNumberedLines(parsedDef.inScope, 8),
      outOfScope: normalizeNumberedLines(parsedDef.outOfScope, 6),
      acceptance: normalizeAcceptanceList(parsedDef.acceptance, 10),
    };

    // Server-side guard for fill_empty: preserve existing non-empty fields verbatim.
    const newlyFilledEntries = Object.entries(rawDefinition).filter(([k, v]) => {
      const hasVal = Array.isArray(v) ? v.length > 0 : Boolean(v);
      if (!hasVal) return false;
      if (mode !== 'fill_empty') return true;
      if (k === 'suggestedTitle') return !currentFieldsSnapshot.title;
      const curVal = currentFieldsSnapshot[k as keyof typeof currentFieldsSnapshot];
      return Array.isArray(curVal) ? curVal.length === 0 : !curVal;
    });
    const filledFields = newlyFilledEntries.map(([k]) => k);

    const definition =
      mode === 'fill_empty'
        ? {
            suggestedTitle: currentFieldsSnapshot.title ? '' : rawDefinition.suggestedTitle,
            summary: currentFieldsSnapshot.summary || rawDefinition.summary,
            background: currentFieldsSnapshot.background || rawDefinition.background,
            goal: currentFieldsSnapshot.goal || rawDefinition.goal,
            targetUsers: currentFieldsSnapshot.targetUsers.length > 0 ? currentFieldsSnapshot.targetUsers : rawDefinition.targetUsers,
            metrics: currentFieldsSnapshot.metrics.length > 0 ? currentFieldsSnapshot.metrics : rawDefinition.metrics,
            inScope: currentFieldsSnapshot.inScope || rawDefinition.inScope,
            outOfScope: currentFieldsSnapshot.outOfScope || rawDefinition.outOfScope,
            acceptance: currentFieldsSnapshot.acceptance.length > 0 ? currentFieldsSnapshot.acceptance : rawDefinition.acceptance,
          }
        : rawDefinition;

    const hasRawContent = Object.values(rawDefinition).some(v => (Array.isArray(v) ? v.length > 0 : Boolean(v)));
    // An empty object would otherwise read as "everything is already filled in".
    if (!hasRawContent) {
      return reply.code(502).send({ error: '内置 AI 这次没有给出可用内容，请补充几句想法后重试' });
    }
    return {
      ok: true,
      model: llmRes.model,
      mode,
      hasPrdContext: Boolean(prdSource),
      prdSource: prdSourceKind,
      filledFields,
      definition,
      missingQuestions: normalizeAcceptanceList(parsedDef.missingQuestions, 3),
    };
  });
}
