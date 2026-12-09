import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../../db/connection.js';
import { readHead } from '../prototype-v2/heads.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { missingLocalReferences } from '../prototype-v2/page-source.js';
import { sha256 } from '../../utils/ids.js';
import { confirmMilestoneInTx } from './milestones.js';

type SkipReason = 'draft_changed' | 'no_head' | 'has_assets' | 'missing_files';

export interface BaselineFinalizeReport {
  /** Pages given a packaged version (or that would be, on a dry run). */
  baselined: Array<{ pageId: string; code: string; version: number }>;
  /**
   * Pages left alone, finalized the normal way by people: the head's index.html differs from the finalized
   * version, there is no head, the head carries files besides index.html (the old version's files cannot be
   * compared with them), or index.html references files the package does not hold.
   */
  skipped: Array<{ pageId: string; code: string; reason: SkipReason }>;
}

interface LegacyVersionRow {
  id: string; project_id: string; code: string; milestone_id: string; content_hash: string; version: number; confirmed_at: string;
}

/**
 * Why this page's head cannot stand for its latest finalized version, or undefined when it can. Read inside
 * the write transaction: the version must still be the page's latest, with no package, and the head package
 * must predate it (so the people who finalized it had that very package, default screen included, before them).
 */
function ineligible(db: DatabaseSync, row: LegacyVersionRow): SkipReason | undefined {
  const latest = db.prepare(
    "SELECT id, package_id FROM milestones WHERE project_id = ? AND entity_type = 'page_html' AND entity_id = ? ORDER BY version DESC LIMIT 1"
  ).get(row.project_id, row.id) as { id: string; package_id: string | null } | undefined;
  if (!latest || latest.id !== row.milestone_id || latest.package_id) return 'draft_changed';
  const head = readHead(db, row.id);
  if (!head) return 'no_head';
  const pkg = db.prepare('SELECT created_at FROM page_packages WHERE id = ?').get(head.draft_package_id) as { created_at: string } | undefined;
  if (!pkg || pkg.created_at > row.confirmed_at) return 'draft_changed';
  const index = readPackageFile(db, head.draft_package_id, 'index.html');
  if (!index || sha256(Buffer.from(index.bytes).toString('utf8')) !== row.content_hash) return 'draft_changed';
  const others = db.prepare("SELECT 1 FROM page_package_files WHERE package_id = ? AND path <> 'index.html' LIMIT 1")
    .get(head.draft_package_id);
  if (others) return 'has_assets';
  if (missingLocalReferences(db, head.draft_package_id).length) return 'missing_files';
  return undefined;
}

/**
 * Gives every page whose latest finalized version predates packages a new version recorded from its head,
 * when the head is exactly that version: a package that already existed when it was finalized, index.html
 * byte-identical and nothing else in the package (so nothing a reader sees changes). The new version is a silent system baseline: no page-code bump, no status
 * change, no release log, no notification. Each page is checked again inside its own write transaction, so a
 * save in between is never finalized. A dry run applies the same checks.
 */
export function baselineFinalizeLegacyVersions(
  db: DatabaseSync,
  options: { projectId?: string; dryRun?: boolean; note?: string } = {}
): BaselineFinalizeReport {
  const rows = db
    .prepare(
      `SELECT p.id, p.project_id, p.code, m.id AS milestone_id, m.content_hash, m.version, m.confirmed_at
       FROM pages p
       JOIN milestones m ON m.id = (
         SELECT id FROM milestones WHERE project_id = p.project_id AND entity_type = 'page_html' AND entity_id = p.id
         ORDER BY version DESC LIMIT 1)
       WHERE p.deleted_at IS NULL AND m.package_id IS NULL AND (? IS NULL OR p.project_id = ?)
       ORDER BY p.project_id, p.code`
    )
    .all(options.projectId ?? null, options.projectId ?? null) as unknown as LegacyVersionRow[];
  const report: BaselineFinalizeReport = { baselined: [], skipped: [] };
  for (const row of rows) {
    const outcome = runTransaction(db, () => {
      const reason = ineligible(db, row);
      if (reason) return { reason };
      if (options.dryRun) return { version: row.version + 1 };
      const ms = confirmMilestoneInTx(
        db,
        { projectId: row.project_id, entityType: 'page_html', entityId: row.id, note: options.note ?? '系统升级', confirmedBy: 'system' },
        { baseline: true }
      );
      return { version: Number(ms.version) };
    });
    if ('reason' in outcome) report.skipped.push({ pageId: row.id, code: row.code, reason: outcome.reason! });
    else report.baselined.push({ pageId: row.id, code: row.code, version: outcome.version });
  }
  return report;
}
