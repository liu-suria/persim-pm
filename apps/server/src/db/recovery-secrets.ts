import { decryptTotpSecret } from '../utils/totp.js';
import type { DatabaseSync } from 'node:sqlite';
import { decryptSecretValue, masterKeyFingerprint } from '../utils/secret-box.js';
import { getRawSystemSetting } from '../utils/system-settings.js';

export function verifyRecoverySecrets(db: DatabaseSync, signingSecret?: string) {
  const hasMeta = db.prepare("SELECT 1 FROM sqlite_schema WHERE name='suria_recovery_meta'").get();
  const expected = hasMeta && db.prepare("SELECT value FROM suria_recovery_meta WHERE key='master_key_sha256'").get();
  if (expected && expected.value !== masterKeyFingerprint())
    throw new Error('灾备主密钥指纹不匹配，请配置原 PERSIM_MASTER_KEY');
  if (db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='totp_enabled_at'").get()) {
    for (const row of db.prepare('SELECT totp_secret FROM users WHERE totp_enabled_at IS NOT NULL').iterate()) {
      if (!decryptTotpSecret(String(row.totp_secret ?? ''), signingSecret))
        throw new Error('无法解密已启用的双因素认证，请核对原签名密钥');
    }
  }
  try {
    for (const [table, column] of [
      ['integrations', 'config_json'],
      ['outbound_webhooks', 'secret_enc']
    ]) {
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table!))
        for (const row of db
          .prepare(`SELECT ${column} AS secret FROM ${table} WHERE ${column} LIKE 'enc:v1:%'`)
          .iterate())
          decryptSecretValue(String(row.secret));
    }
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='system_settings'").get()) return;
    for (const key of ['proxyUrl', 'proxy_url', 'offsiteBackupConfig'])
      decryptSecretValue(getRawSystemSetting(db, key) ?? '');
  } catch {
    throw new Error('备份的敏感配置无法解密，请检查 PERSIM_MASTER_KEY 和备份完整性');
  }
}
