import { CommandError } from '../../utils/command.js';
import { reportEvidenceFields } from '@persim/shared';
import type { DatabaseSync } from 'node:sqlite';
import type { CriterionEvidence, CriterionReview, CriterionReviewItem, SubmissionReceipt } from '@persim/shared';
import { createId, sha256 } from '../../utils/ids.js';
import { workOrderInScope, type AgentContentScope } from '../auth/content-scope.js';
import { briefCriteria } from './brief/brief-versions.js';
import { acceptanceScope, type WorkOrderRow } from '../work-order-model/work-order-pipeline.js';

interface Row {
  structured: number;
  receipt_id: string;
  order_id: string;
  version_id: string;
  items: string;
  source_hash: string;
  revision: string;
  reviewed_hash: string | null;
  scope: string;
  decision_key: string | null;
}
function latest(db: DatabaseSync, wo: WorkOrderRow) {
  return db
    .prepare('SELECT * FROM work_order_criterion_reviews WHERE order_id=? ORDER BY rowid DESC LIMIT 1')
    .get(wo.id) as unknown as Row | undefined;
}
function canRead(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope, row: Row) {
  const scope = JSON.parse(row.scope);
  if (
    (!scope.redacted && access.canViewPrd === false) ||
    !workOrderInScope(db, access, scope) ||
    (access.allowedRequirementIds && !scope.parentIds.every((id: string) => access.allowedRequirementIds!.has(id)))
  )
    return false;
  try {
    briefCriteria(db, wo.id, row.version_id, access);
    return true;
  } catch (err) {
    if (err instanceof CommandError && err.statusCode === 403) return false;
    throw err;
  }
}
export function criterionSources(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope) {
  const scope = acceptanceScope(db, wo);
  const sources: Record<string, { label: string; hash: string }> = Object.create(null);
  for (const target of scope.targets) {
    if (target.type === 'requirement_prd' && access.canViewPrd === false) continue;
    sources[target.id] = {
      label: target.title,
      hash: sha256(JSON.stringify([target.type, target.id, target.draftRevision, target.version]))
    };
  }
  if (scope.deliveryKind) {
    for (const field of reportEvidenceFields(scope.deliveryKind, scope.deliveryReport)) {
      sources[field.id] = { label: field.label, hash: sha256(JSON.stringify(scope.deliveryReport![field.key])) };
    }
  }
  sources.external = { label: '外部材料（按声明版本）', hash: 'external' };
  return sources;
}
// Old receipts could select a report field that was absent from the submitted report.
function invalidHistoricalEvidence(row: Pick<Row,'source_hash'>, item: CriterionReviewItem) {
  const source = item.evidence?.source;
  if (!source?.startsWith('report.')) return false;
  const hash = JSON.parse(row.source_hash)[source];
  return !hash || hash === sha256('null') || hash === sha256('""');
}
export function readCriterionReview(
  db: DatabaseSync,
  wo: WorkOrderRow,
  access: AgentContentScope,
  receiptId?: string
): CriterionReview | null {
  const row =
    receiptId === undefined
      ? (db
          .prepare(
            `SELECT c.* FROM work_order_criterion_reviews c WHERE c.order_id=? AND c.receipt_id=(
    SELECT id FROM work_order_replay_receipts WHERE work_order_id=? AND kind='submit' ORDER BY rowid DESC LIMIT 1)`
          )
          .get(wo.id, wo.id) as unknown as Row | undefined)
      : (db
          .prepare('SELECT * FROM work_order_criterion_reviews WHERE order_id=? AND receipt_id=?')
          .get(wo.id, receiptId) as unknown as Row | undefined);
  if (!row || !canRead(db, wo, access, row)) return null;
  const items: CriterionReviewItem[] = JSON.parse(row.items);
  if (!receiptId && wo.status === 'awaiting_review')
    for (const item of items) {
      if (invalidHistoricalEvidence(row, item)) {
        item.evidence = null;
        item.verdict = 'pending';
      }
    }
  return { receiptId: row.receipt_id, versionId: row.version_id, revision: row.revision, items };
}
/** Project the latest readable receipt against the evidence sources available for the handoff. */
export function handoffEvidenceGaps(db: DatabaseSync, wo: WorkOrderRow, access: AgentContentScope, criteria: string[]) {
  const review = readCriterionReview(db, wo, access);
  const receipt = review && db.prepare('SELECT source_hash FROM work_order_criterion_reviews WHERE receipt_id=? AND order_id=?')
    .get(review.receiptId, wo.id);
  const recorded: Record<string, string> = receipt ? JSON.parse(String(receipt.source_hash)) : {};
  const current = review ? evidenceHashes(criterionSources(db, wo, access)) : {};
  return criteria.flatMap(criterion => {
    const item = review?.items.find(i => i.criterion === criterion);
    if (item?.verdict === 'revise') return [criterion + ' · 需更正：' + item.reason];
    if (!item?.evidence || (receipt && invalidHistoricalEvidence({source_hash:String(receipt.source_hash)},item)))
      return [criterion + ' · 未见可核对的逐项证据'];
    const source = item.evidence.source ?? 'all';
    // Returning a report archives it and clears the working report until the next submission.
    // The retained receipt is still the source for fields already reviewed.
    if (source.startsWith('report.') && recorded[source] && !current[source] &&
        !Object.keys(current).some(key => key.startsWith('report.'))) return [];
    return recorded[source] && current[source] === recorded[source] ? [] : [criterion + ' · 请补充当前产物版本的证据'];
  });
}

function evidenceHashes(sources: ReturnType<typeof criterionSources>): Record<string,string> {
  const hashes = Object.fromEntries(Object.entries(sources).map(([key, entry]) => [key, entry.hash]));
  hashes.all = sha256(JSON.stringify(hashes));
  return hashes;
}
export function recordCriterionSubmission(
  db: DatabaseSync,
  wo: WorkOrderRow,
  receipt: SubmissionReceipt,
  raw: unknown,
  access: AgentContentScope
) {
  const prior = latest(db, wo);
  const structured = raw !== undefined || Boolean(prior?.structured);
  if (!structured && !receipt.briefVersion) return;
  if (!structured) raw = [];
  if (!receipt.briefVersion) throw new CommandError('逐项验收需要声明本工单使用的简报版本', 400);
  const criteria = briefCriteria(db, wo.id, receipt.briefVersion.id, access);
  if (!criteria.length && !prior?.structured && (!raw || (Array.isArray(raw) && !raw.length))) return;
  if (!criteria.length || !Array.isArray(raw) || raw.length > criteria.length)
    throw new CommandError('请按声明版本的验收条件提交证据', 400);
  const byIndex = new Map<number, CriterionEvidence>();
  for (const item of raw) {
    if (
      !item ||
      !Number.isInteger(item.index) ||
      item.index < 0 ||
      item.index >= criteria.length ||
      byIndex.has(item.index)
    )
      throw new CommandError('证据序号无效或重复', 400);
    const fields = ['location', 'artifactVersion', 'explanation'] as const;
    if (fields.some((k) => typeof item[k] !== 'string' || !item[k].trim() || item[k].length > 2000))
      throw new CommandError('每项证据需填写位置、产物版本和说明，各最多 2000 字', 400);
    byIndex.set(item.index, {
      index: item.index,
      location: item.location.trim(),
      artifactVersion: item.artifactVersion.trim(),
      explanation: item.explanation.trim(),
      ...(item.source ? { source: item.source } : {})
    });
  }
  // The submission command has just written the new delivery; read that version inside its transaction.
  const submitted = db.prepare('SELECT * FROM work_orders WHERE id=?').get(wo.id) as unknown as WorkOrderRow;
  const sources = criterionSources(db, submitted, access);
  const hashes = evidenceHashes(sources);
  for (const evidence of byIndex.values()) {
    if (evidence.source && (typeof evidence.source !== 'string' || !Object.hasOwn(sources, evidence.source)))
      throw new CommandError('证据产物不在本工单交付范围内', 400);
  }
  const oldHashes: Record<string, string> = prior ? JSON.parse(prior.source_hash) : {};
  const previous: CriterionReviewItem[] =
    prior && prior.version_id === receipt.briefVersion.id && canRead(db, wo, access, prior)
      ? JSON.parse(prior.items)
      : [];
  const items: CriterionReviewItem[] = criteria.map((criterion, index) => {
    const old = previous[index];
    const evidence =
      byIndex.get(index) ??
      (old?.verdict === 'pass' &&
      !invalidHistoricalEvidence(prior!, old) &&
      (!old.evidence?.source || Object.hasOwn(sources, old.evidence.source))
        ? old.evidence
        : null);
    if (
      old?.verdict === 'pass' &&
      hashes[evidence?.source ?? 'all'] &&
      oldHashes[evidence?.source ?? 'all'] === hashes[evidence?.source ?? 'all'] &&
      old.criterion === criterion &&
      JSON.stringify(old.evidence) === JSON.stringify(evidence)
    )
      return old;
    return { criterion, evidence, verdict: 'pending', reason: '', reviewer: '' };
  });
  const pipeline = JSON.parse(wo.pipeline_json || '{}');
  const ids = new Set<string>(JSON.parse(wo.linked_page_ids_json || '[]'));
  if (wo.page_id) ids.add(wo.page_id);
  for (const output of pipeline.outputs ?? []) if (output.type === 'page') ids.add(output.id);
  const parentIds = [...ids].map(
    (id) =>
      db.prepare('SELECT requirement_id FROM pages WHERE project_id=? AND id=?').get(wo.project_id, id)
        ?.requirement_id ?? ''
  );
  const scope = {
    requirement_id: wo.requirement_id,
    page_id: wo.page_id,
    linked_page_ids_json: wo.linked_page_ids_json,
    linked_requirement_ids_json: wo.linked_requirement_ids_json,
    pipeline_json: JSON.stringify({ outputs: pipeline.outputs }),
    parentIds,
    redacted: access.canViewPrd === false
  };
  db.prepare(
    'INSERT INTO work_order_criterion_reviews(receipt_id,order_id,version_id,items,source_hash,revision,scope,structured) VALUES(?,?,?,?,?,?,?,?)'
  ).run(
    receipt.id,
    wo.id,
    receipt.briefVersion.id,
    JSON.stringify(items),
    JSON.stringify(hashes),
    createId('check'),
    JSON.stringify(scope),
    Number(structured)
  );
}
export function checkCriterionAcceptance(
  db: DatabaseSync,
  wo: WorkOrderRow,
  access: AgentContentScope,
  revision: string
) {
  const row = latest(db, wo);
  if (!row?.structured || JSON.parse(wo.submission_json || '{}').receipt?.id !== row.receipt_id) return;
  if (
    !canRead(db, wo, access, row) ||
    row.reviewed_hash !== revision ||
    (JSON.parse(row.items) as CriterionReviewItem[]).some((item) => invalidHistoricalEvidence(row, item))
  )
    throw new CommandError('请先逐项审核当前提交；交付变更后须重新核对');
}
export function reviewCriteria(
  db: DatabaseSync,
  wo: WorkOrderRow,
  access: AgentContentScope,
  actor: string,
  body: { receiptId?: string; revision?: string; deliveryRevision?: string; items?: unknown },
  currentRevision: string
) {
  const row = latest(db, wo);
  if (!row || body.receiptId !== row.receipt_id || !canRead(db, wo, access, row))
    throw new CommandError('当前回执不可审核');
  if (!Array.isArray(body.items)) throw new CommandError('请核对每项条件', 400);
  const key = sha256(JSON.stringify([actor, body.receiptId, body.revision, body.deliveryRevision, body.items]));
  if (key === row.decision_key) return { retry: true, gaps: [] };
  if (
    wo.status !== 'awaiting_review' ||
    JSON.parse(wo.submission_json || '{}').receipt?.id !== row.receipt_id ||
    row.revision !== body.revision ||
    currentRevision !== body.deliveryRevision
  )
    throw new CommandError('提交、审核或交付内容已变化，请重新核对');
  const items: CriterionReviewItem[] = JSON.parse(row.items);
  const decisions = body.items;
  if (decisions.length !== items.length) throw new CommandError('请核对每项条件', 400);
  const gaps: string[] = [];
  items.forEach((item, index) => {
    const d = decisions[index];
    if (
      !d ||
      d.index !== index ||
      !['pass', 'revise'].includes(d.verdict) ||
      typeof d.reason !== 'string' ||
      d.reason.length > 2000 ||
      (d.verdict === 'revise' && !d.reason.trim()) ||
      (d.verdict === 'pass' && (!item.evidence || invalidHistoricalEvidence(row, item)))
    )
      throw new CommandError('通过项须有证据，退回项须填写具体缺口', 400);
    if (item.verdict !== d.verdict || item.reason !== d.reason.trim()) item.reviewer = actor;
    item.verdict = d.verdict;
    item.reason = d.reason.trim();
    if (item.verdict === 'revise') gaps.push(item.criterion + '：' + item.reason);
  });
  db.prepare(
    'UPDATE work_order_criterion_reviews SET structured=1,items=?,reviewed_hash=?,revision=?,decision_key=? WHERE receipt_id=?'
  ).run(JSON.stringify(items), gaps.length ? null : currentRevision, createId('check'), key, row.receipt_id);
  return { retry: false, gaps };
}
