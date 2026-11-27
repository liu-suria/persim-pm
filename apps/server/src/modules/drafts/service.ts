import { isValidProjectStatus } from '../project-config/status-config.js';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { lstatSync, readdirSync } from 'node:fs';
import { type SharedPackageFiles, pagePackageFingerprint, readProjectAsset } from './package-fingerprint.js';
import { recordPageLibraryUsage } from '../ai-governance/ui-library-lint.js';
import { isReviewAssetPath, resolveAssetsRootDir } from '../../utils/assets-root.js';
import { projectScopeSql } from '../auth/project-scope.js';
import { readPageFile, readRootFile } from '../../utils/safe-file.js';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import {
  gradePrdMarkdown,
  type DraftEntityType,
  type AcceptanceDecision,
  type FinalizationItem,
  type DraftPair,
  type MilestoneItem,
  type PrdGradeResult
} from '@persim/shared';
import { afterCommit, runTransaction } from '../../db/connection.js';
import { dispatchOutboundWebhookEvent } from '../system/webhooks-and-updates.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { dispatchRoutedNotification } from '../notifications/routes.js';
import { bumpPageVersionOnReconfirm } from '../requirements/page-code.js';

export class DraftError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'DraftError';
  }
}

interface WorkingDraftRow {
  id: string;
  project_id: string;
  entity_type: DraftEntityType;
  entity_id: string;
  slot: 'current' | 'previous';
  content: string;
  content_hash: string;
  note: string;
  updated_by: string;
  updated_at: string;
}

export function isDraftEntityType(value: string): value is DraftEntityType {
  return value === 'requirement_prd' || value === 'page_html';
}

export function resolveEntityProjectId(
  db: DatabaseSync,
  entityType: DraftEntityType,
  entityId: string
): string | null {
  if (entityType === 'requirement_prd') {
    const row = db
      .prepare('SELECT project_id FROM requirements WHERE id = ? AND deleted_at IS NULL')
      .get(entityId) as { project_id: string } | undefined;
    return row?.project_id ?? null;
  }
  const row = db
    .prepare('SELECT project_id FROM pages WHERE id = ? AND deleted_at IS NULL')
    .get(entityId) as { project_id: string } | undefined;
  return row?.project_id ?? null;
}

export function getDraftPair(
  db: DatabaseSync,
  entityType: DraftEntityType,
  entityId: string
): DraftPair {
  const rows = db
    .prepare(
      `SELECT id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at
       FROM working_drafts
       WHERE entity_type = ? AND entity_id = ?`
    )
    .all(entityType, entityId) as unknown as WorkingDraftRow[];

  const currentRow = rows.find(r => r.slot === 'current') ?? null;
  const previousRow = rows.find(r => r.slot === 'previous') ?? null;

  return {
    entityType,
    entityId,
    revision: currentRow?.id ?? null,
    current: currentRow
      ? {
          content: currentRow.content,
          contentHash: currentRow.content_hash,
          note: currentRow.note,
          updatedBy: currentRow.updated_by,
          updatedAt: currentRow.updated_at
        }
      : null,
    previous: previousRow
      ? {
          content: previousRow.content,
          contentHash: previousRow.content_hash,
          note: previousRow.note,
          updatedBy: previousRow.updated_by,
          updatedAt: previousRow.updated_at
        }
      : null
  };
}

function readAssetDraft(db: DatabaseSync, entityId: string, assetsRootDir: string) {
  const row = db
    .prepare(
      `SELECT p.entry_file, p.updated_at, j.slug FROM pages p
    JOIN projects j ON j.id=p.project_id WHERE p.id=?`
    )
    .get(entityId) as { entry_file: string; updated_at: string; slug: string } | undefined;
  if (!row) return null;
  const content = readPageFile(assetsRootDir, row.slug, entityId, row.entry_file || 'index.html')?.toString('utf8');
  if (!content) return null;
  return content.trim()
    ? {
        content,
        contentHash: sha256(content),
        note: '从页面文件加载',
        updatedBy: 'system',
        updatedAt: row.updated_at
      }
    : null;
}

export function readEditableDraft(
  db: DatabaseSync,
  type: DraftEntityType,
  id: string,
  assetsRoot: string
): DraftPair {
  const pair = getDraftPair(db, type, id);
  if (!pair.current && type === 'page_html') {
    const current = readAssetDraft(db, id, assetsRoot);
    if (current) return { ...pair, current, revision: 'file:' + current.contentHash };
  }
  return pair;
}

interface DraftPrecondition {
  expectedRevision?: string | null;
  assetsRootDir?: string;
}

export function externalDraftPrecondition(revision: unknown, assetsRootDir: string): DraftPrecondition {
  if (revision !== undefined && revision !== null && (typeof revision !== 'string' || !revision.trim())) {
    throw new DraftError(400, '草稿版本无效');
  }
  // A write without a base revision may create a draft, but never replace one.
  return { expectedRevision: revision == null ? null : String(revision), assetsRootDir };
}

function assertDraftRevision(db: DatabaseSync, type: DraftEntityType, id: string, basis: DraftPrecondition) {
  if (basis.expectedRevision === undefined) return;
  const row = db
    .prepare("SELECT id FROM working_drafts WHERE entity_type=? AND entity_id=? AND slot='current'")
    .get(type, id);
  let current = row ? String(row.id) : null;
  const asset =
    !current && type === 'page_html' && basis.assetsRootDir
      ? readAssetDraft(db, id, basis.assetsRootDir)
      : null;
  if (asset) current = 'file:' + asset.contentHash;
  if (current !== basis.expectedRevision) {
    throw new DraftError(409, '草稿版本已变化，请核对最新稿后重试。');
  }
  return asset;
}

export interface SaveWorkingDraftInput extends DraftPrecondition {
  projectId: string;
  entityType: DraftEntityType;
  entityId: string;
  content: string;
  note?: string;
  updatedBy?: string;
}

export interface SaveWorkingDraftResult {
  draft: DraftPair;
  grade: PrdGradeResult | null;
}

/** Library bookkeeping must never fail a draft write. */
function recordPageLibraryUsageSafely(db: DatabaseSync, pageId: string, html: string): void {
  try {
    recordPageLibraryUsage(db, pageId, html);
  } catch {
    // best-effort
  }
}

export function saveWorkingDraft(
  db: DatabaseSync,
  input: SaveWorkingDraftInput
): SaveWorkingDraftResult {
  const {
    projectId,
    entityType,
    entityId,
    content,
    note = '',
    updatedBy = 'pm'
  } = input;

  const contentHash = sha256(content);
  const ts = nowIso();
  let grade: PrdGradeResult | null = null;

  const writeDraft = () => {
    const assetDraft = assertDraftRevision(db, entityType, entityId, input);
    const existingCurrent = db
      .prepare(
        `SELECT id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at
         FROM working_drafts
         WHERE entity_type = ? AND entity_id = ? AND slot = 'current'`
      )
      .get(entityType, entityId) as WorkingDraftRow | undefined;

    const base = existingCurrent ?? (assetDraft && {
      project_id: projectId, content: assetDraft.content, content_hash: assetDraft.contentHash,
      note: assetDraft.note, updated_by: assetDraft.updatedBy, updated_at: assetDraft.updatedAt
    });
    if (base && base.content_hash !== contentHash) {
      // Promote old current into previous slot (strictly 2 slots total)
      db.prepare(
        `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
         VALUES (?, ?, ?, ?, 'previous', ?, ?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id, slot) DO UPDATE SET
           project_id = excluded.project_id,
           content = excluded.content,
           content_hash = excluded.content_hash,
           note = excluded.note,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      ).run(
        createId('drf'),
        base.project_id,
        entityType,
        entityId,
        base.content,
        base.content_hash,
        base.note,
        base.updated_by,
        base.updated_at
      );

      // Upsert new content into current slot
      db.prepare(
        `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
         VALUES (?, ?, ?, ?, 'current', ?, ?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id, slot) DO UPDATE SET
           id = excluded.id,
           project_id = excluded.project_id,
           content = excluded.content,
           content_hash = excluded.content_hash,
           note = excluded.note,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      ).run(
        createId('drf'),
        projectId,
        entityType,
        entityId,
        content,
        contentHash,
        note,
        updatedBy,
        ts
      );
    } else if (existingCurrent && existingCurrent.content_hash === contentHash) {
      // Identical content: update metadata only, do NOT overwrite previous
      db.prepare(
        `UPDATE working_drafts
         SET id = ?, note = ?, updated_by = ?, updated_at = ?
         WHERE entity_type = ? AND entity_id = ? AND slot = 'current'`
      ).run(createId('drf'), note, updatedBy, ts, entityType, entityId);
    } else {
      // First save for this entity: insert directly into current slot
      db.prepare(
        `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
         VALUES (?, ?, ?, ?, 'current', ?, ?, ?, ?, ?)`
      ).run(
        createId('drf'),
        projectId,
        entityType,
        entityId,
        content,
        contentHash,
        note,
        updatedBy,
        ts
      );
    }

    if (entityType === 'requirement_prd') {
      grade = gradePrdMarkdown(content);
      db.prepare(
        `UPDATE requirements SET prd_score = ?, updated_at = ? WHERE id = ?`
      ).run(grade.score, ts, entityId);
    } else if (entityType === 'page_html') {
      db.prepare(`UPDATE pages SET updated_at = ? WHERE id = ?`).run(ts, entityId);
      recordPageLibraryUsageSafely(db, entityId, content);
    }

    db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(ts, projectId);
  };
  if (db.isTransaction) writeDraft();
  else runTransaction(db, writeDraft);

  return {
    draft: getDraftPair(db, entityType, entityId),
    grade
  };
}

export interface RestorePreviousDraftInput extends DraftPrecondition {
  projectId: string;
  entityType: DraftEntityType;
  entityId: string;
  updatedBy?: string;
}

export function restorePreviousDraft(
  db: DatabaseSync,
  input: RestorePreviousDraftInput
): SaveWorkingDraftResult {
  const { projectId, entityType, entityId, updatedBy = 'pm' } = input;
  const ts = nowIso();
  let grade: PrdGradeResult | null = null;

  const restore = () => {
    assertDraftRevision(db, entityType, entityId, input);
    const rows = db
      .prepare(
        `SELECT id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at
         FROM working_drafts
         WHERE entity_type = ? AND entity_id = ?`
      )
      .all(entityType, entityId) as unknown as WorkingDraftRow[];

    const currentRow = rows.find(r => r.slot === 'current');
    const previousRow = rows.find(r => r.slot === 'previous');

    if (!previousRow) {
      throw new DraftError(404, 'No previous working draft available to restore');
    }

    // Move previous -> current
    db.prepare(
      `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
       VALUES (?, ?, ?, ?, 'current', ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id, slot) DO UPDATE SET
         id = excluded.id,
         project_id = excluded.project_id,
         content = excluded.content,
         content_hash = excluded.content_hash,
         note = excluded.note,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      createId('drf'),
      projectId,
      entityType,
      entityId,
      previousRow.content,
      previousRow.content_hash,
      previousRow.note ? `恢复自上一稿：${previousRow.note}` : '恢复自上一稿',
      updatedBy,
      ts
    );

    // Move mistaken current -> previous (so even restore is undoable!)
    if (currentRow) {
      db.prepare(
        `INSERT INTO working_drafts (id, project_id, entity_type, entity_id, slot, content, content_hash, note, updated_by, updated_at)
         VALUES (?, ?, ?, ?, 'previous', ?, ?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id, slot) DO UPDATE SET
           project_id = excluded.project_id,
           content = excluded.content,
           content_hash = excluded.content_hash,
           note = excluded.note,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      ).run(
        createId('drf'),
        currentRow.project_id,
        entityType,
        entityId,
        currentRow.content,
        currentRow.content_hash,
        currentRow.note,
        currentRow.updated_by,
        currentRow.updated_at
      );
    }

    if (entityType === 'requirement_prd') {
      grade = gradePrdMarkdown(previousRow.content);
      db.prepare(
        `UPDATE requirements SET prd_score = ?, updated_at = ? WHERE id = ?`
      ).run(grade.score, ts, entityId);
    } else if (entityType === 'page_html') {
      db.prepare(`UPDATE pages SET updated_at = ? WHERE id = ?`).run(ts, entityId);
      recordPageLibraryUsageSafely(db, entityId, previousRow.content);
    }

    db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(ts, projectId);
  };
  if (db.isTransaction) restore();
  else runTransaction(db, restore);

  return {
    draft: getDraftPair(db, entityType, entityId),
    grade
  };
}

export interface ConfirmMilestoneInput extends DraftPrecondition {
  expectedFinalizationRevision?: string | null;
  projectId: string;
  entityType: DraftEntityType;
  entityId: string;
  label?: string;
  note?: string;
  confirmedBy?: string;
}

export interface MilestoneWithContent extends MilestoneItem {
  content: string;
  /** v2.7.14: true when the draft matched the latest milestone and no new version was created. */
  reused?: boolean;
}

export function upsertProjectReleaseLog(
  db: DatabaseSync,
  input: {
    projectId: string;
    key?: string;
    title: string;
    content: string;
    requirementIds?: string[];
    pageIds?: string[];
    publishedAt?: string;
    projectWide?: boolean;
  }
): void {
  const ts = input.publishedAt || nowIso();
  const key = (input.key && input.key.trim()) || `rel_${Date.now()}_${createId('log').slice(-6)}`;
  const id = `${input.projectId}:release_log:${key}`;
  const valueObj = {
    id: key,
    title: input.title.trim(),
    content: input.content.trim(),
    publishedAt: ts,
    ...(input.projectWide ? { projectWide: true } : {}),
    requirementIds: Array.from(new Set(input.requirementIds ?? [])),
    pageIds: Array.from(new Set(input.pageIds ?? []))
  };

  db.prepare(
    `INSERT INTO project_release_logs (id, project_id, log_key, label, value_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, log_key) DO UPDATE SET
       label = excluded.label,
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(id, input.projectId, key, valueObj.title, JSON.stringify(valueObj), ts);
}

/** The file references share the milestone transaction and are collected on milestone deletion. */
function ensureMilestonePackageSchema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS milestone_page_packages (
      milestone_id TEXT PRIMARY KEY REFERENCES milestones(id) ON DELETE CASCADE, entry_file TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS milestone_asset_blobs (hash TEXT PRIMARY KEY, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS milestone_asset_files (
      milestone_id TEXT NOT NULL REFERENCES milestone_page_packages(milestone_id) ON DELETE CASCADE,
      path TEXT NOT NULL, hash TEXT NOT NULL REFERENCES milestone_asset_blobs(hash), PRIMARY KEY(milestone_id,path));
    CREATE INDEX IF NOT EXISTS idx_milestone_asset_hash ON milestone_asset_files(hash);
    CREATE TRIGGER IF NOT EXISTS cleanup_milestone_asset AFTER DELETE ON milestone_asset_files BEGIN
      DELETE FROM milestone_asset_blobs WHERE hash=OLD.hash AND NOT EXISTS
        (SELECT 1 FROM milestone_asset_files WHERE hash=OLD.hash);
    END`);
}

export function initializeMilestonePackages(db: DatabaseSync, assetsRoot: string) {
  ensureMilestonePackageSchema(db);
  // Capture recoverable packages before the first post-upgrade draft save. Older snapshots stay immutable.
  const legacy = db.prepare(`SELECT m.id,m.entity_id,m.project_id,p.entry_file,j.slug FROM pages p
    JOIN projects j ON j.id=p.project_id JOIN milestones m ON m.entity_type='page_html'
    AND m.entity_id=p.id AND m.project_id=p.project_id WHERE m.version=(
      SELECT MAX(version) FROM milestones WHERE entity_type='page_html' AND entity_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM milestone_page_packages a WHERE a.milestone_id=m.id)`).all();
  const milestone = db.prepare('SELECT summary_json,version FROM milestones WHERE id=?');
  const releases = db.prepare(`SELECT s.id,json_extract(page.value,'$.entryFile') AS entry_file
    FROM review_snapshots s,json_each(CASE WHEN json_valid(s.manifest_json) THEN s.manifest_json END,'$.pages') page
    WHERE s.project_id=? AND json_valid(s.manifest_json) AND json_extract(page.value,'$.id')=?
      AND json_extract(page.value,'$.confirmedVersion')=? ORDER BY s.created_at DESC`);
  const file = db.prepare(`SELECT b.bytes FROM review_snapshot_files f JOIN review_content_blobs b ON b.hash=f.hash
    WHERE f.snapshot_id=? AND f.path=?`);
  // Unrecorded milestones: what customers actually saw — the active release first, then the most recently
  // activated one, whatever version number it used. Candidates were never shown and are skipped.
  const anyRelease = db.prepare(`SELECT s.id,json_extract(page.value,'$.entryFile') AS entry_file
    FROM review_snapshots s,json_each(CASE WHEN json_valid(s.manifest_json) THEN s.manifest_json END,'$.pages') page
    WHERE s.project_id=? AND json_valid(s.manifest_json) AND json_extract(page.value,'$.id')=?
      AND s.status IN ('active','archived') AND s.activated_at IS NOT NULL
    ORDER BY (s.status='active') DESC, s.activated_at DESC, s.created_at DESC`);
  const releaseFiles = db.prepare(`SELECT path FROM review_snapshot_files WHERE snapshot_id=? AND substr(path,1,?)=? ORDER BY path`);
  /**
   * Milestones confirmed before packages were recorded carry no file list. Releases then published the
   * page folder as it was on disk, so recover the folder from the newest release of this confirmed
   * version, or else from disk — exactly what the release before this upgrade would have published.
   */
  const restoreUnrecordedPackage = (row: Record<string, SQLOutputValue>) => {
    const pageId = String(row.entity_id), prefix = 'pages/' + pageId + '/';
    const store = (entry: string, paths: string[], read: (path: string) => Buffer | undefined) => {
      try {
        runTransaction(db, () => storePagePackage(db, String(row.id), entry, paths, null, read));
        return true;
      } catch (error) {
        if (error instanceof DraftError) return false;
        throw error;
      }
    };
    // Only the release customers saw last counts; an older one may hold screens that were retired since.
    for (const release of anyRelease.all(String(row.project_id), pageId).slice(0, 1)) {
      const assetPrefix = 'assets/' + prefix;
      const paths = (releaseFiles.all(String(release.id), assetPrefix.length, assetPrefix) as Array<{ path: string }>)
        .map(f => String(f.path).slice('assets/'.length))
        .filter(path => isReviewAssetPath(path) && path.split('/').every(part => part && part !== '.' && part !== '..'));
      // A manifest-only release (no files kept) is no evidence of the folder; fall through to disk.
      if (!paths.length) continue;
      if (store(String(release.entry_file || row.entry_file || 'index.html'), paths, path => {
        const found = file.get(String(release.id), 'assets/' + path);
        return found && Buffer.from(found.bytes as Uint8Array);
      })) return;
    }
    const slug = String(row.slug);
    if (!/^[\w-]+$/.test(slug) || !/^[\w-]+$/.test(pageId)) return;
    // Without the asset root itself (an unmounted volume, say) record nothing: the next start retries.
    // A project without its own folder holds database-only pages, recorded as packages with no files.
    try {
      if (!lstatSync(assetsRoot, { throwIfNoEntry: false })?.isDirectory()) return;
      lstatSync(join(assetsRoot, slug), { throwIfNoEntry: false });
    } catch { return; }
    const paths: string[] = [];
    const walk = (dir: string) => {
      const entries = (() => {
        try { return readdirSync(join(assetsRoot, slug, dir), { withFileTypes: true }); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
          throw error;
        }
      })();
      for (const entry of entries) {
        const path = dir + entry.name;
        if (!isReviewAssetPath(path)) continue;
        if (entry.isDirectory()) walk(path + '/');
        else if (entry.isFile()) paths.push(path);
      }
    };
    try { walk(prefix); } catch {
      // An unreadable folder leaves this one page unrecovered ("需重新定稿"); it never stops startup.
      return;
    }
    store(String(row.entry_file || 'index.html'), paths.sort(), path => {
      try { return readRootFile(assetsRoot, slug + '/' + path); }
      catch { throw new DraftError(409, '当前磁盘资源不可验证'); }
    });
  };
  for (const row of legacy) {
    const ms = milestone.get(row.id)!;
    let summary;
    try { summary = JSON.parse(String(ms.summary_json)); } catch { continue; }
    if (summary && !Object.hasOwn(summary, 'packageHash') && !Object.hasOwn(summary, 'packageFiles')) {
      restoreUnrecordedPackage(row);
      continue;
    }
    if (!summary || !Object.hasOwn(summary, 'packageHash') || !Array.isArray(summary.packageFiles)) continue;
    if (summary.packageHash === null ? summary.packageFiles.length !== 0 : !/^[a-f0-9]{64}$/.test(summary.packageHash)) continue;
    const paths = summary.packageFiles as string[];
    if (!paths.every(path => typeof path === 'string' && isReviewAssetPath(path) &&
      path.split('/').every(part => part && part !== '.' && part !== '..'))) continue;
    const restore = (entry: string, read: (path: string) => Buffer | undefined) => {
      try {
        runTransaction(db, () => storePagePackage(db, String(row.id), entry, paths, summary.packageHash, read));
        return true;
      } catch (error) {
        if (error instanceof DraftError) return false;
        throw error;
      }
    };
    const entry = String(row.entry_file || 'index.html');
    // Read only the original paths. Added files and later draft references cannot enter this package.
    if (/^[\w-]+$/.test(String(row.slug)) && restore(entry, path => {
      try { return readRootFile(assetsRoot, row.slug + '/' + path); }
      catch { throw new DraftError(409, '当前磁盘资源不可验证'); }
    })) continue;
    for (const release of releases.all(row.project_id, row.entity_id, ms.version)) {
      if (restore(String(release.entry_file || 'index.html'), path => {
        const found = file.get(release.id, 'assets/' + path);
        return found && Buffer.from(found.bytes as Uint8Array);
      })) break;
    }
  }
}

function storePagePackage(db: DatabaseSync, milestoneId: string, entry: string, paths: string[],
  expectedHash: string | null, read: (path: string) => Buffer | undefined) {
  db.prepare('INSERT INTO milestone_page_packages(milestone_id,entry_file) VALUES(?,?)').run(milestoneId, entry);
  const blob = db.prepare('INSERT OR IGNORE INTO milestone_asset_blobs(hash,bytes) VALUES(?,?)');
  const link = db.prepare('INSERT INTO milestone_asset_files(milestone_id,path,hash) VALUES(?,?,?)');
  const hashes = paths.map(path => {
    const bytes = read(path);
    const hash = bytes ? createHash('sha256').update(bytes).digest('hex') : 'missing';
    if (bytes) {
      blob.run(hash, bytes);
      link.run(milestoneId, path, hash);
    }
    return [path, hash];
  });
  if (expectedHash !== null && sha256(JSON.stringify([entry, hashes])) !== expectedHash) {
    throw new DraftError(409, '页面包在定稿期间发生变化，请重新核对');
  }
}

export function confirmMilestoneInTx(
  db: DatabaseSync,
  input: ConfirmMilestoneInput,
  options: { skipAutoReleaseLog?: boolean; sharedFiles?: SharedPackageFiles } = {}
): MilestoneWithContent {
  const {
    projectId,
    entityType,
    entityId,
    label,
    note = '',
    confirmedBy = 'pm'
  } = input;

  const ts = nowIso();

  const draft = readCurrentDraft(db, entityType, entityId, input.assetsRootDir);
  if (input.expectedRevision !== undefined && input.expectedRevision !== (draft?.revision ?? null)) {
    throw new DraftError(409, '草稿版本已变化，请核对最新稿后重试。');
  }
  const currentRow = draft;

  if (!currentRow) {
    throw new DraftError(400, 'No current working draft exists to confirm as a milestone');
  }

  // v2.7.14 (P1-5): confirming content identical to the latest milestone must not mint a new
  // version (e.g. two accepted work orders covering the same page). Reuse the latest one.
  const latest = db
    .prepare(
      `SELECT id, project_id, version, label, note, content, content_hash, CASE WHEN json_valid(summary_json) THEN json_extract(summary_json, '$.packageHash') END AS package_hash, CASE WHEN json_valid(summary_json) THEN json_extract(summary_json,'$.entryFile') END AS frozen_entry, confirmed_by, confirmed_at
       FROM milestones
       WHERE entity_type = ? AND entity_id = ?
       ORDER BY version DESC
       LIMIT 1`
    )
    .get(entityType, entityId) as
    | {
        id: string;
        project_id: string;
        version: number;
        label: string;
        note: string;
        content: string;
        content_hash: string;
        confirmed_by: string;
        confirmed_at: string;
      }
    | undefined;
  if (entityType === 'page_html' && !db.prepare("SELECT 1 FROM sqlite_master WHERE name='milestone_page_packages'").get()) {
    ensureMilestonePackageSchema(db);
  }
  const basis = finalizationBasis(db, entityType, entityId, draft, input.assetsRootDir, options.sharedFiles);
  if (input.expectedFinalizationRevision !== undefined && input.expectedFinalizationRevision !== basis.revision) {
    throw new DraftError(409, '页面包已变化，请重新核对后定稿');
  }
  const decision = milestoneDecision(currentRow.content_hash, latest, Number(latest?.version ?? 0), basis.packageHash, basis.entryFile);
  const archive = (milestoneId: string) => {
    const project = db.prepare('SELECT slug FROM projects WHERE id=?').get(projectId)!;
    const root = join(input.assetsRootDir ?? resolveAssetsRootDir(db.location()), String(project.slug));
    storePagePackage(db, milestoneId, basis.entryFile!, basis.files ?? [], basis.packageHash, path => readProjectAsset(root, path));
  };
  if (latest && decision.action === 'reuse') {
    if (entityType === 'page_html' && !db.prepare('SELECT 1 FROM milestone_page_packages WHERE milestone_id=?').get(latest.id)) {
      archive(latest.id);
    }
    return {
      id: latest.id,
      projectId: latest.project_id,
      entityType,
      entityId,
      version: Number(latest.version),
      label: latest.label,
      note: latest.note,
      contentHash: latest.content_hash,
      confirmedBy: latest.confirmed_by,
      confirmedAt: latest.confirmed_at,
      content: latest.content,
      reused: true
    };
  }

  const nextVersion = decision.resultVersion;
  const milestoneId = createId('ms');
  const resolvedLabel = (label && label.trim()) || `v${nextVersion}`;
  const summaryObj: Record<string, unknown> = {
    packageHash: basis.packageHash,
    ...(entityType === 'page_html' ? { entryFile: basis.entryFile, packageFiles: basis.files ?? [] } : {}),
    contentLength: currentRow.content.length,
    draftNote: currentRow.note
  };

  if (entityType === 'requirement_prd') {
    const grade = gradePrdMarkdown(currentRow.content);
    summaryObj.prdScore = grade.score;
    summaryObj.prdLevel = grade.level;
  }

  db.prepare(
    `INSERT INTO milestones (
       id, project_id, entity_type, entity_id, version, label, note,
       content, content_hash, summary_json, confirmed_by, confirmed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    milestoneId,
    projectId,
    entityType,
    entityId,
    nextVersion,
    resolvedLabel,
    note,
    currentRow.content,
    currentRow.content_hash,
    JSON.stringify(summaryObj),
    confirmedBy,
    ts
  );

  if (entityType === 'page_html') archive(milestoneId);

  const kind = entityType === 'requirement_prd' ? 'requirement' : 'page';
  const readyEnabled = isValidProjectStatus(db, projectId, kind, 'ready');
  if (entityType === 'requirement_prd') {
    const prevReq = db
      .prepare('SELECT code, title, review_status FROM requirements WHERE id = ?')
      .get(entityId) as { code: string; title: string; review_status: string } | undefined;

    db.prepare(
      `UPDATE requirements
       SET confirmed_version = ?,
           confirmed_at = ?,
           status = CASE WHEN status IN ('idea', 'draft', 'in_review') THEN 'confirmed' ELSE status END,
           review_status = CASE WHEN ? AND review_status IN ('draft', 'organizing') THEN 'ready' ELSE review_status END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextVersion, ts, Number(readyEnabled), ts, entityId);

    afterCommit(db, () => {
      void dispatchOutboundWebhookEvent(db, 'requirement.confirmed', {
        projectId,
        requirementId: entityId,
        code: prevReq?.code ?? '',
        title: prevReq?.title ?? '',
        version: nextVersion,
        actor: confirmedBy,
      });
    });

    if (readyEnabled && prevReq && (prevReq.review_status === 'draft' || prevReq.review_status === 'organizing')) {
      db.prepare(
        `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
         VALUES (?, ?, ?, 'review.status_changed', 'requirement', ?, ?, ?)`
      ).run(
        createId('aud'),
        projectId,
        confirmedBy,
        entityId,
        JSON.stringify({
          kind: 'requirement',
          code: prevReq.code,
          title: prevReq.title,
          from: prevReq.review_status,
          to: 'ready',
          previousStatus: prevReq.review_status,
          reviewStatus: 'ready',
          origin: 'milestone_confirm'
        }),
        ts
      );
    }

    if (!options.skipAutoReleaseLog && prevReq) {
      upsertProjectReleaseLog(db, {
        projectId,
        title: `更新需求 ${prevReq.code} ${prevReq.title}`,
        content: note.trim() || `PRD 定稿发布：${resolvedLabel}（v${nextVersion}）`,
        requirementIds: [entityId],
        pageIds: [],
        publishedAt: ts
      });
      try {
        dispatchRoutedNotification(db, {
          projectId,
          eventKey: 'requirement_updated',
          title: `需求文档更新：${prevReq.code} ${prevReq.title}（v${nextVersion}）`,
          body: note.trim() || `${confirmedBy} 定稿发布了最新 PRD 版本 ${resolvedLabel}`,
          targetTab: 'requirements',
          targetId: entityId,
          entityType: 'requirement',
          entityId
        });
      } catch {
        // best effort
      }
    }
  } else if (entityType === 'page_html') {
    const prevPage = db
      .prepare('SELECT code, title, requirement_id, review_status FROM pages WHERE id = ?')
      .get(entityId) as
      | { code: string; title: string; requirement_id: string; review_status: string }
      | undefined;

    db.prepare(
      `UPDATE pages
       SET confirmed_version = ?,
           confirmed_at = ?,
           review_status = CASE WHEN ? AND review_status IN ('draft', 'organizing') THEN 'ready' ELSE review_status END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextVersion, ts, Number(readyEnabled), ts, entityId);

    let effectivePageCode = prevPage?.code ?? '';
    if (nextVersion > 1) {
      const bumped = bumpPageVersionOnReconfirm(db, entityId, ts);
      if (bumped?.bumped) {
        effectivePageCode = bumped.code;
      }
    }

    if (readyEnabled && prevPage && (prevPage.review_status === 'draft' || prevPage.review_status === 'organizing')) {
      db.prepare(
        `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
         VALUES (?, ?, ?, 'review.status_changed', 'page', ?, ?, ?)`
      ).run(
        createId('aud'),
        projectId,
        confirmedBy,
        entityId,
        JSON.stringify({
          kind: 'page',
          code: effectivePageCode || prevPage.code,
          title: prevPage.title,
          from: prevPage.review_status,
          to: 'ready',
          previousStatus: prevPage.review_status,
          reviewStatus: 'ready',
          origin: 'milestone_confirm'
        }),
        ts
      );
    }

    if (!options.skipAutoReleaseLog && prevPage) {
      const parentReq = db
        .prepare('SELECT id, code, title FROM requirements WHERE id = ?')
        .get(prevPage.requirement_id) as { id: string; code: string; title: string } | undefined;
      const displayCode = effectivePageCode || prevPage.code;
      upsertProjectReleaseLog(db, {
        projectId,
        title: parentReq
          ? `更新原型 ${parentReq.code} · ${displayCode} ${prevPage.title}`
          : `更新原型页面 ${displayCode} ${prevPage.title}`,
        content: note.trim() || `原型页面定稿发布：${resolvedLabel}（v${nextVersion}）`,
        requirementIds: parentReq ? [parentReq.id] : [],
        pageIds: [entityId],
        publishedAt: ts
      });
      try {
        dispatchRoutedNotification(db, {
          projectId,
          eventKey: 'page_updated',
          title: `原型页面更新：${prevPage.code} ${prevPage.title}（v${nextVersion}）`,
          body: note.trim() || `${confirmedBy} 定稿发布了最新原型版本 ${resolvedLabel}`,
          targetTab: 'requirements',
          targetId: entityId,
          entityType: 'page',
          entityId
        });
      } catch {
        // best effort
      }
    }
  }

  db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(ts, projectId);

  db.prepare(
    `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('aud'),
    projectId,
    confirmedBy,
    'milestone.confirm',
    entityType,
    entityId,
    JSON.stringify({
      milestoneId,
      version: nextVersion,
      label: resolvedLabel,
      contentHash: currentRow.content_hash
    }),
    ts
  );

  return {
    id: milestoneId,
    projectId,
    entityType,
    entityId,
    version: nextVersion,
    label: resolvedLabel,
    note,
    contentHash: currentRow.content_hash,
    confirmedBy,
    confirmedAt: ts,
    content: currentRow.content
  };
}

export function confirmMilestone(
  db: DatabaseSync,
  input: ConfirmMilestoneInput
): MilestoneWithContent {
  return runTransaction(db, () => confirmMilestoneInTx(db, input));
}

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

function readCurrentDraft(db: DatabaseSync, type: DraftEntityType, id: string, assetsRoot?: string) {
  const row = db.prepare(`SELECT id AS revision, content, content_hash, note FROM working_drafts
    WHERE entity_type=? AND entity_id=? AND slot='current'`).get(type, id) as
    { revision: string; content: string; content_hash: string; note: string } | undefined;
  if (row || type !== 'page_html' || !assetsRoot) return row;
  const file = readAssetDraft(db, id, assetsRoot);
  return file && { revision: 'file:' + file.contentHash, content: file.content, content_hash: file.contentHash, note: file.note };
}

function finalizationBasis(db: DatabaseSync, type: DraftEntityType, id: string, draft: ReturnType<typeof readCurrentDraft>, assetsRoot?: string, sharedFiles?: SharedPackageFiles) {
  const bundle = type === 'page_html'
    ? pagePackageFingerprint(db, assetsRoot ?? resolveAssetsRootDir(db.location()), id, draft?.content, sharedFiles) : null;
  const entryFile = type === 'page_html' ? String(db.prepare('SELECT entry_file FROM pages WHERE id=?').get(id)?.entry_file || 'index.html') : null;
  const packageHash = bundle?.hash ?? null;
  const revision = draft && entryFile
    ? 'pkg:' + sha256(JSON.stringify([draft.revision, draft.content_hash, packageHash, entryFile]))
    : draft?.revision ?? null;
  return { revision, packageHash, entryFile, files: bundle?.files, warning: bundle?.dynamic ? '含动态加载的资源，无法自动核对' : undefined };
}

function milestoneDecision(draftHash: string | null, latest: { content_hash: string; version: number; package_hash?: string | null; frozen_entry?: string | null } | undefined,
  currentVersion: number, packageHash: string | null, entryFile: string | null): AcceptanceDecision {
  if (!draftHash) {
    return currentVersion
      ? { action: 'keep', resultVersion: currentVersion, actionLabel: '保持版本' }
      : { action: 'no_draft', resultVersion: 0, actionLabel: '无草稿' };
  }
  if (latest?.content_hash === draftHash && (latest.package_hash ?? null) === packageHash && (!latest.frozen_entry || latest.frozen_entry === entryFile)) {
    return { action: 'reuse', resultVersion: latest.version, actionLabel: `复用 v${latest.version}` };
  }
  const version = (latest?.version ?? 0) + 1;
  return { action: 'new', resultVersion: version, actionLabel: `新建 v${version}` };
}

export function previewMilestone(db: DatabaseSync, type: DraftEntityType, id: string, currentVersion: number, assetsRoot?: string, sharedFiles?: SharedPackageFiles) {
  const draft = readCurrentDraft(db, type, id, assetsRoot);
  const basis = finalizationBasis(db, type, id, draft, assetsRoot, sharedFiles);
  const latest = db.prepare(`SELECT version, content_hash, CASE WHEN json_valid(summary_json) THEN json_extract(summary_json, '$.packageHash') END AS package_hash, CASE WHEN json_valid(summary_json) THEN json_extract(summary_json,'$.entryFile') END AS frozen_entry FROM milestones WHERE entity_type=? AND entity_id=?
    ORDER BY version DESC LIMIT 1`).get(type, id) as { version: number; content_hash: string } | undefined;
  return {
    ...milestoneDecision(draft?.content_hash ?? null, latest, currentVersion, basis.packageHash, basis.entryFile),
    ...(basis.warning ? { resourceWarning: basis.warning } : {}),
    draftRevision: basis.revision,
    draftHash: draft?.content_hash ?? null
  };
}

export function requirementChecklist(db: DatabaseSync, requirementId: string, assetsRoot: string, sharedFiles: SharedPackageFiles = new Map()): FinalizationItem[] {
  const req = db.prepare('SELECT id, code, title, confirmed_version FROM requirements WHERE id=? AND deleted_at IS NULL').get(requirementId);
  if (!req) throw new DraftError(404, 'Requirement not found');
  const pages = db.prepare(`SELECT id, code, title, confirmed_version FROM pages
    WHERE requirement_id=? AND deleted_at IS NULL ORDER BY sort_order, created_at, id`).all(requirementId);
  return [req, ...pages].map((row, i) => {
    const entityType = i === 0 ? 'requirement_prd' : 'page_html';
    const entityId = String(row.id);
    const decision = previewMilestone(db, entityType, entityId, Number(row.confirmed_version), assetsRoot, sharedFiles);
    return { entityType, entityId, code: String(row.code), title: String(row.title), revision: decision.draftRevision,
      ...(decision.resourceWarning ? { resourceWarning: decision.resourceWarning } : {}),
      version: decision.resultVersion, action: decision.action === 'new' || decision.action === 'reuse' ? decision.action : 'skip',
      reason: [decision.action === 'new' ? '草稿尚未定稿' : decision.action === 'reuse' ? '与最新定稿内容相同' : '无当前草稿', decision.resourceWarning].filter(Boolean).join('；') };
  });
}

export class ChecklistConflict extends DraftError {
  constructor(readonly changes: Array<{ change: 'added' | 'removed' | 'changed'; item: FinalizationItem }>) {
    super(409, '定稿清单已变化，请重新核对');
  }
}

function verifyChecklist(expected: FinalizationItem[] | undefined, current: FinalizationItem[]) {
  if (!Array.isArray(expected) || expected.some(item => !item || typeof item.entityId !== 'string'))
    throw new DraftError(400, '请提交预览返回的 checklist');
  const key = (i: FinalizationItem) => i.entityType + ':' + i.entityId;
  const before = new Map(expected.map(i => [key(i), i]));
  if (before.size !== expected.length) throw new DraftError(400, '定稿清单含有重复对象');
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
  requirementId: string; summaryNote?: string; confirmedBy?: string; checklist?: FinalizationItem[]; assetsRootDir: string;
}): BatchConfirmRequirementResult {
  const { requirementId, summaryNote = '', confirmedBy = 'pm' } = input;
  return runTransaction(db, () => {
    const sharedFiles: SharedPackageFiles = new Map();
    const checklist = requirementChecklist(db, requirementId, input.assetsRootDir, sharedFiles);
    verifyChecklist(input.checklist, checklist);
    const reqRow = checklist[0];
    const projectRow = db.prepare(`SELECT p.id, p.name, p.public_domain FROM projects p
      JOIN requirements r ON r.project_id=p.id WHERE r.id=?`).get(requirementId) as {id: string; name: string; public_domain: string | null};
    const milestones: MilestoneWithContent[] = [];
    const confirmedPageIds: string[] = [];
    for (const item of checklist) {
      if (item.action === 'skip') continue;
      const milestone = confirmMilestoneInTx(db, { projectId: projectRow.id, entityType: item.entityType,
        entityId: item.entityId, expectedFinalizationRevision: item.revision, assetsRootDir: input.assetsRootDir, note: summaryNote, confirmedBy },
        { skipAutoReleaseLog: true, sharedFiles });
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

/** Current work lists exclude milestones whose owning project, requirement or page was retired. */
export const liveMilestoneOwnerSql = `EXISTS (SELECT 1 FROM projects p WHERE p.id=m.project_id AND p.deleted_at IS NULL)
  AND (m.entity_type!='requirement_prd' OR EXISTS (SELECT 1 FROM requirements r
    WHERE r.project_id=m.project_id AND r.id=m.entity_id AND r.deleted_at IS NULL))
  AND (m.entity_type!='page_html' OR EXISTS (SELECT 1 FROM pages pg JOIN requirements r ON r.id=pg.requirement_id
    WHERE pg.id=m.entity_id AND pg.project_id=m.project_id AND r.project_id=m.project_id AND pg.deleted_at IS NULL AND r.deleted_at IS NULL))`;

export function listMilestones(
  db: DatabaseSync,
  filters: { projectId?: string; entityType?: string; entityId?: string; scope?: Set<string> }
): MilestoneWithContent[] {
  const clauses: string[] = [];
  const params: Array<string> = [];

  clauses.push(liveMilestoneOwnerSql);
  const scope = projectScopeSql(filters.scope, 'project_id');
  clauses.push(scope.sql);
  params.push(...scope.params);
  if (filters.projectId) {
    clauses.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.entityType) {
    clauses.push('entity_type = ?');
    params.push(filters.entityType);
  }
  if (filters.entityId) {
    clauses.push('entity_id = ?');
    params.push(filters.entityId);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT id, project_id, entity_type, entity_id, version, label, note, content, content_hash, confirmed_by, confirmed_at
       FROM milestones m
       ${where}
       ORDER BY confirmed_at DESC, version DESC`
    )
    .all(...params) as Array<{
    id: string;
    project_id: string;
    entity_type: 'requirement_prd' | 'page_html' | 'review_snapshot';
    entity_id: string;
    version: number;
    label: string;
    note: string;
    content: string;
    content_hash: string;
    confirmed_by: string;
    confirmed_at: string;
  }>;

  return rows.map(r => ({
    id: r.id,
    projectId: r.project_id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    version: r.version,
    label: r.label,
    note: r.note,
    contentHash: r.content_hash,
    confirmedBy: r.confirmed_by,
    confirmedAt: r.confirmed_at,
    content: r.content
  }));
}
