import { expect, test } from '@playwright/test';

// This scenario is DB-free; the existing release runner still owns runtime and test DB guards.
test('analytics consent: disabled, opt in, navigation, reload and withdrawal', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const external: string[] = [];
  let tagRequests = 0;
  await page.route('https://www.googletagmanager.com/gtag/js?id=G-PFCDEMO01', async (route) => {
    tagRequests++;
    await route.fulfill({
      contentType: 'application/javascript',
      body: '/* synthetic tag; no network */',
    });
  });
  await context.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== origin) {
      external.push(new URL(route.request().url()).hostname);
      await route.abort();
    } else await route.continue();
  });
  // Deterministic synthetic configuration, regardless of the selected runtime's own opt-in.
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { measurementId: null } }),
  );
  await Promise.all([page.waitForResponse('**/api/analytics/config'), page.goto('/demo')]);
  await expect(page.getByRole('heading', { name: 'Демонстрації PFC', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Налаштування аналітики' })).toHaveCount(0);
  await page.unroute('**/api/analytics/config');
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { measurementId: 'G-PFCDEMO01' } }),
  );
  const events = () =>
    page.evaluate(() => {
      const layer = (window as Window & { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? [];
      return layer.map((entry) => Array.from(entry)).filter((entry) => entry[0] === 'event');
    });
  const settings = page.getByRole('button', { name: 'Налаштування аналітики' });
  const dialog = page.getByRole('dialog', { name: 'Згода на аналітику' });
  const accept = dialog.getByRole('button', { name: 'Дозволити аналітику' });
  const reject = dialog.getByRole('button', { name: 'Відхилити аналітику' });
  await page.reload();
  await expect(dialog).toBeVisible();
  expect(await events()).toEqual([]);
  expect(tagRequests).toBe(0);
  await reject.click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(settings).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(await events()).toEqual([]);
  expect(tagRequests).toBe(0);
  await settings.click();
  await accept.click();
  await expect(dialog).toBeHidden();
  await expect.poll(events).toHaveLength(1);
  await expect.poll(() => tagRequests).toBe(1);
  await page.getByRole('main').getByRole('link', { name: /Тема/ }).click();
  await expect(page).toHaveURL(/\/demo\/theme$/);
  await expect.poll(events).toHaveLength(2);
  await expect
    .poll(async () => (await events()).map((event) => event[1]))
    .toEqual(['page_view', 'page_view']);
  await page.reload();
  await expect(settings).toBeVisible();
  await expect.poll(events).toHaveLength(1);
  await expect.poll(() => tagRequests).toBe(2);
  await settings.click();
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), reject.click()]);
  await expect(settings).toBeVisible();
  await expect(dialog).toBeHidden();
  await page.getByRole('banner').getByRole('link', { name: 'PFC', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await events()).toHaveLength(0);
  expect(tagRequests).toBe(2);
  expect(
    (await context.cookies()).filter((cookie) => cookie.name.startsWith('pfc_analytics')),
  ).toEqual([]);
  expect(external).toEqual([]);
});
