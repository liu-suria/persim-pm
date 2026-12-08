import type { DatabaseSync } from 'node:sqlite';
import { gradePrdMarkdown, type DraftEntityType, type DraftPair, type PrdGradeResult } from '@persim/shared';
import { runTransaction } from '../../db/connection.js';
import { createId, nowIso, sha256 } from '../../utils/ids.js';
import { readPageFile } from '../../utils/safe-file.js';
import { readHead } from '../prototype-v2/heads.js';
import { readPackageFile } from '../prototype-v2/package-store.js';
import { CommandError } from '../../utils/command.js';
import { rejectLegacyPageWrite } from '../prototype-v2/legacy-write-guard.js';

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

function draftDigest(row: { content_hash: string; content: string }) {
  return row.content_hash || sha256(row.content);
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
          contentHash: draftDigest(currentRow),
          note: currentRow.note,
          updatedBy: currentRow.updated_by,
          updatedAt: currentRow.updated_at
        }
      : null,
    previous: previousRow
      ? {
          content: previousRow.content,
          contentHash: draftDigest(previousRow),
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
  if (type === 'page_html') {
    // A v2 page is read only from its head package; a legacy draft row or page folder left behind is stale,
    // and its "previous" slot cannot be restored (legacy writes are refused on v2 pages).
    const head = readHead(db, id);
    const index = head ? readPackageFile(db, head.draft_package_id, 'index.html') : null;
    if (head && index) {
      const content = new TextDecoder().decode(index.bytes);
      return {
        entityType: type,
        entityId: id,
        revision: `v2:${head.revision}`,
        current: { content, contentHash: sha256(content), note: '', updatedBy: head.updated_by, updatedAt: head.updated_at },
        previous: null,
      };
    }
  }
  const pair = getDraftPair(db, type, id);
  if (!pair.current && type === 'page_html') {
    const current = readAssetDraft(db, id, assetsRoot);
    if (current) return { ...pair, current, revision: 'file:' + current.contentHash };
  }
  return pair;
}

export interface DraftPrecondition {
  expectedRevision?: string | null;
  assetsRootDir?: string;
}

export function externalDraftPrecondition(revision: unknown, assetsRootDir: string): DraftPrecondition {
  if (revision !== undefined && revision !== null && (typeof revision !== 'string' || !revision.trim())) {
    throw new CommandError('草稿版本无效', 400);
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
    throw new CommandError('草稿版本已变化，请核对最新稿后重试。', 409);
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
    // Page content is atomic v2 only; a legacy page_html draft is never written (refused and audited).
    if (entityType === 'page_html') rejectLegacyPageWrite(db, entityId, updatedBy);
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
    if (base && draftDigest(base) !== contentHash) {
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
        draftDigest(base),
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
    } else if (existingCurrent) {
      // Identical content: update metadata only, do NOT overwrite previous
      db.prepare(
        `UPDATE working_drafts
         SET id = ?, content_hash = ?, note = ?, updated_by = ?, updated_at = ?
         WHERE entity_type = ? AND entity_id = ? AND slot = 'current'`
      ).run(createId('drf'), contentHash, note, updatedBy, ts, entityType, entityId);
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
    // Page content is atomic v2 only; a legacy page_html draft is never written (refused and audited).
    if (entityType === 'page_html') rejectLegacyPageWrite(db, entityId, updatedBy);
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
      throw new CommandError('没有可恢复的上一版工作草稿', 404);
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
      draftDigest(previousRow),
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
        draftDigest(currentRow),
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

export function readCurrentDraft(db: DatabaseSync, type: DraftEntityType, id: string, assetsRoot?: string) {
  if (type === 'page_html') {
    const head = readHead(db, id);
    if (head) {
      const index = readPackageFile(db, head.draft_package_id, 'index.html');
      if (index) {
        const content = new TextDecoder().decode(index.bytes);
        return { revision: `v2:${head.revision}`, content, content_hash: sha256(content), note: '' };
      }
    }
  }
  const row = db.prepare(`SELECT id AS revision, content, content_hash, note FROM working_drafts
    WHERE entity_type=? AND entity_id=? AND slot='current'`).get(type, id) as
    { revision: string; content: string; content_hash: string; note: string } | undefined;
  // Older draft rows may have no digest. Derive the same identity as a fresh save
  // without rewriting the user's working slot or changing its revision.
  if (row) return { ...row, content_hash: draftDigest(row) };
  if (type !== 'page_html' || !assetsRoot) return undefined;
  const file = readAssetDraft(db, id, assetsRoot);
  return file && { revision: 'file:' + file.contentHash, content: file.content, content_hash: file.contentHash, note: file.note };
}

/**
 * Old legacy HTML of a page without a v2 head: its current draft row, its page folder, else its latest
 * milestone. Migration input only (a copy or upgrade converts it into a v2 head); never written back.
 */
export function readLegacyPageHtml(db: DatabaseSync, pageId: string, assetsRoot: string): string | undefined {
  const current = readCurrentDraft(db, 'page_html', pageId, assetsRoot);
  if (current) return current.content;
  const latest = db
    .prepare("SELECT content FROM milestones WHERE entity_type = 'page_html' AND entity_id = ? ORDER BY version DESC LIMIT 1")
    .get(pageId) as { content: string } | undefined;
  return latest ? String(latest.content) : undefined;
}
