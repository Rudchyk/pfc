import { defineConfig, devices } from '@playwright/test';
import { isAbsolute } from 'node:path';

const {
  PFC_E2E_URL: baseURL,
  PFC_E2E_MARKER: marker,
  PFC_E2E_REPORT: output,
  PFC_E2E_APP: app = 'web',
} = process.env;
if (
  !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(baseURL ?? '') ||
  !['web', 'astro'].includes(app) ||
  (app === 'web' && !/^e2e-[a-f0-9-]{36}$/.test(marker ?? '')) ||
  (app === 'astro' && marker !== undefined) ||
  !output ||
  !isAbsolute(output)
)
  throw new Error('Use the verified pnpm test:linux:e2e runner.');

export default defineConfig({
  testDir: '../apps/' + app + '/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90000,
  forbidOnly: true,
  outputDir: output + '/artifacts',
  reporter: [
    ['list'],
    ['html', { outputFolder: output + '/html', open: 'never' }],
    ['json', { outputFile: output + '/results.json' }],
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    ...(app === 'astro' ? { serviceWorkers: 'block' } : {}),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
