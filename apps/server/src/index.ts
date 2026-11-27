import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { collectStartupWarnings, ensurePersistentAppSecret, resolveSeedDemoDefault } from './utils/startup-checks.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// v2.14.1: same default as the web dev proxy (vite.config.ts) and production (PORT=4200).
const port = Number(process.env.PORT ?? 4200);
const host = process.env.HOST ?? '0.0.0.0';
const dbPath = process.env.DB_PATH ?? resolve(__dirname, '..', 'data', 'suria-v2.db');
const staticDir = process.env.STATIC_DIR ?? resolve(__dirname, '..', '..', 'web', 'dist');
const seedDemo = resolveSeedDemoDefault();

const secretSource = ensurePersistentAppSecret(dbPath);
if (secretSource === 'file') {
  console.log('[persim-pm] SURIA_V2_SECRET not set; using persisted secret next to the database');
}
const startupWarnings = collectStartupWarnings();
for (const w of startupWarnings) {
  const line = `[persim-pm] ${w.level === 'error' ? 'SECURITY' : 'WARN'}: ${w.message}`;
  if (w.level === 'error') console.error(line);
  else console.warn(line);
}
if (process.env.SURIA_V2_STRICT_STARTUP === '1' && startupWarnings.some(w => w.level === 'error')) {
  console.error('[persim-pm] SURIA_V2_STRICT_STARTUP=1: refusing to start with insecure configuration');
  process.exit(1);
}

const app = await createApp({
  dbPath,
  staticDir,
  seedDemo,
  logger: process.env.NODE_ENV !== 'test'
});

try {
  await app.listen({ port, host });
  console.log(`[persim-pm] Server listening on http://${host}:${port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
