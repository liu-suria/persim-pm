import type { DatabaseSync } from 'node:sqlite';

/** The shape of one upgrade step and the schema probes the steps share. */
export interface SchemaMigrationStep {
  version: string;
  /** New ordinary tables a backup may lack before this step. Rebuilds of existing tables are excluded. */
  createsTables?: readonly string[];
  apply: (db: DatabaseSync) => void;
}

export function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some(col => col.name === column);
}

export function getTableSql(db: DatabaseSync, table: string): string {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { sql?: string } | undefined;
  return row?.sql ?? '';
}

// Legacy audit.actor is a display/login name in both identity namespaces.
export function verifiedReviewIssuers(db: DatabaseSync) {
  return db.prepare(`WITH events AS (
    SELECT project_id, entity_id, action, CASE WHEN json_valid(payload_json) THEN payload_json END AS payload
    FROM audit_logs WHERE entity_type='dev_token'
      AND action IN ('review_dev_prompt.issued','review_agent_token.rotated')
  ), identities AS (
    SELECT *, json_extract(payload,'$.reviewOwner') AS review_owner,
      'member:' || json_extract(payload,'$.memberId') AS member_owner,
      'user:' || json_extract(payload,'$.userId') AS user_owner,
      json_extract(payload,'$.issuerType') AS issuer_type FROM events
  ), issuance AS (
    SELECT project_id, entity_id, action, coalesce(review_owner,member_owner,user_owner) AS owner
    FROM identities GROUP BY project_id,entity_id HAVING count(*)=1
      AND coalesce(member_owner,owner)=owner AND coalesce(user_owner,owner)=owner
      AND (issuer_type IS NULL OR (issuer_type='member' AND owner GLOB 'member:*')
        OR (issuer_type IN ('workbench','user') AND owner GLOB 'user:*'))
  )
  SELECT t.id, i.owner, i.action FROM issuance i JOIN dev_tokens t
    ON t.id=i.entity_id AND t.project_id=i.project_id
  WHERE EXISTS (SELECT 1 FROM project_members m WHERE m.project_id=t.project_id
    AND m.id=substr(i.owner,8) AND i.owner='member:'||m.id AND julianday(m.created_at)<=julianday(t.created_at))
    OR EXISTS (SELECT 1 FROM users u WHERE u.id=substr(i.owner,6)
      AND i.owner='user:'||u.id AND julianday(u.created_at)<=julianday(t.created_at))`).all();
}
