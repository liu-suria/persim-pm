import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { readHead } from '../prototype-v2/heads.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { sha256 } from '../../utils/ids.js';
import { confirmMilestoneInTx } from './milestones.js';

export interface BaselineFinalizeReport {
  /** Pages given a packaged version (or that would be, on a dry run). */
  baselined: Array<{ pageId: string; code: string; version: number }>;
  /** Pages left alone, with the reason: the head moved on since the last finalize, or there is no head. */
  skipped: Array<{ pageId: string; code: string; reason: 'draft_changed' | 'no_head' }>;
}

/**
 * Gives every page whose latest finalized version predates packages a new version recorded from its head,
 * when the head's index.html is byte-identical to that version (so nothing a reader sees changes). The new
 * version is a silent system baseline: no page-code bump, no status change, no release log, no notification.
 * Pages whose head differs are skipped and reported; they are finalized the normal way by people.
 */
export function baselineFinalizeLegacyVersions(
  db: DatabaseSync,
  options: { projectId?: string; dryRun?: boolean; note?: string } = {}
): BaselineFinalizeReport {
  const rows = db
    .prepare(
      `SELECT p.id, p.project_id, p.code, m.content_hash, m.version
       FROM pages p
       JOIN milestones m ON m.id = (
         SELECT id FROM milestones WHERE project_id = p.project_id AND entity_type = 'page_html' AND entity_id = p.id
         ORDER BY version DESC LIMIT 1)
       WHERE p.deleted_at IS NULL AND m.package_id IS NULL AND (? IS NULL OR p.project_id = ?)
       ORDER BY p.project_id, p.code`
    )
    .all(options.projectId ?? null, options.projectId ?? null) as Array<{
    id: string; project_id: string; code: string; content_hash: string; version: number;
  }>;
  const report: BaselineFinalizeReport = { baselined: [], skipped: [] };
  for (const row of rows) {
    const head = readHead(db, row.id);
    if (!head) {
      report.skipped.push({ pageId: row.id, code: row.code, reason: 'no_head' });
      continue;
    }
    const index = readPackageFile(db, head.draft_package_id, 'index.html');
    if (!index || sha256(Buffer.from(index.bytes).toString('utf8')) !== row.content_hash) {
      report.skipped.push({ pageId: row.id, code: row.code, reason: 'draft_changed' });
      continue;
    }
    if (options.dryRun) {
      report.baselined.push({ pageId: row.id, code: row.code, version: row.version + 1 });
      continue;
    }
    const ms = runTransaction(db, () =>
      confirmMilestoneInTx(
        db,
        {
          projectId: row.project_id,
          entityType: 'page_html',
          entityId: row.id,
          note: options.note ?? '系统升级',
          confirmedBy: 'system',
        },
        { baseline: true }
      )
    );
    report.baselined.push({ pageId: row.id, code: row.code, version: Number(ms.version) });
  }
  return report;
}
