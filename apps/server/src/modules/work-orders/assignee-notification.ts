import { availableProjectMembers } from '../project-config/available-members.js';
import type { DatabaseSync } from 'node:sqlite';
import { logAudit } from '../../utils/crypto.js';
import { createNotification, type CreateNotificationInput } from '../notifications/delivery.js';

export function notifyWorkOrder(db: DatabaseSync, input: CreateNotificationInput & { projectId: string; targetId: string }, actor: string) {
  const order = db.prepare('SELECT assignee,assignee_member_id FROM work_orders WHERE project_id=? AND id=?').get(input.projectId,input.targetId);
  if (!order) return;
  if (input.type !== 'work_order.reopened' && !order.assignee_member_id && ['ai','ai-agent',''].includes(String(order.assignee))) {
    // Team workflow events on the unassigned AI lane retain their existing scoped audience.
    createNotification(db, input);
    return;
  }
  // Names can be reused. Only the ID bound at assignment may receive personal events.
  const member = order.assignee_member_id && availableProjectMembers(db, input.projectId, { id: String(order.assignee_member_id) })[0];
  if (!member) {
    const matches = db.prepare('SELECT count(*) n FROM project_members WHERE project_id=? AND display_name=?').get(input.projectId,order.assignee);
    logAudit(db, { projectId: input.projectId, actor, action: 'work_order.notification_skipped', entityType: 'work_order', entityId: input.targetId,
      payload: { type: input.type, assignee: order.assignee, reason: !order.assignee_member_id && Number(matches?.n)>1 ? 'ambiguous_assignee' : 'no_active_assignee' } });
    return;
  }
  createNotification(db, { ...input, targetMemberIds: [String(member.id)] });
}
