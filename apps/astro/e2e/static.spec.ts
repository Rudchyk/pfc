import { expect, test } from '@playwright/test';

test('static shell, responsive navigation, metadata and missing route', async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const external: string[] = [];
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== origin) {
      external.push(route.request().url());
      await route.abort();
    } else {
      await route.continue();
    }
  });

  const home = await page.goto('/');
  expect(home?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(page).toHaveTitle('Головна | PFC Astro');
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
    'Фундамент для статичних сайтів',
  );
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Astro/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    '/apple-touch-icon.png',
  );
  for (const icon of ['/favicon.svg', '/apple-touch-icon.png']) {
    const response = await page.request.get(icon);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toMatch(/^image\//);
  }
  const robots = await page.request.get('/robots.txt');
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).not.toMatch(/Disallow: \/|Sitemap:/);
  expect(await page.locator('script').count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Перейти до вмісту' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();

  const nav = page.getByRole('navigation', { name: 'Основна навігація' });
  await expect(nav.getByRole('link', { name: 'Головна' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: 'Про фундамент' }).click();
  await expect(page).toHaveURL('/about/');
  await expect(page).toHaveTitle('Про фундамент | PFC Astro');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Про фундамент');
  await expect(nav.getByRole('link', { name: 'Про фундамент' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(nav.getByRole('link', { name: 'Головна' })).not.toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('contentinfo')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const missing = await page.goto('/missing-page/');
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Сторінку не знайдено');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await page.getByRole('main').getByRole('link', { name: 'На головну' }).click();
  await expect(page).toHaveURL('/');
  expect(external).toEqual([]);
});
