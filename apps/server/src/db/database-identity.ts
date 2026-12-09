import { existsSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const PERSIM_SCHEMA_VERSION = 112;
const FIRST_SUPPORTED_MIGRATION = '202601_v2_0_core_incremental';

export function verifyDatabaseIdentity(db: DatabaseSync, allowEmpty = false): void {
  if (allowEmpty && !db.prepare("SELECT 1 FROM sqlite_schema WHERE substr(name,1,7) <> 'sqlite_' LIMIT 1").get()) return;
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  if (!table.get('persim_meta')) {
    throw new Error('拒绝打开非 Persim PM 数据库或过旧的数据库：缺少 persim_meta');
  }
  const meta = db.prepare('SELECT value FROM persim_meta WHERE key=?');
  if (meta.get('product')?.value !== 'persim-pm') throw new Error('拒绝打开不兼容或元数据不完整的数据库');
  const version = Number(meta.get('schema_version')?.value);
  if (!Number.isInteger(version) || version <= 0) throw new Error('数据库 persim_meta.schema_version 无效');
  if (version > PERSIM_SCHEMA_VERSION) {
    throw new Error(`数据库 Schema 版本（${version}）高于当前程序支持版本（${PERSIM_SCHEMA_VERSION}），请升级 Persim PM`);
  }
  if (!table.get('schema_migrations') ||
      !db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(FIRST_SUPPORTED_MIGRATION)) {
    throw new Error(`数据库版本过旧：最低支持的迁移为 ${FIRST_SUPPORTED_MIGRATION}`);
  }
}

/** Validate an existing file before enabling WAL or writing any application data. */
export function verifyPersimDatabaseBeforeWrite(path: string): void {
  if (path === ':memory:' || !existsSync(path) || statSync(path).size === 0) return;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    verifyDatabaseIdentity(db, true);
  } finally {
    db.close();
  }
}
