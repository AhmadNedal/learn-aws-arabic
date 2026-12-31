import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests for Cloud Intelligence. They expect a running local stack:
 *   1. an AWS emulator (moto_server -p 5005) seeded with e2e/seed-moto.py
 *   2. wrangler dev with CLOUD_AWS_ENDPOINT pointing at the emulator (see docs/cloud-intelligence/TESTING.md)
 * Nothing here talks to real AWS or to production.
 */
export default defineConfig({
  testDir: './e2e',
  // the lab tests have their own config (playwright.labs.config.ts) and need no backend
  testIgnore: 'labs.spec.ts',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8787', locale: 'ar', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
