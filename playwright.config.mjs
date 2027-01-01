// Phase 5.0.19 — Playwright E2E configuration (Chromium only, headless, 1 worker).
// Test artifacts go to a gitignored folder; no production runtime dependency.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.mjs$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['json', { outputFile: '.freebuff/phase5/e2e-results/results.json' }]],
  outputDir: '.freebuff/phase5/e2e-results/artifacts',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node server.js',
    // Force the test port even when the host shell exports PORT for another app.
    env: { PORT: '3000' },
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
