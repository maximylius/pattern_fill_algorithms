import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: 1,
  reporter: [['list']],
  use: {
    // Dedicated test-only port — deliberately NOT 5173 (the normal `npm run dev` port), so
    // running the e2e suite never collides with or has to kill a manually-running dev server.
    baseURL: 'http://localhost:5175',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npm run dev -- --port 5175 --strictPort',
    url: 'http://localhost:5175',
    // Never reuse/adopt something already listening on 5175 — if that ever happens (e.g. a
    // previous test run's server didn't shut down cleanly) fail loudly instead of silently
    // testing against stale code, and never touch/kill it either way.
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
