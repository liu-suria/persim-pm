import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = resolve(__dirname, '..', '..');
export const REPO_ROOT = resolve(SERVER_ROOT, '..', '..');

const PLACEHOLDER_SECRETS = new Set([
  'change-me',
  'change-me-to-a-long-random-secret',
  'changeme',
  'secret',
  'your-secret-here',
  'replace-me',
]);

function parseRootEnvFile(env: NodeJS.ProcessEnv): Record<string, string> {
  if (env.NODE_ENV === 'test') return {};
  const candidate = resolve(REPO_ROOT, '.env');
  if (!existsSync(candidate)) return {};
  const parsed: Record<string, string> = {};
  try {
    const raw = readFileSync(candidate, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val) parsed[key] = val;
    }
  } catch {
    // Ignore unreadable .env
  }
  return parsed;
}

export function firstEnv(env: NodeJS.ProcessEnv, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = env[key]?.trim();
    if (val) return val;
  }
  return undefined;
}

/** Resolve aliases by source precedence: process.env first, then .env file. */
function resolveLayered(
  env: NodeJS.ProcessEnv,
  dotenv: Record<string, string>,
  ...keys: string[]
): string | undefined {
  const fromProc = firstEnv(env, ...keys);
  if (fromProc !== undefined) return fromProc;
  for (const key of keys) {
    const val = dotenv[key]?.trim();
    if (val) return val;
  }
  return undefined;
}

export function isPlaceholderSecret(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  if (PLACEHOLDER_SECRETS.has(normalized)) return true;
  return normalized.startsWith('change-me') || normalized.startsWith('replace-me');
}

export interface PersimRuntimeConfig {
  port: number;
  host: string;
  dbPath: string;
  staticDir: string;
  publicUrl?: string;
  seedDemo: boolean;
  requireAuth: boolean;
  strictStartup: boolean;
}

/**
 * Single configuration resolver for Persim PM.
 * Precedence: explicit process.env (any alias) -> root .env file -> secure defaults.
 */
export function resolveRuntimeConfig(env: NodeJS.ProcessEnv = process.env): PersimRuntimeConfig {
  const dotenv = parseRootEnvFile(env);

  const secret = resolveLayered(env, dotenv, 'PERSIM_SECRET', 'SESSION_SECRET', 'SURIA_V2_SECRET');
  if (secret) {
    if (isPlaceholderSecret(secret)) {
      throw new Error('拒绝启动：检测到公开占位签名密钥，请删除占位值或替换为随机强密钥（≥32 位）');
    }
    env.PERSIM_SECRET = secret;
    env.SURIA_V2_SECRET = secret;
  }

  const masterKey = resolveLayered(env, dotenv, 'PERSIM_MASTER_KEY', 'SURIA_V2_MASTER_KEY');
  if (masterKey) {
    if (isPlaceholderSecret(masterKey)) {
      throw new Error('拒绝启动：PERSIM_MASTER_KEY 不能使用公开占位值');
    }
    env.PERSIM_MASTER_KEY = masterKey;
    env.SURIA_V2_MASTER_KEY = masterKey;
  }

  const setupToken = resolveLayered(env, dotenv, 'PERSIM_SETUP_TOKEN', 'SURIA_V2_SETUP_TOKEN');
  if (setupToken) {
    if (isPlaceholderSecret(setupToken)) {
      throw new Error('拒绝启动：PERSIM_SETUP_TOKEN 不能使用公开占位值');
    }
    env.PERSIM_SETUP_TOKEN = setupToken;
    env.SURIA_V2_SETUP_TOKEN = setupToken;
  }

  const publicUrl = resolveLayered(env, dotenv, 'PERSIM_PUBLIC_URL', 'WORKBENCH_URL', 'SURIA_V2_PUBLIC_URL');
  if (publicUrl) {
    env.PERSIM_PUBLIC_URL = publicUrl;
    env.SURIA_V2_PUBLIC_URL = publicUrl;
  }

  const opsSecret = resolveLayered(env, dotenv, 'PERSIM_OPS_SECRET', 'OPS_SECRET', 'SURIA_V2_OPS_SECRET');
  if (opsSecret) {
    if (isPlaceholderSecret(opsSecret)) {
      throw new Error('拒绝启动：PERSIM_OPS_SECRET 不能使用公开占位值');
    }
    env.PERSIM_OPS_SECRET = opsSecret;
    env.SURIA_V2_OPS_SECRET = opsSecret;
  }

  const trustProxy = resolveLayered(env, dotenv, 'PERSIM_TRUST_PROXY', 'SURIA_V2_TRUST_PROXY');
  if (trustProxy !== undefined) {
    env.PERSIM_TRUST_PROXY = trustProxy;
    env.SURIA_V2_TRUST_PROXY = trustProxy;
  }

  const rawPort = Number(resolveLayered(env, dotenv, 'PERSIM_PORT', 'PORT') ?? 4200);
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 4200;
  env.PERSIM_PORT = String(port);
  const host = resolveLayered(env, dotenv, 'PERSIM_HOST', 'HOST') ?? '127.0.0.1';

  const rawDbPath = resolveLayered(env, dotenv, 'PERSIM_DB_PATH', 'DB_PATH');
  let dbPath: string;
  if (rawDbPath) {
    dbPath = rawDbPath === ':memory:' || isAbsolute(rawDbPath) ? rawDbPath : resolve(REPO_ROOT, rawDbPath);
  } else {
    const newDefault = resolve(SERVER_ROOT, 'data', 'persim.db');
    const legacyDefault = resolve(SERVER_ROOT, 'data', 'suria-v2.db');
    const hasNew = existsSync(newDefault);
    const hasLegacy = existsSync(legacyDefault);
    if (hasNew && hasLegacy) {
      throw new Error(`同时检测到 ${newDefault} 和 ${legacyDefault}，请通过 PERSIM_DB_PATH 显式指定要打开的数据库`);
    }
    dbPath = hasLegacy && !hasNew ? legacyDefault : newDefault;
  }

  const rawStaticDir = resolveLayered(env, dotenv, 'PERSIM_STATIC_DIR', 'STATIC_DIR');
  const staticDir = rawStaticDir
    ? isAbsolute(rawStaticDir)
      ? rawStaticDir
      : resolve(REPO_ROOT, rawStaticDir)
    : resolve(REPO_ROOT, 'apps', 'web', 'dist');

  const demoRaw = (resolveLayered(env, dotenv, 'PERSIM_DEMO', 'SEED_DEMO') ?? '').toLowerCase();
  const seedDemo = demoRaw === '1' || demoRaw === 'true';

  const authRaw = (resolveLayered(env, dotenv, 'PERSIM_AUTH', 'SURIA_V2_AUTH') ?? '').toLowerCase();
  const requireAuth =
    authRaw === '1' || authRaw === 'true'
      ? true
      : authRaw === '0' || authRaw === 'false'
        ? false
        : env.NODE_ENV !== 'test';
  // Always propagate resolved auth posture (including root .env PERSIM_AUTH=0) so downstream
  // startup checks and factories agree 100% with the entrypoint.
  if (env.NODE_ENV !== 'test') {
    env.PERSIM_AUTH = requireAuth ? '1' : '0';
    env.SURIA_V2_AUTH = requireAuth ? '1' : '0';
  }

  const strictStartup = resolveLayered(env, dotenv, 'PERSIM_STRICT_STARTUP', 'SURIA_V2_STRICT_STARTUP') === '1';

  return {
    port,
    host,
    dbPath,
    staticDir,
    publicUrl,
    seedDemo,
    requireAuth,
    strictStartup,
  };
}
