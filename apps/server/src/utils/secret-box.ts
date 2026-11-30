import { createHash, createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const ENVELOPE_PREFIX = 'enc:v1:';
const HKDF_SALT = Buffer.from('persim-pm-at-rest-v1', 'utf8');
const HKDF_INFO = Buffer.from('aes-256-gcm-secret-box', 'utf8');

let cachedRawKey: string | undefined;
let cachedDerivedKey: Buffer | null = null;

function resolveMasterKey(): Buffer | null {
  const raw = (process.env.PERSIM_MASTER_KEY || process.env.SURIA_V2_MASTER_KEY || '').trim();
  if (!raw) return null;
  if (cachedRawKey === raw && cachedDerivedKey) return cachedDerivedKey;
  cachedRawKey = raw;
  cachedDerivedKey = Buffer.from(hkdfSync('sha256', Buffer.from(raw, 'utf8'), HKDF_SALT, HKDF_INFO, 32));
  return cachedDerivedKey;
}

export function masterKeyFingerprint(): string | null {
  const key = resolveMasterKey();
  return key && createHash('sha256').update(key).digest('hex');
}

export function isMasterKeyConfigured(): boolean {
  return resolveMasterKey() !== null;
}

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX);
}

/**
 * Encrypts a sensitive string with AES-256-GCM when PERSIM_MASTER_KEY is configured.
 * Falls back to plaintext when no master key is set (zero-config local/dev mode).
 */
export function encryptSecretValue(plaintext: string): string {
  if (!plaintext) return '';
  if (isEncryptedSecret(plaintext)) return plaintext;
  const key = resolveMasterKey();
  if (!key) return plaintext;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/**
 * Transparently decrypts AES-256-GCM envelopes and passes through legacy plaintext values.
 */
export function decryptSecretValue(stored: string): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;
  const key = resolveMasterKey();
  if (!key) {
    throw new Error('检测到已加密的敏感配置，但未设置环境变量 PERSIM_MASTER_KEY，无法解密');
  }
  const rest = stored.slice(ENVELOPE_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) {
    throw new Error('加密配置格式损坏');
  }
  const [ivB64, tagB64, dataB64] = parts as [string, string, string];
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const data = Buffer.from(dataB64, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function safeDecryptSecretValue(stored: string): string {
  try {
    return decryptSecretValue(stored);
  } catch {
    return '';
  }
}
