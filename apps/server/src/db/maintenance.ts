import { verifyDatabaseIdentity } from './database-identity.js';
import type { SqliteBackupEntry } from '@persim/shared';
import { AUTO_BACKUP_FILE_RE, companionDirectory, rollingBackupFilename, rollingBackupsDirectory } from './rolling-backup-layout.js';
import { createHash, randomUUID } from 'node:crypto';
import { privateDirectory, privateFile, protectBackupDirectory } from './private-storage.js';
import { holdsPlainGuestTokens } from './migrations/steps-2026-12.js';
import { captureRecoveryFiles, verifyRecoveryFiles, verifyCopiedInventory } from './recovery-files.js';
import { closeSync, openSync, readSync, copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from './schema.js';
import { getJournalMode, listTables } from './connection.js';
import { envRaw } from '../config/env.js';
import { BoundedCache } from '../utils/bounded-cache.js';

export const databaseBackupInfo = {
  backupLabel: '数据库备份',
  backupScope: 'SQLite 主文件不含页面文件与附件；配套 .files 目录保存文件，签名密钥须独立保管'
} as const;

function backupRetention(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.trunc(value) : 14;
}

export interface SqliteHealthReport {
  ok: true;
  walMode: boolean;
  dbSizeBytes: number;
  walSizeBytes: number;
  shmSizeBytes: number;
  backupCount: number;
  backups: SqliteBackupEntry[];
  offsite?: DeliveryReceipt;
}

export interface SqliteMaintenanceOptions {
  createBackup?: boolean;
  maxBackups?: number;
  /** v2.7.10: also copy each verified backup here (NAS / object-storage mount), same retention. */
  copyDir?: string | null;
}

export interface SqliteMaintenanceResult {
  ok: true;
  dbSizeBytes: number;
  walSizeBytes: number;
  checkpointed: boolean;
  backupFile?: string;
  offsite?: { status: 'verified' | 'pending'; filename: string; error?: string };
  backupCount: number;
}

type DeliveryDigest = { local: string; remote: string };

type DeliveryReceipt = {
  destination: string;
  filenames: string[];
  digests?: Record<string, DeliveryDigest>;
  status: 'verified' | 'pending';
  filename: string;
  error?: string;
  cleanVerified?: boolean;
};

function deliveryReceipt(dir: string): DeliveryReceipt | undefined {
  try {
    const result = JSON.parse(readFileSync(join(dir,'.offsite.json'),'utf8'));
    if (Array.isArray(result?.filenames) && typeof result.destination === 'string') return result;
  } catch { /* Delivery is reconciled against the retained local files on the next tick. */ }
  return undefined;
}

function receiptMatchesCurrentFiles(receipt: DeliveryReceipt | undefined, copyDir: string, local: string, remote: string, filename: string): boolean {
  if (!receipt || receipt.cleanVerified !== true || receipt.destination !== resolve(copyDir)) return false;
  if (!receipt.filenames.includes(filename)) return false;
  const entry = receipt.digests?.[filename];
  if (!entry || typeof entry.local !== 'string' || typeof entry.remote !== 'string') return false;
  if (!existsSync(local) || !existsSync(remote)) return false;
  if (fileDigest(local) !== entry.local || fileDigest(remote) !== entry.remote) return false;
  if (existsSync(companionDirectory(local))) {
    const remoteFiles = companionDirectory(remote);
    if (!existsSync(remoteFiles)) return false;
    const check = new DatabaseSync(remote, { readOnly: true });
    try {
      verifyCopiedInventory(check, remoteFiles);
    } catch {
      return false;
    } finally {
      check.close();
    }
  }
  return true;
}

export function isOffsiteCopyDue(dbPath: string, copyDir: string) {
  const dir = rollingBackupsDirectory(dbPath);
  const receipt = deliveryReceipt(dir);
  const latest = listRollingBackups(dir)[0];
  if (!latest) return false;
  const local = join(dir, latest.filename);
  if (backupHoldsPlainGuestTokens(local)) return true;
  if (!receipt || receipt.status === 'pending') return true;
  return !receiptMatchesCurrentFiles(receipt, copyDir, local, join(copyDir, latest.filename), latest.filename);
}


export function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

function safeFileSize(filePath: string): number {
  try {
    return existsSync(filePath) ? statSync(filePath).size : 0;
  } catch {
    return 0;
  }
}

export function listRollingBackups(backupsDir: string): SqliteBackupEntry[] {
  if (!existsSync(backupsDir)) {
    return [];
  }
  try {
    const entries = readdirSync(backupsDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && AUTO_BACKUP_FILE_RE.test(entry.name))
      .map(entry => {
        const fullPath = join(backupsDir, entry.name);
        const st = statSync(fullPath);
        return {
          filename: entry.name,
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString()
        };
      });
    entries.sort((a,b) => {
      const left = AUTO_BACKUP_FILE_RE.exec(a.filename)!, right = AUTO_BACKUP_FILE_RE.exec(b.filename)!;
      return right[1].localeCompare(left[1]) || Number(right[2] ?? 0) - Number(left[2] ?? 0);
    });
    return entries;
  } catch {
    return [];
  }
}

export function inspectSqliteHealth(db: DatabaseSync, dbPath?: string): SqliteHealthReport {
  const isDisk = Boolean(dbPath && dbPath !== ':memory:');
  const resolvedDb = isDisk ? resolve(dbPath!) : '';
  const dbSizeBytes = isDisk ? safeFileSize(resolvedDb) : 0;
  const walSizeBytes = isDisk ? safeFileSize(`${resolvedDb}-wal`) : 0;
  const shmSizeBytes = isDisk ? safeFileSize(`${resolvedDb}-shm`) : 0;
  const backups = isDisk ? listRollingBackups(rollingBackupsDirectory(resolvedDb)) : [];

  return {
    ok: true,
    walMode: getJournalMode(db) === 'wal',
    dbSizeBytes,
    walSizeBytes,
    shmSizeBytes,
    backupCount: backups.length,
    backups,
    ...(isDisk ? { offsite: deliveryReceipt(rollingBackupsDirectory(resolvedDb)) } : {})
  };
}

function fileDigest(file: string): string {
  const fd = openSync(file, 'r'), digest = createHash('sha256'), buffer = Buffer.alloc(128 * 1024);
  try {
    let n: number;
    while ((n = readSync(fd, buffer)) > 0) digest.update(buffer.subarray(0, n));
    return digest.digest('hex');
  } finally { closeSync(fd); }
}

function rotate(dir: string, keep: number) {
  for (const old of listRollingBackups(dir).slice(keep)) {
    rmSync(join(dir,old.filename));
    rmSync(companionDirectory(join(dir,old.filename)),{recursive:true,force:true});
  }
}

function nextBackupName(dir: string) {
  const previous = listRollingBackups(dir)[0];
  const latest = previous && AUTO_BACKUP_FILE_RE.exec(previous.filename)!;
  const now = formatBackupTimestamp(new Date());
  // Allocate a monotonically increasing name even over a backwards clock adjustment.
  const stamp = latest && latest[1] > now ? latest[1] : now;
  let sequence = latest && latest[1] === stamp ? Number(latest[2] ?? 0) + 1 : 0;
  for (;;) {
    const name = rollingBackupFilename(stamp, sequence);
    if (!existsSync(join(dir,name)) && !existsSync(companionDirectory(join(dir,name)))) return name;
    sequence++;
  }
}

const plainGuestTokenCheckCache = new BoundedCache<string, boolean>({ maxEntries: 256 });

function backupHoldsPlainGuestTokens(file: string): boolean {
  const resolved = resolve(file);
  const st = statSync(resolved);
  const key = `${resolved}\0${st.size}\0${st.mtimeMs}`;
  const cached = plainGuestTokenCheckCache.get(key);
  if (cached !== undefined) return cached;
  const copy = new DatabaseSync(resolved, { readOnly: true });
  try {
    const result = holdsPlainGuestTokens(copy);
    plainGuestTokenCheckCache.set(key, result);
    return result;
  } finally {
    copy.close();
  }
}

function deliverBackup(local: string, remote: string, filename: string, copyDir: string, backupsDir: string): DeliveryDigest | null {
  // Freeze a single local input copy first so digesting, taint-checking, and VACUUM INTO all operate
  // on the exact same immutable bytes (zero TOCTOU window if another process touches local).
  const localStage = mkdtempSync(join(backupsDir, '.deliver-'));
  try {
    const rawFrozen = join(localStage, `raw-${filename}`);
    copyFileSync(local, rawFrozen);
    privateFile(rawFrozen);
    const localSha = fileDigest(rawFrozen);

    const compacted = join(localStage, filename);
    const src = new DatabaseSync(rawFrozen, { readOnly: true });
    try {
      if (holdsPlainGuestTokens(src)) return null;
      privateFile(compacted, true, true);
      src.exec(`VACUUM INTO '${compacted.replace(/'/g, "''")}'`);
    } finally {
      src.close();
    }
    // Re-check the final compacted artifact that will actually cross to copyDir.
    const checkFinal = new DatabaseSync(compacted, { readOnly: true });
    try {
      if (holdsPlainGuestTokens(checkFinal)) return null;
    } finally {
      checkFinal.close();
    }
    if (!verifyBackupFile(compacted)) throw new Error('本地恢复点校验失败');
    const compactedSha = fileDigest(compacted);

    const localFiles = companionDirectory(local);
    const remoteFiles = companionDirectory(remote);

    // Upgrade compatibility: an older release copied clean snapshots byte-for-byte. If remote already
    // holds the exact bytes of rawFrozen (same SHA-256), is clean and valid, and its companion files
    // pass inventory verification, reconcile the receipt without falsely reporting a name conflict.
    if (existsSync(remote)) {
      const remoteSha = fileDigest(remote);
      if (remoteSha === localSha && verifyBackupFile(remote)) {
        const remoteDb = new DatabaseSync(remote, { readOnly: true });
        try {
          if (!holdsPlainGuestTokens(remoteDb)) {
            if (existsSync(localFiles)) {
              if (!existsSync(remoteFiles)) {
                const stageFiles = mkdtempSync(join(copyDir, '.copy-'));
                try {
                  const stagedFiles = companionDirectory(join(stageFiles, filename));
                  cpSync(localFiles, stagedFiles, { recursive: true });
                  verifyCopiedInventory(remoteDb, stagedFiles);
                  renameSync(stagedFiles, remoteFiles);
                } finally { rmSync(stageFiles, { recursive: true, force: true }); }
              } else {
                verifyCopiedInventory(remoteDb, remoteFiles);
              }
            }
            return { local: localSha, remote: remoteSha };
          }
        } finally {
          remoteDb.close();
        }
      }
      if (remoteSha !== compactedSha) {
        throw new Error('异地已有内容不同的同名恢复点：' + filename);
      }
    }

    const stage = mkdtempSync(join(copyDir, '.copy-'));
    try {
      const tmp = join(stage, filename);
      copyFileSync(compacted, tmp);
      privateFile(tmp);
      if (!verifyBackupFile(tmp) || fileDigest(tmp) !== compactedSha) throw new Error('异地数据库副本校验失败');
      const stagedFiles = companionDirectory(tmp);
      if (existsSync(localFiles)) {
        cpSync(localFiles, stagedFiles, { recursive: true });
        const check = new DatabaseSync(tmp, { readOnly: true });
        try { verifyCopiedInventory(check, stagedFiles); } finally { check.close(); }
        if (existsSync(remoteFiles)) rmSync(remoteFiles, { recursive: true });
        renameSync(stagedFiles, remoteFiles);
      }
      renameSync(tmp, remote);
      return { local: localSha, remote: compactedSha };
    } finally { rmSync(stage, { recursive: true, force: true }); }
  } finally { rmSync(localStage, { recursive: true, force: true }); }
}

export function runSqliteMaintenance(
  db: DatabaseSync,
  dbPath: string,
  options?: SqliteMaintenanceOptions
): SqliteMaintenanceResult {
  const createBackup = options?.createBackup === true;
  const maxBackups = backupRetention(options?.maxBackups);

  let checkpointed = false;
  try {
    const row = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as
      | { busy?: number }
      | undefined;
    checkpointed = Number(row?.busy ?? 0) === 0;
  } catch {
    checkpointed = false;
  }

  const isDisk = Boolean(dbPath && dbPath !== ':memory:');
  if (!isDisk) {
    return {
      ok: true,
      dbSizeBytes: 0,
      walSizeBytes: 0,
      checkpointed,
      backupCount: 0
    };
  }

  const resolvedDb = resolve(dbPath);
  const backupsDir = rollingBackupsDirectory(resolvedDb);
  let backupFile: string | undefined;
  let offsite: SqliteMaintenanceResult['offsite'];
  if (createBackup || existsSync(backupsDir)) {
    privateDirectory(backupsDir);
    protectBackupDirectory(backupsDir);
  }
  if (createBackup) {
    const name = nextBackupName(backupsDir);
    const stage = mkdtempSync(join(backupsDir,'.create-'));
    try {
      const tmp = join(stage,name);
      privateFile(tmp,true,true);
      db.exec(`VACUUM INTO '${tmp.replace(/'/g,"''")}'`);
      const stagedFiles = companionDirectory(tmp);
      const backupPath = join(backupsDir, name);
      const copy = new DatabaseSync(tmp);
      try {
        copy.exec('BEGIN');
        captureRecoveryFiles(copy, dirname(resolvedDb), stagedFiles);
        verifyCopiedInventory(copy, stagedFiles);
        copy.exec('COMMIT');
      } finally { copy.close(); }
      if (!verifyBackupFile(tmp)) throw new Error('Backup verification failed: ' + name);
      if (existsSync(stagedFiles)) renameSync(stagedFiles, companionDirectory(backupPath));
      renameSync(tmp, backupPath);
      backupFile = name;
    } finally { rmSync(stage,{recursive:true,force:true}); }
    rotate(backupsDir,maxBackups);
    if (!existsSync(join(backupsDir,name))) throw new Error('Latest backup was not retained: ' + name);
  }

  const copyDir = options?.copyDir;
  if (copyDir && existsSync(backupsDir) && resolve(copyDir) !== backupsDir) {
    const receipt = join(backupsDir,'.offsite.json');
    const previous = deliveryReceipt(backupsDir);
    const delivered = new Map<string, DeliveryDigest>();
    const retained = listRollingBackups(backupsDir);
    let filename = retained[0]?.filename;
    try {
      privateDirectory(copyDir);
      protectBackupDirectory(copyDir);
      for (const item of retained) {
        filename = item.filename;
        const local = join(backupsDir,filename), remote = join(copyDir,filename);
        // Restore points from before guest links were hash-only hold usable link tokens: they stay
        // on this host and age out by rotation, never travel to the off-site copy.
        if (backupHoldsPlainGuestTokens(local)) {
          continue;
        }
        if (receiptMatchesCurrentFiles(previous, copyDir, local, remote, filename)) {
          delivered.set(filename, previous!.digests![filename]!);
          continue;
        }
        const sentDigest = deliverBackup(local, remote, filename, copyDir, backupsDir);
        if (!sentDigest) continue;
        delivered.set(filename, sentDigest);
      }
      // Only rotate the off-site copy when a backup was asked for; tidying the WAL never deletes off-site backups.
      if (createBackup) rotate(copyDir, maxBackups);
      const newest = retained[0];
      if (newest) offsite = delivered.has(newest.filename)
        ? {status:'verified',filename:newest.filename}
        : {status:'pending',filename:newest.filename,error:'最新恢复点含访客链接原文，只留在本机；下一次定时或手动备份后再外传'};
    } catch (err) {
      if (filename) offsite = {status:'pending',filename,error:(err as Error).message};
    }
    const tmpReceipt = receipt + '.' + randomUUID();
    const keptFilenames = retained.filter(x => delivered.has(x.filename)).map(x => x.filename);
    const digests: Record<string, DeliveryDigest> = {};
    for (const name of keptFilenames) digests[name] = delivered.get(name)!;
    writeFileSync(
      tmpReceipt,
      JSON.stringify({
        destination: resolve(copyDir),
        filenames: keptFilenames,
        digests,
        cleanVerified: offsite?.status === 'verified',
        ...offsite
      }),
      { flag: 'wx', mode: 0o600 }
    );
    renameSync(tmpReceipt,receipt);
  }

  const remainingBackups = listRollingBackups(backupsDir);
  const dbSizeBytes = safeFileSize(resolvedDb);
  const walSizeBytes = safeFileSize(`${resolvedDb}-wal`);

  return {
    ok: true,
    dbSizeBytes,
    walSizeBytes,
    checkpointed,
    ...(backupFile ? { backupFile } : {}),
    ...(offsite ? { offsite } : {}),
    backupCount: remainingBackups.length
  };
}

/** Opens a backup read-only and runs PRAGMA quick_check. */
export function verifyBackupFile(filePath: string): boolean {
  let copy: DatabaseSync | null = null;
  try {
    copy = new DatabaseSync(filePath, { readOnly: true });
    const row = copy.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined;
    return String(Object.values(row ?? {})[0] ?? '') === 'ok';
  } catch {
    return false;
  } finally {
    try {
      copy?.close();
    } catch {
      // ignore
    }
  }
}

export interface BackupSchedule {
  intervalHours: number;
  keep: number;
  copyDir: string | null;
}

/**
 * PERSIM_BACKUP_INTERVAL_HOURS (default 24, 0 disables), PERSIM_BACKUP_KEEP (default 14),
 * PERSIM_BACKUP_COPY_DIR (optional off-site copy target).
 */
/** Reads the alias table in config/env.ts; `env` defaults to the process environment. */
export function resolveBackupSchedule(env?: NodeJS.ProcessEnv): BackupSchedule {
  // Raw values: an explicitly empty interval has always meant 0 (automatic backups off).
  const hours = Number(envRaw('backupIntervalHours', env) ?? 24);
  const keep = Number(envRaw('backupKeep', env));
  const copyDir = String(envRaw('backupCopyDir', env) ?? '').trim();
  return {
    intervalHours: Number.isFinite(hours) && hours >= 0 ? hours : 24,
    keep: backupRetention(keep),
    copyDir: copyDir ? resolve(copyDir) : null
  };
}

/**
 * True when the newest automatic backup is older than the interval (or there is none).
 * Replaces the old "every 4th 6-hour tick" rule, which never fired on servers restarted
 * more often than once a day.
 */
export function isBackupDue(
  dbPath: string,
  intervalHours: number,
  now = Date.now(),
  copyDir?: string | null
): boolean {
  if (!dbPath || dbPath === ':memory:' || intervalHours <= 0) return false;
  const dir = rollingBackupsDirectory(dbPath);
  const backups = listRollingBackups(dir);
  const newest = backups[0];
  if (!newest) return true;
  const ts = Date.parse(newest.createdAt);
  if (!Number.isFinite(ts) || now - ts >= intervalHours * 60 * 60 * 1000) return true;
  if (copyDir) {
    try {
      if (backupHoldsPlainGuestTokens(join(dir, newest.filename))) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export interface RestoreDrillReport {
  ok: boolean;
  backupFile: string;
  sizeBytes: number;
  quickCheck: string;
  tables: Record<string, number>;
  missingTables: string[];
  backupScope: string;
  backupLabel: string;
  error?: string;
}

function requiredBackupSchema() {
  const reference = new DatabaseSync(':memory:');
  try {
    initSchema(reference);
    return new Map(listTables(reference).map(table => {
      const columns = reference.prepare(`PRAGMA table_info("${table}")`).all().map(row => String(row.name));
      return [table,columns];
    }));
  } finally {
    reference.close();
  }
}

/**
 * v2.7.10 restore drill: open a backup read-only, run quick_check and count core tables.
 * Proves the backup is restorable without touching the live database.
 */
export function runRestoreDrill(backupFile: string): RestoreDrillReport {
  const report: RestoreDrillReport = {
    ok: false,
    backupFile,
    sizeBytes: safeFileSize(backupFile),
    quickCheck: '',
    ...databaseBackupInfo,
    missingTables: [],
    tables: {}
  };
  const schema = requiredBackupSchema();
  const required = [...schema.keys()];
  let copy: DatabaseSync | null = null;
  try {
    copy = new DatabaseSync(backupFile, { readOnly: true });
    for (const [table,columns] of schema) {
      try {
        const fields = columns.map(c => `typeof(t."${c}")`).join(', ');
        copy.prepare(`SELECT ${fields} FROM "${table}" AS t LIMIT 1`).get();
        const row = copy.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
        report.tables[table] = Number(row.c);
      } catch {
        report.tables[table] = -1;
        report.missingTables.push(table);
      }
    }
    const qc = copy.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined;
    report.quickCheck = String(Object.values(qc ?? {})[0] ?? '');
    report.ok = report.quickCheck === 'ok' && report.missingTables.length === 0;
    if (report.ok) {
      verifyDatabaseIdentity(copy);
      if (copy.prepare("SELECT 1 FROM sqlite_schema WHERE name='suria_redacted_export'").get())
        throw new Error('这是脱敏数据导出，不能用于灾难恢复');
      if (copy.prepare('PRAGMA foreign_key_check').get()) throw new Error('外键校验失败');
      if (report.tables.users && !copy.prepare("SELECT password_hash FROM users WHERE role='admin' AND disabled_at IS NULL").all()
        .some(u => /^scrypt\$[^$]+\$[a-f0-9]{128}$/i.test(String(u.password_hash)))) throw new Error('没有可接管的管理员登录凭据');
      verifyRecoveryFiles(copy,companionDirectory(backupFile));
    }
    if (report.missingTables.length) report.error = '必需表缺失或不可读：' + report.missingTables.join('、');
  } catch (err) {
    report.ok = false;
    report.missingTables = required.filter(table => !(report.tables[table] >= 0));
    report.error = (err as Error).message;
  } finally {
    try {
      copy?.close();
    } catch {
      // ignore
    }
  }
  return report;
}
