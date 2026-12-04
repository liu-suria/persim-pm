import { safeParseJson } from '../../utils/json.js';
import { resolveActiveProject } from '../../utils/primitives.js';
import { loadSingleEndpointStyleKit, persistEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { workbenchActor } from '../../utils/actor.js';
import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import type { EndpointDeleteResponse, EndpointUpdateResponse, UiLibraryArchiveSummary } from '@persim/shared';
import { archiveEndpointLibrary, LibraryArchiveTooLargeError } from '../ui-library/library-archive.js';
import { runTransaction } from '../../db/connection.js';
import type { FastifyInstance } from 'fastify';
import type { EndpointDeviceFrame } from '@persim/shared';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';
import type { EndpointKind } from '@persim/shared';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { isEndpointKind, isProductEditor, unknownEndpointKindError } from '@persim/shared';

export async function registerEndpointConfigRoutes(app: FastifyInstance): Promise<void> {
  // ── 2. Endpoints Update / Delete ────────────────────────────────────────────

  app.patch<{
    Params: { id: string; epId: string };
    Body: {
      name?: string;
      code?: string;
      kind?: EndpointKind;
      viewportWidth?: number;
      viewportHeight?: number;
      deviceFrame?: EndpointDeviceFrame;
      brandColor?: string;
      logoUrl?: string | null;
      techStack?: string;
      codePrefix?: string;
      templateId?: string | null;
      description?: string;
      targetUsers?: string[];
      supportedFeatures?: string;
      navigationNotes?: string;
      presetMenuPaths?: string[];
      status?: 'active' | 'archived';
    };
  }>('/api/projects/:id/endpoints/:epId', async (request, reply) => {
    const project = resolveActiveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const existing = app.db
      .prepare('SELECT * FROM endpoints WHERE id = ? AND project_id = ?')
      .get(request.params.epId, project.id) as unknown as EndpointRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: '产品端不存在' });
    }

    const body = request.body ?? {};
    const updates: string[] = [];
    const params: Array<string | number | null> = [];

    if (typeof body.name === 'string' && body.name.trim()) {
      updates.push('name = ?');
      params.push(body.name.trim());
    }
    if (typeof body.code === 'string' && body.code.trim()) {
      const nextCode = body.code.trim();
      if (nextCode !== existing.code) {
        const conflict = app.db
          .prepare('SELECT id FROM endpoints WHERE project_id = ? AND code = ? AND id != ?')
          .get(project.id, nextCode, existing.id) as { id: string } | undefined;
        if (conflict) {
          return reply.code(409).send({ error: '该项目中已有相同编码的产品端' });
        }
        updates.push('code = ?');
        params.push(nextCode);
      }
    }
    if (body.kind !== undefined && typeof body.kind !== 'string') {
      return reply.code(400).send({ error: unknownEndpointKindError(String(body.kind)) });
    }
    if (typeof body.kind === 'string' && body.kind.trim()) {
      const nextKind = body.kind.trim().toLowerCase();
      // A kind stored before the fixed list may be kept (sent back exactly as stored, odd case or
      // spacing included), but not changed to another unknown one.
      if (body.kind !== existing.kind && nextKind !== existing.kind) {
        if (!isEndpointKind(nextKind)) return reply.code(400).send({ error: unknownEndpointKindError(nextKind) });
        updates.push('kind = ?');
        params.push(nextKind);
      }
    }
    if (typeof body.viewportWidth === 'number' && Number.isFinite(body.viewportWidth)) {
      updates.push('viewport_width = ?');
      params.push(Math.max(0, Math.min(7680, Math.round(body.viewportWidth))));
    }
    if (typeof body.viewportHeight === 'number' && Number.isFinite(body.viewportHeight)) {
      updates.push('viewport_height = ?');
      params.push(Math.max(0, Math.min(4320, Math.round(body.viewportHeight))));
    }
    if (
      body.deviceFrame === 'auto' ||
      body.deviceFrame === 'phone' ||
      body.deviceFrame === 'tablet' ||
      body.deviceFrame === 'none'
    ) {
      updates.push('device_frame = ?');
      params.push(body.deviceFrame);
    }
    let themeColor: string | undefined;
    if (typeof body.brandColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.brandColor)) {
      // The endpoint's brand colour feeds its theme: same editors as the theme itself.
      const role = request.workbenchUser?.role;
      if (role && !isProductEditor(role) && body.brandColor.toLowerCase() !== String(existing.brand_color ?? '').toLowerCase()) {
        return reply.code(403).send({ error: '仅管理员、产品经理或设计师可以修改端的品牌色' });
      }
      if (!role || isProductEditor(role)) themeColor = body.brandColor;
      updates.push('brand_color = ?');
      params.push(body.brandColor);
    }
    if (body.logoUrl !== undefined) {
      updates.push('logo_url = ?');
      params.push(body.logoUrl);
    }
    if (typeof body.techStack === 'string') {
      updates.push('tech_stack = ?');
      params.push(body.techStack.trim());
    }
    if (typeof body.codePrefix === 'string') {
      updates.push('code_prefix = ?');
      params.push(
        body.codePrefix
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
      );
    }
    if (body.templateId !== undefined) {
      updates.push('template_id = ?');
      params.push(
        typeof body.templateId === 'string' && body.templateId.trim()
          ? body.templateId.trim()
          : null
      );
    }
    if (typeof body.description === 'string') {
      updates.push('description = ?');
      params.push(body.description.trim());
    }
    if (Array.isArray(body.targetUsers)) {
      updates.push('target_users_json = ?');
      params.push(
        JSON.stringify(body.targetUsers.map(v => String(v ?? '').trim()).filter(Boolean))
      );
    }
    if (typeof body.supportedFeatures === 'string') {
      updates.push('supported_features = ?');
      params.push(body.supportedFeatures.trim());
    }
    if (typeof body.navigationNotes === 'string') {
      updates.push('navigation_notes = ?');
      params.push(body.navigationNotes.trim());
    }
    if (Array.isArray(body.presetMenuPaths)) {
      const cleanedPaths = Array.from(
        new Set(body.presetMenuPaths.map(v => String(v ?? '').trim()).filter(Boolean))
      ).slice(0, 120);
      updates.push('menu_paths_json = ?');
      params.push(JSON.stringify(cleanedPaths));
    }
    if (body.status === 'active' || body.status === 'archived') {
      updates.push('status = ?');
      params.push(body.status);
    }

    if (updates.length > 0) runTransaction(app.db, () => {
      params.push(existing.id);
      app.db
        .prepare(`UPDATE endpoints SET ${updates.join(', ')} WHERE id = ?`)
        .run(...params);
      // An endpoint without a saved override already derives its palette from brand_color.
      if (themeColor && app.db.prepare("SELECT 1 FROM project_standard_overrides WHERE project_id=? AND kind='endpoint_theme' AND key=?").get(project.id, existing.id)) {
        const saved = loadSingleEndpointStyleKit(app.db, project.id, existing.id);
        if (saved?.styleKit.tokens.primary.toLowerCase() !== themeColor.toLowerCase()) {
          const ep = app.db.prepare('SELECT * FROM endpoints WHERE id=?').get(existing.id) as unknown as EndpointRow;
          persistEndpointStyleKit(app.db, project.id, ep, { tokens: { primary: themeColor } }, workbenchActor(request));
        }
      }
      // endpoints has no updated_at column: bump the project so caches keyed on it refresh.
      app.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), project.id);

      logAudit(app.db, {
        projectId: project.id,
        action: 'endpoint.update',
        entityType: 'endpoint',
        entityId: existing.id
      });
    });

    const row = app.db
      .prepare('SELECT * FROM endpoints WHERE id = ?')
      .get(existing.id) as unknown as EndpointRow;
    return { endpoint: mapEndpointRow(row) } satisfies EndpointUpdateResponse;
  });

  app.delete<{ Params: { id: string; epId: string }; Querystring: { withUiLibrary?: string } }>(
    '/api/projects/:id/endpoints/:epId',
    async (request, reply) => {
      const project = resolveActiveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }
      const existing = app.db
        .prepare('SELECT id, code FROM endpoints WHERE id = ? AND project_id = ?')
        .get(request.params.epId, project.id) as { id: string; code: string } | undefined;
      if (!existing) {
        return reply.code(404).send({ error: '产品端不存在' });
      }

      // v2.15: an endpoint's UI library (draft, every published version, gap records) goes with it.
      // ADR-025: whether it has one, the confirmation and the archive are decided inside the write
      // transaction, so nothing committed before the delete can escape the archive. Clients that
      // archive say withUiLibrary=archive (a server without archives refuses it); '1' is the older
      // confirmation, which this server archives too.
      const confirmed = request.query?.withUiLibrary === 'archive' || request.query?.withUiLibrary === '1';
      const role = request.workbenchRole;
      type Outcome =
        | { kind: 'conflict'; body: Record<string, unknown> }
        | { kind: 'forbidden' }
        | { kind: 'deleted'; archive: UiLibraryArchiveSummary | null };
      let outcome: Outcome;
      try {
        outcome = runTransaction(app.db, (): Outcome => {
          const libRow = app.db
            .prepare('SELECT published_version, (SELECT COUNT(*) FROM ui_library_items i WHERE i.library_id = l.id) AS items FROM ui_libraries l WHERE endpoint_id = ?')
            .get(existing.id) as { published_version: number; items: number } | undefined;
          const gapCount = (app.db.prepare('SELECT COUNT(*) AS n FROM ui_library_gaps WHERE endpoint_id = ?').get(existing.id) as { n: number }).n;
          const lib = libRow || gapCount ? { published_version: libRow?.published_version ?? 0, items: libRow?.items ?? 0, gaps: gapCount } : undefined;
          if (lib && !confirmed) {
            const what = libRow
              ? `界面库（${lib.published_version ? `已发布到 v${lib.published_version}` : '未发布'}，${lib.items} 个条目${gapCount ? `，${gapCount} 条待补控件` : ''}）`
              : `${gapCount} 条待补控件记录`;
            return { kind: 'conflict', body: {
              error: `该端有${what}，删除端会一并删除${libRow ? '界面库和全部历史版本' : '这些记录'}`,
              code: 'HAS_UI_LIBRARY',
              uiLibrary: { hasLibrary: Boolean(libRow), publishedVersion: lib.published_version, items: lib.items, gaps: gapCount }
            } };
          }
          if (lib && role && !isProductEditor(role)) return { kind: 'forbidden' };
          const affected = app.db.prepare(`SELECT id, endpoint_id, endpoint_ids_json FROM requirements
            WHERE project_id=? AND (endpoint_id=? OR EXISTS (
              SELECT 1 FROM json_each(CASE WHEN json_valid(endpoint_ids_json) THEN endpoint_ids_json ELSE '[]' END) WHERE value=?))`)
            .all(project.id, existing.id, existing.id);
          const update = app.db.prepare('UPDATE requirements SET endpoint_id=?, endpoint_ids_json=?, updated_at=? WHERE id=?');
          const valid = app.db.prepare('SELECT 1 FROM endpoints WHERE project_id=? AND id=?');
          for (const row of affected) {
            const stored = safeParseJson(String(row.endpoint_ids_json));
            const ids = [...new Set([row.endpoint_id, ...(Array.isArray(stored) ? stored : [])])]
              .filter((id): id is string => typeof id === 'string' && id !== existing.id && Boolean(valid.get(project.id, id)));
            update.run(ids[0] ?? null, JSON.stringify(ids), nowIso(), row.id);
          }
          const archive = archiveEndpointLibrary(app.db, project.id, existing.id, workbenchActor(request));
          app.db.prepare('DELETE FROM endpoints WHERE id = ?').run(existing.id);
          logAudit(app.db, {
            projectId: project.id,
            action: 'endpoint.delete',
            entityType: 'endpoint',
            entityId: existing.id,
            payload: {
              code: existing.code,
              uiLibraryDeleted: lib ? { publishedVersion: lib.published_version, items: lib.items } : null,
              uiLibraryArchiveId: archive?.id ?? null
            }
          });
          return { kind: 'deleted', archive };
        });
      } catch (err) {
        if (err instanceof LibraryArchiveTooLargeError) return reply.code(413).send({ error: err.message, code: 'UI_LIBRARY_ARCHIVE_TOO_LARGE' });
        throw err;
      }
      if (outcome.kind === 'conflict') return reply.code(409).send(outcome.body);
      if (outcome.kind === 'forbidden') return reply.code(403).send({ error: '删除带界面库的端需要管理员、产品或设计权限' });
      return { ok: true, uiLibraryArchive: outcome.archive } satisfies EndpointDeleteResponse;
    }
  );
}
