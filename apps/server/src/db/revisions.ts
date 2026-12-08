import type { DatabaseSync } from 'node:sqlite';

/**
 * Cheap change counters maintained by SQLite triggers.
 *
 * Hot paths (host isolation guard, status/dictionary lookups) cache parsed data per
 * connection and only re-read when the matching counter moved. Triggers catch every
 * writer (REST, MCP, dev gateway, seed, ops restore scripts) without call-site hooks.
 */
export type RevisionKey = 'projects_host' | 'project_config';

const CONFIG_KINDS = "('status_config', 'project_dictionary')";

export function ensureRevisionTriggers(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS runtime_revisions (
      key TEXT PRIMARY KEY,
      rev INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO runtime_revisions (key, rev) VALUES ('projects_host', 0), ('project_config', 0);

    CREATE TRIGGER IF NOT EXISTS trg_rev_projects_ins AFTER INSERT ON projects
    BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'projects_host'; END;
    CREATE TRIGGER IF NOT EXISTS trg_rev_projects_del AFTER DELETE ON projects
    BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'projects_host'; END;
    CREATE TRIGGER IF NOT EXISTS trg_rev_projects_upd
    AFTER UPDATE OF slug, name, public_domain, status, deleted_at ON projects
    BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'projects_host'; END;

    DROP TRIGGER IF EXISTS trg_rev_specs_ins;
    DROP TRIGGER IF EXISTS trg_rev_specs_del;
    DROP TRIGGER IF EXISTS trg_rev_specs_upd;

    CREATE TRIGGER IF NOT EXISTS trg_rev_std_overrides_ins AFTER INSERT ON project_standard_overrides
    WHEN NEW.kind IN ${CONFIG_KINDS}
    BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'project_config'; END;
    CREATE TRIGGER IF NOT EXISTS trg_rev_std_overrides_del AFTER DELETE ON project_standard_overrides
    WHEN OLD.kind IN ${CONFIG_KINDS}
    BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'project_config'; END;
    CREATE TRIGGER IF NOT EXISTS trg_rev_std_overrides_upd AFTER UPDATE ON project_standard_overrides
    WHEN OLD.kind IN ${CONFIG_KINDS} OR NEW.kind IN ${CONFIG_KINDS}
    BEGIN UPDATE runtime_revisions SET rev = rev + 1 WHERE key = 'project_config'; END;
  `);
  // A same-millisecond edit or editing a non-latest row must still invalidate a live projection.
  for (const table of ['page_links', 'page_flow_rules', 'page_notifications']) {
    for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = event === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`CREATE TRIGGER IF NOT EXISTS trg_rev_${table}_${event} AFTER ${event} ON ${table}
        BEGIN
          INSERT INTO runtime_revisions(key, rev) VALUES ('${table}:' || ${row}.project_id, 1)
            ON CONFLICT(key) DO UPDATE SET rev=rev+1;
          ${event === 'UPDATE' ? `INSERT INTO runtime_revisions(key, rev)
            SELECT '${table}:' || OLD.project_id, 1 WHERE OLD.project_id != NEW.project_id
            ON CONFLICT(key) DO UPDATE SET rev=rev+1;` : ''}
        END`);
    }
  }
  ensureReviewRevisions(db);
}

// The total revision drives live reads and the snapshot compare-and-swap. Component
// counters let a frozen or draft-hidden view subtract only the writes it cannot see.
function ensureReviewRevisions(db: DatabaseSync) {
  const components: Record<string, string> = {
    // A v2 page's draft is its head: moving it is a draft write, hidden from draft-blind views like working_drafts.
    working_drafts: 'review_drafts_rev', page_heads: 'review_drafts_rev', page_links: 'review_links_rev',
    page_flow_rules: 'review_flows_rev', page_notifications: 'review_notices_rev'
  };
  const storyboardTables = ['project_flows', 'requirement_flows', 'requirement_flow_nodes', 'requirement_flow_edges'];
  const tables = [...storyboardTables, 'endpoints', 'requirements', 'pages', 'milestones', 'requirement_page_refs',
    'project_standard_overrides', 'project_release_logs', 'project_api_docs', 'project_versions',
    'project_version_requirements', 'requirement_acceptance_items', 'api_contracts', 'review_snapshots', 'project_members',
    'audit_logs', 'ui_libraries', ...Object.keys(components)];
  for (const table of tables) {
    const component = components[table];
    const increment = 'review_rev=review_rev+1' + (component ? `, ${component}=${component}+1` : '');
    for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
      const rows = event === 'UPDATE' ? ['OLD', 'NEW'] : [event === 'DELETE' ? 'OLD' : 'NEW'];
      const affected = rows.map(row => {
        const project = table === 'requirement_flow_nodes' || table === 'requirement_flow_edges'
          ? `(SELECT project_id FROM requirement_flows WHERE id=${row}.flow_id)`
          : table === 'project_version_requirements'
          ? `(SELECT project_id FROM project_versions WHERE id=${row}.version_id)` : row + '.project_id';
        const filter = table === 'audit_logs'
          ? ` WHERE ${row}.action IN ('review.status_changed','dev_gateway.status_updated')` : '';
        return 'SELECT ' + project + filter;
      });
      const affectedProjects = affected.join(' UNION ');
      const storyboardCounter = storyboardTables.includes(table) ? `
        INSERT INTO runtime_revisions(key, rev)
          SELECT 'review_storyboard:' || id, 1 FROM projects WHERE id IN (${affectedProjects})
          ON CONFLICT(key) DO UPDATE SET rev=rev+1;` : '';
      db.exec(`CREATE TRIGGER IF NOT EXISTS review_revision_${table}_${event} AFTER ${event} ON ${table}
        BEGIN UPDATE projects SET ${increment} WHERE id IN (${affectedProjects}); ${storyboardCounter} END`);
    }
  }
  // Frozen document bytes also feed full review-data responses. Initial reference
  // registration happens while the snapshot is still a candidate.
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    const rows = event === 'UPDATE' ? ['OLD', 'NEW'] : [event === 'DELETE' ? 'OLD' : 'NEW'];
    const snapshots = rows.map(row => `SELECT ${row}.snapshot_id WHERE ${row}.path LIKE 'documents/%'`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS review_document_${event} AFTER ${event} ON review_snapshot_files
      BEGIN UPDATE projects SET review_rev=review_rev+1 WHERE id IN (
        SELECT project_id FROM review_snapshots WHERE status='active' AND id IN (${snapshots.join(' UNION ')})); END`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS review_blob_edit AFTER UPDATE OF bytes ON review_content_blobs
    BEGIN UPDATE projects SET review_rev=review_rev+1 WHERE id IN (
      SELECT s.project_id FROM review_snapshot_files f JOIN review_snapshots s ON s.id=f.snapshot_id
      WHERE f.hash=NEW.hash AND f.path LIKE 'documents/%' AND s.status='active'); END;
    CREATE TRIGGER IF NOT EXISTS review_manifest_edit AFTER UPDATE OF manifest_json ON review_snapshots
    BEGIN UPDATE review_snapshots SET manifest_rev=manifest_rev+1 WHERE id=NEW.id; END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS review_revision_project AFTER UPDATE OF
    slug,name,company,summary,brand_color,logo_url,public_domain,status,deleted_at,updated_at ON projects
    BEGIN UPDATE projects SET review_rev=review_rev+1 WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS review_revision_standards AFTER UPDATE OF rev ON runtime_revisions
    WHEN NEW.key='workbench_standards' BEGIN UPDATE projects SET review_rev=review_rev+1; END;`);
}

const stmtCache = new WeakMap<DatabaseSync, ReturnType<DatabaseSync['prepare']>>();

function readRevision(db: DatabaseSync, key: RevisionKey): number {
  let stmt = stmtCache.get(db);
  if (!stmt) {
    stmt = db.prepare('SELECT rev FROM runtime_revisions WHERE key = ?');
    stmtCache.set(db, stmt);
  }
  try {
    const row = stmt.get(key) as { rev?: number } | undefined;
    return Number(row?.rev ?? -1);
  } catch {
    return -1;
  }
}

/** Safety net for writers that bypass triggers (e.g. a DB file swapped under the connection). */
const MAX_CACHE_AGE_MS = 15_000;

interface CacheSlot<T> {
  rev: number;
  at: number;
  value: T;
}

/**
 * Per-connection, revision-validated memo. `-1` revisions (table missing) never cache.
 */
export function createRevisionCache<T>(key: RevisionKey) {
  const slots = new WeakMap<DatabaseSync, Map<string, CacheSlot<T>>>();
  return {
    get(db: DatabaseSync, subKey: string, load: () => T): T {
      if (db.isTransaction) return load();
      const rev = readRevision(db, key);
      let perDb = slots.get(db);
      if (!perDb) {
        perDb = new Map();
        slots.set(db, perDb);
      }
      const hit = perDb.get(subKey);
      const now = Date.now();
      if (hit && rev >= 0 && hit.rev === rev && now - hit.at < MAX_CACHE_AGE_MS) {
        return hit.value;
      }
      const value = load();
      if (rev >= 0) {
        if (perDb.size > 2000) perDb.clear();
        perDb.set(subKey, { rev, at: now, value });
      }
      return value;
    },
    clear(db: DatabaseSync): void {
      slots.delete(db);
    }
  };
}
