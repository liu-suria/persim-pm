import { defineConfig, devices } from '@playwright/test';

/**
 * v2.7.13 sign-in suite: same stack as playwright.config.ts but with PERSIM_AUTH=1 (production
 * mode) on its own ports and data dir, so it can run next to the main suite.
 */
const API_PORT = 4320;
const WEB_PORT = 5320;

export default defineConfig({
  testDir: './e2e/auth',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-auth' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: `rm -rf .e2e-auth-data && PERSIM_PORT=${API_PORT} PERSIM_HOST=127.0.0.1 PERSIM_DB_PATH=.e2e-auth-data/suria.db PERSIM_DEMO=true PERSIM_AUTH=1 PERSIM_SETUP_TOKEN=e2e-setup-token-not-for-production PERSIM_SECRET=e2e-auth-secret-not-for-production NODE_ENV=test npx tsx apps/server/src/index.ts`,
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
