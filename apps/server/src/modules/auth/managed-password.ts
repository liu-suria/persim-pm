import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hashPasswordAsync } from '../../utils/crypto.js';
import { assertWorkbenchProjectAccess, getWorkbenchProjectScope } from './project-scope.js';
import { resolveSessionUser, SESSION_COOKIE_NAME } from './workbench-session.js';
import { PROJECT_NOT_FOUND } from '../../utils/primitives.js';

/** Recheck the issuer after a password KDF yields, before applying the management command. */
export async function hashManagedPassword(app: FastifyInstance, request: FastifyRequest, password: string, projectId?: string) {
  const hash = await hashPasswordAsync(password);
  if (app.authRequired) {
    const user = resolveSessionUser(app.db, request.cookies[SESSION_COOKIE_NAME])?.user;
    if (!user || (user.role !== 'admin' && !(projectId && user.role === 'pm'))) {
      throw Object.assign(new Error('当前凭据无权管理密码'), { statusCode: 403 });
    }
    if (projectId) {
      assertWorkbenchProjectAccess(getWorkbenchProjectScope(app.db, user) ?? undefined, projectId);
      if (!app.db.prepare('SELECT 1 FROM projects WHERE id=? AND deleted_at IS NULL').get(projectId)) {
        throw Object.assign(new Error(PROJECT_NOT_FOUND), { statusCode: 404 });
      }
    }
  }
  return hash;
}
