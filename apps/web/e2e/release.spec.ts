import { expect, test } from '@playwright/test';

test('verified release: TODO lifecycle and persistence', async ({ page, context, baseURL }) => {
  const marker = process.env.PFC_E2E_MARKER!;
  const title = process.env.PFC_E2E_ORIGINAL!;
  const edited = process.env.PFC_E2E_EDITED!;
  const origin = new URL(baseURL!).origin;
  await context.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== origin) await route.abort();
    else await route.continue();
  });
  // Intercept the dummy tag; no real vendor requests are made by this test.
  await page.route('https://www.googletagmanager.com/gtag/js?id=G-PFCDEMO01', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '/* synthetic tag */' }),
  );
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { measurementId: 'G-PFCDEMO01' } }),
  );
  const createdEvents = () =>
    page.evaluate(() => {
      const layer = (window as Window & { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? [];
      return layer
        .map((entry) => Array.from(entry))
        .filter((entry) => entry[0] === 'event' && entry[1] === 'todo_created');
    });
  // Streamed content may temporarily exist outside the active main landmark.
  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Project Foundation Canon', exact: true });
  const emptyState = main.getByText('Задач поки немає. Додайте першу.', { exact: true });
  const taskList = main.getByRole('list', { name: 'Список задач', exact: true });
  await test.step('verify synthetic target marker before any browser write and create TODO', async () => {
    await page.goto('/');
    // The consent modal hides the background landmarks from the accessibility tree.
    // Resolve consent before asserting the main content, regardless of hydration timing.
    const consent = page.getByRole('dialog', { name: 'Згода на аналітику' });
    await expect(consent).toBeVisible();
    await consent.getByRole('button', { name: 'Дозволити аналітику' }).click();
    await expect(consent).toBeHidden();
    await expect(heading).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Мої задачі', exact: true })).toBeVisible();
    await expect(emptyState).toBeVisible();
    await main.getByRole('button', { name: 'Додати задачу', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Нова задача' });
    await dialog.getByRole('textbox', { name: 'Назва задачі' }).fill(title);
    await dialog.getByRole('combobox', { name: 'Категорія' }).click();
    await page.getByRole('option', { name: marker, exact: true }).click();
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(taskList.getByText(title, { exact: true })).toBeVisible();
    await expect.poll(createdEvents).toEqual([['event', 'todo_created', {}]]);
    await page.reload();
    await expect(taskList.getByText(title, { exact: true })).toBeVisible();
  });
  await test.step('edit and complete with persistence', async () => {
    await taskList.getByRole('button', { name: 'Редагувати: ' + title, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Редагувати задачу' });
    await dialog.getByRole('textbox', { name: 'Назва задачі' }).fill(edited);
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(taskList.getByText(edited, { exact: true })).toBeVisible();
    expect(await createdEvents()).toEqual([]);
    await page.reload();
    await expect(taskList.getByText(edited, { exact: true })).toBeVisible();
    const checkbox = taskList.getByRole('checkbox', {
      name: 'Статус задачі: ' + edited,
      exact: true,
    });
    await expect(checkbox).not.toBeChecked();
    // The controlled checkbox updates only after the server mutation completes.
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect(main.getByText('Виконано 1 із 1', { exact: true })).toBeVisible();
    await page.reload();
    await expect(checkbox).toBeChecked();
  });
  await test.step('delete and verify absence after reload', async () => {
    await taskList.getByRole('button', { name: 'Видалити: ' + edited, exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Видалити задачу?' })
      .getByRole('button', { name: 'Видалити', exact: true })
      .click();
    await expect(emptyState).toBeVisible();
    expect(await createdEvents()).toEqual([]);
    await page.reload();
    await expect(emptyState).toBeVisible();
  });
});
