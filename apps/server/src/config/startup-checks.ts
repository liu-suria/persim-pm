import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { firstEnv, isPlaceholderSecret } from '../config/env.js';

/**
 * Without PERSIM_SECRET every restart minted a new HMAC key, logging every workbench user,
 * member and guest out, and two processes could not verify each other's cookies. When the
 * variable is missing we persist a generated secret next to the database (0600), so a
 * single-host deployment is stable with zero config. An explicit env value always wins.
 */
export function ensurePersistentAppSecret(dbPath: string | undefined | null): 'env' | 'file' | 'skipped' {
  const env = firstEnv(process.env, 'PERSIM_SECRET', 'SESSION_SECRET', 'SURIA_V2_SECRET');
  if (env && !isPlaceholderSecret(env) && env.length >= 16) {
    process.env.PERSIM_SECRET = env;
    process.env.SURIA_V2_SECRET = env;
    return 'env';
  }
  const unavailable = (): 'skipped' => {
    if (resolveRequireAuthDefault()) {
      throw new Error('生产鉴权需要持久签名密钥。请检查 .persim-secret 或配置 PERSIM_SECRET');
    }
    return 'skipped';
  };
  if (!dbPath || dbPath === ':memory:') return unavailable();

  const dir = dirname(resolve(dbPath));
  const legacyFile = join(dir, '.suria-v2-secret');
  const file = existsSync(legacyFile) && !existsSync(join(dir, '.persim-secret'))
    ? legacyFile
    : join(dir, '.persim-secret');
  try {
    let secret: string;
    if (existsSync(file)) {
      secret = readFileSync(file, 'utf8').trim();
      if (secret.length < 32 || isPlaceholderSecret(secret)) throw new Error('Invalid persisted secret');
    } else {
      mkdirSync(dirname(file), { recursive: true });
      secret = randomBytes(32).toString('hex');
      writeFileSync(file, secret + '\n', { mode: 0o600, flag: 'wx' });
    }
    try {
      chmodSync(file, 0o600);
    } catch {
      // best effort on filesystems without POSIX modes
    }
    process.env.PERSIM_SECRET = secret;
    process.env.SURIA_V2_SECRET = secret;
    return 'file';
  } catch {
    return unavailable();
  }
}

/**
 * Workbench auth defaults to ON in production. PERSIM_AUTH=1/true (or SURIA_V2_AUTH) forces it on,
 * 0/false explicitly allows anonymous mode (e.g. a trusted intranet or isolated test).
 */
export function resolveRequireAuthDefault(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (firstEnv(env, 'PERSIM_AUTH', 'SURIA_V2_AUTH') ?? '').toLowerCase();
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return env.NODE_ENV === 'production';
}

/** Demo data only when explicitly enabled (or in non-production legacy callers). */
export function resolveSeedDemoDefault(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (firstEnv(env, 'PERSIM_DEMO', 'SEED_DEMO') ?? '').toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return env.NODE_ENV !== 'production';
}

export interface StartupWarning {
  level: 'warn' | 'error';
  message: string;
}

/** Security posture checks printed at boot (production only escalates to errors). */
export function collectStartupWarnings(
  env: NodeJS.ProcessEnv = process.env,
  overrides?: { requireAuth?: boolean }
): StartupWarning[] {
  const production = env.NODE_ENV === 'production';
  const out: StartupWarning[] = [];
  const effectiveRequireAuth = overrides?.requireAuth ?? resolveRequireAuthDefault(env);
  if (!effectiveRequireAuth) {
    out.push({
      level: production ? 'error' : 'warn',
      message: production
        ? '工作台鉴权被显式关闭（PERSIM_AUTH=0）：所有工作台 API 可匿名读写。'
        : '开发模式未开启工作台鉴权：所有工作台 API 可匿名读写（生产环境默认开启）。'
    });
  }
  const secret = firstEnv(env, 'PERSIM_SECRET', 'SESSION_SECRET', 'SURIA_V2_SECRET') ?? '';
  if (secret.length < 16 || isPlaceholderSecret(secret)) {
    out.push({
      level: production ? 'error' : 'warn',
      message: '未配置有效 PERSIM_SECRET（≥16 位且不可用占位值）：Cookie 签名密钥为临时值，重启后全员掉线。'
    });
  }
  const trust = (firstEnv(env, 'PERSIM_TRUST_PROXY', 'SURIA_V2_TRUST_PROXY') ?? '').toLowerCase();
  if (trust === '1' || trust === 'true') {
    out.push({
      level: 'warn',
      message:
        'PERSIM_TRUST_PROXY=1 信任所有来源的 X-Forwarded-*：请确认反向代理会覆盖 X-Forwarded-Host，否则可绕过评审站隔离。'
    });
  }
  return out;
}
