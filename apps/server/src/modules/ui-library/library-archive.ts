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
 *
 * Values are kept byte for byte: text is read as its stored bytes and written as a JSON string only
 * when it is valid UTF-8 (a byte-order mark included); otherwise, and for blobs, integers beyond
 * double precision and non-finite reals, the value is a one-key object (`$text_base64`,
 * `$blob_base64`, `$integer`, `$real`). Rows are read one at a time and the document is compressed
 * in batches (concatenated gzip members), so memory does not grow with the number of rows.
 */
const LIBRARY_ARCHIVE_DAYS = 90;
/**
 * What the delete may archive in one go; above either the delete is refused and nothing changes. The
 * archive runs on the request thread inside the write transaction, so rows (the dominant cost, about
 * 16 µs each) are capped to keep it well under a second; real libraries hold a few hundred rows.
 */
const MAX_ARCHIVE_SOURCE_BYTES = 32 * 1024 * 1024;
const MAX_ARCHIVE_ROWS = 20_000;
const BATCH_BYTES = 1024 * 1024;

export class LibraryArchiveTooLargeError extends Error {
  constructor(readonly sourceBytes: number, readonly rows: number) {
    super(`界面库过大（约 ${Math.round(sourceBytes / 1048576)} MB、${rows} 条记录），无法自动归档，产品端未删除。请联系管理员处理。`);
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

function columnsOf(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>).map(c => c.name);
}

/** Bytes of every column the archive would hold, measured in SQL before anything is loaded. */
function sourceBytes(db: DatabaseSync, endpointId: string): number {
  let total = 0;
  for (const { table, where } of ARCHIVED_TABLES) {
    const columns = columnsOf(db, table).map(c => `COALESCE(length(CAST("${c}" AS BLOB)), 0)`);
    const row = db.prepare(`SELECT COALESCE(SUM(${columns.join(' + ')}), 0) AS n FROM ${table} WHERE ${where}`).get(endpointId) as { n: number };
    total += Number(row.n);
  }
  return total;
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function archivedValue(type: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (type === 'text') {
    const bytes = value as Uint8Array;
    try {
      return utf8.decode(bytes);
    } catch {
      return { $text_base64: Buffer.from(bytes).toString('base64') };
    }
  }
  if (type === 'blob') return { $blob_base64: Buffer.from(value as Uint8Array).toString('base64') };
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : { $integer: value.toString() };
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return { $real: String(value) };
  return value;
}

/** Each stored row of `table` matching `where`, in rowid order, with every value kept as stored. */
function* storedRows(db: DatabaseSync, table: string, where: string, param: string): Generator<Record<string, unknown>> {
  const columns = columnsOf(db, table);
  const select = columns.flatMap((c, i) => [
    `typeof("${c}") AS "t${i}"`,
    `CASE WHEN typeof("${c}") IN ('text', 'blob') THEN CAST("${c}" AS BLOB) ELSE "${c}" END AS "v${i}"`
  ]);
  const statement = db.prepare(`SELECT ${select.join(', ')} FROM ${table} WHERE ${where} ORDER BY rowid`);
  statement.setReadBigInts(true);
  for (const raw of statement.iterate(param) as Iterable<Record<string, unknown>>) {
    const row: Record<string, unknown> = {};
    columns.forEach((c, i) => { row[c] = archivedValue(String(raw[`t${i}`]), raw[`v${i}`]); });
    yield row;
  }
}

/** Writes the document in batches: hashed as written, compressed one gzip member per batch. */
class ArchiveWriter {
  private readonly hash = createHash('sha256');
  private readonly members: Buffer[] = [];
  private batch: string[] = [];
  private batchLength = 0;
  bytes = 0;

  write(text: string): void {
    this.batch.push(text);
    this.batchLength += text.length;
    if (this.batchLength >= BATCH_BYTES) this.flush();
  }

  private flush(): void {
    if (!this.batch.length) return;
    const chunk = Buffer.from(this.batch.join(''), 'utf8');
    this.batch = [];
    this.batchLength = 0;
    this.bytes += chunk.length;
    this.hash.update(chunk);
    this.members.push(gzipSync(chunk));
  }

  finish(): { payload: Buffer; sha256: string; bytes: number } {
    this.flush();
    return { payload: Buffer.concat(this.members), sha256: this.hash.digest('hex'), bytes: this.bytes };
  }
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
  // Display fields only (the archived endpoint row keeps the stored values); read as text whatever
  // their storage class, so an old row with a blob code still lists and downloads.
  const endpointRow = db.prepare(`SELECT id, COALESCE(CAST(code AS TEXT), '') AS code, COALESCE(CAST(name AS TEXT), '') AS name
    FROM endpoints WHERE id = ? AND project_id = ?`).get(endpointId, projectId) as
    | { id: string; code: string; name: string }
    | undefined;
  if (!endpointRow) return null;
  const counted = ARCHIVED_TABLES.map(({ table, where }) =>
    Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(endpointId) as { n: number }).n));
  if (counted.every(n => n === 0)) return null;
  const bytes = sourceBytes(db, endpointId);
  const rows = counted.reduce((a, b) => a + b, 0);
  if (bytes > MAX_ARCHIVE_SOURCE_BYTES || rows > MAX_ARCHIVE_ROWS) throw new LibraryArchiveTooLargeError(bytes, rows);
  purgeExpired(db);
  const createdAt = nowIso();
  const writer = new ArchiveWriter();
  const [endpoint] = storedRows(db, 'endpoints', 'id = ?', endpointId);
  writer.write(`{"format":"persim-ui-library-archive","formatVersion":1,"archivedAt":${JSON.stringify(createdAt)},"endpoint":${JSON.stringify(endpoint)},"tables":{`);
  let publishedVersion = 0;
  ARCHIVED_TABLES.forEach(({ table, where }, t) => {
    writer.write(`${t ? ',' : ''}${JSON.stringify(table)}:[`);
    let first = true;
    for (const row of storedRows(db, table, where, endpointId)) {
      if (table === 'ui_libraries' && first) publishedVersion = Number(row.published_version ?? 0) || 0;
      writer.write(`${first ? '' : ','}${JSON.stringify(row)}`);
      first = false;
    }
    writer.write(']');
  });
  writer.write('}}');
  const { payload, sha256, bytes: sizeBytes } = writer.finish();
  const summary: UiLibraryArchiveSummary = {
    id: `ula_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    endpointCode: endpointRow.code,
    endpointName: endpointRow.name,
    publishedVersion,
    itemCount: counted[1],
    gapCount: counted[3],
    sizeBytes,
    deletedBy,
    createdAt,
    expiresAt: new Date(Date.parse(createdAt) + LIBRARY_ARCHIVE_DAYS * 86_400_000).toISOString()
  };
  db.prepare(
    `INSERT INTO ui_library_archives (id, project_id, endpoint_id, endpoint_code, endpoint_name, published_version,
       item_count, gap_count, payload_gz, size_bytes, sha256, deleted_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    summary.id, projectId, endpointRow.id, summary.endpointCode, summary.endpointName, summary.publishedVersion,
    summary.itemCount, summary.gapCount, payload, summary.sizeBytes, sha256, deletedBy, summary.createdAt, summary.expiresAt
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
): { summary: UiLibraryArchiveSummary; payload: Buffer } | null {
  purgeExpired(db);
  const row = db.prepare(`SELECT ${SUMMARY_COLUMNS}, payload_gz, sha256 FROM ui_library_archives WHERE id = ? AND project_id = ? AND expires_at > ?`)
    .get(archiveId, projectId, nowIso()) as unknown as (ArchiveRow & { payload_gz: Uint8Array; sha256: string }) | undefined;
  if (!row) return null;
  // One gzip member per batch; gunzip reads the concatenated members as one stream.
  const payload = gunzipSync(row.payload_gz);
  if (createHash('sha256').update(payload).digest('hex') !== row.sha256) throw new Error('界面库归档校验失败');
  return { summary: mapSummary(row), payload };
}
