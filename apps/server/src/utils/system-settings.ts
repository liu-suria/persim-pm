import type { DatabaseSync } from 'node:sqlite';
import { parseJsonOr } from './json.js';
import { nowIso } from './ids.js';

/**
 * Single source of truth for reading/writing rows in `system_settings(key, value, updated_at)`.
 * Always use these helpers instead of raw SQL so schema changes and JSON error handling stay consistent.
 */

export function getRawSystemSetting(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setRawSystemSetting(db: DatabaseSync, key: string, rawValue: string, timestamp = nowIso()): void {
  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, rawValue, timestamp);
}

export function getJsonSystemSetting<T>(db: DatabaseSync, key: string, fallback: T): T {
  return parseJsonOr(getRawSystemSetting(db, key), fallback);
}

export function setJsonSystemSetting(db: DatabaseSync, key: string, value: unknown, timestamp = nowIso()): void {
  setRawSystemSetting(db, key, JSON.stringify(value), timestamp);
}

export function readAllSystemSettings(db: DatabaseSync): Map<string, string> {
  const rows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{ key: string; value: string }>;
  const map = new Map<string, string>();
  for (const row of rows) map.set(row.key, row.value);
  return map;
}

export function deleteSystemSetting(db: DatabaseSync, key: string): void {
  db.prepare('DELETE FROM system_settings WHERE key = ?').run(key);
}

export function deleteSystemSettingsByPrefix(db: DatabaseSync, prefix: string): void {
  if (!prefix) throw new Error('A settings prefix is required');
  db.prepare('DELETE FROM system_settings WHERE instr(key, ?) = 1').run(prefix);
}

export function listSystemSettingsByPrefix(db: DatabaseSync, prefix: string): Array<{ key: string; value: string }> {
  return db.prepare('SELECT key, value FROM system_settings WHERE instr(key, ?) = 1').all(prefix) as Array<{ key: string; value: string }>;
}

/** Update an existing setting only if its contents still match the observed version. */
export function compareAndSetSystemSetting(db: DatabaseSync, key: string, previous: string, next: string): boolean {
  return Number(db.prepare('UPDATE system_settings SET value=? WHERE key=? AND value=?').run(next,key,previous).changes) === 1;
}
