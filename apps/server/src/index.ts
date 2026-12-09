import { dirname } from 'node:path';
import { createApp } from './app.js';
import { isTestRuntime, resolveRuntimeConfig } from './config/env.js';
import { verifyPersimDatabaseBeforeWrite } from './db/database-identity.js';
import { collectStartupWarnings, ensurePersistentAppSecret } from './config/startup-checks.js';

const cfg = resolveRuntimeConfig();
for (const notice of cfg.retiredEnvNotices) console.warn(`[persim-pm] WARN: ${notice}`);
verifyPersimDatabaseBeforeWrite(cfg.dbPath);

const secretSource = ensurePersistentAppSecret(cfg.dbPath);
if (secretSource === 'file') {
  console.log('[persim-pm] PERSIM_SECRET not set; using persisted secret next to the database');
}
const startupWarnings = collectStartupWarnings(undefined, { requireAuth: cfg.requireAuth });
for (const w of startupWarnings) {
  const line = `[persim-pm] ${w.level === 'error' ? 'SECURITY' : 'WARN'}: ${w.message}`;
  if (w.level === 'error') console.error(line);
  else console.warn(line);
}
if (cfg.strictStartup && startupWarnings.some(w => w.level === 'error')) {
  console.error('[persim-pm] PERSIM_STRICT_STARTUP=1: refusing to start with insecure configuration');
  process.exit(1);
}

const app = await createApp({
  dbPath: cfg.dbPath,
  staticDir: cfg.staticDir,
  seedDemo: cfg.seedDemo,
  requireAuth: cfg.requireAuth,
  logger: !isTestRuntime()
});

let shuttingDown = false;
const gracefulShutdown = (signal: NodeJS.Signals) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[persim-pm] Received ${signal}, draining in-flight requests and closing SQLite cleanly...`);
  const forceTimer = setTimeout(() => {
    console.error('[persim-pm] Graceful shutdown timed out after 15s, forcing exit');
    process.exit(1);
  }, 15_000);
  forceTimer.unref();
  void app
    .close()
    .then(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    })
    .catch((err) => {
      console.error('[persim-pm] Error during graceful shutdown:', err);
      clearTimeout(forceTimer);
      process.exit(1);
    });
};

process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.once('SIGINT', () => gracefulShutdown('SIGINT'));

try {
  await app.listen({ port: cfg.port, host: cfg.host });
  console.log(`[persim-pm] Server listening on http://${cfg.host}:${cfg.port} (data: ${dirname(cfg.dbPath)})`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
