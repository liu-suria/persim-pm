import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { UiLibraryArchiveSummary } from '@persim/shared';
import { nowIso } from '../../utils/ids.js';
import { backupEndpointLibrary } from './library-runtime.js';
import { loadEndpoint } from './library-store.js';

/**
 * ADR-025: deleting an endpoint keeps its whole UI library (draft, every published version, gap
 * records) on the server for 90 days, written in the same transaction as the delete, so nothing
 * written up to the delete is lost and nothing depends on the browser saving a file. The archive
 * holds the same document as the "all versions" export. Expired archives are dropped whenever
 * archives are written or read; nothing reads past expires_at.
 */
const LIBRARY_ARCHIVE_DAYS = 90;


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

function purgeExpired(db: DatabaseSync): void {
  db.prepare('DELETE FROM ui_library_archives WHERE expires_at <= ?').run(nowIso());
}

/**
 * Archives the endpoint's library. Call inside the transaction that deletes the endpoint; returns
 * null when the endpoint has no library and no gap records (nothing would be lost).
 */
export function archiveEndpointLibrary(
  db: DatabaseSync,
  projectId: string,
  endpointId: string,
  deletedBy: string
): UiLibraryArchiveSummary | null {
  const endpoint = loadEndpoint(db, projectId, endpointId);
  if (!endpoint) return null;
  const backup = backupEndpointLibrary(db, endpoint) as { draft: unknown; versions: unknown[]; gaps: unknown[] };
  if (!backup.draft && backup.versions.length === 0 && backup.gaps.length === 0) return null;
  const counts = db.prepare(
    `SELECT COALESCE(MAX(l.published_version), 0) AS published,
       (SELECT COUNT(*) FROM ui_library_items i JOIN ui_libraries x ON x.id = i.library_id WHERE x.endpoint_id = ?) AS items
     FROM ui_libraries l WHERE l.endpoint_id = ?`
  ).get(endpoint.id, endpoint.id) as { published: number; items: number };
  purgeExpired(db);
  const json = JSON.stringify(backup);
  const createdAt = nowIso();
  const summary: UiLibraryArchiveSummary = {
    id: `ula_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    endpointCode: endpoint.code,
    endpointName: endpoint.name,
    publishedVersion: Number(counts.published),
    itemCount: Number(counts.items),
    gapCount: backup.gaps.length,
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
  return (db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM ui_library_archives WHERE project_id = ? ORDER BY created_at DESC, id DESC`)
    .all(projectId) as unknown as ArchiveRow[]).map(mapSummary);
}

/** The archived document as it was written, or null if it is not this project's or has expired. */
export function readLibraryArchive(
  db: DatabaseSync,
  projectId: string,
  archiveId: string
): { summary: UiLibraryArchiveSummary; json: string } | null {
  purgeExpired(db);
  const row = db.prepare(`SELECT ${SUMMARY_COLUMNS}, payload_gz, sha256 FROM ui_library_archives WHERE id = ? AND project_id = ?`)
    .get(archiveId, projectId) as unknown as (ArchiveRow & { payload_gz: Uint8Array; sha256: string }) | undefined;
  if (!row) return null;
  const json = gunzipSync(row.payload_gz).toString('utf8');
  if (createHash('sha256').update(json).digest('hex') !== row.sha256) throw new Error('界面库归档校验失败');
  return { summary: mapSummary(row), json };
}
