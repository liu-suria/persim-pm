import { getWorkbenchProjectScope } from '../auth/project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from '../auth/workbench-session.js';
import { activeGuestSession, activeMemberSession } from '../auth/review-credentials.js';
import { GUEST_COOKIE_NAME } from '../review/guest-session.js';
import { MEMBER_COOKIE_NAME } from '../project-config/config-shared.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { buildSiteFaviconSvg, type SiteMode } from '@persim/shared';
import { resolveReviewSiteProject } from '../isolation/host-guard.js';
import { requestHost } from '../../utils/request-origin.js';

function parseSiteMode(raw?: string): SiteMode {
  if (raw === 'internal-preview' || raw === 'formal-review' || raw === 'workbench') {
    return raw;
  }
  return 'workbench';
}

const DATA_URL_BASE64_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon));base64,([A-Za-z0-9+/=\s]+)$/i;
const DATA_URL_SVG_UTF8_RE = /^data:image\/svg\+xml(?:;charset=[^,]+)?,(.*)$/i;

// SVG loaded as an image has no document scripting or external subresources. Only the
// fixed outer document is navigable, even if a stored legacy logo contains active markup.
function sendSvgImage(bytes: Buffer, reply: FastifyReply) {
  return reply.type('image/svg+xml').header('Cache-Control', 'private, no-cache').send(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><image width="64" height="64" href="data:image/svg+xml;base64,' +
    bytes.toString('base64') + '"/></svg>');
}

function sendLogoUrlIfValid(logoUrl: string, reply: FastifyReply): boolean {
  const trimmed = logoUrl.trim();
  if (!trimmed) return false;

  const b64 = DATA_URL_BASE64_RE.exec(trimmed);
  if (b64) {
    const mime = b64[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : b64[1].toLowerCase();
    const buf = Buffer.from(b64[2].replace(/\s+/g, ''), 'base64');
    if (mime === 'image/svg+xml') { sendSvgImage(buf, reply); return true; }
    reply.header('Content-Type', mime);
    reply.header('Cache-Control', 'private, no-cache');
    reply.send(buf);
    return true;
  }

  const svgUtf8 = DATA_URL_SVG_UTF8_RE.exec(trimmed);
  if (svgUtf8) {
    try {
      const decoded = decodeURIComponent(svgUtf8[1]);
      sendSvgImage(Buffer.from(decoded, 'utf8'), reply);
      return true;
    } catch {
      return false;
    }
  }

  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    reply.header('Cache-Control', 'private, no-cache');
    reply.redirect(trimmed);
    return true;
  }

  return false;
}

export async function registerFaviconRoutes(app: FastifyInstance): Promise<void> {
  const handler = async (
    request: FastifyRequest<{ Querystring: { mode?: string; projectId?: string } }>,
    reply: FastifyReply
  ) => {
    const hostMatched = resolveReviewSiteProject(app.db, requestHost(request));
    const mode = hostMatched ? 'formal-review' : parseSiteMode(request.query.mode);
    const projectId = hostMatched?.id || request.query.projectId;
    reply.header('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; frame-ancestors 'none'").header('X-Content-Type-Options', 'nosniff');
    if (app.authRequired && !hostMatched && projectId) {
      const session = resolveSessionUser(app.db, request.cookies[SESSION_COOKIE_NAME]);
      const id = app.db.prepare('SELECT id FROM projects WHERE (id=? OR slug=?) AND deleted_at IS NULL').get(projectId, projectId)?.id;
      const member = id && activeMemberSession(app.db, request.cookies[MEMBER_COOKIE_NAME], String(id));
      const guest = id && activeGuestSession(app.db, request.cookies[GUEST_COOKIE_NAME], String(id));
      if (!session && !member && !guest) return reply.code(401).send();
      const scope = session && getWorkbenchProjectScope(app.db, session.user);
      if (!id || (scope && !scope.has(String(id)))) return reply.code(403).send();
    }

    let brandColor: string | undefined;
    let monogram: string | undefined;

    if (projectId) {
      const project = app.db
        .prepare('SELECT name, brand_color, logo_url FROM projects WHERE (id = ? OR slug = ?) AND deleted_at IS NULL')
        .get(projectId, projectId) as
        | { name: string; brand_color: string; logo_url: string | null }
        | undefined;
      if (project && mode === 'formal-review') {
        if (project.logo_url && sendLogoUrlIfValid(project.logo_url, reply)) {
          return reply;
        }
        brandColor = project.brand_color;
        monogram = project.name;
      }
    }

    const svg = buildSiteFaviconSvg(mode, { brandColor, monogram });
    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'private, no-cache');
    return reply.send(svg);
  };

  app.get<{ Querystring: { mode?: string; projectId?: string } }>('/favicon.svg', handler);
  app.get<{ Querystring: { mode?: string; projectId?: string } }>('/api/favicon', handler);
}
