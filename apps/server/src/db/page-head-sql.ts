/**
 * SQL fragments over a page's v2 head. They sit in the database layer so any domain can read a head's
 * index.html without importing the prototype domain.
 */

/** Scalar subquery: the text of the head package's index.html for the page whose id is `pageIdSql`. */
export function headIndexHtmlSql(pageIdSql: string): string {
  return `(SELECT CAST(hb.bytes AS TEXT) FROM page_heads hh
    JOIN page_package_files hf ON hf.package_id = hh.draft_package_id AND hf.path = 'index.html'
    JOIN content_blobs hb ON hb.hash = hf.blob_hash WHERE hh.page_id = ${pageIdSql})`;
}

/** SQL columns telling whether a page (aliased `pg`) has a head and a previous head package to restore. */
export const PAGE_HEAD_FLAGS_SQL = `EXISTS(SELECT 1 FROM page_heads h WHERE h.page_id = pg.id) AS has_current_draft,
    EXISTS(SELECT 1 FROM page_heads h WHERE h.page_id = pg.id AND h.previous_package_id IS NOT NULL) AS has_previous_draft`;
