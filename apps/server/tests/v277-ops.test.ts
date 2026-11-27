import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { initSchema } from '../src/db/schema.js';
import {
  isBackupDue,
  listRollingBackups,
  resolveBackupSchedule,
  runSqliteMaintenance,
  verifyBackupFile
} from '../src/db/maintenance.js';

describe('v2.7.7 backups', () => {
  it('backs up when the newest backup is stale, verifies it, and honours retention', () => {
    const dir = mkdtempSync(join(tmpdir(), 'suria-backup-'));
    const dbPath = join(dir, 'suria.db');
    const db = openDatabase(dbPath);
    try {
      initSchema(db);
      assert.equal(isBackupDue(dbPath, 24), true, 'no backup yet → due');

      const first = runSqliteMaintenance(db, dbPath, { createBackup: true, maxBackups: 2 });
      assert.ok(first.backupFile);
      const backupsDir = join(dir, 'backups');
      assert.equal(verifyBackupFile(join(backupsDir, first.backupFile!)), true);
      assert.equal(isBackupDue(dbPath, 24), false, 'fresh backup → not due');

      // Age the backup beyond the interval → due again (the old 4th-tick rule missed this after restarts).
      const old = (Date.now() - 25 * 3600 * 1000) / 1000;
      utimesSync(join(backupsDir, first.backupFile!), old, old);
      assert.equal(isBackupDue(dbPath, 24), true);

      runSqliteMaintenance(db, dbPath, { createBackup: true, maxBackups: 2 });
      runSqliteMaintenance(db, dbPath, { createBackup: true, maxBackups: 2 });
      assert.equal(listRollingBackups(backupsDir).length, 2, 'retention keeps the newest 2');
      assert.equal(isBackupDue(dbPath, 0), false, 'interval 0 disables scheduled backups');
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a corrupt backup file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'suria-backup-bad-'));
    try {
      const bad = join(dir, 'bad.sqlite');
      writeFileSync(bad, 'not a database');
      assert.equal(verifyBackupFile(bad), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the schedule from the environment with safe fallbacks', () => {
    assert.deepEqual(resolveBackupSchedule({}), { intervalHours: 24, keep: 14, copyDir: null });
    assert.deepEqual(resolveBackupSchedule({ SURIA_V2_BACKUP_INTERVAL_HOURS: '6', SURIA_V2_BACKUP_KEEP: '30' }), {
      intervalHours: 6,
      keep: 30,
      copyDir: null
    });
    assert.deepEqual(resolveBackupSchedule({ SURIA_V2_BACKUP_INTERVAL_HOURS: 'x', SURIA_V2_BACKUP_KEEP: '0' }), {
      intervalHours: 24,
      keep: 14,
      copyDir: null
    });
  });
});
