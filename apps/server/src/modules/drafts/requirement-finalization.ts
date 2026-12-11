import type { DatabaseSync } from 'node:sqlite';
import type { FinalizationItem } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';

import { previewMilestone } from './milestone-preview.js';
import type { MilestoneWithContent } from './milestone-history.js';
import { confirmMilestoneInTx, upsertProjectReleaseLog } from './milestones.js';
import { CommandError } from '../../utils/command.js';
import { evaluateArchitectureCompliance } from '../architecture/compliance.js';

export interface BatchConfirmRequirementResult {
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  projectId: string;
  projectName: string;
  publicDomain: string | null;
  confirmedCount: number;
  skippedCount: number;
  milestones: MilestoneWithContent[];
}

export function requirementChecklist(db: DatabaseSync, requirementId: string): FinalizationItem[] {
  const req = db.prepare('SELECT id, code, title, confirmed_version FROM requirements WHERE id=? AND deleted_at IS NULL').get(requirementId);
  if (!req) throw new CommandError('需求不存在', 404);
  const pages = db.prepare(`SELECT id, code, title, confirmed_version FROM pages
    WHERE requirement_id=? AND deleted_at IS NULL ORDER BY sort_order, created_at, id`).all(requirementId);
  return [req, ...pages].map((row, i) => {
    const entityType = i === 0 ? 'requirement_prd' : 'page_html';
    const entityId = String(row.id);
    const decision = previewMilestone(db, entityType, entityId, Number(row.confirmed_version));
    return { entityType, entityId, code: String(row.code), title: String(row.title), revision: decision.draftRevision,
      version: decision.resultVersion, action: decision.action === 'new' || decision.action === 'reuse' ? decision.action : 'skip',
      reason: decision.action === 'new' ? '草稿尚未定稿' : decision.action === 'reuse' ? '与最新定稿内容相同' : '无当前草稿' };
  });
}

export function requirementArchitectureFindings(db: DatabaseSync, requirementId: string) {
  const req = db
    .prepare('SELECT project_id FROM requirements WHERE id=? AND deleted_at IS NULL')
    .get(requirementId) as { project_id: string } | undefined;
  if (!req) return [];
  const pageIds = (
    db
      .prepare('SELECT id FROM pages WHERE requirement_id=? AND deleted_at IS NULL')
      .all(requirementId) as Array<{ id: string }>
  ).map(p => p.id);
  const workOrderIds = (
    db
      .prepare('SELECT id FROM work_orders WHERE project_id=? AND requirement_id=?')
      .all(req.project_id, requirementId) as Array<{ id: string }>
  ).map(w => w.id);
  return evaluateArchitectureCompliance(db, req.project_id, {
    requirementIds: [requirementId],
    pageIds,
    workOrderIds,
  }).findings;
}

export class ChecklistConflict extends CommandError {
  constructor(readonly changes: Array<{ change: 'added' | 'removed' | 'changed'; item: FinalizationItem }>) {
    super('定稿清单已变化，请重新核对', 409);
  }
}

function verifyChecklist(expected: FinalizationItem[] | undefined, current: FinalizationItem[]) {
  if (!Array.isArray(expected) || expected.some(item => !item || typeof item.entityId !== 'string'))
    throw new CommandError('请提交预览返回的 checklist', 400);
  const key = (i: FinalizationItem) => i.entityType + ':' + i.entityId;
  const before = new Map(expected.map(i => [key(i), i]));
  if (before.size !== expected.length) throw new CommandError('定稿清单含有重复对象', 400);
  const changes: ChecklistConflict['changes'] = [];
  for (const item of current) {
    const old = before.get(key(item));
    if (!old) changes.push({ change: 'added', item });
    else if ((Object.keys(item) as (keyof FinalizationItem)[]).some(k => old[k] !== item[k])) changes.push({ change: 'changed', item });
    before.delete(key(item));
  }
  for (const item of before.values()) changes.push({ change: 'removed', item });
  if (changes.length) throw new ChecklistConflict(changes);
}

export function batchConfirmRequirementMilestones(db: DatabaseSync, input: {
  requirementId: string; summaryNote?: string; confirmedBy?: string; checklist?: FinalizationItem[];
}): BatchConfirmRequirementResult {
  const { requirementId, summaryNote = '', confirmedBy = 'pm' } = input;
  return runTransaction(db, () => {
    const checklist = requirementChecklist(db, requirementId);
    verifyChecklist(input.checklist, checklist);
    const reqRow = checklist[0];
    const projectRow = db.prepare(`SELECT p.id, p.name, p.public_domain FROM projects p
      JOIN requirements r ON r.project_id=p.id WHERE r.id=?`).get(requirementId) as {id: string; name: string; public_domain: string | null};
    const milestones: MilestoneWithContent[] = [];
    const confirmedPageIds: string[] = [];
    for (const item of checklist) {
      if (item.action === 'skip') continue;
      const milestone = confirmMilestoneInTx(db, { projectId: projectRow.id, entityType: item.entityType,
        entityId: item.entityId, expectedFinalizationRevision: item.revision, note: summaryNote, confirmedBy },
        { skipAutoReleaseLog: true });
      milestones.push(milestone);
      if (!milestone.reused && item.entityType === 'page_html') confirmedPageIds.push(item.entityId);
    }
    // v2.7.14: reused (unchanged) milestones are not a new release.
    if (milestones.some(m => !m.reused)) {
      const prdMs = milestones.find(m => m.entityType === 'requirement_prd' && !m.reused);
      const defaultSummary = prdMs
        ? `批量定稿发布：PRD v${prdMs.version}${confirmedPageIds.length > 0 ? ` 及 ${confirmedPageIds.length} 个原型页面` : ''}`
        : `批量定稿发布：${confirmedPageIds.length} 个原型页面`;
      upsertProjectReleaseLog(db, {
        projectId: projectRow.id,
        title: `发布需求 ${reqRow.code} ${reqRow.title}`,
        content: summaryNote.trim() || defaultSummary,
        requirementIds: [requirementId],
        pageIds: confirmedPageIds
      });
    }

    const confirmedCount = milestones.filter(m => !m.reused).length;
    return {
      requirementId,
      requirementCode: reqRow.code,
      requirementTitle: reqRow.title,
      projectId: projectRow.id,
      projectName: projectRow.name,
      publicDomain: projectRow.public_domain || null,
      confirmedCount,
      skippedCount: checklist.length - confirmedCount,
      milestones
    };
  });
}
