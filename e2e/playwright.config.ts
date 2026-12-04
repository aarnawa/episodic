import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests against a running, seeded Episodic:
 *   E2E_BASE_URL=http://localhost:13000 pnpm e2e
 * Locally they drive the Chrome you already have, with a fresh profile; CI installs its own.
 */
export const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const channel = process.env.CI || process.env.E2E_BUNDLED ? undefined : 'chrome';

export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  // Tests share one server with per-person and per-address limits, so they run a few at a time.
  workers: 2,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel }, testMatch: /(accessibility|layout)\.spec\.ts/ },
  ],
});
