import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { createId, nowIso } from '../../utils/ids.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { runTransaction } from '../../db/connection.js';
import { activeReviewSnapshot } from '../review/snapshot-content.js';

export type ManualAudience = 'end_user' | 'ops' | 'internal';
export type ManualVisibilityScope = 'project_all' | 'version_scoped' | 'internal_only';
export type ManualStatus = 'draft' | 'published';

const VALID_AUDIENCES = new Set<ManualAudience>(['end_user', 'ops', 'internal']);
const VALID_SCOPES = new Set<ManualVisibilityScope>(['project_all', 'version_scoped', 'internal_only']);
const VALID_STATUSES = new Set<ManualStatus>(['draft', 'published']);
const MAX_SCREENSHOT_CHARS = 1024 * 1024; // ~750KB binary base64 cap per chunk
const SCREENSHOT_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

function isValidImageDataUrl(raw: string): boolean {
  if (raw.length > MAX_SCREENSHOT_CHARS) return false;
  const m = SCREENSHOT_DATA_URL_RE.exec(raw);
  if (!m) return false;
  const fmt = m[1];
  const b64 = m[2] ?? '';
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 12) return false;
    if (fmt === 'png') {
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    }
    if (fmt === 'jpeg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (fmt === 'webp') {
      return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    return false;
  } catch {
    return false;
  }
}

export interface ManualAnnotationBox {
  step: number;
  label: string;
  selector?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface ManualChunkDto {
  id: string;
  sortOrder: number;
  requirementId: string | null;
  pageId: string | null;
  heading: string;
  bodyMd: string;
  annotations: ManualAnnotationBox[];
  screenshotDataUrl: string | null;
  updatedAt: string;
}

interface ManualRow {
  id: string;
  project_id: string;
  version_id: string;
  snapshot_id: string | null;
  title: string;
  audience: ManualAudience;
  visibility_scope: ManualVisibilityScope;
  show_on_review_site: number;
  markdown_body: string;
  highlights_json: string;
  status: ManualStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface ChunkRow {
  id: string;
  manual_id: string;
  sort_order: number;
  requirement_id: string | null;
  page_id: string | null;
  heading: string;
  body_md: string;
  annotations_json: string;
  screenshot_data_url: string | null;
  updated_at: string;
}

function safeParseArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapManualRow(row: ManualRow, chunks?: ChunkRow[]) {
  return {
    id: row.id,
    projectId: row.project_id,
    versionId: row.version_id,
    snapshotId: row.snapshot_id,
    title: row.title,
    audience: row.audience,
    visibilityScope: row.visibility_scope,
    showOnReviewSite: Boolean(row.show_on_review_site),
    markdownBody: row.markdown_body,
    highlights: safeParseArray<string>(row.highlights_json),
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(chunks
      ? {
          chunks: chunks.map((c) => ({
            id: c.id,
            sortOrder: c.sort_order,
            requirementId: c.requirement_id,
            pageId: c.page_id,
            heading: c.heading,
            bodyMd: c.body_md,
            annotations: safeParseArray<ManualAnnotationBox>(c.annotations_json),
            screenshotDataUrl: c.screenshot_data_url,
            updatedAt: c.updated_at,
          })),
        }
      : {}),
  };
}

function audienceLabel(audience: ManualAudience): string {
  if (audience === 'ops') return '运营与客服操作手册';
  if (audience === 'internal') return '内部团队交付说明';
  return '用户操作指南';
}

function buildDeterministicManualChunks(
  db: DatabaseSync,
  projectId: string,
  versionId: string,
  audience: ManualAudience
): Array<{
  requirementId: string;
  pageId: string | null;
  heading: string;
  bodyMd: string;
  annotations: ManualAnnotationBox[];
}> {
  // Strictly gather ONLY requirements bound to this version (never leak unrelated project drafts).
  const reqs = db
    .prepare(
      `SELECT r.id, r.code, r.title, COALESCE(r.summary, '') AS summary
       FROM requirements r
       JOIN project_version_requirements vr ON vr.requirement_id = r.id
       WHERE r.project_id = ? AND vr.version_id = ? AND r.deleted_at IS NULL
       ORDER BY r.code ASC`
    )
    .all(projectId, versionId) as Array<{ id: string; code: string; title: string; summary: string }>;

  const chunks: Array<{
    requirementId: string;
    pageId: string | null;
    heading: string;
    bodyMd: string;
    annotations: ManualAnnotationBox[];
  }> = [];

  for (const req of reqs) {
    const pages = db
      .prepare(
        `SELECT id, code, title
         FROM pages
         WHERE project_id = ? AND requirement_id = ? AND deleted_at IS NULL
         ORDER BY code ASC`
      )
      .all(projectId, req.id) as Array<{ id: string; code: string; title: string }>;

    const intro = req.summary.trim()
      ? req.summary.trim()
      : `本节介绍「${req.title}」在当前版本中的核心操作步骤与注意事项。`;
    const roleHint =
      audience === 'ops'
        ? '适用角色：运营/客服人员。请重点核对状态变更与异常处理路径。'
        : audience === 'internal'
          ? '适用角色：产品/研发/测试。包含关联页面编号与验证入口。'
          : '适用角色：终端用户。按以下步骤即可完成操作。';

    if (pages.length === 0) {
      chunks.push({
        requirementId: req.id,
        pageId: null,
        heading: `${req.code} · ${req.title}`,
        bodyMd: `${intro}\n\n> ${roleHint}\n\n1. 进入对应功能模块。\n2. 按页面提示完成信息填写并提交确认。`,
        annotations: [{ step: 1, label: '核心操作区', selector: 'main' }],
      });
      continue;
    }

    for (const pg of pages) {
      chunks.push({
        requirementId: req.id,
        pageId: pg.id,
        heading: `${req.code} · ${pg.title}（${pg.code}）`,
        bodyMd: `${intro}\n\n> ${roleHint}\n\n1. 打开「${pg.title}」页面（\`${pg.code}\`）。\n2. 在主操作区核对关键字段并执行对应操作。\n3. 确认页面反馈提示后进入下一步。`,
        annotations: [
          { step: 1, label: `${pg.title} 主操作区`, selector: 'main' },
          { step: 2, label: '提交 / 确认按钮', selector: 'button' },
        ],
      });
    }
  }

  return chunks;
}

export async function registerManualRoutes(app: FastifyInstance): Promise<void> {
  const resolveProject = (idOrSlug: string) =>
    app.db.prepare('SELECT id, name FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL').get(idOrSlug, idOrSlug) as
      | { id: string; name: string }
      | undefined;

  app.get<{ Params: { id: string }; Querystring: { versionId?: string } }>(
    '/api/projects/:id/manuals',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const versionId = (request.query.versionId ?? '').trim();
      const rows = (
        versionId
          ? app.db
              .prepare(
                `SELECT id, project_id, version_id, snapshot_id, title, audience, visibility_scope,
                        show_on_review_site, '' AS markdown_body, highlights_json, status, created_by, created_at, updated_at
                 FROM version_manuals WHERE project_id = ? AND version_id = ? ORDER BY updated_at DESC`
              )
              .all(project.id, versionId)
          : app.db
              .prepare(
                `SELECT id, project_id, version_id, snapshot_id, title, audience, visibility_scope,
                        show_on_review_site, '' AS markdown_body, highlights_json, status, created_by, created_at, updated_at
                 FROM version_manuals WHERE project_id = ? ORDER BY updated_at DESC`
              )
              .all(project.id)
      ) as unknown as ManualRow[];
      return { manuals: rows.map((r) => mapManualRow(r)) };
    }
  );

  app.get<{ Params: { id: string; manualId: string } }>(
    '/api/projects/:id/manuals/:manualId',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const row = app.db
        .prepare('SELECT * FROM version_manuals WHERE id = ? AND project_id = ?')
        .get(request.params.manualId, project.id) as unknown as ManualRow | undefined;
      if (!row) return reply.code(404).send({ error: '手册不存在' });
      const chunks = app.db
        .prepare('SELECT * FROM version_manual_chunks WHERE manual_id = ? ORDER BY sort_order ASC, rowid ASC')
        .all(row.id) as unknown as ChunkRow[];
      return mapManualRow(row, chunks);
    }
  );

  app.post<{
    Params: { id: string; versionId: string };
    Body: { audience?: ManualAudience; title?: string; visibilityScope?: ManualVisibilityScope };
  }>('/api/projects/:id/versions/:versionId/manuals/generate', async (request, reply) => {
    const project = resolveProject(request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const ver = app.db
      .prepare('SELECT id, code, title FROM project_versions WHERE id = ? AND project_id = ?')
      .get(request.params.versionId, project.id) as { id: string; code: string; title: string } | undefined;
    if (!ver) return reply.code(404).send({ error: '版本不存在' });

    const audience: ManualAudience =
      request.body?.audience && VALID_AUDIENCES.has(request.body.audience) ? request.body.audience : 'end_user';
    const visibilityScope: ManualVisibilityScope =
      request.body?.visibilityScope && VALID_SCOPES.has(request.body.visibilityScope)
        ? request.body.visibilityScope
        : 'version_scoped';
    const activeSnap = activeReviewSnapshot(app.db, project.id);
    const title =
      String(request.body?.title ?? '').trim().slice(0, 160) ||
      `${project.name} ${ver.code} ${audienceLabel(audience)}`;

    const draftChunks = buildDeterministicManualChunks(app.db, project.id, ver.id, audience);
    if (draftChunks.length === 0) {
      return reply.code(400).send({ error: '该版本尚未关联任何需求，请先在「版本与规划」中绑定需求后再生成手册' });
    }
    const highlights = draftChunks.slice(0, 5).map((c) => c.heading);
    const markdownBody = [
      `# ${title}`,
      '',
      `> 关联版本：${ver.code} · ${ver.title}${activeSnap ? `（绑定正式快照 ${activeSnap.versionLabel}）` : ''}`,
      '',
      ...draftChunks.flatMap((c, idx) => [`## ${idx + 1}. ${c.heading}`, '', c.bodyMd, '']),
    ].join('\n');

    const manualId = createId('man');
    const now = nowIso();
    const actor = workbenchActor(request);

    runTransaction(app.db, () => {
      app.db
        .prepare(
          `INSERT INTO version_manuals (
             id, project_id, version_id, snapshot_id, title, audience, visibility_scope,
             show_on_review_site, markdown_body, highlights_json, status, created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'draft', ?, ?, ?)`
        )
        .run(
          manualId,
          project.id,
          ver.id,
          activeSnap?.id ?? null,
          title,
          audience,
          visibilityScope,
          markdownBody,
          JSON.stringify(highlights),
          actor,
          now,
          now
        );

      const insChunk = app.db.prepare(
        `INSERT INTO version_manual_chunks (
           id, manual_id, sort_order, requirement_id, page_id, heading, body_md, annotations_json, screenshot_data_url, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      );
      draftChunks.forEach((c, idx) => {
        insChunk.run(
          createId('mchk'),
          manualId,
          idx,
          c.requirementId,
          c.pageId,
          c.heading,
          c.bodyMd,
          JSON.stringify(c.annotations),
          now
        );
      });
    });

    logAudit(app.db, {
      projectId: project.id,
      actor,
      action: 'manual.generate',
      entityType: 'version_manual',
      entityId: manualId,
      payload: { versionId: ver.id, audience, chunkCount: draftChunks.length },
    });

    const row = app.db.prepare('SELECT * FROM version_manuals WHERE id = ?').get(manualId) as unknown as ManualRow;
    const chunks = app.db
      .prepare('SELECT * FROM version_manual_chunks WHERE manual_id = ? ORDER BY sort_order ASC')
      .all(manualId) as unknown as ChunkRow[];
    return reply.code(201).send(mapManualRow(row, chunks));
  });

  app.patch<{
    Params: { id: string; manualId: string };
    Body: {
      expectedUpdatedAt?: string;
      title?: string;
      audience?: ManualAudience;
      visibilityScope?: ManualVisibilityScope;
      showOnReviewSite?: boolean;
      status?: ManualStatus;
      markdownBody?: string;
      chunks?: Array<{
        id?: string;
        sortOrder?: number;
        requirementId?: string | null;
        pageId?: string | null;
        heading?: string;
        bodyMd?: string;
        annotations?: ManualAnnotationBox[];
        screenshotDataUrl?: string | null;
      }>;
    };
  }>('/api/projects/:id/manuals/:manualId', { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    const project = resolveProject(request.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    const existing = app.db
      .prepare('SELECT * FROM version_manuals WHERE id = ? AND project_id = ?')
      .get(request.params.manualId, project.id) as unknown as ManualRow | undefined;
    if (!existing) return reply.code(404).send({ error: '手册不存在' });

    const body = request.body ?? {};
    if (body.expectedUpdatedAt && body.expectedUpdatedAt !== existing.updated_at) {
      return reply.code(409).send({ error: '手册已被其他成员更新，请刷新后再保存', currentUpdatedAt: existing.updated_at });
    }
    if (body.audience !== undefined && !VALID_AUDIENCES.has(body.audience)) {
      return reply.code(400).send({ error: '无效的目标受众（audience）' });
    }
    if (body.visibilityScope !== undefined && !VALID_SCOPES.has(body.visibilityScope)) {
      return reply.code(400).send({ error: '无效的可见范围（visibilityScope）' });
    }
    if (body.status !== undefined && !VALID_STATUSES.has(body.status)) {
      return reply.code(400).send({ error: '无效的手册状态（status）' });
    }

    if (Array.isArray(body.chunks)) {
      const seenIds = new Set<string>();
      for (const ch of body.chunks) {
        if (!ch || typeof ch !== 'object') {
          return reply.code(400).send({ error: '无效的章节项' });
        }
        if (ch.id !== undefined && typeof ch.id !== 'string') {
          return reply.code(400).send({ error: '无效的章节 ID' });
        }
        if (ch.id?.trim()) {
          if (seenIds.has(ch.id.trim())) {
            return reply.code(400).send({ error: `章节 ID 重复：${ch.id.trim()}` });
          }
          seenIds.add(ch.id.trim());
        }
        if (ch.requirementId) {
          const validReq = app.db
            .prepare('SELECT id FROM requirements WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
            .get(String(ch.requirementId), project.id);
          if (!validReq) {
            return reply.code(400).send({ error: `章节关联的需求不存在或不属于当前项目：${ch.requirementId}` });
          }
        }
        if (ch.pageId) {
          const validPage = app.db
            .prepare('SELECT id FROM pages WHERE id = ? AND project_id = ? AND deleted_at IS NULL')
            .get(String(ch.pageId), project.id);
          if (!validPage) {
            return reply.code(400).send({ error: `章节关联的页面不存在或不属于当前项目：${ch.pageId}` });
          }
        }
        if (ch.screenshotDataUrl !== undefined && ch.screenshotDataUrl !== null && ch.screenshotDataUrl !== '') {
          if (typeof ch.screenshotDataUrl !== 'string' || !isValidImageDataUrl(ch.screenshotDataUrl)) {
            return reply.code(400).send({ error: '截图必须为不超过 1MB 的有效 PNG/JPEG/WebP Base64 图片' });
          }
        }
      }
    }

    const now = nowIso();
    const nextTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 160) : existing.title;
    const nextAudience = body.audience ?? existing.audience;
    const nextScope = body.visibilityScope ?? existing.visibility_scope;
    const nextShowOnReview = body.showOnReviewSite !== undefined ? (body.showOnReviewSite ? 1 : 0) : existing.show_on_review_site;
    const nextStatus = body.status ?? existing.status;
    const nextMarkdown = typeof body.markdownBody === 'string' ? body.markdownBody : existing.markdown_body;

    runTransaction(app.db, () => {
      app.db
        .prepare(
          `UPDATE version_manuals
           SET title = ?, audience = ?, visibility_scope = ?, show_on_review_site = ?, status = ?, markdown_body = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextTitle, nextAudience, nextScope, nextShowOnReview, nextStatus, nextMarkdown, now, existing.id);

      if (Array.isArray(body.chunks)) {
        app.db.prepare('DELETE FROM version_manual_chunks WHERE manual_id = ?').run(existing.id);
        const ins = app.db.prepare(
          `INSERT INTO version_manual_chunks (
             id, manual_id, sort_order, requirement_id, page_id, heading, body_md, annotations_json, screenshot_data_url, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        body.chunks.forEach((ch, idx) => {
          ins.run(
            ch.id?.trim() || createId('mchk'),
            existing.id,
            typeof ch.sortOrder === 'number' ? ch.sortOrder : idx,
            ch.requirementId ?? null,
            ch.pageId ?? null,
            String(ch.heading ?? '').slice(0, 200),
            String(ch.bodyMd ?? ''),
            JSON.stringify(Array.isArray(ch.annotations) ? ch.annotations.slice(0, 20) : []),
            ch.screenshotDataUrl || null,
            now
          );
        });
      }
    });

    const updated = app.db.prepare('SELECT * FROM version_manuals WHERE id = ?').get(existing.id) as unknown as ManualRow;
    const chunks = app.db
      .prepare('SELECT * FROM version_manual_chunks WHERE manual_id = ? ORDER BY sort_order ASC')
      .all(existing.id) as unknown as ChunkRow[];
    return mapManualRow(updated, chunks);
  });

  app.delete<{ Params: { id: string; manualId: string } }>(
    '/api/projects/:id/manuals/:manualId',
    async (request, reply) => {
      const project = resolveProject(request.params.id);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const res = app.db
        .prepare('DELETE FROM version_manuals WHERE id = ? AND project_id = ?')
        .run(request.params.manualId, project.id);
      if (Number(res.changes) === 0) return reply.code(404).send({ error: '手册不存在' });
      return { ok: true };
    }
  );
}
