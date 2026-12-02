import { loadSingleEndpointStyleKit, persistEndpointStyleKit } from '../templates/endpoint-style-kits.js';
import { workbenchActor } from '../../utils/actor.js';
import { mapEndpointRow, type EndpointRow } from './endpoint-mapper.js';
import type { EndpointUpdateResponse, OkResponse } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { isBuiltinStatusKey } from '@persim/shared';
import { randomBytes } from 'node:crypto';
import { createLoginThrottle, loginThrottleKey, verifyPasswordConstantTime } from '../../utils/login-guard.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { EndpointDeviceFrame, EndpointItem, ProjectDictionaries } from '@persim/shared';
import {
  DEFAULT_PROJECT_DICTIONARIES,
  loadProjectDictionaries,
  saveProjectDictionaries
} from './dictionaries.js';
import {
  hashPassword,
  logAudit,
  signToken,
  verifyPassword,
  verifySignedToken
} from '../../utils/crypto.js';
import { createId, nowIso, sha256, slugify } from '../../utils/ids.js';
import {
  isValidMemberRoleInput,
  normalizeMemberRole,
  normalizeScopeType,
  parseScopeIdsJson,
  type LegacyProjectMemberRole,
  type MemberScopeType,
  type ProjectMemberRole
} from './permissions.js';
import {
  DEFAULT_STATUS_CONFIGS,
  isValidProjectStatus,
  lifecycleForReviewStatus,
  loadProjectStatusConfigs,
  saveProjectStatusConfigs,
  StatusConfigValidationError,
  type StatusItemConfig
} from './status-config.js';
import {
  DevTokenRow,
  DevTokenTrack,
  EndpointKind,
  MEMBER_COOKIE_NAME,
  MEMBER_SESSION_TTL_MS,
  MemberSessionPayload,
  ProjectMemberRow,
  ProjectSpecRow,
  VALID_TOKEN_TRACKS,
  mapDevTokenRow,
  mapMemberRow,
  mapSpecRow,
  resolveProject,
  safeParseJson,
  verifyMemberCookie
} from './config-shared.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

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
    const project = resolveProject(app.db, request.params.id);
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    const existing = app.db
      .prepare('SELECT * FROM endpoints WHERE id = ? AND project_id = ?')
      .get(request.params.epId, project.id) as unknown as EndpointRow | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Endpoint not found' });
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
          return reply.code(409).send({ error: 'Endpoint code already exists in this project' });
        }
        updates.push('code = ?');
        params.push(nextCode);
      }
    }
    if (typeof body.kind === 'string' && body.kind.trim()) {
      updates.push('kind = ?');
      params.push(body.kind.trim().toLowerCase().slice(0, 40));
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
      if (role && !['admin', 'pm', 'designer'].includes(role) && body.brandColor.toLowerCase() !== String(existing.brand_color ?? '').toLowerCase()) {
        return reply.code(403).send({ error: '仅管理员、产品经理或设计师可以修改端的品牌色' });
      }
      if (!role || ['admin', 'pm', 'designer'].includes(role)) themeColor = body.brandColor;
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
      const project = resolveProject(app.db, request.params.id);
      if (!project) {
        return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      }
      const existing = app.db
        .prepare('SELECT id, code FROM endpoints WHERE id = ? AND project_id = ?')
        .get(request.params.epId, project.id) as { id: string; code: string } | undefined;
      if (!existing) {
        return reply.code(404).send({ error: 'Endpoint not found' });
      }

      // v2.15: an endpoint's UI library (draft + every published version) goes with it.
      const libRow = app.db
        .prepare('SELECT published_version, (SELECT COUNT(*) FROM ui_library_items i WHERE i.library_id = l.id) AS items FROM ui_libraries l WHERE endpoint_id = ?')
        .get(existing.id) as { published_version: number; items: number } | undefined;
      const gapCount = (app.db.prepare('SELECT COUNT(*) AS n FROM ui_library_gaps WHERE endpoint_id = ?').get(existing.id) as { n: number }).n;
      const lib = libRow || gapCount ? { published_version: libRow?.published_version ?? 0, items: libRow?.items ?? 0, gaps: gapCount } : undefined;
      if (lib) {
        if (request.query?.withUiLibrary !== '1') {
          const what = libRow
            ? `界面库（${lib.published_version ? `已发布到 v${lib.published_version}` : '未发布'}，${lib.items} 个条目${gapCount ? `，${gapCount} 条待补控件` : ''}）`
            : `${gapCount} 条待补控件记录`;
          return reply.code(409).send({
            error: `该端有${what}，删除端会一并删除${libRow ? '界面库和全部历史版本' : '这些记录'}`,
            code: 'HAS_UI_LIBRARY',
            uiLibrary: { hasLibrary: Boolean(libRow), publishedVersion: lib.published_version, items: lib.items, gaps: gapCount }
          });
        }
        const role = request.workbenchRole;
        if (role && !['admin', 'pm', 'designer'].includes(role)) {
          return reply.code(403).send({ error: '删除带界面库的端需要管理员、产品或设计权限' });
        }
      }
      runTransaction(app.db, () => {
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
        app.db.prepare('DELETE FROM endpoints WHERE id = ?').run(existing.id);
        logAudit(app.db, {
          projectId: project.id,
          action: 'endpoint.delete',
          entityType: 'endpoint',
          entityId: existing.id,
          payload: { code: existing.code, uiLibraryDeleted: lib ? { publishedVersion: lib.published_version, items: lib.items } : null }
        });
      });
      return { ok: true } satisfies OkResponse;
    }
  );
}
