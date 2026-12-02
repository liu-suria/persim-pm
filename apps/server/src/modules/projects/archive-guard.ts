import { ARCHIVED_MESSAGE, projectArchived } from '../../utils/project-archive.js';
export { ARCHIVED_MESSAGE, projectArchived } from '../../utils/project-archive.js';
import type { FastifyInstance } from 'fastify';
import { projectIdForPath, projectIdsForRequestRefs } from '../auth/project-scope.js';
import { routedPath } from '../isolation/route-policy.js';
import { extractBearerToken } from '../review-access/dev-auth.js';
import { resolveDevToken } from '../review-access/token-access.js';
import { resolveActiveProject, PROJECT_NOT_FOUND } from '../../utils/primitives.js';
import { workbenchActor } from '../../utils/actor.js';
import { logAudit } from '../../utils/crypto.js';
import { nowIso } from '../../utils/ids.js';

export function registerProjectArchive(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return;
    const path = routedPath(req);
    // Signing in/out, personal password changes and marking one's notifications read remain available.
    if (
      /^\/api\/projects\/[^/]+\/(?:archive-readonly|review-(?:login|logout|password)|review-dev-token\/revoke|dev-tokens\/[^/]+\/revoke|guest-links\/[^/]+\/revoke|review-notifications\/(?:read-all|[^/]+\/read))$/.test(
        path,
      ) ||
      /^\/api\/notifications\/(?:read-all|[^/]+\/read)$/.test(path)
    )
      return;
    if (/^\/api\/(?:device|auth|ops)\//.test(path)) return;
    if (path.startsWith('/api/dev/')) {
      const credential = extractBearerToken(req);
      const token = credential && resolveDevToken(app.db, credential);
      if (
        token &&
        (!req.reviewSiteProjectId || req.reviewSiteProjectId === token.projectId) &&
        projectArchived(app.db, token.projectId)
      )
        return reply.code(423).send({ error: ARCHIVED_MESSAGE });
      return;
    }
    if (!path.startsWith('/api/') || /^\/api\/guest-links\/[^/]+\/revoke$/.test(path)) return;
    const routeProject = projectIdForPath(app.db, path);
    const ids = routeProject ? [routeProject] : projectIdsForRequestRefs(app.db, req.query, req.body);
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
