import { defineConfig, devices } from '@playwright/test';

/**
 * v2.7.6 browser smoke suite. Boots an isolated server (fresh demo DB on port 4300) and the
 * Vite dev server (port 5300, proxied to 4300), then walks the main workbench and review-site
 * flows that used to be checked by hand.
 */
const API_PORT = Number(process.env.PERSIM_E2E_API_PORT ?? 4300);
const WEB_PORT = Number(process.env.PERSIM_E2E_WEB_PORT ?? 5300);

export default defineConfig({
  testDir: './e2e',
  metadata: { apiURL: `http://127.0.0.1:${API_PORT}` },
  // e2e/auth runs with auth on via playwright.auth.config.ts (npm run test:e2e:auth).
  testIgnore: ['**/auth/**'],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: `rm -rf .e2e-data && PERSIM_PORT=${API_PORT} PERSIM_HOST=127.0.0.1 PERSIM_DB_PATH=.e2e-data/suria.db PERSIM_DEMO=true PERSIM_AUTH=0 NODE_ENV=test npx tsx apps/server/src/index.ts`,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `SURIA_API_TARGET=http://127.0.0.1:${API_PORT} SURIA_WEB_PORT=${WEB_PORT} npm --workspace=@persim/web run dev -- --host 127.0.0.1 --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
