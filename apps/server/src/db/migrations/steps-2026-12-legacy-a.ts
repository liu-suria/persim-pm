import type { DatabaseSync } from 'node:sqlite';
import { runTransaction } from '../connection.js';
import { getTableSql, hasColumn, type SchemaMigrationStep } from './helpers.js';

function migrateRecipients(db: DatabaseSync) {
  // The nullable replacement column is also the completion marker. Replaying this step must
  // never turn a newly written empty selection into a broadcast.
  const column = db.prepare("SELECT [notnull] AS required FROM pragma_table_info('notifications') WHERE name='target_member_ids_json'").get();
  if (!column?.required) return;
  runTransaction(db, () => db.exec(`
    ALTER TABLE notifications ADD COLUMN recipient_list TEXT;
    UPDATE notifications SET recipient_list = CASE
      WHEN typeof(target_member_ids_json) != 'text' OR NOT json_valid(target_member_ids_json) THEN '[]'
      WHEN json_type(target_member_ids_json) != 'array' THEN '[]'
      WHEN json_array_length(target_member_ids_json) = 0 THEN NULL
      WHEN EXISTS (SELECT 1 FROM json_each(target_member_ids_json) WHERE type != 'text' OR value = '') THEN '[]'
      ELSE (SELECT json_group_array(value) FROM
        (SELECT DISTINCT value FROM json_each(target_member_ids_json) WHERE value != '__none__'))
    END;
    ALTER TABLE notifications DROP COLUMN target_member_ids_json;
    ALTER TABLE notifications RENAME COLUMN recipient_list TO target_member_ids_json;
  `));
}

// Every writer stores an explicit scope (withReleaseScope); older rows are backfilled by the same rule.
const missingScope = `CASE WHEN json_valid(value_json) THEN
  json_type(value_json)='object' AND json_type(value_json,'$.visibilityScope') IS NULL ELSE 0 END`;
const scopedValue = `json_set(value_json,'$.visibilityScope', CASE
  WHEN json_type(value_json,'$.requirementId')='text' OR json_type(value_json,'$.pageId')='text'
    OR json_array_length(value_json,'$.requirementIds')>0 OR json_array_length(value_json,'$.pageIds')>0
    THEN 'referenced'
  ELSE 'project_all' END)`;

function migrateReleaseScopes(db: DatabaseSync) {
  if (!getTableSql(db, 'project_release_logs')) return;
  runTransaction(db, () => {
    // New logs get their scope from withReleaseScope at the write boundary; this backfills the old ones.
    db.exec(`UPDATE project_release_logs SET value_json=${scopedValue} WHERE ${missingScope}`);
  });
}

function dropUnusedDateColumn(db: DatabaseSync, column: string) {
  // UPDATE OF triggers can silently retain a dropped column. SELECT * views also change shape.
  const dependencies = db.prepare(`SELECT name,sql,type FROM sqlite_schema WHERE type IN ('index','trigger','view')
    AND (tbl_name='project_versions' OR lower(sql) LIKE '%project_versions%')`).all();
  const identifier = new RegExp(`\\b${column}\\b`, 'i');
  if (dependencies.some(row => identifier.test(String(row.sql)) || (row.type === 'view' &&
      db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?').get(row.name, column)))) return;
  try {
    db.exec(`ALTER TABLE project_versions DROP COLUMN ${column}`);
  } catch (error) {
    // Inline UNIQUE/CHECK constraints and generated columns are checked by SQLite itself.
    if (!(error instanceof Error) || !/cannot drop (?:UNIQUE|PRIMARY KEY) column|error in (?:table|view) .* after drop column/i.test(error.message)) throw error;
  }
}

function migrateRollouts(db: DatabaseSync) {
  if (!getTableSql(db, 'version_rollouts') || hasColumn(db, 'version_rollouts', 'kind')) return;
  runTransaction(db, () => {
    db.exec(`ALTER TABLE version_rollouts ADD COLUMN kind TEXT NOT NULL DEFAULT 'confirmed'
      CHECK(kind IN ('reported','confirmed'));
      CREATE INDEX idx_version_rollout_dates ON version_rollouts(version_id,kind,released_at,recorded_at,id)`);

    const columns = ['launched_date', 'unverified_launch_date'].filter(c => hasColumn(db, 'project_versions', c));
    if (!columns.length) return;
    // Prefer the visible manual date when there were no batches, or the saved report when
    // there were. Preserve any second, inconsistent date too, after the visible one.
    const candidates = columns.map(column => {
      const launched = column === 'launched_date';
      const confirmed = "SELECT 1 FROM version_rollouts r WHERE r.version_id=v.id AND r.kind='confirmed'";
      return `SELECT v.id, v.project_id, v.updated_at, v.${column} AS date,
        ${launched ? `CASE WHEN EXISTS (${confirmed}) THEN 2 ELSE 0 END` : '1'} AS priority
        FROM project_versions v WHERE v.${column} IS NOT NULL
        ${launched ? `AND NOT EXISTS (${confirmed} AND r.local_date=v.${column})` : ''}`;
    });
    db.exec(`INSERT INTO version_rollouts
      (id,project_id,version_id,kind,fingerprint,released_at,local_date,coverage,evidence,requirements_json,recorded_by,recorded_at)
      SELECT lower(hex(randomblob(16))), project_id, id, 'reported', lower(hex(randomblob(16))),
        '', date, '', '', '[]', '', updated_at FROM (${candidates.join(' UNION ALL ')})
      GROUP BY id,date ORDER BY min(priority)`);
    for (const column of columns) dropUnusedDateColumn(db, column);
  });
}

export const STEPS_2026_12_LEGACY_A: SchemaMigrationStep[] = [
  {
    version: '2026_12_legacy_a_ai_usage',
    apply(db) {
      // Rows logged with one side missing (stored as 0): that side is the total minus the reported side.
      // Rows with neither side reported keep the whole total as output.
      if (getTableSql(db, 'ai_usage_logs')) db.exec(`UPDATE ai_usage_logs
        SET prompt_tokens = CASE WHEN prompt_tokens = 0 AND completion_tokens > 0 THEN total_tokens - completion_tokens ELSE prompt_tokens END,
            completion_tokens = CASE WHEN completion_tokens = 0 THEN total_tokens - prompt_tokens ELSE completion_tokens END
        WHERE typeof(total_tokens)='integer' AND typeof(prompt_tokens)='integer' AND typeof(completion_tokens)='integer'
          AND total_tokens > prompt_tokens + completion_tokens AND (prompt_tokens = 0 OR completion_tokens = 0)
          AND prompt_tokens >= 0 AND completion_tokens >= 0`);
    }
  },
  { version: '2026_12_legacy_a_notification_recipients', apply: migrateRecipients },
  { version: '2026_12_legacy_a_release_log_scope', apply: migrateReleaseScopes },
  {
    version: '2026_12_legacy_a_release_notifications',
    apply(db) {
      if (!hasColumn(db, 'notifications', 'entity_type')) return;
      const stableSnapshot = getTableSql(db, 'review_snapshots')
        ? `AND NOT (entity_type IS 'release' AND EXISTS (SELECT 1 FROM review_snapshots s
            WHERE s.project_id=notifications.project_id AND s.id=notifications.entity_id))` : '';
      // Release notices sent before logs had stable IDs cannot be tied to the log they announced, so no reader
      // is shown them any more ([] = nobody). The rows and their read receipts are kept as delivery history.
      db.exec(`UPDATE notifications SET target_member_ids_json='[]' WHERE type='release_published' AND entity_type IS NOT 'release_log'
        AND (entity_type='requirement' OR title GLOB '发版更新：*') ${stableSnapshot}`);
    }
  },
  { version: '2026_12_legacy_a_version_rollouts', apply: migrateRollouts },
];
