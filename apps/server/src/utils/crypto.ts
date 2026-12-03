import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createId, nowIso } from './ids.js';
import { envSetting } from '../config/env.js';
import { CommandError } from './command.js';

let cachedEphemeralSecret: string | null = null;

export function getAppSecret(): string {
  const envSecret = envSetting('secret');
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = randomBytes(32).toString('hex');
  }
  return cachedEphemeralSecret;
}

// Bound concurrent memory-hard operations and their waiters in the single server process.
let activeKdfs = 0;
const kdfQueue: Array<() => void> = [];
async function derivePassword(password: string, salt: string): Promise<Buffer> {
  if (activeKdfs < 4) activeKdfs++;
  else {
    if (kdfQueue.length >= 16) throw new CommandError('密码验证繁忙，请稍后重试', 429);
    await new Promise<void>(resume => kdfQueue.push(resume));
  }
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key)));
  } finally {
    const next = kdfQueue.shift();
    if (next) next();
    else activeKdfs--;
  }
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = await derivePassword(password, salt);
  return ['scrypt', salt, derived.toString('hex')].join('$');
}

export async function verifyPasswordAsync(password: string, hash: string | null | undefined): Promise<boolean> {
  const parts = hash?.split('$');
  const valid = parts?.length === 3 && parts[0] === 'scrypt' && parts[1] && /^[a-fA-F0-9]{128}$/.test(parts[2]);
  const key = await derivePassword(password, valid ? parts[1] : 'suria-timing-equalizer');
  return Boolean(valid && timingSafeEqual(key, Buffer.from(parts![2], 'hex')));
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signToken(payload: Record<string, unknown>, secret = getAppSecret()): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedToken<T extends Record<string, unknown>>(
  token: string | undefined | null,
  secret = getAppSecret()
): T | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) {
    return null;
  }
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function escapeHtml(input: string): string {
  return String(input)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const auditCredential = new AsyncLocalStorage<string>();

/** Attribute all audit events from one authenticated command, including nested style-kit updates. */
export function withAuditCredential<T>(id: string, command: () => T): T {
  return auditCredential.run(id, command);
}

export function logAudit(
  db: DatabaseSync,
  input: {
    projectId?: string | null;
    actor?: string;
    action: string;
    entityType: string;
    entityId: string;
    payload?: Record<string, unknown>;
  }
): void {
  const credentialId = auditCredential.getStore();
  db.prepare(
    `INSERT INTO audit_logs (id, project_id, actor, action, entity_type, entity_id, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    createId('aud'),
    input.projectId ?? null,
    input.actor ?? 'pm',
    input.action,
    input.entityType,
    input.entityId,
    JSON.stringify(credentialId ? { ...input.payload, credentialId } : input.payload ?? {}),
    nowIso()
  );
}
