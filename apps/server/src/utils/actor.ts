import type { FastifyRequest } from 'fastify';

/**
 * v2.7.14: who performed a workbench action, for audit / createdBy / confirmedBy fields.
 *
 * When auth is on, the signed-in workbench user (display name, else username) always wins and any
 * client-supplied `claimed` value is ignored, so audit records cannot be spoofed from the body.
 * When auth is off (local dev / most tests) the old behaviour is kept: the trimmed `claimed` string
 * if non-empty, otherwise `fallback`.
 */
export type ActorSource = Pick<FastifyRequest, 'workbenchUser'>;

export function workbenchActor(request: ActorSource, claimed?: unknown, fallback = 'pm'): string {
  const user = request.workbenchUser;
  if (user) {
    return user.displayName.trim() || user.username;
  }
  if (typeof claimed === 'string' && claimed.trim()) {
    return claimed.trim();
  }
  return fallback;
}
