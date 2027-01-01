import { defineConfig, devices } from '@playwright/test'

/**
 * Browser tests for the terminal labs (Docker and Kubernetes). They start the Vite dev server themselves and need no
 * backend: the labs are simulations that run in the page. Run with: npm run test:e2e:labs
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: 'labs.spec.ts',
  timeout: 60_000,
  fullyParallel: true,
  // one retry on CI keeps a slow runner from failing a pull request by chance
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:5187', locale: 'ar', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'npx vite --port 5187 --strictPort --host 127.0.0.1', url: 'http://127.0.0.1:5187', reuseExistingServer: false, timeout: 120_000 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
})
