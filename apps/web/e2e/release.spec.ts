import { expect, test } from '@playwright/test';

test('verified release: TODO lifecycle, navigation, theme and recovery', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const marker = process.env.PFC_E2E_MARKER!;
  const title = process.env.PFC_E2E_ORIGINAL!;
  const edited = process.env.PFC_E2E_EDITED!;
  const origin = new URL(baseURL!).origin;
  await context.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== origin) await route.abort();
    else await route.continue();
  });
  const heading = page.getByRole('heading', { name: 'Project Foundation Canon' });
  const home = async () => {
    await page.goto('/');
    await expect(heading).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Мої задачі' })).toBeVisible();
  };
  await test.step('verify synthetic target marker before any browser write and create TODO', async () => {
    await home();
    await expect(page.getByText('Задач поки немає. Додайте першу.')).toBeVisible();
    await page.getByRole('button', { name: 'Додати задачу' }).click();
    const dialog = page.getByRole('dialog', { name: 'Нова задача' });
    await dialog.getByRole('textbox', { name: 'Назва задачі' }).fill(title);
    await dialog.getByRole('combobox', { name: 'Категорія' }).click();
    await page.getByRole('option', { name: marker, exact: true }).click();
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
  });
  await test.step('edit and complete with persistence', async () => {
    await page.getByRole('button', { name: 'Редагувати: ' + title }).click();
    const dialog = page.getByRole('dialog', { name: 'Редагувати задачу' });
    await dialog.getByRole('textbox', { name: 'Назва задачі' }).fill(edited);
    await dialog.getByRole('button', { name: 'Зберегти' }).click();
    await expect(page.getByText(edited, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(edited, { exact: true })).toBeVisible();
    const checkbox = page.getByRole('checkbox', { name: 'Статус задачі: ' + edited });
    await expect(checkbox).not.toBeChecked();
    // The controlled checkbox updates only after the server mutation completes.
    await checkbox.click();
    await expect(checkbox).toBeChecked();
    await expect(page.getByText('Виконано 1 із 1')).toBeVisible();
    await page.reload();
    await expect(checkbox).toBeChecked();
  });
  await test.step('delete and verify absence after reload', async () => {
    await page.getByRole('button', { name: 'Видалити: ' + edited }).click();
    await page
      .getByRole('dialog', { name: 'Видалити задачу?' })
      .getByRole('button', { name: 'Видалити', exact: true })
      .click();
    await expect(page.getByText('Задач поки немає. Додайте першу.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Задач поки немає. Додайте першу.')).toBeVisible();
  });
  await test.step('responsive navigation, theme and layout', async () => {
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('contentinfo')).toBeVisible();
    if (testInfo.project.name === 'mobile') {
      await page.getByRole('button', { name: 'Відкрити меню' }).click();
      await page
        .getByRole('navigation', { name: 'Мобільна навігація' })
        .getByRole('link', { name: 'Тема', exact: true })
        .click();
    } else {
      await page.getByRole('button', { name: 'Демонстрації' }).click();
      await page.getByRole('menuitem', { name: 'Тема', exact: true }).click();
    }
    await expect(page.getByRole('heading', { name: 'Демонстрація теми' })).toBeVisible();
    const dark = page.getByRole('banner').getByRole('button', { name: 'Темна тема' });
    await dark.click();
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('banner').getByRole('button', { name: 'Світла тема' }).click();
    await page.goto('/demo/layout');
    await expect(page.getByRole('heading', { name: 'Демонстрація Layout' })).toBeVisible();
    await page.getByRole('button', { name: 'Довга сторінка' }).click();
    await expect(page.getByText('Блок 20', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Коротка сторінка' }).click();
    await expect(page.getByText('Блок 20', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('contentinfo')).toBeVisible();
  });
  await test.step('404 and route error recovery', async () => {
    await page.goto('/demo/404');
    await expect(page.getByRole('heading', { name: 'Сторінку не знайдено' })).toBeVisible();
    await page.getByRole('link', { name: 'На головну' }).click();
    await expect(heading).toBeVisible();
    await page.goto('/demo/error');
    await expect(
      page.getByRole('heading', { name: 'Не вдалося завантажити сторінку' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'На головну' }).click();
    await expect(heading).toBeVisible();
  });
});
