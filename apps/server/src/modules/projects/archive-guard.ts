import { ARCHIVED_MESSAGE, projectArchived } from '../../utils/project-archive.js';
import type { FastifyInstance } from 'fastify';
import { projectIdForPath, projectIdsForRequestRefs } from '../auth/project-scope.js';
import { routedPath } from '../isolation/route-policy.js';
import { extractBearerToken } from '../review-access/dev-auth.js';
import { resolveDevToken } from '../review-access/token-access.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';

// Paths that stay open whatever state the project is in: signing in and out, revoking credentials
// and marking one's notifications read. Revocation must always run (ADR-020).
const ALWAYS_OPEN =
  /^\/api\/projects\/[^/]+\/(?:archive-readonly|review-(?:login|logout|password)|review-dev-token\/revoke|dev-tokens\/[^/]+\/revoke|guest-links\/[^/]+\/revoke|review-notifications\/(?:read-all|[^/]+\/read))$|^\/api\/notifications\/(?:read-all|[^/]+\/read)$|^\/api\/guest-links\/[^/]+\/revoke$/;
// Trashed projects answer as missing everywhere else; these act on the trash itself (ADR-020).
const TRASH_LIFECYCLE = /^\/api\/projects\/[^/]+(?:\/restore|\/purge)?$/;
const REVOKES_CREDENTIAL = /\/(?:review-logout|revoke)$/;

function projectTrashed(db: FastifyInstance['db'], id: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NOT NULL').get(id));
}

/**
 * The one place a request's project lifecycle is enforced. The projects a request acts on are mapped
 * once (path, entity id, or projectId / requirementId / workOrderId / pageId in query and body; a
 * dev token's own project under /api/dev/). A project in the trash answers 404 to every method except
 * its delete, restore and purge and credential revocation (ADR-020); a read-only archived project
 * answers 423 to writes except signing in and out, revocation and marking notifications read.
 */
export function registerProjectArchive(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    const path = routedPath(req);
    if (!path.startsWith('/api/') || /^\/api\/(?:device|auth|ops)\//.test(path)) return;
    let ids: string[];
    if (path.startsWith('/api/dev/')) {
      const credential = extractBearerToken(req);
      const token = credential && resolveDevToken(app.db, credential);
      if (!token || (req.reviewSiteProjectId && req.reviewSiteProjectId !== token.projectId)) return;
      ids = [token.projectId];
    } else {
      const routeProject = projectIdForPath(app.db, path);
      ids = routeProject ? [routeProject] : projectIdsForRequestRefs(app.db, req.query, req.body);
    }
    if (ids.length === 0) return;
    const lifecycle = req.method === 'DELETE' || req.method === 'POST' ? TRASH_LIFECYCLE.test(path) : false;
    if (!lifecycle && !REVOKES_CREDENTIAL.test(path) && ids.some((id) => projectTrashed(app.db, id))) {
      return reply.code(404).send({ error: PROJECT_NOT_FOUND });
    }
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || ALWAYS_OPEN.test(path)) return;
    if (ids.some((id) => projectArchived(app.db, id))) return reply.code(423).send({ error: ARCHIVED_MESSAGE });
  });
  app.post<{ Params: { id: string }; Body: { archived?: boolean } }>(
    '/api/projects/:id/archive-readonly',
    async (req, reply) => {
      if (typeof req.body?.archived !== 'boolean') return reply.code(400).send({ error: '请明确选择归档或解除归档' });
      const project = resolveActiveProject(app.db, req.params.id);
      if (!project) return reply.code(404).send({ error: PROJECT_NOT_FOUND });
      const status = req.body.archived ? 'archived' : 'active';
      if (project.status !== status) {
        app.db.prepare('UPDATE projects SET status=?,updated_at=? WHERE id=?').run(status, nowIso(), project.id);
        logAudit(app.db, {
          projectId: project.id,
          actor: workbenchActor(req),
          action: req.body.archived ? 'project.archived_readonly' : 'project.unarchived',
          entityType: 'project',
          entityId: project.id,
          payload: { previousStatus: project.status, status },
        });
      }
      return { id: project.id, status, archived: req.body.archived };
    },
  );
}
