import { expect, test } from '@playwright/test';

import { demoNavigation } from '../src/config/demo-navigation';

// Browser-only foundation checks; no database reads or writes are needed by the scenarios.
test.beforeEach(async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { measurementId: null } }),
  );
});

test('navigation shares the catalog, supports keyboard and active route, and preserves shell', async ({
  page,
}, testInfo) => {
  const requests: string[] = [];
  const hydrationErrors: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  page.on('console', (message) => {
    if (message.type() === 'error' && /hydrat|server.rendered/i.test(message.text())) {
      hydrationErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => hydrationErrors.push(error.message));
  await page.goto('/demo');
  const main = page.getByRole('main');
  const banner = page.getByRole('banner');
  await expect(main.getByRole('heading', { name: 'Демонстрації PFC' })).toBeVisible();
  for (const { href, label } of demoNavigation) {
    await expect(
      main.getByRole('link', { name: new RegExp('^' + label.replace('.', '\\.') + '(?:\\s|$)') }),
    ).toHaveAttribute('href', href);
  }
  const mobile = testInfo.project.name === 'mobile';
  const trigger = banner.getByRole('button', {
    name: mobile ? 'Відкрити меню' : 'Демонстрації',
    exact: true,
  });
  const panel = mobile
    ? page.getByRole('dialog', { name: 'Меню' })
    : page.getByRole('menu', { name: 'Демонстрації' });
  const item = (name: string) =>
    panel.getByRole(mobile ? 'link' : 'menuitem', { name, exact: true });
  await trigger.focus();
  await trigger.press('Enter');
  await expect(panel).toBeVisible();
  await expect(item('Усі демонстрації')).toHaveAttribute('aria-current', 'page');
  for (const { href, label } of demoNavigation) {
    await expect(item(label)).toHaveAttribute('href', href);
  }
  if (mobile) {
    const bounds = await panel.boundingBox();
    const viewport = page.viewportSize()!;
    expect(bounds?.width).toBeCloseTo(viewport.width, 0);
    expect(bounds?.height).toBeCloseTo(viewport.height, 0);
  }
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await item('Тема').focus();
  await item('Тема').press('Enter');
  await expect(main.getByRole('heading', { name: 'Демонстрація теми' })).toBeVisible();
  await expect(panel).toBeHidden();
  await trigger.click();
  await expect(item('Тема')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  expect(requests).not.toContain('/demo/error');
  expect(requests).not.toContain('/demo/loading');
  expect(requests).not.toContain('/demo/global-error');

  const dark = banner.getByRole('button', { name: 'Темна тема', exact: true });
  const system = banner.getByRole('button', { name: 'Системна тема', exact: true });
  await dark.click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await banner.getByRole('button', { name: 'Світла тема', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/\blight\b/);
  await page.emulateMedia({ colorScheme: 'light' });
  await system.click();
  await expect(page.locator('html')).toHaveClass(/\blight\b/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(system).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  await page.goto('/demo/layout');
  const footer = page.getByRole('contentinfo');
  await expect(footer).toBeVisible();
  const geometry = () =>
    page.evaluate(() => {
      const footer = document.querySelector('footer')!.getBoundingClientRect();
      const main = document.querySelector('main')!.getBoundingClientRect();
      return (
        footer.top >= main.bottom - 1 &&
        Math.abs(footer.bottom + window.scrollY - document.documentElement.scrollHeight) <= 1 &&
        document.documentElement.scrollHeight >= window.innerHeight
      );
    });
  await expect.poll(geometry).toBe(true);
  await main.getByRole('button', { name: 'Довга сторінка' }).click();
  await expect(main.getByRole('heading', { name: 'Блок 20' })).toBeVisible();
  await expect.poll(geometry).toBe(true);
  await main.getByRole('button', { name: 'Коротка сторінка' }).click();
  await expect(main.getByRole('heading', { name: 'Блок 20' })).toHaveCount(0);
  await expect.poll(geometry).toBe(true);
  expect(hydrationErrors).toEqual([]);
});

test('route loading and feedback recover after success, overlap and failure', async ({ page }) => {
  await page.goto('/demo');
  const main = page.getByRole('main');
  await main.getByRole('link', { name: /Loader та Skeleton/ }).click();
  await expect(main.getByRole('status', { name: 'Завантаження сторінки' })).toBeVisible();
  await expect(main.getByRole('progressbar', { name: 'Завантаження' })).toBeVisible();
  await expect(main.getByText('Завантаження успішно завершено.')).toBeVisible({ timeout: 15000 });
  await expect(main.getByRole('status', { name: 'Завантаження сторінки' })).toHaveCount(0);
  await page.goto('/demo/loading', { waitUntil: 'commit' });
  await expect(main.getByRole('status', { name: 'Завантаження сторінки' })).toBeVisible();
  await expect(main.getByText('Завантаження успішно завершено.')).toBeVisible({ timeout: 15000 });
  await expect(main.getByRole('status', { name: 'Завантаження сторінки' })).toHaveCount(0);
  await page.goto('/demo/global-loading');
  const progress = page.getByRole('progressbar', { name: 'Завантаження' });
  await main.getByRole('button', { name: 'Дві паралельні операції' }).click();
  await expect(progress).toBeVisible();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Операцію завершено (2 с).' }),
  ).toBeVisible();
  await expect(progress).toBeVisible();
  await expect(progress).toHaveCount(0, { timeout: 12000 });
  await page.goto('/demo/global-loading');
  await main.getByRole('button', { name: 'Операція з помилкою' }).click();
  await expect(progress).toBeVisible();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Операція завершилася помилкою.' }),
  ).toBeVisible();
  await expect(progress).toHaveCount(0);

  await page.goto('/demo/notifications');
  await main.getByRole('button', { name: 'Перевірити чергу сповіщень' }).click();
  const alert = page.getByRole('alert').filter({ hasText: /^Повідомлення [1-4] із 4$/ });
  for (const n of [1, 2, 3, 4]) {
    await expect(alert).toHaveText('Повідомлення ' + n + ' із 4');
    await alert.getByRole('button', { name: /close/i }).click();
  }
  await expect(alert).toHaveCount(0);
});

test('route and root errors have safe independent recovery', async ({ page }) => {
  const main = page.getByRole('main');
  const home = main.getByRole('heading', { name: 'Project Foundation Canon' });
  await page.goto('/demo/404');
  await expect(main.getByRole('heading', { name: 'Сторінку не знайдено' })).toBeVisible();
  await main.getByRole('link', { name: 'На головну' }).click();
  await expect(home).toBeVisible();
  await page.goto('/demo/error');
  await expect(
    main.getByRole('heading', { name: 'Не вдалося завантажити сторінку' }),
  ).toBeVisible();
  await expect(main).not.toContainText('Intentional demonstration error');
  await main.getByRole('button', { name: 'Спробувати ще раз' }).click();
  await expect(
    main.getByRole('heading', { name: 'Не вдалося завантажити сторінку' }),
  ).toBeVisible();
  await main.getByRole('link', { name: 'На головну' }).click();
  await expect(home).toBeVisible();
  await page.goto('/demo/global-error');
  await main.getByRole('button', { name: 'Викликати глобальну помилку' }).click();
  await expect(
    main.getByRole('heading', { name: 'Не вдалося завантажити застосунок' }),
  ).toBeVisible();
  await expect(page.getByRole('banner')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(main).not.toContainText('Intentional global error demonstration');
  await main.getByRole('button', { name: 'Спробувати ще раз' }).click();
  await expect(main.getByRole('heading', { name: 'Демонстрація Global Error' })).toBeVisible();
  await main.getByRole('button', { name: 'Викликати глобальну помилку' }).click();
  await expect(
    main.getByRole('heading', { name: 'Не вдалося завантажити застосунок' }),
  ).toBeVisible();
  await main.getByRole('link', { name: 'На головну' }).click();
  await expect(home).toBeVisible();
});
