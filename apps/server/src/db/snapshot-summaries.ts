import type { DatabaseSync } from 'node:sqlite';

export function snapshotListDiff(diff: Record<string, unknown>) {
  const length = (key: string) => {
    const value = diff[key];
    return Array.isArray(value) ? value.length : Number(value ?? 0);
  };
  const counts: Record<string, number> = {};
  for (const kind of ['added', 'changed', 'removed']) {
    if (kind + 'Requirements' in diff || kind + 'Pages' in diff) {
      counts[kind] = length(kind + 'Requirements') + length(kind + 'Pages');
    } else if (kind in diff) counts[kind] = length(kind);
  }
  return counts;
}

// Retry incomplete rows on startup, independent of migration receipts and release operations.
export function backfillSnapshotSummaries(db: DatabaseSync) {
  const pending = db.prepare('SELECT id FROM review_snapshots WHERE list_diff_json IS NULL AND id > ? ORDER BY id LIMIT 64');
  const read = db.prepare('SELECT manifest_json, diff_summary_json FROM review_snapshots WHERE id=?');
  const save = db.prepare('UPDATE review_snapshots SET requirement_count=?, page_count=?, list_diff_json=? WHERE id=? AND list_diff_json IS NULL');
  let cursor = '';
  for (;;) {
    const ids = pending.all(cursor);
    if (!ids.length) return;
    for (const row of ids) {
      cursor = String(row.id);
      try {
        const snapshot = read.get(cursor);
        if (!snapshot) continue;
        const manifest = JSON.parse(String(snapshot.manifest_json));
        const diff = JSON.parse(String(snapshot.diff_summary_json));
        save.run(manifest.requirements?.length ?? 0, manifest.pages?.length ?? 0, JSON.stringify(snapshotListDiff(diff)), cursor);
      } catch {
        // A damaged legacy record or a failed write stays pending for the next run.
      }
    }
  }
}
