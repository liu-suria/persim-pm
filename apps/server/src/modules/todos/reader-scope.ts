import type { DatabaseSync } from 'node:sqlite';
import type { FastifyRequest } from 'fastify';
import { MEMBER_COOKIE_NAME, verifyMemberCookie } from '../project-config/config-shared.js';
import { GUEST_COOKIE_NAME, verifyGuestCookie } from '../review-access/guest-session.js';
import { canAccessIssue, isAnnotationWithinActorScope, resolveReviewTargetActor } from '../review-access/target-scope.js';
import { workOrderInScope } from '../auth/content-scope.js';

export function hiddenTodoTargets(db: DatabaseSync, request: FastifyRequest, projects: string[]) {
  const annotations: string[] = [], issues: string[] = [], orders = new Set<string>();
  const scopedProjects = new Set([
    verifyMemberCookie(request.cookies[MEMBER_COOKIE_NAME])?.projectId,
    verifyGuestCookie(request.cookies[GUEST_COOKIE_NAME])?.projectId,
  ]);
  for (const project of projects) {
    if (!scopedProjects.has(project)) continue;
    const scope = resolveReviewTargetActor(db, request, project);
    if (!scope.allowedRequirementIds) continue;

    const comments = db.prepare(`SELECT id,page_id,requirement_id,target_type,anchor_text,work_order_id,milestone_id,review_source
      FROM annotations WHERE project_id=? AND status='open'`).all(project) as unknown as
      Array<Parameters<typeof isAnnotationWithinActorScope>[2] & {id:string}>;
    for (const row of comments) {
      if (!isAnnotationWithinActorScope(db, project, row, scope)) annotations.push(row.id);
    }
    const questions = db.prepare(`SELECT id,requirement_id,page_id,contract_id,work_order_id FROM dev_issues
      WHERE project_id=?`).all(project) as unknown as Array<Parameters<typeof canAccessIssue>[3] & {id:string}>;
    for (const row of questions) {
      if (!canAccessIssue(db, project, scope, row)) issues.push(row.id);
    }
    const work = db.prepare(`SELECT id,requirement_id,page_id,linked_requirement_ids_json,linked_page_ids_json,pipeline_json
      FROM work_orders WHERE project_id=? AND status IN ('open','in_progress','awaiting_review','submitted','rework')`).all(project) as unknown as Array<Parameters<typeof workOrderInScope>[2] & {id:string}>;
    for (const row of work) {
      if (!workOrderInScope(db, scope, row)) orders.add(row.id);
    }
  }
  return { annotations, issues, orders };
}
