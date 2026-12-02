import type { DatabaseSync } from 'node:sqlite';
import type { SubmissionReceipt } from '@persim/shared';
import { createId } from '../../utils/ids.js';
import { ensureWorkOrderPipeline, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

// Only the delivery targets belonging to this project are copied. Never infer an old submission from today's drafts.
function deliveryArtifacts(db: DatabaseSync, wo: WorkOrderRow) {
  const pipeline = ensureWorkOrderPipeline(db, wo);
  const artifacts = [];
  if (pipeline.deliveryKind === 'product') {
    const pages = new Set(wo.page_id ? [wo.page_id] : []);
    const reqs = new Set<string>();
    for (const output of pipeline.outputs) {
      if (output.type === 'requirement_flow') {
        const board = db.prepare(`SELECT f.id, f.requirement_id AS requirementId, f.updated_at AS revision
          FROM requirement_flows f JOIN requirements r ON r.id=f.requirement_id AND r.project_id=f.project_id
          WHERE f.id=? AND f.project_id=? AND r.deleted_at IS NULL`).get(output.id, wo.project_id);
        if (board) artifacts.push({type:output.type, ...board});
      }
      else if (output.type === 'page') pages.add(output.id);
      else if (output.type === 'prd' || output.type === 'requirement') reqs.add(output.id);
    }
    if (!pages.size && !reqs.size && !artifacts.length && wo.requirement_id) reqs.add(wo.requirement_id);
    for (const [type,ids] of [['page_html',pages],['requirement_prd',reqs]] as const) {
      for (const id of ids) {
        const target = type === 'page_html' ? 'pages' : 'requirements';
        if (!db.prepare('SELECT 1 FROM ' + target + ' WHERE project_id=? AND id=? AND deleted_at IS NULL').get(wo.project_id,id)) continue;
        const draft = db.prepare("SELECT content,updated_at AS recordedAt FROM working_drafts WHERE project_id=? AND entity_type=? AND entity_id=? AND slot='current'").get(wo.project_id,type,id);
        const artifact = draft ?? db.prepare('SELECT content,version FROM milestones WHERE project_id=? AND entity_type=? AND entity_id=? ORDER BY version DESC LIMIT 1').get(wo.project_id,type,id);
        if (artifact) artifacts.push({ type, id, ...artifact });
      }
    }
  }
  return artifacts;
}

export function recordReplaySubmission(db: DatabaseSync, wo: WorkOrderRow, receipt: SubmissionReceipt,
  access: { allowedRequirementIds?: ReadonlySet<string> | null; canViewPrd?: boolean }, submitted: Record<string,unknown>) {
  const artifacts = deliveryArtifacts(db,wo);
  const delivery = Object.fromEntries(Object.entries(submitted).filter(([,v]) => v !== undefined && v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)));
  if (artifacts.length) delivery.artifacts = artifacts;
  db.prepare(`INSERT INTO work_order_replay_receipts(id,work_order_id,submission_id,kind,actor,at,note,version_id,
    version_number,restricted,prd,delivery) VALUES(?,?,?,'submit',?,?,'',?,?,?,?,?)`)
    .run(receipt.id,wo.id,receipt.id,receipt.submittedBy,receipt.submittedAt,receipt.briefVersion?.id ?? null,
      receipt.briefVersion?.number ?? null,Number(!!access.allowedRequirementIds),Number(access.canViewPrd !== false),
      Object.keys(delivery).length ? JSON.stringify(delivery,null,2) : '');
}

export function recordReplayDecision(db: DatabaseSync, wo: WorkOrderRow, kind:'return'|'accept', actor:string, at:string, note:string) {
  const receipt = JSON.parse(wo.submission_json || '{}').receipt as SubmissionReceipt | undefined;
  const criteria = ensureWorkOrderPipeline(db,wo).scope.acceptance ?? [];
  const artifacts = deliveryArtifacts(db,wo);
  db.prepare('INSERT INTO work_order_replay_receipts(id,work_order_id,submission_id,kind,actor,at,note,decision_criteria,delivery) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(createId('decision'),wo.id,receipt?.id ?? null,kind,actor,at,note,JSON.stringify(criteria),artifacts.length ? JSON.stringify({artifacts},null,2) : '');
}
