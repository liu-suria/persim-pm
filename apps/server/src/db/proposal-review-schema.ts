import type { DatabaseSync } from 'node:sqlite';

export function ensureProposalReviewTables(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS proposal_reviews (
    round_id TEXT PRIMARY KEY REFERENCES proposal_rounds(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, round_revision INTEGER NOT NULL, scope_revision TEXT NOT NULL,
    items_json TEXT, analysis_json TEXT, original_scope TEXT NOT NULL, signed_json TEXT, sign_key TEXT);
    CREATE TABLE IF NOT EXISTS proposal_review_revisions (
      round_id TEXT NOT NULL REFERENCES proposal_rounds(id) ON DELETE CASCADE, revision INTEGER NOT NULL,
      visibility_json TEXT NOT NULL, items_json TEXT NOT NULL, PRIMARY KEY(round_id,revision))`);
}
