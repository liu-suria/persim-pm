import { validateReviewScope } from '../project-config/permissions.js';
import { createCredentialThrottle } from '../../utils/login-guard.js';
import { randomBytes } from 'node:crypto';
import type { GuestLinkCreateResponse, GuestLinkResponse, GuestLinksListResponse } from '@persim/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hashManagedPassword } from '../auth/managed-password.js';
import { logAudit } from '../../utils/crypto.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { buildGuestCookieValue, GUEST_COOKIE_NAME, type GuestLinkRow, mapGuestLinkRow } from '../review-access/guest-session.js';
import { isSecureRequest } from '../../utils/request-origin.js';
import { type GuestPageMeta, renderGuestHtmlPage, renderGuestPasscodeBody } from './guest-html.js';
import { workbenchActor } from '../../utils/actor.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

export function registerGuestRoutes(app: FastifyInstance): void {
  const loginThrottle = createCredentialThrottle(app.db);
  // 1. List guest links
  app.get<{ Params: { id: string } }>('/api/projects/:id/guest-links', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const rows = app.db
      .prepare('SELECT * FROM guest_links WHERE project_id = ? ORDER BY created_at DESC, id DESC')
      .all(project.id) as unknown as GuestLinkRow[];

    return { links: rows.map(mapGuestLinkRow) } satisfies GuestLinksListResponse;
  });

  // 2. Create guest link
  app.post<{
    Params: { id: string };
    Body: {
      label?: string;
      milestoneId?: string | null;
      scopeType?: string;
      scopeIds?: string[];
      passcode?: string | null;
      watermark?: string;
      expiresInDays?: number | null;
      createdBy?: string;
    };
  }>('/api/projects/:id/guest-links', async (request, reply) => {
    const project = app.db
      .prepare('SELECT id, name FROM projects WHERE id = ?')
      .get(request.params.id) as { id: string; name: string } | undefined;
    if (!project) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }

    const body = request.body ?? {};
    const id = createId('glk');
    const token = randomBytes(24).toString('base64url');
    const tokenHash = sha256(token);
    const label = String(body.label ?? '外部评审链接').trim() || '外部评审链接';
    const rawPasscode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    const passcodeHash = rawPasscode ? await hashManagedPassword(app, request, rawPasscode, project.id) : null;
    const scopeType = body.scopeType;
    if (!scopeType || !validateReviewScope(app.db, project.id, scopeType, body.scopeIds)) return reply.code(400).send({ error: '分享范围或目标无效' });
    if (body.milestoneId && !app.db.prepare('SELECT 1 FROM milestones WHERE project_id=? AND id=?').get(project.id, body.milestoneId)) {
      return reply.code(400).send({ error: '里程碑不属于该项目' });
    }
    if (body.expiresInDays != null && (typeof body.expiresInDays !== 'number' || body.expiresInDays <= 0 ||
      !Number.isFinite(new Date(Date.now() + body.expiresInDays * 86400000).getTime()))) return reply.code(400).send({ error: '无效的链接有效期' });
    const scopeIds = Array.isArray(body.scopeIds) ? body.scopeIds.map(String) : [];
    const watermark = String(body.watermark ?? `${project.name} · 仅供评审`).trim();

    let expiresAt: string | null = null;
    if (body.expiresInDays === undefined) {
      expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    } else if (typeof body.expiresInDays === 'number' && Number.isFinite(body.expiresInDays) && body.expiresInDays > 0) {
      expiresAt = new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    }

    const ts = nowIso();
    const createdBy = workbenchActor(request, body.createdBy);

    app.db
      .prepare(
        `INSERT INTO guest_links (
           id, project_id, milestone_id, label, token_hash, share_token, scope_type, scope_ids_json,
           watermark, passcode_hash, expires_at, revoked_at, access_count, last_accessed_at,
           created_by, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, ?, ?)`
      )
      .run(
        id,
        project.id,
        body.milestoneId ?? null,
        label,
        tokenHash,
        token,
        scopeType,
        JSON.stringify(scopeIds),
        watermark,
        passcodeHash,
        expiresAt,
        createdBy,
        ts
      );

    logAudit(app.db, {
      projectId: project.id,
      actor: createdBy,
      action: 'guest_link.created',
      entityType: 'guest_link',
      entityId: id,
      payload: { label, scopeType, hasPasscode: Boolean(passcodeHash), expiresAt }
    });

    const row = app.db
      .prepare('SELECT * FROM guest_links WHERE id = ?')
      .get(id) as unknown as GuestLinkRow;

    return reply.code(201).send({
      link: mapGuestLinkRow(row),
      token,
      sharePath: `/guest/${token}`
    } satisfies GuestLinkCreateResponse);
  });

  // 3. Revoke guest link
  app.post<{ Params: { id: string } }>('/api/guest-links/:id/revoke', async (request, reply) => {
    const existing = app.db
      .prepare('SELECT id, project_id FROM guest_links WHERE id = ?')
      .get(request.params.id) as { id: string; project_id: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Guest link not found' });
    }

    const ts = nowIso();
    app.db
      .prepare('UPDATE guest_links SET revoked_at = ? WHERE id = ?')
      .run(ts, existing.id);

    logAudit(app.db, {
      projectId: existing.project_id,
      actor: workbenchActor(request),
      action: 'guest_link.revoked',
      entityType: 'guest_link',
      entityId: existing.id
    });

    const row = app.db
      .prepare('SELECT * FROM guest_links WHERE id = ?')
      .get(existing.id) as unknown as GuestLinkRow;
    return { link: mapGuestLinkRow(row) } satisfies GuestLinkResponse;
  });

  /**
   * Looks a guest link up by its token. On a project's formal review host only that project's
   * links exist: a foreign link answers like an unknown one (no name, label, watermark or cookie).
   */
  function findGuestLink(request: FastifyRequest<{ Params: { token: string } }>): GuestLinkRow | undefined {
    const link = app.db
      .prepare(`SELECT g.* FROM guest_links g JOIN projects p ON p.id=g.project_id WHERE g.token_hash=?
        AND p.deleted_at IS NULL AND p.status='active' AND g.scope_type IN ('project','requirement','version')`)
      .get(sha256(request.params.token)) as unknown as GuestLinkRow | undefined;
    if (link && request.reviewSiteProjectId && link.project_id !== request.reviewSiteProjectId) return undefined;
    return link;
  }

  // 4. Guest entry route
  app.get<{ Params: { token: string } }>('/guest/:token', async (request, reply) => {
    const link = findGuestLink(request);

    if (!link) {
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(
          renderGuestHtmlPage(
            { title: '链接无效', badgeText: '该评审链接不存在或已被移除' },
            '<div class="status-pill">链接不可用</div><h1>评审链接无效</h1><p>该链接不存在或已失效，请联系产品负责人重新获取最新的正式评审链接。</p>'
          )
        );
    }

    const project = app.db
      .prepare('SELECT name, brand_color FROM projects WHERE id = ?')
      .get(link.project_id) as { name?: string; brand_color?: string } | undefined;
    const baseMeta: GuestPageMeta = {
      title: link.label,
      projectName: project?.name,
      linkLabel: link.label,
      brandColor: project?.brand_color,
      watermark: link.watermark
    };

    if (link.revoked_at) {
      return reply
        .code(410)
        .type('text/html; charset=utf-8')
        .send(
          renderGuestHtmlPage(
            { ...baseMeta, title: '链接已撤销', badgeText: '访问权限已关闭 · 如需继续评审请联系管理员' },
            '<div class="status-pill">链接已撤销</div><h1>评审链接已被撤销</h1><p>该外部评审链接已被管理员主动撤销，当前无法继续访问。</p>'
          )
        );
    }

    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      return reply
        .code(410)
        .type('text/html; charset=utf-8')
        .send(
          renderGuestHtmlPage(
            { ...baseMeta, title: '链接已过期', badgeText: '链接已超过设定有效期 · 请重新申请链接' },
            '<div class="status-pill">链接已过期</div><h1>评审链接已过期</h1><p>该评审链接已超过有效期，请联系项目负责人生成新的评审链接。</p>'
          )
        );
    }

    if (link.passcode_hash) {
      const encodedToken = encodeURIComponent(request.params.token);
      const html = renderGuestHtmlPage(
        baseMeta,
        renderGuestPasscodeBody(encodedToken, link.project_id)
      );
      return reply.code(200).type('text/html; charset=utf-8').send(html);
    }

    if (request.method !== 'HEAD') {
      const ts = nowIso();
      app.db
        .prepare('UPDATE guest_links SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?')
        .run(ts, link.id);

      const cookieVal = buildGuestCookieValue(link);
      reply.setCookie(GUEST_COOKIE_NAME, cookieVal, {
        httpOnly: true,
        path: '/',
        sameSite: 'lax',
        secure: isSecureRequest(request)
      });
    }
    return reply.redirect(`/?mode=formal-review&guest=1&projectId=${encodeURIComponent(link.project_id)}`);
  });

  // 5. Guest passcode verification route
  app.post<{
    Params: { token: string };
    Body: { passcode?: string };
  }>('/guest/:token/verify', async (request, reply) => {
    const link = findGuestLink(request);

    if (!link) {
      return reply.code(404).send({ error: '评审链接无效或不存在' });
    }
    if (link.revoked_at) {
      return reply.code(410).send({ error: '评审链接已被撤销' });
    }
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      return reply.code(410).send({ error: '评审链接已过期' });
    }

    const passcode = String(request.body?.passcode ?? '');
    if (link.passcode_hash) {
      const attempt = loginThrottle(request, 'guest:' + link.id);
      if (attempt.limited) return reply.code(429).send({ error: '口令尝试过多，请稍后重试' });
      if (!await attempt.verify(passcode, link.passcode_hash)) {
        attempt.failed();
        return reply.code(401).send({ error: '访问口令错误' });
      }
      const current = findGuestLink(request);
      if (!current || current.revoked_at || current.passcode_hash !== link.passcode_hash ||
        (current.expires_at && Date.parse(current.expires_at) <= Date.now())) return reply.code(410).send({ error: '评审链接已失效' });
      attempt.success();
    }

    const ts = nowIso();
    app.db
      .prepare('UPDATE guest_links SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?')
      .run(ts, link.id);

    const cookieVal = buildGuestCookieValue(link);
    reply.setCookie(GUEST_COOKIE_NAME, cookieVal, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure: isSecureRequest(request)
    });
    return reply.redirect(`/?mode=formal-review&guest=1&projectId=${encodeURIComponent(link.project_id)}`);
  });
}
