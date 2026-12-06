import { expect, test } from '@playwright/test';

// This scenario is DB-free; the existing release runner still owns runtime and test DB guards.
test('analytics consent: disabled, opt in, navigation, reload and withdrawal', async ({
  page,
  context,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const external: string[] = [];
  await context.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== origin) {
      external.push(new URL(route.request().url()).hostname);
      await route.abort();
    } else await route.continue();
  });
  // Deterministic synthetic configuration, regardless of the selected runtime's own opt-in.
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { mode: 'disabled' } }),
  );
  await Promise.all([page.waitForResponse('**/api/analytics/config'), page.goto('/demo')]);
  await expect(page.getByRole('heading', { name: 'Демонстрації PFC', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Налаштування аналітики' })).toHaveCount(0);
  await page.unroute('**/api/analytics/config');
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { mode: 'demo', measurementId: 'G-PFCDEMO01' } }),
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
  await reject.click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(settings).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(await events()).toEqual([]);
  await settings.click();
  await accept.click();
  await expect(dialog).toBeHidden();
  await expect.poll(events).toHaveLength(1);
  await page.getByRole('main').getByRole('link', { name: /Тема/ }).click();
  await expect(page).toHaveURL(/\/demo\/theme$/);
  await expect.poll(events).toHaveLength(2);
  await expect
    .poll(async () => (await events()).map((event) => event[1]))
    .toEqual(['page_view', 'page_view']);
  await page.getByRole('button', { name: 'Тестова подія аналітики' }).click();
  await expect.poll(events).toHaveLength(3);
  await page.reload();
  await expect(settings).toBeVisible();
  await expect.poll(events).toHaveLength(1);
  await settings.click();
  await reject.click();
  await expect(dialog).toBeHidden();
  await page.getByRole('banner').getByRole('link', { name: 'PFC', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await events()).toHaveLength(1);
  expect(
    (await context.cookies()).filter((cookie) => cookie.name.startsWith('pfc_analytics')),
  ).toEqual([]);
  expect(external).toEqual([]);
});
