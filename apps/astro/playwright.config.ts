import { defineConfig, devices } from '@playwright/test';

const origin = 'http://127.0.0.1:4322';

export default defineConfig({
  testDir: './e2e',
  outputDir: '../../tmp/astro-e2e',
  workers: 1,
  use: { baseURL: origin, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'pnpm preview --port 4322 --ignore-lock',
    url: origin,
    reuseExistingServer: false,
  },
});
