import { expect, test } from '@playwright/test';

// The release runner supplies the verified isolated runtime; this scenario itself writes no DB rows.
test('PWA manifest, installation guide, offline fallback and online recovery', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { measurementId: null } }),
  );
  // Browser installation chrome cannot be exercised by headless Playwright. Test the manual guide.
  await page.addInitScript(() =>
    window.addEventListener(
      'beforeinstallprompt',
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true },
    ),
  );
  await page.goto('/demo/pwa');
  await expect(page.getByRole('heading', { name: 'Демонстрація PWA' })).toBeVisible();
  await page.getByRole('button', { name: 'Встановити застосунок' }).click();
  const guide = page.getByRole('dialog', { name: 'Встановлення PFC' });
  await expect(guide.getByText(/Safari/)).toBeVisible();
  await guide.getByRole('button', { name: 'Закрити' }).click();
  await expect(guide).toBeHidden();
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifestHref).toBe('/manifest.webmanifest');
  const response = await page.request.get(manifestHref!);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    short_name: 'PFC',
  });
  expect(manifest.icons).toEqual([
    { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ]);
  for (const icon of manifest.icons as { src: string; sizes: string; purpose: string }[]) {
    const image = await page.request.get(icon.src);
    expect(image.ok()).toBe(true);
    expect(image.headers()['content-type']).toContain('image/png');
    const bytes = await image.body();
    expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`).toBe(icon.sizes);
  }
  const worker = await page.request.get('/sw.js');
  expect(worker.headers()['cache-control']).toContain('no-store');
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL))
    .toBe(origin + '/sw.js');
  const entries = () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith('pfc-pwa-offline-'));
      return Promise.all(
        names.map(async (name) =>
          (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname),
        ),
      );
    });
  expect(await entries()).toEqual([['/pwa/offline.html']]);
  try {
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: "Немає з'єднання з мережею" })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Спробувати знову' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole('link', { name: 'Спробувати знову' }).click();
  await expect(page.getByRole('heading', { name: 'Демонстрація PWA' })).toBeVisible();
  expect(await entries()).toEqual([['/pwa/offline.html']]);
});
