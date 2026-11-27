import { createHash, createHmac } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { outbound } from '../../utils/outbound.js';
import { decryptSecretValue, encryptSecretValue, isEncryptedSecret, safeDecryptSecretValue } from '../../utils/secret-box.js';
import { nowIso } from '../../utils/ids.js';

export type OffsiteBackupProvider = 's3' | 'webdav';

export interface OffsiteBackupConfig {
  enabled: boolean;
  provider: OffsiteBackupProvider;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  webdavUrl: string;
  username: string;
  password: string;
  intervalHours: number;
}

export interface OffsiteBackupStatus {
  lastRunAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastFilename: string | null;
  lastError: string | null;
}

const CONFIG_KEY = 'offsiteBackupConfig';
const STATUS_KEY = 'offsiteBackupStatus';

export function defaultOffsiteBackupConfig(): OffsiteBackupConfig {
  return {
    enabled: false,
    provider: 's3',
    endpoint: '',
    region: 'ap-guangzhou',
    bucket: '',
    prefix: 'persim-backups/',
    accessKeyId: '',
    secretAccessKey: '',
    webdavUrl: '',
    username: '',
    password: '',
    intervalHours: 24,
  };
}

export function tryReadOffsiteBackupConfig(
  db: DatabaseSync
): { ok: true; config: OffsiteBackupConfig } | { ok: false; decryptFailed: boolean; config: OffsiteBackupConfig } {
  const row = db
    .prepare('SELECT value FROM system_settings WHERE key = ?')
    .get(CONFIG_KEY) as { value: string } | undefined;
  if (!row?.value) return { ok: true, config: defaultOffsiteBackupConfig() };
  let raw = row.value;
  if (isEncryptedSecret(raw)) {
    try {
      raw = decryptSecretValue(raw);
    } catch {
      return { ok: false, decryptFailed: true, config: defaultOffsiteBackupConfig() };
    }
  }
  try {
    const parsed = JSON.parse(raw) as Partial<OffsiteBackupConfig>;
    return {
      ok: true,
      config: {
        ...defaultOffsiteBackupConfig(),
        ...parsed,
        provider: parsed.provider === 'webdav' ? 'webdav' : 's3',
        enabled: parsed.enabled === true,
        intervalHours: Math.max(1, Math.min(168, Number(parsed.intervalHours) || 24)),
      },
    };
  } catch {
    return { ok: false, decryptFailed: false, config: defaultOffsiteBackupConfig() };
  }
}

export function readOffsiteBackupConfig(db: DatabaseSync): OffsiteBackupConfig {
  const res = tryReadOffsiteBackupConfig(db);
  return res.config;
}

export function maskOffsiteBackupConfig(cfg: OffsiteBackupConfig): OffsiteBackupConfig {
  return {
    ...cfg,
    accessKeyId: cfg.accessKeyId ? '****' : '',
    secretAccessKey: cfg.secretAccessKey ? '****' : '',
    username: cfg.username ? '****' : '',
    password: cfg.password ? '****' : '',
  };
}

export function saveOffsiteBackupConfig(db: DatabaseSync, cfg: OffsiteBackupConfig): void {
  const payload = encryptSecretValue(JSON.stringify(cfg));
  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(CONFIG_KEY, payload, nowIso());
}

export function readOffsiteBackupStatus(db: DatabaseSync): OffsiteBackupStatus {
  const row = db
    .prepare('SELECT value FROM system_settings WHERE key = ?')
    .get(STATUS_KEY) as { value: string } | undefined;
  if (!row?.value) {
    return { lastRunAt: null, lastStatus: null, lastFilename: null, lastError: null };
  }
  try {
    return JSON.parse(row.value) as OffsiteBackupStatus;
  } catch {
    return { lastRunAt: null, lastStatus: null, lastFilename: null, lastError: null };
  }
}

export function saveOffsiteBackupStatus(db: DatabaseSync, status: OffsiteBackupStatus): void {
  db.prepare(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(STATUS_KEY, JSON.stringify(status), nowIso());
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * Uploads a buffer to S3 / Tencent Cloud COS / Aliyun OSS (AWS SigV4) or WebDAV (Basic Auth).
 * Uses centralized outbound.fetch for SSRF protection.
 */
export async function uploadToOffsiteTarget(
  cfg: OffsiteBackupConfig,
  filename: string,
  payload: Buffer,
  timeoutMs = 30000
): Promise<{ statusCode: number; targetUrl: string }> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (cfg.provider === 'webdav') {
    const base = cfg.webdavUrl.trim().replace(/\/+$/, '');
    if (!base || !/^https:\/\//i.test(base)) {
      throw new Error('为保护全量数据库与凭证传输安全，WebDAV 异地备份仅支持 https:// 地址');
    }
    const targetUrl = `${base}/${encodeURIComponent(safeName)}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
    };
    if (cfg.username || cfg.password) {
      headers.Authorization = `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64')}`;
    }
    const res = await outbound.fetch(
      targetUrl,
      {
        method: 'PUT',
        headers,
        body: new Uint8Array(payload),
        signal: AbortSignal.timeout(timeoutMs),
      },
      { httpsOnly: true }
    );
    if (!res.ok) {
      throw new Error(`WebDAV 上传失败（HTTP ${res.status}）`);
    }
    return { statusCode: res.status, targetUrl };
  }

  // S3 / Tencent COS / Aliyun OSS (AWS Signature Version 4)
  const endpointRaw = cfg.endpoint.trim().replace(/\/+$/, '');
  if (!endpointRaw || !/^https:\/\//i.test(endpointRaw)) {
    throw new Error('为保护全量数据库传输安全，对象存储 Endpoint 仅支持 https:// 地址');
  }
  const bucket = cfg.bucket.trim().replace(/^\/+|\/+$/g, '');
  if (!bucket) throw new Error('请填写存储桶名称（Bucket）');
  if (!cfg.accessKeyId.trim() || !cfg.secretAccessKey.trim()) {
    throw new Error('请填写 AccessKeyId 与 SecretAccessKey');
  }

  const region = (cfg.region || 'us-east-1').trim();
  const prefix = cfg.prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  const objectKey = prefix ? `${prefix}/${safeName}` : safeName;
  const endpointUrl = new URL(endpointRaw);

  // Support virtual-hosted-style (mandatory for Tencent COS buckets created after 2024-01-01)
  const isCos = endpointUrl.hostname.toLowerCase().endsWith('.myqcloud.com');
  const bucketInHost = endpointUrl.hostname.toLowerCase().startsWith(`${bucket.toLowerCase()}.`);
  const effectiveHost = !bucketInHost && isCos ? `${bucket}.${endpointUrl.host}` : endpointUrl.host;
  const effectiveOrigin = `${endpointUrl.protocol}//${effectiveHost}`;
  const canonicalUri =
    bucketInHost || isCos
      ? `/${encodeS3Path(objectKey)}`
      : `/${encodeURIComponent(bucket)}/${encodeS3Path(objectKey)}`;
  const targetUrl = `${effectiveOrigin}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(payload);

  const canonicalHeaders = `host:${effectiveHost}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey.trim()}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId.trim()}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await outbound.fetch(
    targetUrl,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        Authorization: authorization,
      },
      body: new Uint8Array(payload),
      signal: AbortSignal.timeout(timeoutMs),
    },
    { httpsOnly: true }
  );

  if (!res.ok) {
    throw new Error(`对象存储上传失败（HTTP ${res.status}）`);
  }
  return { statusCode: res.status, targetUrl };
}
