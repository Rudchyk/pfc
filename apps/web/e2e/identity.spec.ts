import { expect, test } from '@playwright/test';

// Basic web identity must work independently from PWA registration and installability.
test.use({ serviceWorkers: 'block' });

test('web identity exposes valid favicon and Apple touch icon on desktop and mobile', async ({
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
  for (const path of ['/', '/demo']) {
    await page.goto(path);
    const icons = page.locator('head link[rel="icon"]');
    await expect(icons).toHaveCount(2);
    const ico = page.locator('head link[rel="icon"][href="/favicon.ico"]');
    await expect(ico).toHaveAttribute('type', 'image/x-icon');
    await expect(ico).toHaveAttribute('sizes', '16x16 32x32 48x48');
    const svg = page.locator('head link[rel="icon"][href="/mark.svg"]');
    await expect(svg).toHaveAttribute('type', 'image/svg+xml');
    await expect(svg).toHaveAttribute('sizes', 'any');
    const apple = page.locator('head link[rel="apple-touch-icon"]');
    await expect(apple).toHaveCount(1);
    await expect(apple).toHaveAttribute('href', '/apple-touch-icon.png');
    await expect(apple).toHaveAttribute('type', 'image/png');
    await expect(apple).toHaveAttribute('sizes', '180x180');
  }
  const ico = await page.request.get('/favicon.ico', { maxRedirects: 0 });
  expect(ico.status()).toBe(200);
  expect(ico.headers()['content-type']).toMatch(/^image\/(x-icon|vnd\.microsoft\.icon)(;|$)/);
  const bytes = await ico.body();
  expect(bytes.readUInt16LE(0)).toBe(0);
  expect(bytes.readUInt16LE(2)).toBe(1);
  expect(bytes.readUInt16LE(4)).toBe(3);
  const dimensions = Array.from(
    { length: 3 },
    (_, i) => `${bytes[6 + 16 * i]}x${bytes[7 + 16 * i]}`,
  );
  expect(dimensions.sort()).toEqual(['16x16', '32x32', '48x48']);
  const svg = await page.request.get('/mark.svg', { maxRedirects: 0 });
  expect(svg.status()).toBe(200);
  expect(svg.headers()['content-type']).toContain('image/svg+xml');
  expect(await svg.text()).toMatch(/<svg\b[^>]*viewBox="0 0 64 64"/);
  const apple = await page.request.get('/apple-touch-icon.png', { maxRedirects: 0 });
  expect(apple.status()).toBe(200);
  expect(apple.headers()['content-type']).toContain('image/png');
  const png = await apple.body();
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.readUInt32BE(16)).toBe(180);
  expect(png.readUInt32BE(20)).toBe(180);
});
