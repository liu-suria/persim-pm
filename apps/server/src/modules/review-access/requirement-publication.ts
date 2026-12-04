import { nowIso } from '../../utils/ids.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import type { RequirementOutcomeResponse } from '@persim/shared';
import { activeReviewProject } from './review-credentials.js';
import { MEMBER_SCOPE_TYPES, memberRoleEnabled, normalizeScopeType, parseScopeIdsJson, resolveMemberAllowedRequirementIds } from '../project-config/permissions.js';
import { resolveReviewActor } from './review-actor.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from './guest-session.js';
import { activeReviewSnapshot } from './snapshot-store.js';
import { isConfigAdmin } from '@persim/shared';

export function requirementPublication(
  db: DatabaseSync, request: FastifyRequest, projectId: string, requirementId: string
): RequirementOutcomeResponse['reviewPublication'] {
  const snapshot = activeReviewSnapshot(db, projectId);
  if (!snapshot || !activeReviewProject(db, projectId)) return null;
  const { manifest } = snapshot;
  const requirement = manifest.requirements?.find(item => item.id === requirementId);
  const pageCount = manifest.pages?.filter(item => (item.requirementId ?? item.requirement_id) === requirementId).length ?? 0;
  if (!requirement && !pageCount) return null;
  const actor = resolveReviewActor(db, request, projectId, manifest.catalog);
  if (actor.allowedRequirementIds && !actor.allowedRequirementIds.has(requirementId)) return null;

  const canInspectAudience = (!request.workbenchRole || isConfigAdmin(request.workbenchRole))
    && !actor.memberSession && !verifyGuestCookie(request.cookies?.[GUEST_COOKIE_NAME], projectId);
  let audience = null;
  if (canInspectAudience) {
    const covers = (row: Record<string, unknown>) => {
      if (!MEMBER_SCOPE_TYPES.some(type => type === row.scope_type)) return false;
      const allowed = resolveMemberAllowedRequirementIds(db, projectId, normalizeScopeType(String(row.scope_type)),
        parseScopeIdsJson(String(row.scope_ids_json)), manifest.catalog);
      return !allowed || allowed.has(requirementId);
    };
    const members = db.prepare(`SELECT role,display_name,username,can_view_prd,scope_type,scope_ids_json
      FROM project_members WHERE project_id=? AND enabled=1 ORDER BY display_name,id`).all(projectId);
    const links = pageCount ? db.prepare(`SELECT label,scope_type,scope_ids_json FROM guest_links
      WHERE project_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)
      ORDER BY created_at,id`).all(projectId, nowIso()) : [];
    const enabledRoles = new Set([...new Set(members.map(row => String(row.role)))]
      .filter(role => memberRoleEnabled(db, projectId, role)));
    audience = {
      members: members.filter(row => enabledRoles.has(String(row.role))).filter(covers).filter(row => pageCount || (requirement && row.can_view_prd))
        .map(row => ({ name: String(row.display_name || row.username), prd: Boolean(requirement && row.can_view_prd) })),
      guestLinks: links.filter(covers).map(row => String(row.label))
    };
  }
  return { id: snapshot.id, versionLabel: snapshot.versionLabel, activatedAt: snapshot.activatedAt,
    includesPrd: Boolean(requirement), confirmedOnly: manifest.confirmedOnly === true,
    confirmedVersion: Number(requirement?.confirmedVersion ?? requirement?.confirmed_version ?? 0),
    pageCount, audience };
}
