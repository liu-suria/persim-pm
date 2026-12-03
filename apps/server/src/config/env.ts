import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = resolve(__dirname, '..', '..');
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

function firstEnv(env: NodeJS.ProcessEnv, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = env[key]?.trim();
    if (val) return val;
  }
  return undefined;
}

/**
 * The one table of environment variable names. Each setting lists its current name first and
 * the historical aliases that existing deployments still use, in precedence order. Every
 * server module reads configuration through `envSetting`; only this directory touches
 * `process.env` (enforced by the architecture tests).
 */
export const ENV_ALIASES = {
  secret: ['PERSIM_SECRET', 'SESSION_SECRET', 'SURIA_V2_SECRET'],
  masterKey: ['PERSIM_MASTER_KEY', 'SURIA_V2_MASTER_KEY'],
  setupToken: ['PERSIM_SETUP_TOKEN', 'SURIA_V2_SETUP_TOKEN'],
  publicUrl: ['PERSIM_PUBLIC_URL', 'WORKBENCH_URL', 'SURIA_V2_PUBLIC_URL'],
  opsSecret: ['PERSIM_OPS_SECRET', 'OPS_SECRET', 'SURIA_V2_OPS_SECRET'],
  trustProxy: ['PERSIM_TRUST_PROXY', 'SURIA_V2_TRUST_PROXY'],
  auth: ['PERSIM_AUTH', 'SURIA_V2_AUTH'],
  demo: ['PERSIM_DEMO', 'SEED_DEMO'],
  strictStartup: ['PERSIM_STRICT_STARTUP', 'SURIA_V2_STRICT_STARTUP'],
  port: ['PERSIM_PORT', 'PORT'],
  host: ['PERSIM_HOST', 'HOST'],
  dbPath: ['PERSIM_DB_PATH', 'DB_PATH'],
  staticDir: ['PERSIM_STATIC_DIR', 'STATIC_DIR'],
  modelTargets: ['PERSIM_MODEL_TARGETS', 'SURIA_V2_MODEL_TARGETS'],
  disableRateLimit: ['PERSIM_DISABLE_RATE_LIMIT'],
  allowHttpPush: ['PERSIM_ALLOW_HTTP_PUSH', 'ALLOW_HTTP_PUSH'],
  releaseRepo: ['PERSIM_RELEASE_REPO'],
  githubToken: ['PERSIM_GITHUB_TOKEN'],
  upstream: ['PERSIM_UPSTREAM', 'SURIA_V2_UPSTREAM'],
  serverIp: ['PERSIM_SERVER_IP', 'SURIA_V2_SERVER_IP'],
  caddySitesFile: ['PERSIM_CADDY_SITES_FILE', 'SURIA_V2_CADDY_SITES_FILE'],
  caddyMainConfig: ['PERSIM_CADDY_MAIN_CONFIG', 'SURIA_V2_CADDY_MAIN_CONFIG'],
  caddyAdminUrl: ['PERSIM_CADDY_ADMIN_URL', 'SURIA_V2_CADDY_ADMIN_URL'],
  backupIntervalHours: ['PERSIM_BACKUP_INTERVAL_HOURS', 'SURIA_V2_BACKUP_INTERVAL_HOURS'],
  backupKeep: ['PERSIM_BACKUP_KEEP', 'SURIA_V2_BACKUP_KEEP'],
  backupCopyDir: ['PERSIM_BACKUP_COPY_DIR', 'SURIA_V2_BACKUP_COPY_DIR'],
  nodeEnv: ['NODE_ENV']
} as const satisfies Record<string, readonly string[]>;

export type EnvSetting = keyof typeof ENV_ALIASES;

/** First non-empty, trimmed value of the setting's names, read at call time. */
export function envSetting(name: EnvSetting, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return firstEnv(env, ...ENV_ALIASES[name]);
}

/**
 * The value of the first name that is set at all, untouched. For settings where an empty or
 * padded value already had a meaning (an empty backup interval disables backups).
 */
export function envRaw(name: EnvSetting, env: NodeJS.ProcessEnv = process.env): string | undefined {
  for (const key of ENV_ALIASES[name]) if (env[key] !== undefined) return env[key];
  return undefined;
}

/** True only for the exact value "1" (the established switch syntax for these flags). */
export function envSwitch(name: EnvSetting, env: NodeJS.ProcessEnv = process.env): boolean {
  return envRaw(name, env) === '1';
}

const DEFAULT_PORT = 4200;

/** A TCP port from its raw setting, falling back to the default for missing or invalid input. */
export function parsePort(raw: string | undefined): number {
  const port = Number(raw ?? DEFAULT_PORT);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_PORT;
}

export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production';
}

export function isTestRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'test';
}

/** Records a resolved setting under all of its names so every reader agrees. */
export function publishEnvSetting(name: EnvSetting, value: string, env: NodeJS.ProcessEnv = process.env): void {
  for (const key of ENV_ALIASES[name]) if (key.startsWith('PERSIM_') || key.startsWith('SURIA_V2_')) env[key] = value;
}

/** Resolve aliases by source precedence: process.env first, then .env file. */
function resolveLayered(
  env: NodeJS.ProcessEnv,
  dotenv: Record<string, string>,
  name: EnvSetting
): string | undefined {
  const keys = ENV_ALIASES[name];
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

  const secret = resolveLayered(env, dotenv, 'secret');
  if (secret) {
    if (isPlaceholderSecret(secret)) {
      throw new Error('拒绝启动：检测到公开占位签名密钥，请删除占位值或替换为随机强密钥（≥32 位）');
    }
    env.PERSIM_SECRET = secret;
    env.SURIA_V2_SECRET = secret;
  }

  const masterKey = resolveLayered(env, dotenv, 'masterKey');
  if (masterKey) {
    if (isPlaceholderSecret(masterKey)) {
      throw new Error('拒绝启动：PERSIM_MASTER_KEY 不能使用公开占位值');
    }
    env.PERSIM_MASTER_KEY = masterKey;
    env.SURIA_V2_MASTER_KEY = masterKey;
  }

  const setupToken = resolveLayered(env, dotenv, 'setupToken');
  if (setupToken) {
    if (isPlaceholderSecret(setupToken)) {
      throw new Error('拒绝启动：PERSIM_SETUP_TOKEN 不能使用公开占位值');
    }
    env.PERSIM_SETUP_TOKEN = setupToken;
    env.SURIA_V2_SETUP_TOKEN = setupToken;
  }

  const publicUrl = resolveLayered(env, dotenv, 'publicUrl');
  if (publicUrl) {
    env.PERSIM_PUBLIC_URL = publicUrl;
    env.SURIA_V2_PUBLIC_URL = publicUrl;
  }

  const opsSecret = resolveLayered(env, dotenv, 'opsSecret');
  if (opsSecret) {
    if (isPlaceholderSecret(opsSecret)) {
      throw new Error('拒绝启动：PERSIM_OPS_SECRET 不能使用公开占位值');
    }
    env.PERSIM_OPS_SECRET = opsSecret;
    env.SURIA_V2_OPS_SECRET = opsSecret;
  }

  const trustProxy = resolveLayered(env, dotenv, 'trustProxy');
  if (trustProxy !== undefined) {
    env.PERSIM_TRUST_PROXY = trustProxy;
    env.SURIA_V2_TRUST_PROXY = trustProxy;
  }

  const port = parsePort(resolveLayered(env, dotenv, 'port'));
  env.PERSIM_PORT = String(port);
  const host = resolveLayered(env, dotenv, 'host') ?? '127.0.0.1';

  const rawDbPath = resolveLayered(env, dotenv, 'dbPath');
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

  const rawStaticDir = resolveLayered(env, dotenv, 'staticDir');
  const staticDir = rawStaticDir
    ? isAbsolute(rawStaticDir)
      ? rawStaticDir
      : resolve(REPO_ROOT, rawStaticDir)
    : resolve(REPO_ROOT, 'apps', 'web', 'dist');

  const demoRaw = (resolveLayered(env, dotenv, 'demo') ?? '').toLowerCase();
  const seedDemo = demoRaw === '1' || demoRaw === 'true';

  const authRaw = (resolveLayered(env, dotenv, 'auth') ?? '').toLowerCase();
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

  const strictStartup = resolveLayered(env, dotenv, 'strictStartup') === '1';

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
