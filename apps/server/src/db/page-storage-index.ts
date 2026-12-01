import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/ids.js';

const MAX_REVISIONS_PER_PAGE = 20;

export interface PageSpecRevisionRow {
  id: string;
  projectId: string;
  pageId: string;
  specMd: string;
  changeItemsJson: string;
  actor: string;
  note: string;
  createdAt: string;
}

export interface ProjectPageSearchHit {
  pageId: string;
  requirementId: string;
  endpointId: string | null;
  code: string;
  title: string;
  menuPath: string;
  snippet: string;
}

/**
 * Ensures `page_spec_revisions` and the SQLite FTS5 trigram index (`pages_fts`)
 * exist and stay synchronized with `pages` via triggers.
 */
export function ensurePageSpecRevisionsAndFts(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_spec_revisions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      spec_md TEXT NOT NULL DEFAULT '',
      change_items_json TEXT NOT NULL DEFAULT '[]',
      actor TEXT NOT NULL DEFAULT 'system',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_page_spec_revisions_page
      ON page_spec_revisions(page_id, created_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
      page_id UNINDEXED,
      project_id UNINDEXED,
      code,
      title,
      menu_path,
      spec_md,
      tokenize='trigram'
    );

    DROP TRIGGER IF EXISTS trg_pages_fts_ai;
    CREATE TRIGGER trg_pages_fts_ai AFTER INSERT ON pages
    WHEN NEW.deleted_at IS NULL
    BEGIN
      INSERT INTO pages_fts(page_id, project_id, code, title, menu_path, spec_md)
      VALUES (NEW.id, NEW.project_id, COALESCE(NEW.code,''), COALESCE(NEW.title,''), COALESCE(NEW.menu_path,''), COALESCE(NEW.spec_md,''));
    END;

    DROP TRIGGER IF EXISTS trg_pages_fts_au;
    CREATE TRIGGER trg_pages_fts_au AFTER UPDATE OF code, title, menu_path, spec_md, deleted_at ON pages
    BEGIN
      DELETE FROM pages_fts WHERE page_id = OLD.id;
      INSERT INTO pages_fts(page_id, project_id, code, title, menu_path, spec_md)
      SELECT NEW.id, NEW.project_id, COALESCE(NEW.code,''), COALESCE(NEW.title,''), COALESCE(NEW.menu_path,''), COALESCE(NEW.spec_md,'')
      WHERE NEW.deleted_at IS NULL;
    END;

    DROP TRIGGER IF EXISTS trg_pages_fts_ad;
    CREATE TRIGGER trg_pages_fts_ad AFTER DELETE ON pages
    BEGIN
      DELETE FROM pages_fts WHERE page_id = OLD.id;
    END;
  `);

  // Idempotent backfill for active pages not yet present in pages_fts
  indexMissingPages(db);
}

const INDEX_MISSING_PAGES = `
  INSERT INTO pages_fts(page_id, project_id, code, title, menu_path, spec_md)
  SELECT p.id, p.project_id, COALESCE(p.code,''), COALESCE(p.title,''), COALESCE(p.menu_path,''), COALESCE(p.spec_md,'')
  FROM pages p
  WHERE p.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM pages_fts f WHERE f.page_id = p.id)`;

function indexMissingPages(db: DatabaseSync): void {
  db.exec(INDEX_MISSING_PAGES);
}

/**
 * Rebuilds `pages_fts` from `pages` after rows were replaced without the sync triggers
 * (database restore). The index is derived data and is never copied from a backup.
 */
export function rebuildPageSearchIndex(db: DatabaseSync): void {
  const exists = db.prepare("SELECT 1 FROM pragma_table_list WHERE schema = 'main' AND name = 'pages_fts'").get();
  if (!exists) return;
  db.exec('DELETE FROM main.pages_fts');
  indexMissingPages(db);
}

/**
 * Archives the previous `spec_md` / `change_items_json` before overwriting a page's spec.
 * Skips no-op saves where neither field changed, and caps retention at MAX_REVISIONS_PER_PAGE.
 */
export function recordPageSpecRevision(
  db: DatabaseSync,
  input: {
    projectId: string;
    pageId: string;
    previousSpecMd: string;
    previousChangeItemsJson: string;
    nextSpecMd?: string;
    nextChangeItemsJson?: string;
    actor: string;
    note?: string;
  }
): string | null {
  const prevSpec = String(input.previousSpecMd ?? '');
  const prevItems = String(input.previousChangeItemsJson ?? '[]') || '[]';
  const nextSpec = input.nextSpecMd !== undefined ? String(input.nextSpecMd) : prevSpec;
  const nextItems = input.nextChangeItemsJson !== undefined ? String(input.nextChangeItemsJson) : prevItems;

  if (prevSpec === nextSpec && prevItems === nextItems) return null;
  // Don't archive a completely empty initial state when first authoring a spec
  if (!prevSpec.trim() && (prevItems === '[]' || !prevItems.trim())) return null;

  const id = randomUUID();
  const createdAt = nowIso();
  db.prepare(`
    INSERT INTO page_spec_revisions (id, project_id, page_id, spec_md, change_items_json, actor, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.projectId, input.pageId, prevSpec, prevItems, input.actor || 'system', input.note ?? '', createdAt);

  // Prune revisions beyond MAX_REVISIONS_PER_PAGE
  db.prepare(`
    DELETE FROM page_spec_revisions
    WHERE page_id = ?
      AND id NOT IN (
        SELECT id FROM page_spec_revisions
        WHERE page_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?
      )
  `).run(input.pageId, input.pageId, MAX_REVISIONS_PER_PAGE);

  return id;
}

export function listPageSpecRevisions(
  db: DatabaseSync,
  projectId: string,
  pageId: string,
  limit = MAX_REVISIONS_PER_PAGE
): PageSpecRevisionRow[] {
  const safeLimit = Math.max(1, Math.min(50, Math.trunc(limit)));
  const rows = db.prepare(`
    SELECT id, project_id, page_id, spec_md, change_items_json, actor, note, created_at
    FROM page_spec_revisions
    WHERE project_id = ? AND page_id = ?
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?
  `).all(projectId, pageId, safeLimit) as Array<{
    id: string;
    project_id: string;
    page_id: string;
    spec_md: string;
    change_items_json: string;
    actor: string;
    note: string;
    created_at: string;
  }>;

  return rows.map(r => ({
    id: r.id,
    projectId: r.project_id,
    pageId: r.page_id,
    specMd: r.spec_md,
    changeItemsJson: r.change_items_json,
    actor: r.actor,
    note: r.note,
    createdAt: r.created_at,
  }));
}

export function restorePageSpecRevision(
  db: DatabaseSync,
  projectId: string,
  pageId: string,
  revisionId: string,
  actor: string
): { specMd: string; changeItemsJson: string; updatedAt: string } | null {
  const rev = db.prepare(`
    SELECT id, spec_md, change_items_json
    FROM page_spec_revisions
    WHERE id = ? AND project_id = ? AND page_id = ?
  `).get(revisionId, projectId, pageId) as
    | { id: string; spec_md: string; change_items_json: string }
    | undefined;
  if (!rev) return null;

  const current = db.prepare(`
    SELECT spec_md, change_items_json
    FROM pages
    WHERE id = ? AND project_id = ? AND deleted_at IS NULL
  `).get(pageId, projectId) as { spec_md: string; change_items_json: string } | undefined;
  if (!current) return null;

  recordPageSpecRevision(db, {
    projectId,
    pageId,
    previousSpecMd: current.spec_md ?? '',
    previousChangeItemsJson: current.change_items_json ?? '[]',
    nextSpecMd: rev.spec_md,
    nextChangeItemsJson: rev.change_items_json,
    actor,
    note: `恢复历史规格前自动备份（目标 ${rev.id.slice(0, 8)}）`,
  });

  const ts = nowIso();
  db.prepare(`
    UPDATE pages SET spec_md = ?, change_items_json = ?, updated_at = ?
    WHERE id = ? AND project_id = ?
  `).run(rev.spec_md, rev.change_items_json, ts, pageId, projectId);
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, projectId);

  return {
    specMd: rev.spec_md,
    changeItemsJson: rev.change_items_json,
    updatedAt: ts,
  };
}

function escapeFtsPhrase(raw: string): string {
  return `"${raw.replace(/"/g, '""')}"`;
}

function buildPlainSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return clean.slice(0, 100);
  const start = Math.max(0, idx - 24);
  const end = Math.min(clean.length, idx + query.length + 48);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, idx)}【${clean.slice(idx, idx + query.length)}】${clean.slice(idx + query.length, end)}${suffix}`;
}

export function searchProjectPages(
  db: DatabaseSync,
  projectId: string,
  rawQuery: string,
  limit = 30
): { query: string; engine: 'fts5' | 'like'; total: number; items: ProjectPageSearchHit[] } {
  const query = rawQuery.trim();
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  if (!query) return { query: '', engine: 'fts5', total: 0, items: [] };

  // SQLite FTS5 trigram tokenizer indexes substrings of length >= 3
  if (Array.from(query).length >= 3) {
    try {
      const ftsQuery = escapeFtsPhrase(query);
      const rows = db.prepare(`
        SELECT p.id AS page_id, p.requirement_id, p.endpoint_id, p.code, p.title, p.menu_path,
               snippet(pages_fts, 5, '【', '】', '…', 20) AS spec_snippet,
               p.spec_md
        FROM pages_fts
        JOIN pages p ON p.id = pages_fts.page_id
        WHERE pages_fts.project_id = ?
          AND p.deleted_at IS NULL
          AND pages_fts MATCH ?
        ORDER BY bm25(pages_fts)
        LIMIT ?
      `).all(projectId, ftsQuery, safeLimit) as Array<{
        page_id: string;
        requirement_id: string;
        endpoint_id: string | null;
        code: string;
        title: string;
        menu_path: string;
        spec_snippet: string | null;
        spec_md: string;
      }>;

      return {
        query,
        engine: 'fts5',
        total: rows.length,
        items: rows.map(r => ({
          pageId: r.page_id,
          requirementId: r.requirement_id,
          endpointId: r.endpoint_id,
          code: r.code,
          title: r.title,
          menuPath: r.menu_path,
          snippet: r.spec_snippet?.includes('【')
            ? r.spec_snippet
            : buildPlainSnippet(r.spec_md || `${r.code} ${r.title}`, query),
        })),
      };
    } catch {
      // Fall through to LIKE if FTS5 query fails for any reason
    }
  }

  const pattern = `%${query}%`;
  const rows = db.prepare(`
    SELECT id AS page_id, requirement_id, endpoint_id, code, title, menu_path, spec_md
    FROM pages
    WHERE project_id = ?
      AND deleted_at IS NULL
      AND (code LIKE ? OR title LIKE ? OR menu_path LIKE ? OR spec_md LIKE ?)
    ORDER BY sort_order ASC, code ASC
    LIMIT ?
  `).all(projectId, pattern, pattern, pattern, pattern, safeLimit) as Array<{
    page_id: string;
    requirement_id: string;
    endpoint_id: string | null;
    code: string;
    title: string;
    menu_path: string;
    spec_md: string;
  }>;

  return {
    query,
    engine: 'like',
    total: rows.length,
    items: rows.map(r => ({
      pageId: r.page_id,
      requirementId: r.requirement_id,
      endpointId: r.endpoint_id,
      code: r.code,
      title: r.title,
      menuPath: r.menu_path,
      snippet: buildPlainSnippet(r.spec_md || `${r.code} ${r.title}`, query),
    })),
  };
}
