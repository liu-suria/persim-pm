import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from './connection.js';

/** Highest number a bundle may carry; far above any real history, far below integer limits. */
export const MAX_FLOW_VERSION_NO = 1_000_000;

/**
 * Each requirement flow bound to a main flow carries a permanent version number
 * (`requirement_flows.version_no`). It is assigned once, when the flow joins its main flow, as
 * one more than the highest number that main flow has ever handed out to a remaining row, so
 * reordering, trashing, restoring or binding an older requirement never renumbers published
 * versions. Rows that predate the column are numbered once in requirement-code order, which is
 * the order the numbers were shown in before they were stored.
 */
export function ensureFlowVersionNumbers(db: DatabaseSync): void {
  // Backfill and trigger land together, so a flow bound by another connection in between can
  // never be left without a number.
  if (db.isTransaction) install(db);
  else runTransaction(db, () => install(db));
}

function install(db: DatabaseSync): void {
  const hasColumn = (db.prepare("SELECT 1 FROM pragma_table_info('requirement_flows') WHERE name = 'version_no'").get());
  if (!hasColumn) db.exec('ALTER TABLE requirement_flows ADD COLUMN version_no INTEGER');

  const pending = db.prepare(
    `SELECT f.id, f.project_flow_id, f.created_at, COALESCE(r.code, '') AS req_code
     FROM requirement_flows f LEFT JOIN requirements r ON r.id = f.requirement_id
     WHERE f.project_flow_id IS NOT NULL AND f.version_no IS NULL`
  ).all() as Array<{ id: string; project_flow_id: string; created_at: string; req_code: string }>;
  if (pending.length > 0) {
    pending.sort((a, b) =>
      a.req_code.localeCompare(b.req_code, 'en', { numeric: true }) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const highest = db.prepare('SELECT COALESCE(MAX(version_no), 0) AS n FROM requirement_flows WHERE project_flow_id = ?');
    const assign = db.prepare('UPDATE requirement_flows SET version_no = ? WHERE id = ?');
    const next = new Map<string, number>();
    for (const row of pending) {
      const n = (next.get(row.project_flow_id) ?? (highest.get(row.project_flow_id) as { n: number }).n) + 1;
      next.set(row.project_flow_id, n);
      assign.run(n, row.id);
    }
  }

  // Recreated every time so a database that ran an earlier definition gets the current one.
  // Numbers stop at MAX_FLOW_VERSION_NO, the same bound bundles are checked against, so anything
  // this database exports can be imported again.
  db.exec('DROP TRIGGER IF EXISTS requirement_flows_version_no');
  db.exec(`CREATE TRIGGER requirement_flows_version_no AFTER INSERT ON requirement_flows
    WHEN NEW.project_flow_id IS NOT NULL AND NEW.version_no IS NULL
    BEGIN
      SELECT RAISE(ABORT, '主流程版本号已达上限')
        WHERE (SELECT COALESCE(MAX(version_no), 0) FROM requirement_flows WHERE project_flow_id = NEW.project_flow_id) >= ${MAX_FLOW_VERSION_NO};
      UPDATE requirement_flows SET version_no = (
        SELECT COALESCE(MAX(version_no), 0) + 1 FROM requirement_flows WHERE project_flow_id = NEW.project_flow_id
      ) WHERE id = NEW.id;
    END`);
}
