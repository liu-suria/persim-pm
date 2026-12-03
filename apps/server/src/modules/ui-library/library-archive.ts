import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { UiLibraryArchiveSummary } from '@persim/shared';
import { nowIso } from '../../utils/ids.js';

/**
 * ADR-025: deleting an endpoint keeps its whole UI library on the server for 90 days, written in
 * the same transaction as the delete. The archive is every row of the four tables the delete
 * cascades through, column for column (release notes, publishers, contracts, resolution times),
 * read without parsing anything, so a malformed stored snapshot is kept as stored rather than
 * dropped. Expired archives are dropped whenever archives are written or read, and nothing reads
 * past expires_at.
 */
const LIBRARY_ARCHIVE_DAYS = 90;
/** Raw text the delete may archive in one go; above it the delete is refused and nothing changes. */
const MAX_ARCHIVE_SOURCE_BYTES = 32 * 1024 * 1024;

export class LibraryArchiveTooLargeError extends Error {
  constructor(readonly sourceBytes: number) {
    super(`界面库过大（约 ${Math.round(sourceBytes / 1048576)} MB），无法自动归档，产品端未删除。请先在界面库页导出全部版本，再联系管理员处理。`);
  }
}

const ARCHIVED_TABLES = [
  { table: 'ui_libraries', where: 'endpoint_id = ?' },
  { table: 'ui_library_items', where: 'library_id IN (SELECT id FROM ui_libraries WHERE endpoint_id = ?)' },
  { table: 'ui_library_versions', where: 'library_id IN (SELECT id FROM ui_libraries WHERE endpoint_id = ?)' },
  { table: 'ui_library_gaps', where: 'endpoint_id = ?' }
] as const;

function purgeExpired(db: DatabaseSync): void {
  db.prepare('DELETE FROM ui_library_archives WHERE expires_at <= ?').run(nowIso());
}

/** Bytes of every text column the archive would hold, measured in SQL before anything is loaded. */
function sourceBytes(db: DatabaseSync, endpointId: string): number {
  let total = 0;
  for (const { table, where } of ARCHIVED_TABLES) {
    const columns = (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>)
      .map(c => `COALESCE(length(CAST("${c.name}" AS BLOB)), 0)`);
    const row = db.prepare(`SELECT COALESCE(SUM(${columns.join(' + ')}), 0) AS n FROM ${table} WHERE ${where}`).get(endpointId) as { n: number };
    total += Number(row.n);
  }
  return total;
}

/**
 * Archives everything the endpoint's delete would cascade away from the UI library tables. Call
 * inside the transaction that deletes the endpoint; returns null when there is nothing to lose.
 * Throws LibraryArchiveTooLargeError (rolling the transaction back) above the size cap.
 */
export function archiveEndpointLibrary(
  db: DatabaseSync,
  projectId: string,
  endpointId: string,
  deletedBy: string
): UiLibraryArchiveSummary | null {
  const endpoint = db.prepare('SELECT * FROM endpoints WHERE id = ? AND project_id = ?').get(endpointId, projectId) as
    | (Record<string, unknown> & { id: string; code: string; name: string })
    | undefined;
  if (!endpoint) return null;
  const tables: Record<string, unknown[]> = {};
  const counted = ARCHIVED_TABLES.map(({ table, where }) =>
    Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(endpointId) as { n: number }).n));
  if (counted.every(n => n === 0)) return null;
  const bytes = sourceBytes(db, endpointId);
  if (bytes > MAX_ARCHIVE_SOURCE_BYTES) throw new LibraryArchiveTooLargeError(bytes);
  for (const { table, where } of ARCHIVED_TABLES) {
    tables[table] = db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`).all(endpointId);
  }
  purgeExpired(db);
  const createdAt = nowIso();
  const json = JSON.stringify({
    format: 'persim-ui-library-archive',
    formatVersion: 1,
    archivedAt: createdAt,
    endpoint,
    tables
  });
  const library = (tables.ui_libraries[0] ?? null) as { published_version?: number } | null;
  const summary: UiLibraryArchiveSummary = {
    id: `ula_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    endpointCode: endpoint.code,
    endpointName: endpoint.name,
    publishedVersion: Number(library?.published_version ?? 0),
    itemCount: tables.ui_library_items.length,
    gapCount: tables.ui_library_gaps.length,
    sizeBytes: Buffer.byteLength(json),
    deletedBy,
    createdAt,
    expiresAt: new Date(Date.parse(createdAt) + LIBRARY_ARCHIVE_DAYS * 86_400_000).toISOString()
  };
  db.prepare(
    `INSERT INTO ui_library_archives (id, project_id, endpoint_id, endpoint_code, endpoint_name, published_version,
       item_count, gap_count, payload_gz, size_bytes, sha256, deleted_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    summary.id, projectId, endpoint.id, summary.endpointCode, summary.endpointName, summary.publishedVersion,
    summary.itemCount, summary.gapCount, gzipSync(json), summary.sizeBytes,
    createHash('sha256').update(json).digest('hex'), deletedBy, summary.createdAt, summary.expiresAt
  );
  return summary;
}

interface ArchiveRow {
  id: string;
  endpoint_code: string;
  endpoint_name: string;
  published_version: number;
  item_count: number;
  gap_count: number;
  size_bytes: number;
  deleted_by: string;
  created_at: string;
  expires_at: string;
}

const SUMMARY_COLUMNS = `id, endpoint_code, endpoint_name, published_version, item_count, gap_count, size_bytes,
  deleted_by, created_at, expires_at`;

function mapSummary(row: ArchiveRow): UiLibraryArchiveSummary {
  return {
    id: row.id,
    endpointCode: row.endpoint_code,
    endpointName: row.endpoint_name,
    publishedVersion: row.published_version,
    itemCount: row.item_count,
    gapCount: row.gap_count,
    sizeBytes: row.size_bytes,
    deletedBy: row.deleted_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  };
}

export function listLibraryArchives(db: DatabaseSync, projectId: string): UiLibraryArchiveSummary[] {
  purgeExpired(db);
  return (db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM ui_library_archives WHERE project_id = ? AND expires_at > ? ORDER BY created_at DESC, id DESC`)
    .all(projectId, nowIso()) as unknown as ArchiveRow[]).map(mapSummary);
}

/** The archived document as it was written, or null if it is not this project's or has expired. */
export function readLibraryArchive(
  db: DatabaseSync,
  projectId: string,
  archiveId: string
): { summary: UiLibraryArchiveSummary; json: string } | null {
  purgeExpired(db);
  const row = db.prepare(`SELECT ${SUMMARY_COLUMNS}, payload_gz, sha256 FROM ui_library_archives WHERE id = ? AND project_id = ? AND expires_at > ?`)
    .get(archiveId, projectId, nowIso()) as unknown as (ArchiveRow & { payload_gz: Uint8Array; sha256: string }) | undefined;
  if (!row) return null;
  const json = gunzipSync(row.payload_gz).toString('utf8');
  if (createHash('sha256').update(json).digest('hex') !== row.sha256) throw new Error('界面库归档校验失败');
  return { summary: mapSummary(row), json };
}
